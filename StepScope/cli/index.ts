#!/usr/bin/env node

import { Command } from "commander";
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { parseWorkflow } from "../core/parser";
import { Scheduler } from "../core/scheduler";
import { LocalRunner } from "../core/runners/runner";
import { DockerRunner } from "../core/runners/dockerRunner";
import { buildJobGraph, serializeGraph } from "../core/graph";
import { createServer, startFrontendServer } from "../api/server";
import { eventBus } from "../core/events/eventBus";
import { header, job, step, logLine, dockerLifecycle, summary, keyValue, error, RunSummary, statusTag } from "./output";

const program = new Command();

program
  .name("stepscope")
  .description("Local-first CI/CD pipeline simulator")
  .version("0.1.0");

function checkDockerAvailability(): boolean {
  try {
    execSync("docker info", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

program
  .command("run")
  .description("Run a workflow locally")
  .option("-w, --workflow <file>", "Path to the workflow YAML file")
  .option("-r, --runner <type>", "Runner to use (local or docker)", "local")
  .option("--exit", "Exit process immediately after pipeline finishes")
  .action(async (options) => {
    let workflowPath = options.workflow;
    if (!workflowPath) {
      // Default to scanning .github/workflows/
      const defaultDir = path.join(process.cwd(), ".github", "workflows");
      if (fs.existsSync(defaultDir)) {
        const files = fs.readdirSync(defaultDir).filter(f => f.endsWith(".yml") || f.endsWith(".yaml"));
        if (files.length > 0) {
          workflowPath = path.join(defaultDir, files[0]);
        }
      }
    }

    if (!workflowPath || !fs.existsSync(workflowPath)) {
      error("Could not find a valid workflow file. Please provide one with --workflow.");
      process.exit(1);
    }

    try {
      const workflow = parseWorkflow(workflowPath);
      const graph = buildJobGraph(workflow);
      
      // Start API server in the background for dashboard to connect to
      const { server, app } = createServer();
      
      // We expose a special endpoint to fetch initial graph data
      app.get("/api/graph", (req, res) => {
        res.json(serializeGraph(graph));
      });

      const port = 4243;
      server.listen(port, () => {
        header(`StepScope :: ${path.basename(workflowPath)}`);
        keyValue([["Dashboard", `http://localhost:${port}`]]);
        console.log("");
        startFrontendServer(4242);
      }).on('error', (e: any) => {
        if (e.code === 'EADDRINUSE') {
          error(`Port ${port} is already in use. If you already have a backend or dashboard running, please stop it first.`);
          process.exit(1);
        } else {
          error(`Server error: ${e.message}`);
          process.exit(1);
        }
      });

      // Local logging
      let runSummary: RunSummary = {
        jobs: { total: 0, passed: 0, failed: 0, skipped: 0 },
        steps: { total: 0, passed: 0, failed: 0, skipped: 0 },
        failedSteps: [],
        durationMs: 0
      };
      const runStartTime = Date.now();

      eventBus.on("jobStarted", (e) => job(e.jobId));
      eventBus.on("stepStarted", (e) => step(e.stepName ?? e.stepId));
      eventBus.on("stepLog", (e) => logLine(e.text, e.type));
      eventBus.on("stepFinished", (e) => {
        runSummary.steps.total++;
        if (e.success && e.status !== "skipped") runSummary.steps.passed++;
        else if (e.status === "skipped") runSummary.steps.skipped++;
        else {
           runSummary.steps.failed++;
           runSummary.failedSteps.push({ name: `${e.jobId}/${e.stepId}`, exitCode: e.exitCode });
        }
        const reason = e.status === "skipped" ? "skipped" : undefined;
        step(e.stepId, e.status ?? (e.success ? "success" : "failed"), reason, e.durationMs);
      });
      eventBus.on("jobFinished", (e) => {
        runSummary.jobs.total++;
        if (e.success && e.status !== "skipped") runSummary.jobs.passed++;
        else if (e.status === "skipped") runSummary.jobs.skipped++;
        else runSummary.jobs.failed++;
        
        if (e.error) {
          error(e.error);
        }
      });
      eventBus.on("dockerLifecycle", (e) => dockerLifecycle(e.status));

      let runner;
      if (options.runner === "docker") {
        if (checkDockerAvailability()) {
          runner = new DockerRunner();
        } else {
          console.warn("\n[WARNING] Docker daemon is not available. Falling back to LocalRunner.\n");
          runner = new LocalRunner();
        }
      } else {
        runner = new LocalRunner();
      }

      // Load secrets
      const secrets: Record<string, string> = {};
      const secretsPath = path.join(process.cwd(), ".secrets");
      if (fs.existsSync(secretsPath)) {
        const lines = fs.readFileSync(secretsPath, "utf8").split(/\r?\n/);
        for (const line of lines) {
          const match = line.match(/^([^=]+)=(.*)$/);
          if (match) {
            secrets[match[1]] = match[2];
            eventBus.registerSecret(match[2]);
          }
        }
      }

      const scheduler = new Scheduler(workflow, runner, secrets);
      await scheduler.run();
      
      runSummary.durationMs = Date.now() - runStartTime;
      summary(runSummary);

      if (options.exit) {
        process.exit(runSummary.jobs.failed > 0 ? 1 : 0);
      } else {
        console.log("Server is running. Press Ctrl+C to exit.");
      }

    } catch (err: any) {
      error(err.message);
      process.exit(1);
    }
  });

program
  .command("validate")
  .description("Validate a workflow file")
  .argument("<file>", "Path to the workflow YAML file")
  .action((file) => {
    try {
      const workflow = parseWorkflow(file);
      buildJobGraph(workflow);
      header("Validation");
      console.log(`${statusTag("success")} The workflow file is valid.`);
    } catch (err: any) {
      header("Validation");
      error(err.message);
      process.exit(1);
    }
  });

program
  .command("preview")
  .description("Preview the workflow execution plan after matrix expansion")
  .option("-w, --workflow <file>", "Path to the workflow YAML file")
  .action(async (options) => {
    let workflowPath = options.workflow;
    if (!workflowPath) {
      const defaultDir = path.join(process.cwd(), ".github", "workflows");
      if (fs.existsSync(defaultDir)) {
        const files = fs.readdirSync(defaultDir).filter(f => f.endsWith(".yml") || f.endsWith(".yaml"));
        if (files.length > 0) {
          workflowPath = path.join(defaultDir, files[0]);
        }
      }
    }

    if (!workflowPath || !fs.existsSync(workflowPath)) {
      error("Could not find a valid workflow file.");
      process.exit(1);
    }

    try {
      const workflow = parseWorkflow(workflowPath);
      
      // Load secrets for evaluation context
      const secrets: Record<string, string> = {};
      const secretsPath = path.join(process.cwd(), ".secrets");
      if (fs.existsSync(secretsPath)) {
        const lines = fs.readFileSync(secretsPath, "utf8").split(/\r?\n/);
        for (const line of lines) {
          const match = line.match(/^([^=]+)=(.*)$/);
          if (match) {
            secrets[match[1]] = match[2];
          }
        }
      }
      
      const scheduler = new Scheduler(workflow, new LocalRunner(), secrets);
      
      // Call a private/protected method or do what scheduler.run() does initially
      const expandedJobs = (scheduler as any).workflow.jobs;
      
      header(`Execution Plan for: ${workflow.name || path.basename(workflowPath)}`);
      for (const [jobId, j] of Object.entries(expandedJobs)) {
        job(jobId);
        const jobNeeds = (j as any).needs ? (Array.isArray((j as any).needs) ? (j as any).needs.join(", ") : (j as any).needs) : "none";
        const pairs: [string, string][] = [["Needs", jobNeeds]];
        if ((j as any).if) {
          pairs.push(["Condition", (j as any).if]);
        }
        keyValue(pairs);
        console.log(`  Steps:`);
        for (const s of (j as any).steps) {
          const stepName = s.name || s.id || "unnamed step";
          const action = s.uses ? `uses: ${s.uses}` : `run: ${s.run}`;
          step(`${stepName} (${action})`);
        }
        console.log("");
      }

    } catch (err: any) {
      error(err.message);
      process.exit(1);
    }
  });

program
  .command("dashboard")
  .description("Start the StepScope dashboard server without running a pipeline")
  .action(() => {
    header("StepScope Dashboard");
    const { server, app } = createServer();
    
    // Serve an empty graph in dashboard-only mode
    app.get("/api/graph", (req, res) => {
      res.json({ nodes: [], edges: [] });
    });

    const port = 4243;
    server.listen(port, () => {
      keyValue([["API/WebSocket", `http://localhost:${port}`]]);
      startFrontendServer(4242);
    }).on('error', (e: any) => {
      if (e.code === 'EADDRINUSE') {
        error(`Port ${port} is already in use. Please stop the existing server first.`);
        process.exit(1);
      } else {
        error(`Server error: ${e.message}`);
        process.exit(1);
      }
    });
  });

program
  .command("doctor")
  .description("Check environment readiness")
  .action(async () => {
    header("StepScope Doctor - Checking environment");
    const pairs: [string, string][] = [
      ["Node Version", process.version],
      ["Workspace", process.cwd()]
    ];
    
    try {
      const gitVer = execSync("git --version").toString().trim();
      pairs.push(["Git", gitVer]);
    } catch (e) {
      pairs.push(["Git", "Not found"]);
    }

    try {
      const dockerInfo = execSync("docker info --format '{{.ServerVersion}}'", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
      pairs.push(["Docker", `Installed (Daemon is running, version ${dockerInfo})`]);
    } catch (e) {
      pairs.push(["Docker", "Not found or daemon is not running."]);
    }
    
    keyValue(pairs);
    console.log("\nEverything looks ready.");
  });

program.parse(process.argv);
