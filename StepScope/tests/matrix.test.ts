import { expandMatrixJobs } from "../core/scheduler/matrix";
import { Workflow } from "../core/parser/workflow";

describe("expandMatrixJobs", () => {
  it("should expand a simple matrix", () => {
    const workflow: Workflow = {
      on: "push",
      jobs: {
        build: {
          strategy: {
            matrix: {
              node: [14, 16],
              os: ["ubuntu-latest", "windows-latest"]
            }
          },
          steps: [{ run: "echo hello" }]
        }
      }
    };

    const expanded = expandMatrixJobs(workflow);
    
    expect(Object.keys(expanded.jobs)).toHaveLength(4);
    
    const jobNames = Object.keys(expanded.jobs);
    expect(jobNames).toContain("build (14, ubuntu-latest)");
    expect(jobNames).toContain("build (14, windows-latest)");
    expect(jobNames).toContain("build (16, ubuntu-latest)");
    expect(jobNames).toContain("build (16, windows-latest)");

    // Verify matrix context is injected
    const job = expanded.jobs["build (14, ubuntu-latest)"];
    expect(job.env!["__MATRIX_CONTEXT"]).toBe(JSON.stringify({ node: 14, os: "ubuntu-latest" }));
  });

  it("should rewrite needs correctly", () => {
    const workflow: Workflow = {
      on: "push",
      jobs: {
        setup: {
          steps: [{ run: "echo setup" }]
        },
        build: {
          needs: "setup",
          strategy: {
            matrix: {
              node: [14, 16]
            }
          },
          steps: [{ run: "echo hello" }]
        },
        deploy: {
          needs: "build",
          steps: [{ run: "echo deploy" }]
        }
      }
    };

    const expanded = expandMatrixJobs(workflow);
    
    expect(Object.keys(expanded.jobs)).toHaveLength(4);
    
    // Deploy should now depend on both matrix builds
    const deployJob = expanded.jobs["deploy"];
    expect(deployJob.needs).toEqual(["build (14)", "build (16)"]);
  });
});
