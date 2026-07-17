import { Workflow, Job } from "../parser/workflow";

/**
 * Expands any jobs with a strategy.matrix into multiple independent jobs.
 * Also rewrites the `needs` of dependent jobs to point to all expanded instances.
 */
export function expandMatrixJobs(workflow: Workflow): Workflow {
  const newJobs: Record<string, Job> = {};
  
  // Keep track of how original job IDs map to their expanded IDs
  const expandedMap: Record<string, string[]> = {};

  for (const [jobId, job] of Object.entries(workflow.jobs)) {
    if (!job.strategy || !job.strategy.matrix) {
      newJobs[jobId] = JSON.parse(JSON.stringify(job)); // deep clone
      expandedMap[jobId] = [jobId];
      continue;
    }

    // Generate combinations
    const matrix = job.strategy.matrix;
    const keys = Object.keys(matrix);
    
    // Simple cartesian product
    let combinations: Record<string, any>[] = [{}];
    for (const key of keys) {
      const values = matrix[key];
      if (!Array.isArray(values) || values.length === 0) continue;
      
      const nextCombinations: Record<string, any>[] = [];
      for (const combo of combinations) {
        for (const value of values) {
          nextCombinations.push({ ...combo, [key]: value });
        }
      }
      combinations = nextCombinations;
    }

    // Include / Exclude logic could be applied here (skipped for simplicity in this phase, or we can just do basic exclude)
    if (job.strategy.exclude) {
      combinations = combinations.filter(combo => {
        return !job.strategy!.exclude!.some(ex => {
          return Object.entries(ex).every(([k, v]) => combo[k] === v);
        });
      });
    }

    expandedMap[jobId] = [];

    for (const combo of combinations) {
      // Create a unique name/id for the expanded job
      const comboValues = Object.values(combo).join(", ");
      const expandedId = `${jobId} (${comboValues})`;
      
      // We store the matrix context in the job environment directly as a JSON string, 
      // or we can attach it to a new `matrixCtx` field. We'll use a hidden env var for now.
      // Wait, let's just add `matrixCtx` to the Job type. But it's not in the type definition.
      // We can inject it into `job.env` as stringified JSON and parse it during execution.
      
      const expandedJob: Job = JSON.parse(JSON.stringify(job)); // clone
      expandedJob.name = expandedJob.name ? `${expandedJob.name} (${comboValues})` : expandedId;
      expandedJob.env = expandedJob.env || {};
      expandedJob.env["__MATRIX_CONTEXT"] = JSON.stringify(combo);
      
      newJobs[expandedId] = expandedJob;
      expandedMap[jobId].push(expandedId);
    }
  }

  // Rewrite `needs` for all jobs to point to the expanded IDs
  for (const job of Object.values(newJobs)) {
    if (!job.needs) continue;
    
    const originalNeeds = Array.isArray(job.needs) ? job.needs : [job.needs];
    const newNeeds: string[] = [];
    
    for (const need of originalNeeds) {
      if (expandedMap[need]) {
        newNeeds.push(...expandedMap[need]);
      } else {
        newNeeds.push(need);
      }
    }
    
    job.needs = newNeeds;
  }

  return { ...workflow, jobs: newJobs };
}
