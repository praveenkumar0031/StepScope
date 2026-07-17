import { EventBus } from "../core/events/eventBus";

// Use fake timers so we can control the 200ms bounded-flush timeout
jest.useFakeTimers();

describe("EventBus — secret masking and line buffering", () => {
  let bus: EventBus;
  let emitted: { text: string; stepId: string }[];

  beforeEach(() => {
    bus = new EventBus();
    emitted = [];
    bus.on("stepLog", (payload) => {
      emitted.push({ text: payload.text, stepId: payload.stepId });
    });
    bus.on("stepFinished", () => {});
  });

  afterEach(() => {
    jest.clearAllTimers();
  });

  // ── Basic masking (single chunk) ──────────────────────────────────────────

  it("masks a secret that appears entirely within one chunk", () => {
    bus.registerSecret("TOPSECRET");
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "output: TOPSECRET done\n" });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).not.toContain("TOPSECRET");
    expect(emitted[0].text).toContain("***");
  });

  it("does not alter text when no secrets are registered", () => {
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "plain output\n" });
    expect(emitted[0].text).toBe("plain output\n");
  });

  // ── Cross-chunk secret masking (the core bug fix) ─────────────────────────

  it("masks a secret split across two consecutive chunks", () => {
    bus.registerSecret("TOPSECRET");

    // Chunk 1: ends mid-secret, no newline — stays buffered
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "before TOP" });
    // Nothing should be emitted yet (no complete line)
    expect(emitted).toHaveLength(0);

    // Chunk 2: completes the secret + newline — should emit masked
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "SECRET after\n" });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).not.toContain("TOPSECRET");
    expect(emitted[0].text).not.toContain("TOP");     // masked as part of joined line
    expect(emitted[0].text).toContain("***");
  });

  it("masks a secret split at the exact chunk boundary", () => {
    bus.registerSecret("AB");

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "xA" });
    expect(emitted).toHaveLength(0); // still buffered

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "By\n" });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).not.toContain("AB");
    expect(emitted[0].text).toContain("***");
  });

  it("does NOT hold back complete lines — emits them immediately", () => {
    bus.registerSecret("SECRET");

    // Two complete lines in one chunk
    bus.emitStepLog({
      jobId: "j1",
      stepId: "s1",
      type: "stdout",
      text: "line one\nline two\n",
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).toBe("line one\nline two\n");
  });

  // ── Bounded flush: size threshold ─────────────────────────────────────────

  it("force-flushes when the buffer exceeds 4096 bytes without a newline", () => {
    bus.registerSecret("HIDDEN");
    const bigChunk = "x".repeat(4097); // exceeds MAX_LINE_BUFFER_BYTES

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: bigChunk });
    // Should have flushed immediately even without a newline
    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).toBe(bigChunk); // no secret in there, so unchanged
  });

  // ── Bounded flush: timeout ─────────────────────────────────────────────────

  it("force-flushes after 200ms if no newline arrives", () => {
    bus.registerSecret("SECRET");

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "no newline here" });
    expect(emitted).toHaveLength(0); // still buffered

    // Advance fake clock past the 200ms threshold
    jest.advanceTimersByTime(201);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).toBe("no newline here");
  });

  // ── emitStepFinished flushes remaining buffer ─────────────────────────────

  it("flushes the remaining buffer when emitStepFinished is called", () => {
    bus.registerSecret("TOPSECRET");

    // Partial chunk — no newline, no timeout
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "trailing output" });
    expect(emitted).toHaveLength(0);

    bus.emitStepFinished({
      jobId: "j1",
      stepId: "s1",
      success: true,
      exitCode: 0,
      durationMs: 100,
    });

    // Should have emitted the buffered fragment
    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).toBe("trailing output");
  });

  it("flushes and masks a buffered partial secret on step finish", () => {
    bus.registerSecret("TOPSECRET");

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "TOPSECRET" });
    expect(emitted).toHaveLength(0);

    bus.emitStepFinished({
      jobId: "j1",
      stepId: "s1",
      success: true,
      exitCode: 0,
      durationMs: 0,
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].text).not.toContain("TOPSECRET");
    expect(emitted[0].text).toContain("***");
  });

  // ── Isolation between different steps ─────────────────────────────────────

  it("keeps line buffers isolated per (jobId, stepId)", () => {
    bus.registerSecret("SEC");

    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "half-SE" });
    bus.emitStepLog({ jobId: "j1", stepId: "s2", type: "stdout", text: "unrelated\n" });

    // s2 emits immediately (it's a complete line in its own buffer)
    expect(emitted).toHaveLength(1);
    expect(emitted[0].stepId).toBe("s2");

    // s1 still buffered
    bus.emitStepLog({ jobId: "j1", stepId: "s1", type: "stdout", text: "C done\n" });
    expect(emitted).toHaveLength(2);
    expect(emitted[1].stepId).toBe("s1");
    expect(emitted[1].text).not.toContain("SEC");
    expect(emitted[1].text).toContain("***");
  });
});
