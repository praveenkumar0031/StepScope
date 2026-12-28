import { EventEmitter } from "events";

/**
 * Typed event names for the internal event bus.
 */
export type EventName =
  | "jobStarted"
  | "jobFinished"
  | "stepStarted"
  | "stepLog"
  | "stepFinished"
  | "dockerLifecycle"
  | "artifactUploaded"
  | "artifactDownloaded";

/**
 * Payload definitions for each event type.
 */
export interface JobStartedPayload {
  jobId: string;
}
export interface JobFinishedPayload {
  jobId: string;
  success: boolean;
  status?: "success" | "failed" | "skipped";
  outputs?: Record<string, string>;
  error?: string;
}
export interface StepStartedPayload {
  jobId: string;
  stepId: string;
  stepName?: string;
}
export interface StepLogPayload {
  jobId: string;
  stepId: string;
  type: "stdout" | "stderr";
  text: string;
}
export interface StepFinishedPayload {
  jobId: string;
  stepId: string;
  success: boolean;
  status?: "success" | "failed" | "skipped";
  exitCode: number;
  durationMs: number;
}
export interface DockerLifecyclePayload {
  jobId: string;
  status:
    | "image_pulling"
    | "image_pulling_progress"
    | "image_ready"
    | "container_created"
    | "container_started"
    | "workspace_mounted"
    | "command_execution"
    | "container_stopped"
    | "cleanup_completed";
  details?: any;
}
export interface ArtifactPayload {
  jobId: string;
  name: string;
  path: string;
  size?: number;
}

/**
 * Maximum byte size of the per-(jobId,stepId) line-buffer before we force-flush
 * a partial line rather than waiting for a newline. This prevents \r-based
 * progress tools (npm install spinners, test runners) from appearing frozen in
 * the dashboard's live-log view.
 */
const MAX_LINE_BUFFER_BYTES = 4096;

/**
 * Milliseconds to wait before force-flushing a non-newline-terminated buffer
 * fragment. Balances live-log responsiveness against the (rare) residual risk
 * of emitting a cross-chunk partial secret.
 */
const LINE_BUFFER_FLUSH_MS = 200;

/**
 * Central event bus used by the scheduler, runners and API layer.
 * Exported as a singleton so all parts of the app share the same instance.
 */
export class EventBus extends EventEmitter {
  private secrets: Set<string> = new Set();

  /**
   * Per-(jobId+stepId) buffer of the most-recently-seen incomplete line
   * (i.e. text that followed the last \n in the previous chunk, or the entire
   * previous chunk if it contained no \n at all).
   *
   * Key format: `${jobId}::${stepId}`
   */
  private lineBuffers: Map<string, string> = new Map();

  /**
   * Per-(jobId+stepId) handle for the bounded-flush timer.
   */
  private flushTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  registerSecret(secret: string) {
    if (secret && secret.trim().length > 0) {
      this.secrets.add(secret);
    }
  }

  // ─── Secret masking helper ────────────────────────────────────────────────

  private maskText(text: string): string {
    let masked = text;
    for (const secret of this.secrets) {
      if (secret) {
        const escapedSecret = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        masked = masked.replace(new RegExp(escapedSecret, "g"), "***");
      }
    }
    return masked;
  }

  // ─── Line-buffered step-log emission ─────────────────────────────────────

  /**
   * Emit a step-log event with secret masking.
   *
   * To prevent a secret value being split across two consecutive stream chunks
   * (e.g. chunk1="mysec", chunk2="ret" for secret "mysecret"), we buffer
   * per-step incomplete trailing lines and only emit complete lines.
   *
   * A "bounded flush" fires after LINE_BUFFER_FLUSH_MS or when the buffer
   * exceeds MAX_LINE_BUFFER_BYTES, so that \r-based progress output from tools
   * like npm or test runners doesn't appear frozen in the dashboard.
   */
  emitStepLog(payload: StepLogPayload) {
    const bufKey = `${payload.jobId}::${payload.stepId}`;

    // Prepend any previously-buffered incomplete fragment
    const existing = this.lineBuffers.get(bufKey) ?? "";
    const combined = existing + payload.text;

    // Split on newlines — the last element is an incomplete trailing fragment
    // (or "" if the text ended with \n)
    const parts = combined.split("\n");
    const trailingFragment = parts.pop()!; // always defined after split

    // Emit every complete line (joined back with \n and a trailing \n)
    if (parts.length > 0) {
      const completeLines = parts.join("\n") + "\n";
      const masked = this.maskText(completeLines);
      this.emit("stepLog", { ...payload, text: masked });
    }

    // Cancel any pending flush timer since we just processed new data
    const existingTimer = this.flushTimers.get(bufKey);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      this.flushTimers.delete(bufKey);
    }

    if (trailingFragment === "") {
      // Text ended exactly on a newline — buffer is clean
      this.lineBuffers.delete(bufKey);
    } else {
      this.lineBuffers.set(bufKey, trailingFragment);

      if (trailingFragment.length >= MAX_LINE_BUFFER_BYTES) {
        // Buffer too large — force-flush immediately to avoid dashboard stall
        console.warn(
          `[EventBus] Line buffer for ${bufKey} exceeded ${MAX_LINE_BUFFER_BYTES} bytes without a newline; ` +
            `flushing partial fragment. A secret split here may not be masked.`
        );
        this._flushLineBuffer(payload.jobId, payload.stepId, payload.type);
      } else {
        // Schedule a bounded flush in case no more data arrives (e.g. \r-based progress)
        const timer = setTimeout(() => {
          console.warn(
            `[EventBus] Line buffer for ${bufKey} not terminated after ${LINE_BUFFER_FLUSH_MS}ms; ` +
              `flushing partial fragment. A secret split here may not be masked.`
          );
          this._flushLineBuffer(payload.jobId, payload.stepId, payload.type);
        }, LINE_BUFFER_FLUSH_MS);
        this.flushTimers.set(bufKey, timer);
      }
    }
  }

  /**
   * Force-emit any buffered partial line for a step, then clear the buffer.
   * Called by emitStepFinished to drain trailing output that never had a \n.
   */
  private _flushLineBuffer(jobId: string, stepId: string, type: "stdout" | "stderr") {
    const bufKey = `${jobId}::${stepId}`;

    // Cancel pending timer first
    const timer = this.flushTimers.get(bufKey);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.flushTimers.delete(bufKey);
    }

    const fragment = this.lineBuffers.get(bufKey);
    if (fragment) {
      const masked = this.maskText(fragment);
      this.emit("stepLog", { jobId, stepId, type, text: masked });
      this.lineBuffers.delete(bufKey);
    }
  }

  // ─── Typed emit helpers ───────────────────────────────────────────────────

  // Helper methods for strong typing (optional but convenient)
  emitJobStarted(payload: JobStartedPayload) {
    this.emit("jobStarted", payload);
  }
  emitJobFinished(payload: JobFinishedPayload) {
    this.emit("jobFinished", payload);
  }
  emitStepStarted(payload: StepStartedPayload) {
    this.emit("stepStarted", payload);
  }
  emitStepFinished(payload: StepFinishedPayload) {
    // Flush any buffered partial line before marking the step done
    this._flushLineBuffer(payload.jobId, payload.stepId, "stdout");
    this.emit("stepFinished", payload);
  }
  emitDockerLifecycle(payload: DockerLifecyclePayload) {
    this.emit("dockerLifecycle", payload);
  }
  emitArtifactUploaded(payload: ArtifactPayload) {
    this.emit("artifactUploaded", payload);
  }
  emitArtifactDownloaded(payload: ArtifactPayload) {
    this.emit("artifactDownloaded", payload);
  }
}

export const eventBus = new EventBus();
