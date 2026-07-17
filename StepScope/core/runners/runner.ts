// core/runners/runner.ts

import { Step, Job } from "../parser/workflow";
import type { EventBus } from "../events/eventBus";
import { parseGithubOutput } from "../parser/parseGithubOutput";

/**
 * Context passed to a runner for a single step execution.
 */
export interface RunContext {
  /**
   * Environment variables inherited from workflow, job, and step level.
   * Keys are strings, values are strings.
   */
  env: Record<string, string>;
  /**
   * Event emitter to broadcast step-level events (log lines, start, finish).
   * The scheduler will listen to these events.
   */
  events: EventBus;
  /**
   * The ID of the job this step belongs to.
   */
  jobId: string;
  /**
   * The full Job definition for this context. Optional — LocalRunner ignores it;
   * DockerRunner reads `job.runsOn` to select the container image.
   */
  job?: Job;
}

/** Result of running a step. */
export interface RunResult {
  /** Exit code of the process (0 = success). */
  exitCode: number;
  /** Captured stdout as a single string. */
  stdout: string;
  /** Captured stderr. */
  stderr: string;
  /** Duration in milliseconds. */
  durationMs: number;
  /** Parsed outputs from GITHUB_OUTPUT */
  outputs?: Record<string, string>;
}

/**
 * Generic runner interface. Implementations execute a step (run or uses).
 * The interface is deliberately minimal so a future DockerRunner can replace
 * LocalRunner without changing the scheduler.
 */
export interface Runner {
  /**
   * Optional lifecycle hook called before a job's steps are executed.
   */
  setupJob?(jobId: string, context: RunContext): Promise<void>;

  /**
   * Execute a step.
   * @param step The step definition from the workflow.
   * @param context Execution context with env and event emitter.
   * @returns Promise that resolves with {@link RunResult}.
   */
  runStep(step: Step, context: RunContext): Promise<RunResult>;

  /**
   * Optional lifecycle hook called after a job finishes (success or failure).
   */
  teardownJob?(jobId: string): Promise<void>;
}

/**
 * LocalRunner executes `step.run` commands using child_process.spawn.
 * For a step that only has a `uses` field (e.g., checkout), we treat it as a
 * no‑op stub that immediately resolves with success.
 */
export class LocalRunner implements Runner {
  async runStep(step: Step, context: RunContext): Promise<RunResult> {
    const { events, env } = context;
    const startTime = Date.now();
    events.emitStepStarted({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", stepName: step.name });

    // Handle `uses` actions
    if (step.uses) {
      const { actionRegistry } = await import("../actions/actionRegistry");
      const inputs = step.with || {};
      const result = await actionRegistry.runAction(step.uses, inputs, context);
      const duration = Date.now() - startTime;
      events.emitStepLog({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", type: "stdout", text: result.stdout });
      if (result.stderr) {
        events.emitStepLog({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", type: "stderr", text: result.stderr });
      }
      events.emitStepFinished({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", success: result.exitCode === 0, exitCode: result.exitCode, durationMs: duration });
      return { ...result, durationMs: duration };
    }

    if (!step.run) {
      // Should never happen due to parser validation, but guard.
      const errMsg = "Step has neither run nor uses field.";
      const duration = Date.now() - startTime;
      events.emitStepFinished({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", success: false, status: "failed", exitCode: 1, durationMs: duration });
      return { exitCode: 1, stdout: "", stderr: errMsg, durationMs: duration };
    }

    const { spawn } = await import("child_process");
    const os = await import("os");
    const fs = await import("fs");
    const path = await import("path");

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "stepscope-"));
    const githubOutput = path.join(tempDir, "github_output");
    fs.writeFileSync(githubOutput, "");

    const stepEnv = {
      ...process.env,
      ...env,
      GITHUB_OUTPUT: githubOutput
    };

    return new Promise<RunResult>((resolve) => {
      const child = spawn(step.run!, {
        shell: true,
        env: stepEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (data: Buffer) => {
        const text = data.toString();
        stdout += text;
        events.emitStepLog({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", type: "stdout", text });
      });
      child.stderr.on("data", (data: Buffer) => {
        const text = data.toString();
        stderr += text;
        events.emitStepLog({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", type: "stderr", text });
      });

      child.on("close", (code: number) => {
        const duration = Date.now() - startTime;
        const success = code === 0;
        events.emitStepFinished({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", success, exitCode: code ?? 1, durationMs: duration });
        
        const outputs: Record<string, string> = {};
        try {
          if (fs.existsSync(githubOutput)) {
            const content = fs.readFileSync(githubOutput, "utf8");
            Object.assign(outputs, parseGithubOutput(content));
          }
        } catch (err) {
          console.error("Error reading GITHUB_OUTPUT:", err);
        } finally {
          fs.rmSync(tempDir, { recursive: true, force: true });
        }

        resolve({ exitCode: code ?? 1, stdout, stderr, durationMs: duration, outputs });
      });
    });
  }
}
