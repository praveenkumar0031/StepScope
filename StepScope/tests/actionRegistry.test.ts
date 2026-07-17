import { actionRegistry } from "../core/actions/actionRegistry";
import { RunContext } from "../core/runners/runner";
import { EventBus } from "../core/events/eventBus";

describe("Action Registry", () => {
  let mockEvents: EventBus;
  let mockContext: RunContext;

  beforeEach(() => {
    mockEvents = new EventBus();
    mockContext = {
      env: {},
      events: mockEvents,
      jobId: "job1"
    };
  });

  it("should run a registered action", async () => {
    let called = false;
    actionRegistry.register("test-action", {
      async run(inputs, context) {
        called = true;
        expect(inputs["my-input"]).toBe("123");
        return { exitCode: 0, stdout: "test success", stderr: "", durationMs: 5 };
      }
    });

    const result = await actionRegistry.runAction("test-action", { "my-input": "123" }, mockContext);
    
    expect(called).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("test success");
  });

  it("should fallback for unknown actions", async () => {
    const result = await actionRegistry.runAction("unknown/action@v1", {}, mockContext);
    
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Mocking success");
  });
});
