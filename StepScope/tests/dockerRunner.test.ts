import { DockerRunner, resolveImage } from "../core/runners/dockerRunner";
import { RunContext } from "../core/runners/runner";
import { EventBus } from "../core/events/eventBus";
import * as child_process from "child_process";
import { EventEmitter } from "events";

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock("child_process", () => ({
  spawn: jest.fn(),
}));

jest.mock("../core/events/eventBus", () => ({
  eventBus: {
    emitDockerLifecycle: jest.fn(),
  },
  EventBus: class {
    emitDockerLifecycle = jest.fn();
    emitStepStarted = jest.fn();
    emitStepFinished = jest.fn();
    emitStepLog = jest.fn();
  },
}));

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Build a minimal fake ChildProcess returned by jest.fn()-spawn */
function makeSpawnResult(opts: {
  stdout?: string;
  stderr?: string;
  code?: number;
}): EventEmitter & { stdout: EventEmitter; stderr: EventEmitter } {
  const proc = new EventEmitter() as any;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();

  setImmediate(() => {
    if (opts.stdout) proc.stdout.emit("data", Buffer.from(opts.stdout));
    if (opts.stderr) proc.stderr.emit("data", Buffer.from(opts.stderr));
    proc.emit("close", opts.code ?? 0);
  });

  return proc;
}

// ─── Issue 1: resolveImage ────────────────────────────────────────────────────

describe("resolveImage (Issue 1 — runs-on image selection)", () => {
  it("maps ubuntu-latest to ubuntu:24.04", () => {
    expect(resolveImage("ubuntu-latest", "job1")).toBe("ubuntu:24.04");
  });

  it("maps ubuntu-24.04 to ubuntu:24.04", () => {
    expect(resolveImage("ubuntu-24.04", "job1")).toBe("ubuntu:24.04");
  });

  it("maps ubuntu-22.04 to ubuntu:22.04", () => {
    expect(resolveImage("ubuntu-22.04", "job1")).toBe("ubuntu:22.04");
  });

  it("maps ubuntu-20.04 to ubuntu:20.04", () => {
    expect(resolveImage("ubuntu-20.04", "job1")).toBe("ubuntu:20.04");
  });

  it("passes through labels that already look like Docker images (contain :)", () => {
    expect(resolveImage("node:20", "job1")).toBe("node:20");
    expect(resolveImage("node:18-alpine", "job1")).toBe("node:18-alpine");
    expect(resolveImage("my-registry.io/myimage:tag", "job1")).toBe("my-registry.io/myimage:tag");
  });

  it("falls back to ubuntu:24.04 for unknown labels and emits a console.warn", () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveImage("windows-latest", "job1")).toBe("ubuntu:24.04");
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("windows-latest"));
    warnSpy.mockRestore();
  });

  it("throws a clear error for self-hosted (not silently remapped)", () => {
    expect(() => resolveImage("self-hosted", "job1")).toThrow(/self-hosted/);
    expect(() => resolveImage("self-hosted", "job1")).toThrow(/not supported/);
  });

  it("throws for arrays containing self-hosted", () => {
    expect(() => resolveImage(["self-hosted", "linux"], "job1")).toThrow(/self-hosted/);
  });

  it("uses undefined runsOn and defaults to ubuntu:24.04", () => {
    expect(resolveImage(undefined, "job1")).toBe("ubuntu:24.04");
  });
});

// ─── Issue 2: no execSync, spawn called with arrays ──────────────────────────

describe("DockerRunner.setupJob (Issue 2 — no blocking execSync)", () => {
  let runner: DockerRunner;
  let mockContext: RunContext;
  let mockEvents: EventBus;

  beforeEach(() => {
    runner = new DockerRunner();
    mockEvents = new EventBus();
    mockContext = {
      jobId: "test-job",
      env: {},
      events: mockEvents as any,
      job: { steps: [], runsOn: "ubuntu-latest" } as any,
    };
    jest.clearAllMocks();
  });

  it("never calls execSync", async () => {
    // Arrange a full happy-path sequence: image check, create, start
    (child_process.spawn as jest.Mock)
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "sha256abc\n" })) // images -q → image exists
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "container123\n" }))  // docker create
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "" }));              // docker start

    await runner.setupJob("test-job", mockContext);

    // execSync must not have been called at all
    const execSyncMock = (child_process as any).execSync;
    if (execSyncMock) {
      expect(execSyncMock).not.toHaveBeenCalled();
    }
    // spawn must have been called with an array (not a single shell string)
    const spawnCalls = (child_process.spawn as jest.Mock).mock.calls;
    for (const [cmd, args] of spawnCalls) {
      expect(cmd).toBe("docker");
      expect(Array.isArray(args)).toBe(true);
    }
  });

  it("emits image_pulling_progress events during pull", async () => {
    // Simulate image NOT present locally
    (child_process.spawn as jest.Mock)
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "" }))            // images -q → not found
      .mockImplementationOnce(() => {                                           // docker pull → streams progress
        const proc = new EventEmitter() as any;
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        setImmediate(() => {
          proc.stdout.emit("data", Buffer.from("Pulling from library/ubuntu\n"));
          proc.stdout.emit("data", Buffer.from("Pull complete\n"));
          proc.emit("close", 0);
        });
        return proc;
      })
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "container456\n" })) // docker create
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "" }));              // docker start

    await runner.setupJob("test-job", mockContext);

    const progressCalls = (mockEvents.emitDockerLifecycle as jest.Mock).mock.calls.filter(
      ([p]: any[]) => p.status === "image_pulling_progress"
    );
    expect(progressCalls.length).toBeGreaterThan(0);
  });

  it("skips pull if image already exists locally", async () => {
    (child_process.spawn as jest.Mock)
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "sha256abc\n" })) // images -q → exists
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "container789\n" }))
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "" }));

    await runner.setupJob("test-job", mockContext);

    const spawnCalls = (child_process.spawn as jest.Mock).mock.calls;
    const pullCall = spawnCalls.find(([, args]: any) => Array.isArray(args) && args.includes("pull"));
    expect(pullCall).toBeUndefined();
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({ status: "image_ready" })
    );
  });

  it("emits the resolved image name in lifecycle events (not hardcoded ubuntu:latest)", async () => {
    (child_process.spawn as jest.Mock)
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "sha256abc\n" }))
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "containerXYZ\n" }))
      .mockImplementationOnce(() => makeSpawnResult({ stdout: "" }));

    // Use ubuntu-22.04 → should resolve to ubuntu:22.04
    mockContext.job = { steps: [], runsOn: "ubuntu-22.04" } as any;
    await runner.setupJob("test-job", mockContext);

    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({ status: "image_ready", details: expect.objectContaining({ image: "ubuntu:22.04" }) })
    );
  });
});

// ─── Issue 3: shell injection prevention ──────────────────────────────────────

describe("DockerRunner.runStep (Issue 3 — no shell injection)", () => {
  let runner: DockerRunner;
  let mockContext: RunContext;
  let mockEvents: EventBus;

  beforeEach(() => {
    runner = new DockerRunner();
    mockEvents = new EventBus();
    mockContext = {
      jobId: "test-job",
      env: { PATH: "/usr/bin" },
      events: mockEvents as any,
      job: { steps: [], runsOn: "ubuntu-latest" } as any,
    };

    // Pre-populate containerIds so we can call runStep directly
    (runner as any).containerIds["test-job"] = "testcontainer";
    jest.clearAllMocks();
  });

  it("calls spawn with shell:false and passes run as a distinct array element", async () => {
    const hostileRun = '`$(rm -rf /)`; echo ";evil" $VAR "unescaped"';

    (child_process.spawn as jest.Mock).mockImplementation(() =>
      makeSpawnResult({ stdout: "", code: 0 })
    );

    const step = { id: "s1", run: hostileRun };
    await runner.runStep(step as any, mockContext);

    const spawnCalls = (child_process.spawn as jest.Mock).mock.calls;
    // Find the exec call (the one that runs sh -c)
    const execCall = spawnCalls.find(([cmd, args]: any) => cmd === "docker" && args.includes("sh"));
    expect(execCall).toBeDefined();

    const [cmd, args, opts] = execCall!;
    expect(cmd).toBe("docker");

    // shell: false must be set (no outer shell)
    expect(opts?.shell).not.toBe(true);

    // step.run must appear as an exact element, not split or escaped into the surrounding command
    expect(args).toContain(hostileRun);

    // The args should NOT be a single joined shell string
    expect(typeof args).not.toBe("string");
    expect(Array.isArray(args)).toBe(true);
  });

  it("builds env flags as separate -e KEY=value array elements (not joined string)", async () => {
    mockContext.env = { MY_VAR: "val with spaces", ANOTHER: "val;injection" };

    (child_process.spawn as jest.Mock).mockImplementation(() =>
      makeSpawnResult({ stdout: "", code: 0 })
    );

    const step = { id: "s1", run: "echo hello" };
    await runner.runStep(step as any, mockContext);

    const spawnCalls = (child_process.spawn as jest.Mock).mock.calls;
    const execCall = spawnCalls.find(([cmd, args]: any) => cmd === "docker" && args.includes("sh"));
    expect(execCall).toBeDefined();

    const [, args] = execCall!;

    // Each -e flag must be a separate element in the array
    const eIndices = args.reduce((acc: number[], el: string, i: number) => {
      if (el === "-e") acc.push(i);
      return acc;
    }, []);
    expect(eIndices.length).toBeGreaterThan(0);

    // The value after each -e must be a single "KEY=value" string (no shell metacharacters added)
    for (const idx of eIndices) {
      const kv = args[idx + 1] as string;
      expect(kv).toMatch(/^[^=]+=.*/); // KEY=value format
    }

    // Env values with spaces/semicolons must not be split or escaped
    const myVarEntry = args.find((a: string) => a.startsWith("MY_VAR="));
    expect(myVarEntry).toBe("MY_VAR=val with spaces");
    const anotherEntry = args.find((a: string) => a.startsWith("ANOTHER="));
    expect(anotherEntry).toBe("ANOTHER=val;injection");
  });
});

// ─── Issue 2: teardownJob uses spawn not execSync ─────────────────────────────

describe("DockerRunner.teardownJob (Issue 2 — async spawn)", () => {
  it("calls docker rm -f via spawn array, not execSync", async () => {
    const runner = new DockerRunner();
    const mockEvents = new EventBus();
    const ctx: RunContext = {
      jobId: "tj",
      env: {},
      events: mockEvents as any,
      job: { steps: [], runsOn: "ubuntu-latest" } as any,
    };

    // Pre-populate so teardown has a container to remove
    (runner as any).containerIds["tj"] = "teardown-container";

    (child_process.spawn as jest.Mock).mockImplementation(() =>
      makeSpawnResult({ stdout: "", code: 0 })
    );

    await runner.teardownJob("tj");

    const spawnCalls = (child_process.spawn as jest.Mock).mock.calls;
    const rmCall = spawnCalls.find(([cmd, args]: any) => cmd === "docker" && args.includes("rm"));
    expect(rmCall).toBeDefined();
    const [, args] = rmCall!;
    expect(args).toContain("-f");
    expect(args).toContain("teardown-container");
  });
});
