import { Scheduler } from "../core/scheduler";
import { Workflow, Step } from "../core/parser/workflow";
import { Runner, RunContext, RunResult } from "../core/runners/runner";

class MockRunner implements Runner {
  public executedSteps: string[] = [];

  async runStep(step: Step, context: RunContext): Promise<RunResult> {
    this.executedSteps.push(step.name || step.id || "unnamed");
    // Simulate failure for specific step
    if (step.run === "fail") {
      return { exitCode: 1, stdout: "", stderr: "error", durationMs: 10 };
    }
    // Simulate outputs if run string starts with output=
    let outputs: Record<string, string> = {};
    if (step.run && step.run.startsWith("output=")) {
      const parts = step.run.split("=")[1].split(",");
      parts.forEach(p => {
        const [k, v] = p.split(":");
        outputs[k] = v;
      });
    }
    return { exitCode: 0, stdout: "ok", stderr: "", durationMs: 10, outputs };
  }
}

describe("Scheduler", () => {
  it("executes jobs respecting dependency order", async () => {
    const workflow: Workflow = {
      on: "push",
      jobs: {
        job_c: { steps: [{ name: "step_c", run: "echo C" }], needs: ["job_a", "job_b"] },
        job_a: { steps: [{ name: "step_a", run: "echo A" }] },
        job_b: { steps: [{ name: "step_b", run: "echo B" }] },
      }
    };

    const runner = new MockRunner();
    const scheduler = new Scheduler(workflow, runner);
    
    const results = await scheduler.run();

    expect(results).toEqual({
      job_a: "success",
      job_b: "success",
      job_c: "success"
    });

    // job_c should be executed last
    const indexOfC = runner.executedSteps.indexOf("step_c");
    expect(indexOfC).toBeGreaterThan(runner.executedSteps.indexOf("step_a"));
    expect(indexOfC).toBeGreaterThan(runner.executedSteps.indexOf("step_b"));
  });

  it("fails dependents if a dependency fails", async () => {
    const workflow: Workflow = {
      on: "push",
      jobs: {
        job_a: { steps: [{ name: "step_a", run: "fail" }] },
        job_b: { steps: [{ name: "step_b", run: "echo B" }], needs: "job_a" },
      }
    };

    const runner = new MockRunner();
    const scheduler = new Scheduler(workflow, runner);
    
    const results = await scheduler.run();

    expect(results.job_a).toBe("failed");
    expect(results.job_b).toBe("skipped");
    expect(runner.executedSteps).not.toContain("step_b");
  });

  it("passes outputs to dependent jobs", async () => {
    const workflow: Workflow = {
      on: "push",
      jobs: {
        producer: { 
          steps: [{ id: "s1", run: "output=mykey:myval,foo:bar" }],
          outputs: {
            job_out_1: "${{ steps.s1.outputs.mykey }}",
            job_out_2: "static_value"
          }
        },
        consumer: { 
          needs: "producer",
          if: "${{ needs.producer.outputs.job_out_1 == 'myval' }}",
          steps: [{ run: "echo B" }] 
        },
      }
    };

    const runner = new MockRunner();
    const scheduler = new Scheduler(workflow, runner);
    const results = await scheduler.run();

    expect(results.producer).toBe("success");
    expect(results.consumer).toBe("success"); // Because 'if' evaluated to true
  });
});

// ─── Issue 6: cleanup guarantee ───────────────────────────────────────────────

describe("Scheduler — teardownJob cleanup guarantee (Issue 6)", () => {
  it("calls teardownJob after a mid-step exception", async () => {
    const setupJob = jest.fn().mockResolvedValue(undefined);
    const teardownJob = jest.fn().mockResolvedValue(undefined);
    const runStep = jest.fn().mockRejectedValue(new Error("unexpected crash"));

    const runner: Runner = { setupJob, runStep, teardownJob };

    const workflow: Workflow = {
      on: "push",
      jobs: {
        job_a: { steps: [{ name: "crash-step", run: "echo hi" }] },
      },
    };

    const scheduler = new Scheduler(workflow, runner);
    const results = await scheduler.run();

    expect(results.job_a).toBe("failed");
    expect(setupJob).toHaveBeenCalledTimes(1);
    // teardownJob must have been called exactly once despite the crash
    expect(teardownJob).toHaveBeenCalledTimes(1);
  });

  it("does NOT call teardownJob if setupJob throws", async () => {
    const setupJob = jest.fn().mockRejectedValue(new Error("docker daemon not running"));
    const teardownJob = jest.fn().mockResolvedValue(undefined);
    const runStep = jest.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "", durationMs: 0 });

    const runner: Runner = { setupJob, runStep, teardownJob };

    const workflow: Workflow = {
      on: "push",
      jobs: {
        job_a: { steps: [{ name: "s1", run: "echo hi" }] },
      },
    };

    const scheduler = new Scheduler(workflow, runner);
    const results = await scheduler.run();

    expect(results.job_a).toBe("failed");
    expect(setupJob).toHaveBeenCalledTimes(1);
    // teardownJob must NOT have been called — no container was ever created
    expect(teardownJob).not.toHaveBeenCalled();
  });

  it("calls teardownJob for all jobs that completed setup, even when one job crashes", async () => {
    let callCount = 0;
    const setupJob = jest.fn().mockImplementation(async () => { callCount++; });
    const teardownJob = jest.fn().mockResolvedValue(undefined);
    const runStep = jest.fn().mockImplementation(async (step: Step) => {
      if (step.run === "crash") throw new Error("step crashed");
      return { exitCode: 0, stdout: "", stderr: "", durationMs: 0 };
    });

    const runner: Runner = { setupJob, runStep, teardownJob };

    const workflow: Workflow = {
      on: "push",
      jobs: {
        job_a: { steps: [{ name: "crash", run: "crash" }] },
        job_b: { steps: [{ name: "ok", run: "echo ok" }] },
      },
    };

    const scheduler = new Scheduler(workflow, runner);
    await scheduler.run();

    // Both jobs had successful setupJob — both should have teardownJob called
    expect(teardownJob).toHaveBeenCalledTimes(2);
  });
});

// ─── Host environment isolation ───────────────────────────────────────────────

describe("Scheduler — host environment isolation", () => {
  const hostSecretKey = "STEPSCOPE_TEST_HOST_SECRET";

  afterEach(() => {
    delete process.env[hostSecretKey];
  });

  it("does not forward host process.env into runner context or expressions", async () => {
    process.env[hostSecretKey] = "do-not-leak-me";

    let capturedEnv: Record<string, string> = {};
    const runner: Runner = {
      async runStep(_step: Step, context: RunContext): Promise<RunResult> {
        capturedEnv = { ...context.env };
        return { exitCode: 0, stdout: "", stderr: "", durationMs: 0 };
      },
    };

    const workflow: Workflow = {
      on: "push",
      env: { WORKFLOW_VAR: "wf-val" },
      jobs: {
        job_a: {
          env: { JOB_VAR: "job-val" },
          steps: [
            {
              name: "check-env",
              env: { STEP_VAR: "step-val" },
              run: `echo \${{ env.${hostSecretKey} }}`,
            },
          ],
        },
      },
    };

    let interpolatedRun = "";
    const capturingRunner: Runner = {
      async runStep(step: Step, context: RunContext): Promise<RunResult> {
        interpolatedRun = step.run ?? "";
        capturedEnv = { ...context.env };
        return { exitCode: 0, stdout: "", stderr: "", durationMs: 0 };
      },
    };

    const scheduler = new Scheduler(workflow, capturingRunner);
    await scheduler.run();

    expect(capturedEnv[hostSecretKey]).toBeUndefined();
    expect(interpolatedRun).not.toContain("do-not-leak-me");
    expect(capturedEnv.WORKFLOW_VAR).toBe("wf-val");
    expect(capturedEnv.JOB_VAR).toBe("job-val");
    expect(capturedEnv.STEP_VAR).toBe("step-val");
  });
});

