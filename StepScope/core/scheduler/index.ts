// core/scheduler/index.ts

import { Workflow, Job, Step } from "../parser/workflow";
import { buildJobGraph, JobGraph, GraphNode } from "../graph/index";
import { LocalRunner, Runner, RunContext } from "../runners/runner";
import { eventBus } from "../events/eventBus";
import { expandMatrixJobs } from "./matrix";

/**
 * Scheduler orchestrates execution of jobs in a workflow respecting `needs`.
 * It uses the provided `Runner` (default LocalRunner) to execute each step.
 * Job execution is parallelized when there are no unmet dependencies.
 */
export class Scheduler {
  private workflow: Workflow;
  private runner: Runner;
  private graph: JobGraph;
  private secrets: Record<string, string>;

  constructor(workflow: Workflow, runner: Runner, secrets: Record<string, string> = {}) {
    this.workflow = expandMatrixJobs(workflow);
    this.runner = runner;
    this.graph = buildJobGraph(this.workflow);
    this.secrets = secrets;
  }

  /**
   * Start the execution. Returns a promise that resolves when all jobs have
   * finished (either success or failure). The promise resolves to a map of job
   * ids to their final status.
   */
  async run(): Promise<Record<string, "success" | "failed" | "skipped">> {
    type JobStatus = "pending" | "running" | "success" | "failed" | "skipped";
    const jobStatus: Record<string, JobStatus> = {};
    for (const id of Object.keys(this.graph.nodes)) {
      jobStatus[id] = "pending";
    }

    const results: Record<string, "success" | "failed" | "skipped"> = {};
    const jobOutputs: Record<string, Record<string, string>> = {};

    const isFinished = (status: JobStatus) => ["success", "failed", "skipped"].includes(status);

    const canEvaluate = (jobId: string) => {
      const node = this.graph.nodes[jobId];
      if (!node.job.needs) return true;
      const deps = Array.isArray(node.job.needs) ? node.job.needs : [node.job.needs];
      return deps.every((dep) => isFinished(jobStatus[dep]));
    };

    const runJob = async (jobId: string) => {
      const node = this.graph.nodes[jobId];
      
      // Determine if job should run based on default GitHub Actions rules + if condition
      const deps = node.job.needs ? (Array.isArray(node.job.needs) ? node.job.needs : [node.job.needs]) : [];
      
      const anyDepFailed = deps.some(dep => jobStatus[dep] === "failed");
      const anyDepSkipped = deps.some(dep => jobStatus[dep] === "skipped");
      
      const envFromWorkflow = this.workflow.env ?? {};
      const envFromJob = node.job.env ?? {};
      // Only pass workflow- and job-declared variables — never leak host process.env
      // into expressions or Docker containers.
      const baseEnv: Record<string, string> = { ...envFromWorkflow, ...envFromJob };
      
      let matrixContext = {};
      if (baseEnv["__MATRIX_CONTEXT"]) {
        try {
          matrixContext = JSON.parse(baseEnv["__MATRIX_CONTEXT"]);
          delete baseEnv["__MATRIX_CONTEXT"];
        } catch (e) {}
      }

      // Build needs context
      const needsContext: Record<string, any> = {};
      for (const dep of deps) {
        needsContext[dep] = { outputs: jobOutputs[dep] || {}, result: jobStatus[dep] };
      }

      // Build context for expression evaluation
      const { evaluateCondition } = await import("../expressions/evaluator");
      
      const evalCtx = {
        github: {}, // To be populated later
        matrix: matrixContext,
        secrets: this.secrets,
        needs: needsContext,
        env: baseEnv as Record<string, string>,
        success: () => !anyDepFailed && !anyDepSkipped,
        failure: () => anyDepFailed,
        always: () => true,
        cancelled: () => false // not implemented yet
      };

      // By default, jobs only run if all needs are successful (not failed, not skipped)
      // unless explicitly overridden by `if: always()` or `if: failure()` etc.
      let shouldRun = !anyDepFailed && !anyDepSkipped;
      if (node.job.if !== undefined) {
        shouldRun = evaluateCondition(node.job.if, evalCtx);
      }

      if (!shouldRun) {
        jobStatus[jobId] = "skipped";
        results[jobId] = "skipped";
        eventBus.emitJobFinished({ jobId, success: true, status: "skipped" });
        return;
      }

      jobStatus[jobId] = "running";
      eventBus.emitJobStarted({ jobId });

      const jobCtx = { env: baseEnv as Record<string, string>, events: eventBus, jobId, job: node.job } as RunContext;

      let jobSuccess = true;
      let setupCompleted = false;

      try {
        if (this.runner.setupJob) {
          await this.runner.setupJob(jobId, jobCtx);
          setupCompleted = true;
        }

        const stepOutputs: Record<string, Record<string, string>> = {};

        for (const step of node.job.steps) {
          const stepEnv = { ...baseEnv, ...(step.env ?? {}) };
          
          // Build steps context for expression evaluation
          const stepsContext: Record<string, any> = {};
          for (const [sId, sOut] of Object.entries(stepOutputs)) {
            stepsContext[sId] = { outputs: sOut, conclusion: "success" }; // simplified conclusion
          }

          // Evaluate step if condition
          const stepEvalCtx = { ...evalCtx, env: stepEnv as Record<string, string>, steps: stepsContext, success: () => jobSuccess, failure: () => !jobSuccess };
          const stepShouldRun = evaluateCondition(step.if, stepEvalCtx);

          if (!stepShouldRun) {
            // Log that step was skipped
            eventBus.emitStepStarted({ jobId, stepId: step.id ?? step.name ?? "", stepName: step.name });
            eventBus.emitStepLog({ jobId, stepId: step.id ?? step.name ?? "", text: `Step skipped due to conditional 'if'.\n`, type: "stdout" });
            eventBus.emitStepFinished({ jobId, stepId: step.id ?? step.name ?? "", success: true, status: "skipped", exitCode: 0, durationMs: 0 });
            continue; // move to next step
          }

          const ctx = {
            env: stepEnv as Record<string, string>,
            events: eventBus,
            jobId: jobId,
          } as RunContext;
          
          // Interpolate step fields
          const interpolatedStep = { ...step };
          const { evaluateExpression } = await import("../expressions/evaluator");
          if (interpolatedStep.name) {
            interpolatedStep.name = String(evaluateExpression(interpolatedStep.name, stepEvalCtx));
          }
          if (interpolatedStep.run) {
            interpolatedStep.run = String(evaluateExpression(interpolatedStep.run, stepEvalCtx));
          }
          if (step.with) {
            interpolatedStep.with = {};
            for (const [k, v] of Object.entries(step.with)) {
              interpolatedStep.with[k] = typeof v === "string" ? String(evaluateExpression(v, stepEvalCtx)) : v;
            }
          }
          // Note: ctx.env is already set, but we might want to interpolate it too
          for (const [k, v] of Object.entries(ctx.env)) {
             ctx.env[k] = typeof v === "string" ? String(evaluateExpression(v, stepEvalCtx)) : v;
          }

          const result = await this.runner.runStep(interpolatedStep, ctx);
          
          if (step.id) {
            stepOutputs[step.id] = result.outputs || {};
          }

          if (result.exitCode !== 0) {
            if (step.continueOnError) {
              eventBus.emitStepLog({ jobId, stepId: step.id ?? step.name ?? "", text: `Step failed but continue-on-error is true.\n`, type: "stdout" });
            } else {
              jobSuccess = false;
              break; 
            }
          }
        }

        // Map step outputs to job outputs if configured
        if (node.job.outputs) {
          const mappedOutputs: Record<string, string> = {};
          // Temporarily create an eval context to map job outputs
          const outputEvalCtx = { ...evalCtx, steps: Object.keys(stepOutputs).reduce((acc, sId) => { acc[sId] = { outputs: stepOutputs[sId] }; return acc; }, {} as any) };
          for (const [key, expr] of Object.entries(node.job.outputs)) {
            // Output expressions like `${{ steps.s1.outputs.foo }}`
            if (typeof expr === "string" && expr.includes("${{")) {
              mappedOutputs[key] = String((await import("../expressions/evaluator")).evaluateExpression(expr, outputEvalCtx));
            } else {
              mappedOutputs[key] = expr as string;
            }
          }
          jobOutputs[jobId] = mappedOutputs;
        }

      } catch (err: any) {
        jobSuccess = false;
        const errMsg = err?.message || String(err);
        jobStatus[jobId] = "failed";
        results[jobId] = "failed";
        eventBus.emitJobFinished({ jobId, success: false, status: "failed", error: errMsg });
        // Return early since jobFinished is emitted above and we skip the standard emission below
        return;
      } finally {
        // Only teardown if setupJob actually completed — if setup threw, there's
        // no container to clean up and calling teardownJob would itself error.
        if (setupCompleted && this.runner.teardownJob) {
          await this.runner.teardownJob(jobId);
        }
      }

      jobStatus[jobId] = jobSuccess ? "success" : "failed";
      results[jobId] = jobSuccess ? "success" : "failed";
      eventBus.emitJobFinished({ jobId, success: jobSuccess, status: jobSuccess ? "success" : "failed", outputs: jobOutputs[jobId] });
    };

    const pendingJobs = new Set(Object.keys(this.graph.nodes));
    while (pendingJobs.size > 0) {
      const readyJobs = Array.from(pendingJobs).filter(canEvaluate);
      
      // Check for cycles or deadlocks - if pending > 0 but nothing is ready, it's a deadlock
      // (This shouldn't happen for valid DAGs, but just in case)
      if (readyJobs.length === 0 && pendingJobs.size > 0) {
        for (const jobId of pendingJobs) {
          jobStatus[jobId] = "failed";
          results[jobId] = "failed";
          eventBus.emitJobFinished({ jobId, success: false });
        }
        break;
      }

      await Promise.all(readyJobs.map(async (jobId) => {
        await runJob(jobId);
        pendingJobs.delete(jobId);
      }));
    }

    return results;
  }
}
