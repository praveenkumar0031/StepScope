export function ruleLine(width: number = 44): void {
  console.log("━".repeat(width));
}

export function titleBlock(lines: string[]): void {
  ruleLine();
  for (const line of lines) {
    console.log(`  ${line}`);
  }
  ruleLine();
  console.log("");
}

export function jobHeader(name: string): void {
  console.log(name);
}

const SYMBOLS = {
  inProgress: "◇",
  success: "✓",
  failed: "✗",
  skipped: "⚠"
};

export function getStatusSymbol(status: string): string {
  if (status === "success" || status === "ok" || status === "true") return SYMBOLS.success;
  if (status === "failed" || status === "fail" || status === "false") return SYMBOLS.failed;
  if (status === "skipped" || status === "skip") return SYMBOLS.skipped;
  if (status === "running" || status === "in_progress") return SYMBOLS.inProgress;
  return SYMBOLS.inProgress; // fallback
}

export function stepStart(name: string): void {
  console.log(`  ${SYMBOLS.inProgress} ${name}`);
}

export function stepDone(name: string, status: "success" | "failed" | "skipped", durationMs: number): void {
  const symbol = getStatusSymbol(status);
  const dur = `${(durationMs / 1000).toFixed(1)}s`;
  const prefix = `  ${symbol} ${name}`;
  const targetCol = 44;
  const paddingLength = Math.max(1, targetCol - prefix.length - dur.length);
  console.log(`${prefix}${" ".repeat(paddingLength)}${dur}`);
}

export function stepFailed(name: string, exitCode: number, durationMs: number): void {
  const dur = `${(durationMs / 1000).toFixed(1)}s`;
  const exitText = `exit ${exitCode}`;
  const prefix = `  ${SYMBOLS.failed} ${name}`;
  const targetCol = 44;
  const rightPart = `${exitText}    ${dur}`;
  const paddingLength = Math.max(1, targetCol - prefix.length - rightPart.length);
  console.log(`${prefix}${" ".repeat(paddingLength)}${rightPart}`);
}

export function logLine(text: string, stream: "stdout" | "stderr" = "stdout"): void {
  const prefix = stream === "stderr" ? "    ! " : "    | ";
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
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
  logLine(text, "stdout");
}

export interface RunSummary {
  jobs: { total: number; passed: number; failed: number; skipped: number };
  steps: { total: number; passed: number; failed: number; skipped: number };
  failedSteps: { name: string; exitCode?: number }[];
  durationMs: number;
}

export function summary(res: RunSummary): void {
  const dur = `${(res.durationMs / 1000).toFixed(1)}s`;
  const lines = [
    "SUMMARY",
    `${SYMBOLS.success} Jobs completed     ${res.jobs.passed} / ${res.jobs.total}`,
    `${SYMBOLS.success} Steps completed    ${res.steps.passed} / ${res.steps.total}`,
    `${SYMBOLS.skipped} Skipped            ${res.steps.skipped}`,
    `${SYMBOLS.failed} Failed             ${res.steps.failed}`,
    `  Duration             ${dur}`
  ];
  titleBlock(lines);
}

export function keyValue(pairs: [string, string, string?][]): void {
  if (pairs.length === 0) return;
  const maxLabelLen = Math.max(...pairs.map(p => p[0].length));
  
  for (const [label, value, status] of pairs) {
    const symbol = status ? `${getStatusSymbol(status)} ` : "  ";
    const paddedLabel = label.padEnd(maxLabelLen, " ");
    
    const valueLines = value.split("\n");
    for (let i = 0; i < valueLines.length; i++) {
      if (i === 0) {
        console.log(`  ${symbol}${paddedLabel}   ${valueLines[i]}`);
      } else {
        const indent = "  " + "  " + " ".repeat(maxLabelLen) + "   ";
        console.log(`${indent}${valueLines[i]}`);
      }
    }
  }
}

export function error(message: string): void {
  console.log(`\n  ${SYMBOLS.failed} Error\n`);
  logLine(message, "stderr");
  console.log("");
}
