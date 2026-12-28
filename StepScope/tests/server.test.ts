import http from "http";
import { WebSocket } from "ws";
import { createServer, LOCAL_HOST } from "../api/server";
import { eventBus } from "../core/events/eventBus";

function httpRequest(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {}
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: LOCAL_HOST, port, path: reqPath, method: "GET", headers },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk.toString()));
        res.on("end", () =>
          resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body })
        );
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function openWs(
  url: string,
  headers: Record<string, string> = {}
): Promise<{ ws?: WebSocket; statusCode?: number; firstMessage?: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;

    ws.once("unexpected-response", (_req, res) => {
      if (settled) return;
      settled = true;
      resolve({ statusCode: res.statusCode });
    });

    ws.once("open", () => {
      ws.once("message", (data) => {
        if (settled) return;
        settled = true;
        resolve({ ws, firstMessage: data.toString() });
      });
      setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ws });
      }, 150);
    });

    ws.once("error", () => {
      if (settled) return;
      settled = true;
      resolve({ statusCode: 0 });
    });
  });
}

describe("API and WebSocket security", () => {
  let server: http.Server;
  let port: number;
  let token: string;

  beforeEach(async () => {
    const created = createServer({ frontendPort: 4242, apiPort: 4243 });
    server = created.server;
    token = created.token;
    created.app.get("/api/graph", (_req, res) => {
      res.json({ nodes: [{ id: "j1" }], edges: [] });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, LOCAL_HOST, () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Expected TCP address");
    }
    port = addr.port;
    expect(addr.address).toBe("127.0.0.1");
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("rejects unauthenticated requests to /api/graph", async () => {
    const res = await httpRequest(port, "/api/graph");
    expect(res.statusCode).toBe(401);
  });

  it("rejects wrong token on /api/graph", async () => {
    const res = await httpRequest(port, "/api/graph", {
      Authorization: "Bearer wrong-token",
    });
    expect(res.statusCode).toBe(401);
  });

  it("allows /health without leaking sensitive data", async () => {
    const res = await httpRequest(port, "/health");
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ status: "ok" });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects foreign Origin on HTTP requests and sets no wildcard CORS", async () => {
    const res = await httpRequest(port, "/api/graph", {
      Authorization: `Bearer ${token}`,
      Origin: "https://evil.example",
    });
    expect(res.statusCode).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("allows authenticated /api/graph requests from allowed localhost origin", async () => {
    const res = await httpRequest(port, "/api/graph", {
      Authorization: `Bearer ${token}`,
      Origin: "http://127.0.0.1:4242",
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:4242");
    expect(JSON.parse(res.body)).toEqual({ nodes: [{ id: "j1" }], edges: [] });
  });

  it("rejects unauthenticated WebSocket connections", async () => {
    const result = await openWs(`ws://${LOCAL_HOST}:${port}`, {
      Origin: "http://127.0.0.1:4242",
    });
    expect(result.statusCode).toBe(401);
  });

  it("rejects WebSocket connections from a foreign Origin even with a valid token", async () => {
    const result = await openWs(`ws://${LOCAL_HOST}:${port}?token=${token}`, {
      Origin: "https://evil.example",
    });
    expect(result.statusCode).toBe(403);
  });

  it("allows authenticated WebSocket from allowed origin and replays event history", async () => {
    eventBus.emitStepLog({
      jobId: "j1",
      stepId: "s1",
      type: "stdout",
      text: "hello secret-free log\n",
    });

    const result = await openWs(`ws://${LOCAL_HOST}:${port}?token=${token}`, {
      Origin: "http://127.0.0.1:4242",
    });
    expect(result.ws).toBeDefined();
    expect(result.firstMessage).toBeDefined();
    const parsed = JSON.parse(result.firstMessage!);
    expect(parsed.type).toBe("stepLog");
    expect(parsed.payload.text).toContain("hello secret-free log");
    result.ws!.close();
  });

  it("allows authenticated WebSocket without Origin header (non-browser client)", async () => {
    const result = await openWs(`ws://${LOCAL_HOST}:${port}?token=${token}`);
    expect(result.ws).toBeDefined();
    result.ws!.close();
  });
});
