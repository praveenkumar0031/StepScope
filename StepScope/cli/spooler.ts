import { jobHeader, stepStart, stepDone, stepFailed, logLine, dockerLifecycle, RunSummary } from "./output";

type SpooledEvent = 
  | { type: "stepStarted"; name: string }
  | { type: "stepLog"; text: string; stream: "stdout" | "stderr" }
  | { type: "stepFinished"; name: string; success: boolean; status?: string; exitCode?: number; durationMs: number }
  | { type: "dockerLifecycle"; status: string }
  | { type: "jobError"; error: string };

export class EventSpooler {
  private activeJobId: string | null = null;
  private pendingJobs: string[] = [];
  private jobEvents: Map<string, SpooledEvent[]> = new Map();
  private jobFinished: Set<string> = new Set();
  public runSummary: RunSummary = {
    jobs: { total: 0, passed: 0, failed: 0, skipped: 0 },
    steps: { total: 0, passed: 0, failed: 0, skipped: 0 },
    failedSteps: [],
    durationMs: 0
  };

  private flushJob(jobId: string) {
    if (this.jobEvents.has(jobId)) {
      const events = this.jobEvents.get(jobId)!;
      for (const ev of events) {
        this.printEvent(ev);
      }
      // Clear events to free memory since they're printed
      this.jobEvents.set(jobId, []); 
    }
  }

  private printEvent(ev: SpooledEvent) {
    switch (ev.type) {
      case "stepStarted":
        stepStart(ev.name);
        break;
      case "stepLog":
        logLine(ev.text, ev.stream);
        break;
      case "stepFinished":
        this.runSummary.steps.total++;
        if (ev.success && ev.status !== "skipped") this.runSummary.steps.passed++;
        else if (ev.status === "skipped") this.runSummary.steps.skipped++;
        else {
           this.runSummary.steps.failed++;
           this.runSummary.failedSteps.push({ name: ev.name, exitCode: ev.exitCode });
        }
        
        const status = ev.status ?? (ev.success ? "success" : "failed");
        if (status === "failed") {
          stepFailed(ev.name, ev.exitCode ?? 1, ev.durationMs);
        } else {
          stepDone(ev.name, status as any, ev.durationMs);
        }
        break;
      case "dockerLifecycle":
        dockerLifecycle(ev.status);
        break;
      case "jobError":
        // error(ev.error); - Using console log directly since output.ts error might not be perfectly indented for step context
        logLine(ev.error, "stderr");
        break;
    }
  }

  private bufferEvent(jobId: string, ev: SpooledEvent) {
    if (!this.jobEvents.has(jobId)) {
      this.jobEvents.set(jobId, []);
    }
    this.jobEvents.get(jobId)!.push(ev);
  }

  public onJobStarted(jobId: string) {
    if (!this.activeJobId) {
      this.activeJobId = jobId;
      jobHeader(jobId);
    } else {
      this.pendingJobs.push(jobId);
    }
  }

  public onStepStarted(jobId: string, stepName: string) {
    const ev: SpooledEvent = { type: "stepStarted", name: stepName };
    if (this.activeJobId === jobId) {
      this.printEvent(ev);
    } else {
      this.bufferEvent(jobId, ev);
    }
  }

  public onStepLog(jobId: string, text: string, stream: "stdout" | "stderr") {
    const ev: SpooledEvent = { type: "stepLog", text, stream };
    if (this.activeJobId === jobId) {
      this.printEvent(ev);
    } else {
      this.bufferEvent(jobId, ev);
    }
  }

  public onStepFinished(jobId: string, stepName: string, success: boolean, status: string | undefined, exitCode: number | undefined, durationMs: number) {
    const ev: SpooledEvent = { type: "stepFinished", name: stepName, success, status, exitCode, durationMs };
    if (this.activeJobId === jobId) {
      this.printEvent(ev);
    } else {
      this.bufferEvent(jobId, ev);
    }
  }

  public onDockerLifecycle(jobId: string, status: string) {
    const ev: SpooledEvent = { type: "dockerLifecycle", status };
    if (this.activeJobId === jobId) {
      this.printEvent(ev);
    } else {
      this.bufferEvent(jobId, ev);
    }
  }

  public onJobFinished(jobId: string, success: boolean, status: string | undefined, errorMsg?: string) {
    this.runSummary.jobs.total++;
    if (success && status !== "skipped") this.runSummary.jobs.passed++;
    else if (status === "skipped") this.runSummary.jobs.skipped++;
    else this.runSummary.jobs.failed++;

    if (errorMsg) {
      const ev: SpooledEvent = { type: "jobError", error: errorMsg };
      if (this.activeJobId === jobId) {
        this.printEvent(ev);
      } else {
        this.bufferEvent(jobId, ev);
      }
    }

    this.jobFinished.add(jobId);
    if (this.activeJobId === jobId) {
      console.log(""); // Empty line after job
      this.activeJobId = null;
      this.advanceQueue();
    }
  }

  private advanceQueue() {
    // Find the first pending job
    while (this.pendingJobs.length > 0) {
      const nextJob = this.pendingJobs.shift()!;
      this.activeJobId = nextJob;
      jobHeader(nextJob);
      this.flushJob(nextJob);
      
      if (this.jobFinished.has(nextJob)) {
        console.log(""); // Empty line after job
        this.activeJobId = null;
        // Continue to the next pending job in the loop
      } else {
        // Job is still running, it remains active
        break;
      }
    }
  }
}
