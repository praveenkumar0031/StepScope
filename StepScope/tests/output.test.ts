import { header, statusTag, job, step, logLine, dockerLifecycle, summary, keyValue, error } from "../cli/output";

describe("CLI Output formatting", () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test("statusTag pads and formats correctly", () => {
    expect(statusTag("success")).toBe("[ OK ]");
    expect(statusTag("failed")).toBe("[FAIL]");
    expect(statusTag("skipped")).toBe("[SKIP]");
    expect(statusTag("running")).toBe("[ .. ]");
    
    // Custom statuses
    expect(statusTag("foobar")).toBe("[FOOB]");
    expect(statusTag("xyz")).toBe("[ XYZ]");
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
      ["Short", "value1"],
      ["MuchLongerLabel", "value2"]
    ]);
    expect(logSpy).toHaveBeenCalledWith("- Short:           value1");
    expect(logSpy).toHaveBeenCalledWith("- MuchLongerLabel: value2");
  });

  test("error formats multi-line correctly", () => {
    error("Line 1\nLine 2");
    expect(logSpy).toHaveBeenCalledWith("ERROR: Line 1");
    expect(logSpy).toHaveBeenCalledWith("       Line 2");
  });

  test("step formats correctly", () => {
    step("install");
    expect(logSpy).toHaveBeenCalledWith("  install");

    logSpy.mockClear();
    step("test", "failed", "dependency failed", 1200);
    expect(logSpy).toHaveBeenCalledWith("    [FAIL] 1.2s (dependency failed)");
  });

  test("summary prints correct totals", () => {
    summary({
      jobs: { total: 2, passed: 1, failed: 1, skipped: 0 },
      steps: { total: 4, passed: 3, failed: 1, skipped: 0 },
      failedSteps: [{ name: "build/test", exitCode: 1 }],
      durationMs: 5000
    });
    
    const logs = logSpy.mock.calls.map(c => c[0]);
    expect(logs.some(l => l.includes("Jobs:   2 total, 1 passed, 1 failed, 0 skipped"))).toBe(true);
    expect(logs.some(l => l.includes("Failed: build/test (exit code 1)"))).toBe(true);
    expect(logs.some(l => l.includes("Duration: 5.0s"))).toBe(true);
  });
});
