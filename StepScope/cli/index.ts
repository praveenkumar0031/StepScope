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
import { createServer, startFrontendServer, LOCAL_HOST } from "../api/server";
import { eventBus } from "../core/events/eventBus";
import { titleBlock, jobHeader, stepStart, stepDone, logLine, dockerLifecycle, summary, keyValue, error, RunSummary, getStatusSymbol } from "./output";
import { EventSpooler } from "./spooler";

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
      const apiPort = 4243;
      const frontendPort = 4242;
      const { server, app, token } = createServer({ apiPort, frontendPort });
      
      // We expose a special endpoint to fetch initial graph data
      app.get("/api/graph", (req, res) => {
        res.json(serializeGraph(graph));
      });

      server.listen(apiPort, LOCAL_HOST, () => {
        titleBlock([
          `StepScope — ${path.basename(workflowPath)}`,
          `Dashboard   http://${LOCAL_HOST}:${frontendPort}/#token=${token}`
        ]);
        startFrontendServer(frontendPort);
      }).on('error', (e: any) => {
        if (e.code === 'EADDRINUSE') {
          error(`Port ${apiPort} is already in use. If you already have a backend or dashboard running, please stop it first.`);
          process.exit(1);
        } else {
          error(`Server error: ${e.message}`);
          process.exit(1);
        }
      });

      // Local logging via Spooler
      const spooler = new EventSpooler();
      const runStartTime = Date.now();

      eventBus.on("jobStarted", (e) => spooler.onJobStarted(e.jobId));
      eventBus.on("stepStarted", (e) => spooler.onStepStarted(e.jobId, e.stepName ?? e.stepId));
      eventBus.on("stepLog", (e) => spooler.onStepLog(e.jobId, e.text, e.type));
      eventBus.on("stepFinished", (e) => spooler.onStepFinished(e.jobId, e.stepName ?? e.stepId, e.success, e.status, e.exitCode, e.durationMs));
      eventBus.on("jobFinished", (e) => spooler.onJobFinished(e.jobId, e.success, e.status, e.error));
      eventBus.on("dockerLifecycle", (e) => spooler.onDockerLifecycle(e.jobId, e.status));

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
      
      spooler.runSummary.durationMs = Date.now() - runStartTime;
      summary(spooler.runSummary);

      if (options.exit) {
        process.exit(spooler.runSummary.jobs.failed > 0 ? 1 : 0);
      } else {
        console.log("Server running — press Ctrl+C to exit");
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
      titleBlock([`StepScope — Validation`]);
      console.log(`  ${getStatusSymbol("success")} The workflow file is valid.`);
    } catch (err: any) {
      titleBlock([`StepScope — Validation`]);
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
      
      titleBlock([`Execution Plan for: ${workflow.name || path.basename(workflowPath)}`]);
      for (const [jobId, j] of Object.entries(expandedJobs)) {
        jobHeader(jobId);
        const jobNeeds = (j as any).needs ? (Array.isArray((j as any).needs) ? (j as any).needs.join(", ") : (j as any).needs) : "none";
        const pairs: [string, string, string?][] = [["Needs", jobNeeds]];
        if ((j as any).if) {
          pairs.push(["Condition", (j as any).if]);
        }
        keyValue(pairs);
        console.log(`  Steps:`);
        for (const s of (j as any).steps) {
          const stepName = s.name || s.id || "unnamed step";
          const action = s.uses ? `uses: ${s.uses}` : `run: ${s.run}`;
          console.log(`  - ${stepName} (${action})`);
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
    titleBlock([`StepScope Dashboard`]);
    const apiPort = 4243;
    const frontendPort = 4242;
    const { server, app, token } = createServer({ apiPort, frontendPort });
    
    // Serve an empty graph in dashboard-only mode
    app.get("/api/graph", (req, res) => {
      res.json({ nodes: [], edges: [] });
    });

    server.listen(apiPort, LOCAL_HOST, () => {
      keyValue([
        ["API/WebSocket", `http://${LOCAL_HOST}:${apiPort}`],
        ["Dashboard", `http://${LOCAL_HOST}:${frontendPort}/#token=${token}`]
      ]);
      startFrontendServer(frontendPort);
    }).on('error', (e: any) => {
      if (e.code === 'EADDRINUSE') {
        error(`Port ${apiPort} is already in use. Please stop the existing server first.`);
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
    titleBlock(["StepScope — environment check"]);
    const pairs: [string, string, string?][] = [
      ["Node version", process.version, "success"],
    ];
    
    try {
      const gitVer = execSync("git --version").toString().trim();
      const shortGit = gitVer.replace("git version ", "");
      pairs.push(["Git", shortGit, "success"]);
    } catch (e) {
      pairs.push(["Git", "Not found", "failed"]);
    }

    try {
      const dockerInfo = execSync("docker info --format '{{.ServerVersion}}'", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
      pairs.push(["Docker", `running (v${dockerInfo})`, "success"]);
    } catch (e) {
      pairs.push(["Docker", "offline or not installed", "failed"]);
    }
    
    pairs.push(["Workspace", process.cwd(), "success"]);
    
    keyValue(pairs);
    
    const hasFailures = pairs.some(p => p[2] === "failed");
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    if (hasFailures) {
      console.log("  Please install missing dependencies before running workflows.");
    } else {
      console.log("  Everything looks ready.");
    }
  });

program.parse(process.argv);
