// core/parser/workflow.ts

/**
 * Type definitions representing a subset of GitHub Actions workflow schema.
 */
export interface Workflow {
  name?: string;
  on: Trigger;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

export type Trigger =
  | string
  | string[]
  | Record<string, unknown>;

export interface Job {
  name?: string;
  needs?: string | string[];
  env?: Record<string, string>;
  runsOn?: string | string[]; // maps to "runs-on" in raw yaml
  if?: string | boolean;
  continueOnError?: boolean; // maps to "continue-on-error"
  timeoutMinutes?: number; // maps to "timeout-minutes"
  outputs?: Record<string, string>;
  strategy?: {
    matrix?: Record<string, any[]>;
    "fail-fast"?: boolean;
    "max-parallel"?: number;
    include?: Record<string, any>[];
    exclude?: Record<string, any>[];
  };
  steps: Step[];
}

export interface Step {
  name?: string;
  id?: string;
  run?: string;
  uses?: string;
  with?: Record<string, any>;
  env?: Record<string, string>;
  if?: string | boolean;
  continueOnError?: boolean; // maps to "continue-on-error"
  timeoutMinutes?: number; // maps to "timeout-minutes"
}
