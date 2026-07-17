import { Job, Step } from "../parser/workflow";
import { Runner, RunContext, RunResult } from "./runner";
import { spawn, SpawnOptions } from "child_process";
import * as path from "path";
import * as fs from "fs";
import { eventBus } from "../events/eventBus";
import { parseGithubOutput } from "../parser/parseGithubOutput";

// ─── runs-on → Docker image lookup table ─────────────────────────────────────
//
// GitHub Actions' `runs-on` labels are not 1:1 Docker image names. This table
// maps the common hosted runner labels to sensible equivalent images.
//
// Pass-through: if the label already looks like a Docker image reference
// (contains a colon or a slash) it is used as-is.
//
// Unknown labels fall back to DEFAULT_IMAGE with a warning.
// self-hosted is rejected with a clear error — it means "don't run in a
// generic container" and silently mapping it would produce misleadingly-passing
// runs for a config that makes no sense in StepScope's Docker model.

const RUNS_ON_IMAGE_MAP: Record<string, string> = {
  "ubuntu-latest": "ubuntu:24.04",
  "ubuntu-24.04": "ubuntu:24.04",
  "ubuntu-22.04": "ubuntu:22.04",
  "ubuntu-20.04": "ubuntu:20.04",
  "ubuntu-18.04": "ubuntu:18.04",
};

const DEFAULT_IMAGE = "ubuntu:24.04";

/**
 * Resolve the Docker image to use for a job's `runs-on` value.
 *
 * Resolution order:
 *  1. Per-job override from stepscope.config.json `imageMap`
 *  2. RUNS_ON_IMAGE_MAP lookup for known GitHub-hosted labels
 *  3. Pass-through if the label looks like a Docker image reference (has : or /)
 *  4. Default image + console.warn for truly unknown labels
 *
 * Throws for `self-hosted` (or arrays containing it) since that label
 * explicitly means "don't use a generic Docker container."
 */
export function resolveImage(runsOn: string | string[] | undefined, jobId: string): string {
  // Normalise to a single string (take first element for arrays)
  const label = Array.isArray(runsOn) ? runsOn[0] ?? "ubuntu-latest" : (runsOn ?? "ubuntu-latest");

  // self-hosted check (before map lookup so it's never silently remapped)
  if (
    label === "self-hosted" ||
    (Array.isArray(runsOn) && runsOn.includes("self-hosted"))
  ) {
    throw new Error(
      `[DockerRunner] Job "${jobId}" uses runs-on: self-hosted, which is not supported by DockerRunner. ` +
        `self-hosted means "use a machine I control" — StepScope's DockerRunner cannot emulate that. ` +
        `Either remove the self-hosted label, specify a concrete image (e.g. ubuntu-latest), or use LocalRunner.`
    );
  }

  // 1. Per-job override from stepscope.config.json
  const configPath = path.resolve(process.cwd(), "stepscope.config.json");
  if (fs.existsSync(configPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (cfg?.imageMap?.[jobId]) {
        return cfg.imageMap[jobId] as string;
      }
    } catch {
      // Malformed config — ignore, fall through
    }
  }

  // 2. Known GitHub-hosted label
  if (RUNS_ON_IMAGE_MAP[label]) {
    return RUNS_ON_IMAGE_MAP[label];
  }

  // 3. Looks like a Docker image reference already (contains : or /)
  if (label.includes(":") || label.includes("/")) {
    return label;
  }

  // 4. Unknown label — warn and use default
  console.warn(
    `[DockerRunner] Unknown runs-on label "${label}" for job "${jobId}". ` +
      `Falling back to ${DEFAULT_IMAGE}. ` +
      `Add an entry to stepscope.config.json imageMap to override this per job.`
  );
  return DEFAULT_IMAGE;
}

// ─── Async spawn helper ────────────────────────────────────────────────────────

interface SpawnResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * Run a process with an argument array (shell: false) and collect its output.
 * All docker sub-commands go through this helper — no shell interpolation, no
 * execSync blocking the event loop.
 */
function spawnAsync(
  cmd: string,
  args: string[],
  options: SpawnOptions = {}
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, stdio: ["ignore", "pipe", "pipe"], ...options });
    let stdout = "";
    let stderr = "";

    if (child.stdout) {
      child.stdout.on("data", (d: Buffer) => {
        stdout += d.toString();
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
    }

    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

// ─── DockerRunner ─────────────────────────────────────────────────────────────

export class DockerRunner implements Runner {
  private containerIds: Record<string, string> = {};

  async setupJob(jobId: string, context: RunContext): Promise<void> {
    const { events, job } = context;

    // Issue 1: resolve image from runs-on (throws for self-hosted)
    const image = resolveImage((job as Job | undefined)?.runsOn, jobId);
    const workspace = path.resolve(process.cwd());

    try {
      // 1. Check if image exists locally (non-blocking)
      let hasImage = false;
      try {
        const check = await spawnAsync("docker", ["images", "-q", image], {});
        if (check.code === 0 && check.stdout.trim().length > 0) {
          hasImage = true;
        }
      } catch {
        // Docker not available or image not found — will attempt pull
      }

      // 2. Pull image if needed, streaming progress events
      if (!hasImage) {
        events.emitDockerLifecycle({ jobId, status: "image_pulling", details: { image } });
        console.log(`[DockerRunner] Pulling image ${image} for job: ${jobId}`);

        await new Promise<void>((resolve, reject) => {
          // Issue 2: spawn array — no shell interpolation, non-blocking
          const pullChild = spawn("docker", ["pull", image], {
            shell: false,
            stdio: ["ignore", "pipe", "pipe"],
          });

          pullChild.stdout?.on("data", (d: Buffer) => {
            const line = d.toString().trim();
            if (line) {
              // Issue 2: stream pull progress to dashboard
              events.emitDockerLifecycle({
                jobId,
                status: "image_pulling_progress",
                details: { image, line },
              });
            }
          });

          pullChild.on("error", reject);
          pullChild.on("close", (code) => {
            if (code === 0) {
              resolve();
            } else {
              reject(new Error(`docker pull ${image} exited with code ${code}`));
            }
          });
        });
      }

      events.emitDockerLifecycle({ jobId, status: "image_ready", details: { image } });

      // 3. Create container — Issue 2+3: spawn array, workspace path as separate arg
      console.log(`[DockerRunner] Creating container for job: ${jobId}`);
      const createResult = await spawnAsync(
        "docker",
        ["create", "-v", `${workspace}:/workspace`, "-w", "/workspace", image, "tail", "-f", "/dev/null"],
        {}
      );
      if (createResult.code !== 0) {
        throw new Error(`docker create failed: ${createResult.stderr}`);
      }
      const containerId = createResult.stdout.trim();
      this.containerIds[jobId] = containerId;
      events.emitDockerLifecycle({
        jobId,
        status: "container_created",
        details: { containerId: containerId.substring(0, 12) },
      });
      events.emitDockerLifecycle({ jobId, status: "workspace_mounted", details: { workspace } });

      // 4. Start container
      console.log(`[DockerRunner] Starting container ${containerId.substring(0, 12)} for job: ${jobId}`);
      const startResult = await spawnAsync("docker", ["start", containerId], {});
      if (startResult.code !== 0) {
        throw new Error(`docker start failed: ${startResult.stderr}`);
      }
      events.emitDockerLifecycle({ jobId, status: "container_started" });
    } catch (err: any) {
      console.error(`[DockerRunner] Failed to setup container for job ${jobId}:`, err.message);
      throw new Error(`Failed to setup docker container: ${err.message}`);
    }
  }

  async runStep(step: Step, context: RunContext): Promise<RunResult> {
    const { events, env, jobId } = context;
    const startTime = Date.now();
    events.emitStepStarted({
      jobId: context.jobId,
      stepId: step.id ?? step.name ?? "unnamed",
      stepName: step.name,
    });

    // Handle `uses` actions
    if (step.uses) {
      const { actionRegistry } = await import("../actions/actionRegistry");
      const inputs = step.with || {};
      const result = await actionRegistry.runAction(step.uses, inputs, context);
      const duration = Date.now() - startTime;
      events.emitStepLog({
        jobId: context.jobId,
        stepId: step.id ?? step.name ?? "unnamed",
        type: "stdout",
        text: result.stdout,
      });
      if (result.stderr) {
        events.emitStepLog({
          jobId: context.jobId,
          stepId: step.id ?? step.name ?? "unnamed",
          type: "stderr",
          text: result.stderr,
        });
      }
      events.emitStepFinished({
        jobId: context.jobId,
        stepId: step.id ?? step.name ?? "unnamed",
        success: result.exitCode === 0,
        exitCode: result.exitCode,
        durationMs: duration,
      });
      return { ...result, durationMs: duration };
    }

    if (!step.run) {
      const errMsg = "Step has neither run nor uses field.";
      const duration = Date.now() - startTime;
      events.emitStepFinished({
        jobId: context.jobId,
        stepId: step.id ?? step.name ?? "unnamed",
        success: false,
        exitCode: 1,
        durationMs: duration,
      });
      return { exitCode: 1, stdout: "", stderr: errMsg, durationMs: duration };
    }

    const containerId = this.containerIds[jobId];
    if (!containerId) {
      const errMsg = `No Docker container found for job ${jobId}`;
      const duration = Date.now() - startTime;
      events.emitStepFinished({
        jobId: context.jobId,
        stepId: step.id ?? step.name ?? "unnamed",
        success: false,
        status: "failed",
        exitCode: 1,
        durationMs: duration,
      });
      return { exitCode: 1, stdout: "", stderr: errMsg, durationMs: duration };
    }

    const stepIdStr = step.id ?? step.name ?? "step";
    const githubOutput = `/workspace/.stepscope/${stepIdStr}_output.txt`;

    // Issue 2: non-blocking spawn arrays instead of execSync
    await spawnAsync("docker", ["exec", containerId, "mkdir", "-p", "/workspace/.stepscope"]);
    await spawnAsync("docker", ["exec", containerId, "touch", githubOutput]);

    events.emitDockerLifecycle({ jobId, status: "command_execution", details: { stepId: stepIdStr } });

    // Issue 3: build env flags as an array — no string joining, no shell interpolation
    const stepEnv = { ...env, GITHUB_OUTPUT: githubOutput };
    const envFlags: string[] = [];
    for (const [k, v] of Object.entries(stepEnv)) {
      envFlags.push("-e", `${k}=${v}`);
    }

    return new Promise<RunResult>((resolve) => {
      // Issue 3: spawn with shell:false — step.run is passed as a single argument
      // to sh -c, never interpolated through an outer shell.
      const child = spawn(
        "docker",
        ["exec", ...envFlags, containerId, "sh", "-c", step.run!],
        { shell: false, stdio: ["ignore", "pipe", "pipe"] }
      );

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (data: Buffer) => {
        const text = data.toString();
        stdout += text;
        events.emitStepLog({ jobId: context.jobId, stepId: stepIdStr, type: "stdout", text });
      });
      child.stderr.on("data", (data: Buffer) => {
        const text = data.toString();
        stderr += text;
        events.emitStepLog({ jobId: context.jobId, stepId: stepIdStr, type: "stderr", text });
      });

      child.on("close", async (code: number) => {
        const duration = Date.now() - startTime;
        const success = code === 0;
        events.emitStepFinished({
          jobId: context.jobId,
          stepId: stepIdStr,
          success,
          exitCode: code ?? 1,
          durationMs: duration,
        });

        // Issue 5: use shared parser (supports heredoc format)
        const outputs: Record<string, string> = {};
        try {
          const catResult = await spawnAsync(
            "docker",
            ["exec", containerId, "cat", githubOutput],
            {}
          );
          if (catResult.code === 0) {
            Object.assign(outputs, parseGithubOutput(catResult.stdout));
          }
        } catch {
          // ignore if file missing or cat fails
        }

        resolve({ exitCode: code ?? 1, stdout, stderr, durationMs: duration, outputs });
      });
    });
  }

  async teardownJob(jobId: string): Promise<void> {
    const containerId = this.containerIds[jobId];
    if (containerId) {
      console.log(`[DockerRunner] Tearing down container for job: ${jobId}`);
      try {
        eventBus.emitDockerLifecycle({ jobId, status: "container_stopped" });
        // Issue 2: spawn array instead of execSync
        await spawnAsync("docker", ["rm", "-f", containerId], {});
        eventBus.emitDockerLifecycle({ jobId, status: "cleanup_completed" });
      } catch (err) {
        console.error(`[DockerRunner] Failed to remove container ${containerId}:`, err);
      }
      delete this.containerIds[jobId];
    }
  }
}
