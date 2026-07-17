import * as fs from "fs";
import * as yaml from "js-yaml";
import { Workflow, Job, Step } from "./workflow";

/**
 * Parses a GitHub Actions workflow YAML file into a {@link Workflow} object.
 * Performs basic validation and throws descriptive errors on failure.
 */
export function parseWorkflow(filePath: string): Workflow {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Workflow file not found at path: ${filePath}`);
  }

  const rawContent = fs.readFileSync(filePath, "utf8");
  let doc: any;
  try {
    doc = yaml.load(rawContent);
  } catch (e: any) {
    throw new Error(`YAML syntax error in ${filePath}: ${e.message}`);
  }

  if (typeof doc !== "object" || doc === null) {
    throw new Error(`Workflow file must contain a YAML mapping at top level.`);
  }

  const errors: string[] = [];
  const { name, on, env, jobs } = doc as any;

  if (!on) {
    errors.push(`Missing required top‑level key "on" in workflow file ${filePath}.`);
  }
  if (!jobs || typeof jobs !== "object") {
    errors.push(`Missing or invalid "jobs" section in workflow file ${filePath}.`);
  }

  const normalizedJobs: Record<string, Job> = {};
  if (jobs && typeof jobs === "object") {
    for (const [jobId, rawJob] of Object.entries(jobs)) {
      if (typeof rawJob !== "object" || rawJob === null) {
        errors.push(`Job "${jobId}" must be an object.`);
        continue;
      }
      
      const { name: jobName, needs, env: jobEnv, "runs-on": runsOn, steps, if: jobIf, "continue-on-error": jobContinueOnError, "timeout-minutes": jobTimeoutMinutes, outputs: jobOutputs, strategy: jobStrategy } = rawJob as any;
      
      if (!steps || !Array.isArray(steps)) {
        errors.push(`Job "${jobId}" is missing a "steps" array.`);
        continue;
      }
      
      const normalizedSteps: Step[] = [];
      steps.forEach((rawStep: any, idx: number) => {
        if (typeof rawStep !== "object" || rawStep === null) {
          errors.push(`Step ${idx + 1} in job "${jobId}" must be an object.`);
          return;
        }
        const { name: stepName, id, run, uses, env: stepEnv, with: stepWith, if: stepIf, "continue-on-error": stepContinueOnError, "timeout-minutes": stepTimeoutMinutes } = rawStep as any;
        if (!run && !uses) {
          errors.push(`Step "${stepName ?? id ?? idx + 1}" in job "${jobId}" must contain either a "run" or "uses" field.`);
          return;
        }
        normalizedSteps.push({ 
          name: stepName, 
          id, 
          run, 
          uses, 
          with: stepWith,
          env: stepEnv,
          if: stepIf,
          continueOnError: stepContinueOnError,
          timeoutMinutes: stepTimeoutMinutes
        } as Step);
      });

      normalizedJobs[jobId] = {
        name: jobName,
        needs,
        env: jobEnv,
        runsOn,
        if: jobIf,
        continueOnError: jobContinueOnError,
        timeoutMinutes: jobTimeoutMinutes,
        outputs: jobOutputs,
        strategy: jobStrategy,
        steps: normalizedSteps,
      } as Job;
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }

  return { name, on, env, jobs: normalizedJobs } as Workflow;
}
