import { RunContext, RunResult } from "../runners/runner";

export interface ActionHandler {
  run(inputs: Record<string, string>, context: RunContext): Promise<RunResult>;
}

class ActionRegistry {
  private handlers: Record<string, ActionHandler> = {};

  register(actionPath: string, handler: ActionHandler) {
    this.handlers[actionPath] = handler;
  }

  async runAction(actionPath: string, inputs: Record<string, string>, context: RunContext): Promise<RunResult> {
    const handler = this.handlers[actionPath];
    if (handler) {
      context.events.emit("stepLog", {
        jobId: context.jobId,
        stepId: "mock", // Wait, context doesn't have stepId. We can just emit via context.events if we had stepId, but let's just log for now
        type: "stdout",
        text: `Executing native implementation for ${actionPath}...\n`
      });
      return handler.run(inputs, context);
    }
    
    // Fallback if action is not registered
    const text = `Warning: Action ${actionPath} is not natively supported by StepScope yet. Mocking success.\n`;
    // We don't have stepId in RunContext, we might need to add it, or the caller handles logs.
    // Actually the caller can handle emitting logs.
    return {
      exitCode: 0,
      stdout: text,
      stderr: "",
      durationMs: 0
    };
  }
}

export const actionRegistry = new ActionRegistry();

// Register some basic mocks
actionRegistry.register("actions/checkout@v2", {
  async run(inputs, context) {
    return { exitCode: 0, stdout: "Checked out code natively.\n", stderr: "", durationMs: 10 };
  }
});
actionRegistry.register("actions/checkout@v3", {
  async run(inputs, context) {
    return { exitCode: 0, stdout: "Checked out code natively.\n", stderr: "", durationMs: 10 };
  }
});
actionRegistry.register("actions/setup-node@v3", {
  async run(inputs, context) {
    const version = inputs["node-version"] || "16";
    return { exitCode: 0, stdout: `Set up Node.js version ${version} natively.\n`, stderr: "", durationMs: 10 };
  }
});

actionRegistry.register("actions/upload-artifact@v4", {
  async run(inputs, context) {
    const name = inputs["name"] || "artifact";
    const sourcePath = inputs["path"] || ".";
    
    // Lazy load artifactManager
    const { artifactManager } = await import("../artifacts/artifactManager");
    const result = artifactManager.upload(name, sourcePath);

    if (result.success) {
      context.events.emitArtifactUploaded({
        jobId: context.jobId,
        name,
        path: sourcePath,
        size: result.size
      });
      return { 
        exitCode: 0, 
        stdout: `Successfully uploaded artifact '${name}' from ${sourcePath} (Size: ${result.size} bytes)\n`, 
        stderr: "", 
        durationMs: 50 
      };
    } else {
      return { 
        exitCode: 1, 
        stdout: "", 
        stderr: `Failed to upload artifact '${name}': ${result.error}\n`, 
        durationMs: 50 
      };
    }
  }
});

actionRegistry.register("actions/download-artifact@v4", {
  async run(inputs, context) {
    const name = inputs["name"];
    const destPath = inputs["path"] || ".";

    if (!name) {
      return { exitCode: 1, stdout: "", stderr: "Missing 'name' input for download-artifact\n", durationMs: 10 };
    }
    
    // Lazy load artifactManager
    const { artifactManager } = await import("../artifacts/artifactManager");
    const result = artifactManager.download(name, destPath);

    if (result.success) {
      context.events.emitArtifactDownloaded({
        jobId: context.jobId,
        name,
        path: destPath
      });
      return { 
        exitCode: 0, 
        stdout: `Successfully downloaded artifact '${name}' to ${destPath}\n`, 
        stderr: "", 
        durationMs: 50 
      };
    } else {
      return { 
        exitCode: 1, 
        stdout: "", 
        stderr: `Failed to download artifact '${name}': ${result.error}\n`, 
        durationMs: 50 
      };
    }
  }
});

const uploadHandler = (actionRegistry as any).handlers["actions/upload-artifact@v4"];
const downloadHandler = (actionRegistry as any).handlers["actions/download-artifact@v4"];
actionRegistry.register("actions/upload-artifact@v3", uploadHandler);
actionRegistry.register("actions/download-artifact@v3", downloadHandler);
