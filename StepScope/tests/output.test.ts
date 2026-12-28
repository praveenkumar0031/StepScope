import { jobHeader, stepStart, stepDone, stepFailed, logLine, titleBlock, summary, keyValue, error, getStatusSymbol } from "../cli/output";

describe("CLI Output formatting", () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test("getStatusSymbol returns correct symbols", () => {
    expect(getStatusSymbol("success")).toBe("✓");
    expect(getStatusSymbol("failed")).toBe("✗");
    expect(getStatusSymbol("skipped")).toBe("⚠");
    expect(getStatusSymbol("running")).toBe("◇");
  });

  test("logLine prefixes stdout and stderr", () => {
    logLine("hello\nworld", "stdout");
    expect(logSpy).toHaveBeenCalledWith("    | hello");
    expect(logSpy).toHaveBeenCalledWith("    | world");

    logSpy.mockClear();
    logLine("error\nmsg", "stderr");
    expect(logSpy).toHaveBeenCalledWith("    ! error");
    expect(logSpy).toHaveBeenCalledWith("    ! msg");
  });

  test("keyValue aligns properly", () => {
    keyValue([
      ["Short", "value1", "success"],
      ["MuchLongerLabel", "value2", "failed"]
    ]);
    expect(logSpy).toHaveBeenCalledWith("  ✓ Short             value1");
    expect(logSpy).toHaveBeenCalledWith("  ✗ MuchLongerLabel   value2");
  });

  test("stepStart and stepDone format correctly", () => {
    stepStart("install");
    expect(logSpy).toHaveBeenCalledWith("  ◇ install");

    logSpy.mockClear();
    stepDone("test", "success", 1200);
    // Prefix length: "  ✓ test".length = 8
    // Duration length: "1.2s".length = 4
    // 44 - 8 - 4 = 32 spaces
    expect(logSpy).toHaveBeenCalledWith(`  ✓ test${" ".repeat(32)}1.2s`);
  });
  
  test("stepFailed formats correctly", () => {
    stepFailed("test", 1, 1200);
    // Prefix: "  ✗ test" (8 chars)
    // Right part: "exit 1    1.2s" (14 chars)
    // 44 - 8 - 14 = 22 spaces
    expect(logSpy).toHaveBeenCalledWith(`  ✗ test${" ".repeat(22)}exit 1    1.2s`);
  });

  test("summary prints correct totals", () => {
    summary({
      jobs: { total: 2, passed: 1, failed: 1, skipped: 0 },
      steps: { total: 4, passed: 3, failed: 1, skipped: 0 },
      failedSteps: [{ name: "build/test", exitCode: 1 }],
      durationMs: 5000
    });
    
    const logs = logSpy.mock.calls.map(c => c[0]);
    expect(logs.some(l => l.includes("✓ Jobs completed     1 / 2"))).toBe(true);
    expect(logs.some(l => l.includes("Duration             5.0s"))).toBe(true);
  });
});
