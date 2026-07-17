import { Step } from "../parser/workflow";
import { Runner, RunContext, RunResult } from "./runner";
import { spawn, execSync } from "child_process";
import * as path from "path";
import { eventBus } from "../events/eventBus";

export class DockerRunner implements Runner {
  private containerIds: Record<string, string> = {};

  async setupJob(jobId: string, context: RunContext): Promise<void> {
    const { events } = context;
    const image = "ubuntu:latest";
    const workspace = path.resolve(process.cwd());

    try {
      // 1. Check if image exists locally
      let hasImage = false;
      try {
        const imgCheck = execSync(`docker images -q ${image}`, { encoding: "utf8" });
        if (imgCheck.trim().length > 0) hasImage = true;
      } catch (e) {
        // Ignored
      }

      // 2. Pull image if needed
      if (!hasImage) {
        events.emitDockerLifecycle({ jobId, status: "image_pulling", details: { image } });
        console.log(`[DockerRunner] Pulling image ${image} for job: ${jobId}`);
        execSync(`docker pull ${image}`, { stdio: "ignore" });
      }
      events.emitDockerLifecycle({ jobId, status: "image_ready", details: { image } });

      // 3. Create Container
      console.log(`[DockerRunner] Creating container for job: ${jobId}`);
      const createOutput = execSync(
        `docker create -v "${workspace}:/workspace" -w /workspace ${image} tail -f /dev/null`,
        { encoding: "utf8" }
      );
      const containerId = createOutput.trim();
      this.containerIds[jobId] = containerId;
      events.emitDockerLifecycle({ jobId, status: "container_created", details: { containerId: containerId.substring(0, 12) } });
      events.emitDockerLifecycle({ jobId, status: "workspace_mounted", details: { workspace } });

      // 4. Start Container
      console.log(`[DockerRunner] Starting container ${containerId.substring(0, 12)} for job: ${jobId}`);
      execSync(`docker start ${containerId}`, { stdio: "ignore" });
      events.emitDockerLifecycle({ jobId, status: "container_started" });

    } catch (err: any) {
      console.error(`[DockerRunner] Failed to setup container for job ${jobId}:`, err.message);
      throw new Error(`Failed to setup docker container: ${err.message}`);
    }
  }

  async runStep(step: Step, context: RunContext): Promise<RunResult> {
    const { events, env, jobId } = context;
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
      const errMsg = "Step has neither run nor uses field.";
      const duration = Date.now() - startTime;
      events.emitStepFinished({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", success: false, exitCode: 1, durationMs: duration });
      return { exitCode: 1, stdout: "", stderr: errMsg, durationMs: duration };
    }

    const containerId = this.containerIds[jobId];
    if (!containerId) {
      const errMsg = `No Docker container found for job ${jobId}`;
      const duration = Date.now() - startTime;
      events.emitStepFinished({ jobId: context.jobId, stepId: step.id ?? step.name ?? "unnamed", success: false, status: "failed", exitCode: 1, durationMs: duration });
      return { exitCode: 1, stdout: "", stderr: errMsg, durationMs: duration };
    }

    // Ensure output file exists
    const stepIdStr = step.id ?? step.name ?? "step";
    const githubOutput = `/workspace/.stepscope/${stepIdStr}_output.txt`;
    execSync(`docker exec ${containerId} mkdir -p /workspace/.stepscope`, { stdio: "ignore" });
    execSync(`docker exec ${containerId} touch ${githubOutput}`, { stdio: "ignore" });

    events.emitDockerLifecycle({ jobId, status: "command_execution", details: { stepId: stepIdStr } });

    // Convert environment variables to -e flags
    const stepEnv = { ...env, GITHUB_OUTPUT: githubOutput };
    const envArgs = Object.entries(stepEnv)
      .map(([k, v]) => `-e ${k}="${v.replace(/"/g, '\\"')}"`)
      .join(" ");

    return new Promise<RunResult>((resolve) => {
      // Use docker exec to run the command inside the running container
      const cmd = `docker exec ${envArgs} ${containerId} sh -c "${step.run?.replace(/"/g, '\\"')}"`;
      
      const child = spawn(cmd, {
        shell: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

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

      child.on("close", (code: number) => {
        const duration = Date.now() - startTime;
        const success = code === 0;
        events.emitStepFinished({ jobId: context.jobId, stepId: stepIdStr, success, exitCode: code ?? 1, durationMs: duration });
        
        const outputs: Record<string, string> = {};
        try {
          const content = execSync(`docker exec ${containerId} cat ${githubOutput}`, { encoding: "utf8" });
          const lines = content.split(/\r?\n/);
          for (const line of lines) {
            const match = line.match(/^([^=]+)=(.*)$/);
            if (match) {
              outputs[match[1]] = match[2];
            }
          }
        } catch (e) {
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
        execSync(`docker rm -f ${containerId}`, { stdio: "ignore" });
        eventBus.emitDockerLifecycle({ jobId, status: "cleanup_completed" });
      } catch (err) {
        console.error(`[DockerRunner] Failed to remove container ${containerId}:`, err);
      }
      delete this.containerIds[jobId];
    }
  }
}
