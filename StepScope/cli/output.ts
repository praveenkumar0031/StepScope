export function header(text: string): void {
  console.log(`\n=== ${text} ===`);
}

export function statusTag(status: string): string {
  const s = status.toLowerCase();
  if (s === "success" || s === "ok" || s === "true") return "[ OK ]";
  if (s === "failed" || s === "fail" || s === "false") return "[FAIL]";
  if (s === "skipped" || s === "skip") return "[SKIP]";
  if (s === "running") return "[ .. ]";
  
  // Truncate to 4 chars and pad to 6 total chars (e.g. `[XXXX]`)
  const inner = s.substring(0, 4).toUpperCase().padStart(4, " ");
  return `[${inner}]`;
}

export function job(name: string, status?: string, reason?: string): void {
  // If a status is provided (e.g. for preview or validation, or skipping a job),
  // we can use the prefix format. But generally jobs are printed as section headers.
  if (status) {
    let line = `${statusTag(status)} ${name}`;
    if (reason) line += ` (${reason})`;
    console.log(line);
  } else {
    let line = name;
    if (reason) line += ` (${reason})`;
    console.log(line);
  }
}

export function step(name: string, status?: string, reason?: string, durationMs?: number): void {
  // Truncate step name if ridiculously long to prevent wrapping issues, though prefix style 
  // doesn't force column alignment, it's still good practice.
  const MAX_NAME_LEN = 60;
  const displayName = name.length > MAX_NAME_LEN ? name.substring(0, MAX_NAME_LEN - 3) + "..." : name;

  if (status) {
    let tag = statusTag(status);
    let line = `    ${tag}`;
    if (durationMs !== undefined) {
      line += ` ${(durationMs / 1000).toFixed(1)}s`;
    }
    if (reason) {
      line += ` (${reason})`;
    }
    console.log(line);
  } else {
    let line = `  ${displayName}`;
    if (reason) line += ` (${reason})`;
    console.log(line);
  }
}

export function logLine(text: string, stream: "stdout" | "stderr" = "stdout"): void {
  const prefix = stream === "stderr" ? "    ! " : "    | ";
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    // Avoid printing an empty line for a trailing newline
    if (i === lines.length - 1 && lines[i] === "") continue;
    console.log(`${prefix}${lines[i]}`);
  }
}

export function dockerLifecycle(status: string): void {
  const map: Record<string, string> = {
    image_pulling: "Pulling image...",
    image_pulling_progress: "Pulling image layers...",
    image_ready: "Image ready",
    container_created: "Container created",
    workspace_mounted: "Workspace mounted",
    container_started: "Container started",
    command_execution: "Executing command...",
    container_stopped: "Container stopped",
    cleanup_completed: "Cleanup completed",
  };
  const text = map[status] || status.replace(/_/g, ' ');
  console.log(`    * ${text}`);
}

export interface RunSummary {
  jobs: { total: number; passed: number; failed: number; skipped: number };
  steps: { total: number; passed: number; failed: number; skipped: number };
  failedSteps: { name: string; exitCode?: number }[];
  durationMs: number;
}

export function summary(res: RunSummary): void {
  console.log(`\n--- Summary ---`);
  console.log(`Jobs:   ${res.jobs.total} total, ${res.jobs.passed} passed, ${res.jobs.failed} failed, ${res.jobs.skipped} skipped`);
  console.log(`Steps:  ${res.steps.total} total, ${res.steps.passed} passed, ${res.steps.failed} failed, ${res.steps.skipped} skipped`);
  if (res.failedSteps.length > 0) {
    const failedList = res.failedSteps.map(s => `${s.name} (exit code ${s.exitCode ?? 1})`).join(", ");
    console.log(`Failed: ${failedList}`);
  }
  console.log(`Duration: ${(res.durationMs / 1000).toFixed(1)}s\n`);
}

export function keyValue(pairs: [string, string][]): void {
  if (pairs.length === 0) return;
  const maxLen = Math.max(...pairs.map(p => p[0].length));
  for (const [key, val] of pairs) {
    const pad = " ".repeat(maxLen - key.length);
    const valLines = val.split("\n");
    console.log(`- ${key}:${pad} ${valLines[0] || ""}`);
    for (let i = 1; i < valLines.length; i++) {
      console.log(`  ${" ".repeat(maxLen)}  ${valLines[i]}`);
    }
  }
}

export function error(text: string): void {
  const lines = text.split("\n");
  console.log(`ERROR: ${lines[0] || ""}`);
  for (let i = 1; i < lines.length; i++) {
    console.log(`       ${lines[i]}`);
  }
}
