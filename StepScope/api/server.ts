import express from "express";
import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import cors from "cors";
import { eventBus } from "../core/events/eventBus";

export function createServer() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });

  // Expose a REST endpoint to check server health
  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Track connected WebSocket clients
  const clients = new Set<WebSocket>();
  
  // Cache historical events to replay to new clients
  const history: { type: string, payload: any }[] = [];

  wss.on("connection", (ws) => {
    clients.add(ws);
    
    // Replay historical events to the new client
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
  eventBus.on("jobStarted", (payload) => broadcast("jobStarted", payload));
  eventBus.on("jobFinished", (payload) => broadcast("jobFinished", payload));
  eventBus.on("stepStarted", (payload) => broadcast("stepStarted", payload));
  eventBus.on("stepLog", (payload) => broadcast("stepLog", payload));
  eventBus.on("stepFinished", (payload) => broadcast("stepFinished", payload));
  eventBus.on("dockerLifecycle", (payload) => broadcast("dockerLifecycle", payload));
  eventBus.on("artifactUploaded", (payload) => broadcast("artifactUploaded", payload));

  return { app, server, wss };
}

export function startFrontendServer(port: number = 4243) {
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
    
    app.listen(port, () => {
      console.log(`Dashboard UI available at http://localhost:${port}`);
    }).on('error', (e: any) => {
      if (e.code === 'EADDRINUSE') {
        console.error(`Warning: Port ${port} is already in use. Dashboard may already be running.`);
      }
    });
  } else {
    // Fallback for development if the user hasn't built the dashboard yet
    console.log(`[Dashboard] Compiled UI not found at ${distPath}.`);
    console.log(`[Dashboard] If developing locally, please run: cd dashboard && npm run dev`);
  }
}
