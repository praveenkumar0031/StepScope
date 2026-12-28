import express from "express";
import http from "http";
import crypto from "crypto";
import { WebSocketServer, WebSocket } from "ws";
import { eventBus } from "../core/events/eventBus";

export const LOCAL_HOST = "127.0.0.1";

export interface ServerOptions {
  token?: string;
  allowedOrigins?: string[];
  apiPort?: number;
  frontendPort?: number;
}

function isValidToken(candidate: string | undefined | null, expected: string): boolean {
  if (!candidate || typeof candidate !== "string") return false;
  const candidateBuf = Buffer.from(candidate, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (candidateBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, expectedBuf);
}

function extractToken(req: http.IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  try {
    const parsedUrl = new URL(req.url || "/", `http://${LOCAL_HOST}`);
    const queryToken = parsedUrl.searchParams.get("token");
    if (queryToken) return queryToken;
  } catch {
    return null;
  }

  return null;
}

export function createServer(options: ServerOptions = {}) {
  const apiPort = options.apiPort ?? 4243;
  const frontendPort = options.frontendPort ?? 4242;
  const token = options.token ?? crypto.randomBytes(32).toString("hex");
  const allowedOrigins = new Set(
    options.allowedOrigins ?? [
      `http://127.0.0.1:${frontendPort}`,
      `http://localhost:${frontendPort}`,
      `http://127.0.0.1:${apiPort}`,
      `http://localhost:${apiPort}`,
    ]
  );

  const app = express();
  app.use(express.json());

  // Strict origin allowlist — replaces wildcard cors()
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!allowedOrigins.has(origin)) {
        res.status(403).json({ error: "Forbidden origin" });
        return;
      }
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    }

    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }

    next();
  });

  // Expose minimal REST health endpoint without sensitive data
  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Require bearer/query auth token for all other HTTP routes (including routes added later)
  app.use((req, res, next) => {
    if (req.path === "/health") {
      next();
      return;
    }
    const candidate = extractToken(req);
    if (!isValidToken(candidate, token)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    verifyClient: (info, callback) => {
      const origin = info.req.headers.origin;
      if (origin && !allowedOrigins.has(origin)) {
        callback(false, 403, "Forbidden origin");
        return;
      }
      const candidate = extractToken(info.req);
      if (!isValidToken(candidate, token)) {
        callback(false, 401, "Unauthorized");
        return;
      }
      callback(true);
    },
  });

  // Track connected WebSocket clients
  const clients = new Set<WebSocket>();

  // Cache historical events to replay to new authenticated clients
  const history: { type: string; payload: any }[] = [];

  wss.on("connection", (ws) => {
    clients.add(ws);

    // Replay historical events to the authenticated client
    for (const event of history) {
      ws.send(JSON.stringify(event));
    }

    ws.on("close", () => {
      clients.delete(ws);
    });
  });

  // Broadcast function to send events to all connected clients
  const broadcast = (type: string, payload: any) => {
    history.push({ type, payload });
    const message = JSON.stringify({ type, payload });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  };

  // Wire up the event bus to the WebSocket broadcaster
  const listeners: Array<[string, (payload: any) => void]> = [
    ["jobStarted", (payload) => broadcast("jobStarted", payload)],
    ["jobFinished", (payload) => broadcast("jobFinished", payload)],
    ["stepStarted", (payload) => broadcast("stepStarted", payload)],
    ["stepLog", (payload) => broadcast("stepLog", payload)],
    ["stepFinished", (payload) => broadcast("stepFinished", payload)],
    ["dockerLifecycle", (payload) => broadcast("dockerLifecycle", payload)],
    ["artifactUploaded", (payload) => broadcast("artifactUploaded", payload)],
  ];

  for (const [event, listener] of listeners) {
    eventBus.on(event, listener);
  }

  server.on("close", () => {
    for (const [event, listener] of listeners) {
      eventBus.off(event, listener);
    }
    for (const client of clients) {
      client.close();
    }
    clients.clear();
  });

  return { app, server, wss, token };
}

export function startFrontendServer(port: number = 4242) {
  const path = require("path");
  const fs = require("fs");
  const app = express();

  // Resolve path to the compiled dashboard dist directory
  const distPath = path.join(__dirname, "../../dashboard/dist");

  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.use((req: any, res: any) => {
      res.sendFile(path.join(distPath, "index.html"));
    });

    app.listen(port, LOCAL_HOST, () => {
      console.log(`Dashboard UI available at http://${LOCAL_HOST}:${port}`);
    }).on("error", (e: any) => {
      if (e.code === "EADDRINUSE") {
        console.error(`Warning: Port ${port} is already in use. Dashboard may already be running.`);
      }
    });
  } else {
    // Fallback for development if the user hasn't built the dashboard yet
    console.log(`[Dashboard] Compiled UI not found at ${distPath}.`);
    console.log(`[Dashboard] If developing locally, please run: cd dashboard && npm run dev`);
  }
}
