import { DockerRunner } from "../core/runners/dockerRunner";
import { RunContext } from "../core/runners/runner";
import { EventBus } from "../core/events/eventBus";
import * as child_process from "child_process";

// Mock child_process
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawn: jest.fn(),
}));

// Mock EventBus
jest.mock("../core/events/eventBus", () => ({
  eventBus: {
    emitDockerLifecycle: jest.fn(),
  },
  EventBus: class {
    emitDockerLifecycle = jest.fn();
    emitStepStarted = jest.fn();
    emitStepFinished = jest.fn();
    emitStepLog = jest.fn();
  }
}));

describe("DockerRunner", () => {
  let runner: DockerRunner;
  let mockContext: RunContext;
  let mockEvents: EventBus;

  beforeEach(() => {
    runner = new DockerRunner();
    mockEvents = new EventBus();
    mockEvents.emit = jest.fn();
    mockContext = {
      jobId: "test-job",
      env: {},
      events: mockEvents as any
    };
    jest.clearAllMocks();
  });

  it("should pull image if not present and emit lifecycle events", async () => {
    // Simulate image not existing locally
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => {
      throw new Error("Image not found");
    });
    // Mock successful create output
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => ""); // pull
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => "abcdef123456"); // create
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => ""); // start

    await runner.setupJob("test-job", mockContext);

    expect(child_process.execSync).toHaveBeenCalledWith(expect.stringContaining("docker images"), expect.any(Object));
    expect(child_process.execSync).toHaveBeenCalledWith(expect.stringContaining("docker pull ubuntu:latest"), expect.any(Object));
    expect(child_process.execSync).toHaveBeenCalledWith(expect.stringContaining("docker create"), expect.any(Object));
    expect(child_process.execSync).toHaveBeenCalledWith(expect.stringContaining("docker start abcdef123456"), expect.any(Object));

    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "image_pulling" }));
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "image_ready" }));
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "container_created" }));
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "workspace_mounted" }));
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "container_started" }));
  });

  it("should skip pull if image exists locally", async () => {
    // Simulate image exists locally
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => "existing-image-id\n");
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => "abcdef123456"); // create
    (child_process.execSync as jest.Mock).mockImplementationOnce(() => ""); // start

    await runner.setupJob("test-job", mockContext);

    // Should NOT call docker pull
    expect(child_process.execSync).not.toHaveBeenCalledWith(expect.stringContaining("docker pull"), expect.any(Object));
    expect(mockEvents.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "image_ready" }));
  });

  it("should handle teardownJob and emit stopped and cleanup events", async () => {
    // Setup first to populate containerIds
    (child_process.execSync as jest.Mock).mockReturnValueOnce("abcdef123456"); // skip image check
    (child_process.execSync as jest.Mock).mockReturnValueOnce("abcdef123456"); // create
    (child_process.execSync as jest.Mock).mockReturnValueOnce(""); // start
    await runner.setupJob("test-job", mockContext);

    const { eventBus } = require("../core/events/eventBus");
    await runner.teardownJob("test-job");

    expect(child_process.execSync).toHaveBeenCalledWith(expect.stringContaining("docker rm -f abcdef123456"), expect.any(Object));
    expect(eventBus.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "container_stopped" }));
    expect(eventBus.emitDockerLifecycle).toHaveBeenCalledWith(expect.objectContaining({ status: "cleanup_completed" }));
  });
});
