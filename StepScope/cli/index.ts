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
      console.error("Error: Could not find a valid workflow file. Please provide one with --workflow.");
      process.exit(1);
    }

    console.log(`Starting StepScope with workflow: ${workflowPath}`);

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
        console.log(`Backend API and WebSocket listening on http://localhost:${port}`);
        startFrontendServer(4242);
      }).on('error', (e: any) => {
        if (e.code === 'EADDRINUSE') {
          console.error(`Error: Port ${port} is already in use. If you already have a backend or dashboard running, please stop it first.`);
          process.exit(1);
        } else {
          console.error(`Server error:`, e);
          process.exit(1);
        }
      });

      // Basic local logging
      eventBus.on("jobStarted", (e) => console.log(`[Job: ${e.jobId}] Started`));
      eventBus.on("stepStarted", (e) => console.log(`  [Step: ${e.stepName ?? e.stepId}] Started`));
      eventBus.on("stepLog", (e) => {
        const prefix = e.type === "stderr" ? "[ERROR]" : "[LOG]";
        console.log(`    ${prefix} ${e.text.trimEnd()}`);
      });
      eventBus.on("stepFinished", (e) => console.log(`  [Step: ${e.stepId}] Finished (Success: ${e.success})`));
      eventBus.on("jobFinished", (e) => console.log(`[Job: ${e.jobId}] Finished (Success: ${e.success})`));
      eventBus.on("dockerLifecycle", (e) => console.log(`  [Docker: ${e.jobId}] ${e.status.toUpperCase()}`));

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
      const results = await scheduler.run();
      
      console.log("Workflow Execution Finished.");
      console.log(results);

      if (options.exit) {
        process.exit(0);
      } else {
        // Keep the process alive so the WebSocket server and Dashboard API remain available.
        console.log("Server is running. Press Ctrl+C to exit.");
      }

    } catch (err: any) {
      console.error(err.message);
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
      console.log("Validation successful! The workflow file is valid.");
    } catch (err: any) {
      console.error(`Validation failed:\n${err.message}`);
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
      console.error("Error: Could not find a valid workflow file.");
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
      // To get the expanded jobs without executing:
      const expandedJobs = (scheduler as any).expandMatrixJobs();
      
      console.log(`\nExecution Plan for: ${workflow.name || workflowPath}\n`);
      for (const [jobId, job] of Object.entries(expandedJobs)) {
        console.log(`Job: ${jobId}`);
        const jobNeeds = (job as any).needs ? (Array.isArray((job as any).needs) ? (job as any).needs.join(", ") : (job as any).needs) : "none";
        console.log(`  Needs: ${jobNeeds}`);
        if ((job as any).if) {
          console.log(`  Condition: ${(job as any).if}`);
        }
        console.log(`  Steps:`);
        for (const step of (job as any).steps) {
          const stepName = step.name || step.id || "unnamed step";
          const action = step.uses ? `uses: ${step.uses}` : `run: ${step.run}`;
          console.log(`    - ${stepName} (${action})`);
        }
        console.log("");
      }

    } catch (err: any) {
      console.error(`Preview failed:\n${err.message}`);
      process.exit(1);
    }
  });

program
  .command("dashboard")
  .description("Start the StepScope dashboard server without running a pipeline")
  .action(() => {
    console.log("Starting dashboard...");
    const { server, app } = createServer();
    
    // Serve an empty graph in dashboard-only mode
    app.get("/api/graph", (req, res) => {
      res.json({ nodes: [], edges: [] });
    });

    const port = 4243;
    server.listen(port, () => {
      console.log(`API and WebSocket listening on http://localhost:${port}`);
      startFrontendServer(4242);
    }).on('error', (e: any) => {
      if (e.code === 'EADDRINUSE') {
        console.error(`Error: Port ${port} is already in use. Please stop the existing server first.`);
        process.exit(1);
      } else {
        console.error(`Server error:`, e);
        process.exit(1);
      }
    });
  });

program
  .command("doctor")
  .description("Check environment readiness")
  .action(async () => {
    console.log("StepScope Doctor - Checking environment:");
    console.log(`- Node Version: ${process.version}`);
    
    try {
      const gitVer = execSync("git --version").toString().trim();
      console.log(`- Git: ${gitVer}`);
    } catch (e) {
      console.log(`- Git: Not found`);
    }

    try {
      const dockerInfo = execSync("docker info --format '{{.ServerVersion}}'", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
      console.log(`- Docker: Installed (Daemon is running, version ${dockerInfo})`);
    } catch (e) {
      console.log(`- Docker: Not found or daemon is not running.`);
    }
    
    console.log(`- Workspace: ${process.cwd()}`);
    console.log("Everything looks ready.");
  });

program.parse(process.argv);
