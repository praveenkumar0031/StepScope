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
  status: "image_pulling" | "image_ready" | "container_created" | "container_started" | "workspace_mounted" | "command_execution" | "container_stopped" | "cleanup_completed";
  details?: any;
}
export interface ArtifactPayload {
  jobId: string;
  name: string;
  path: string;
  size?: number;
}

/**
 * Central event bus used by the scheduler, runners and API layer.
 * Exported as a singleton so all parts of the app share the same instance.
 */
export class EventBus extends EventEmitter {
  private secrets: Set<string> = new Set();

  registerSecret(secret: string) {
    if (secret && secret.trim().length > 0) {
      this.secrets.add(secret);
    }
  }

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
  emitStepLog(payload: StepLogPayload) {
    let maskedText = payload.text;
    for (const secret of this.secrets) {
      if (secret) {
        // Use regex with global flag to replace all occurrences
        // Escape special characters in the secret string
        const escapedSecret = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        maskedText = maskedText.replace(new RegExp(escapedSecret, 'g'), "***");
      }
    }
    this.emit("stepLog", { ...payload, text: maskedText });
  }
  emitStepFinished(payload: StepFinishedPayload) {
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
