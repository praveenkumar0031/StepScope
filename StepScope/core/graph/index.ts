// core/graph/index.ts

import { Workflow, Job } from "../parser/workflow";

/**
 * Simple representation of a DAG for jobs.
 */
export interface GraphNode {
  id: string; // job id
  job: Job;
  status: "pending" | "running" | "success" | "failed";
}

export interface GraphEdge {
  from: string; // job id that must complete first (dependency)
  to: string; // dependent job id
}

export interface JobGraph {
  nodes: Record<string, GraphNode>;
  edges: GraphEdge[];
}

/**
 * Build a job graph from a parsed workflow.
 * Performs validation: missing job references and cycles.
 * Throws an {@link Error} with a clear message on validation failure.
 */
export function buildJobGraph(workflow: Workflow): JobGraph {
  const nodes: Record<string, GraphNode> = {};
  const edges: GraphEdge[] = [];

  // Create nodes
  for (const [jobId, job] of Object.entries(workflow.jobs)) {
    nodes[jobId] = {
      id: jobId,
      job,
      status: "pending",
    };
  }

  // Create edges based on `needs`
  for (const [jobId, job] of Object.entries(workflow.jobs)) {
    if (!job.needs) continue;
    const deps = Array.isArray(job.needs) ? job.needs : [job.needs];
    for (const dep of deps) {
      if (!nodes[dep]) {
        throw new Error(`Job "${jobId}" declares a missing dependency "${dep}".`);
      }
      edges.push({ from: dep, to: jobId });
    }
  }

  // Detect cycles using Kahn's algorithm
  const indegree: Record<string, number> = {};
  for (const id of Object.keys(nodes)) indegree[id] = 0;
  for (const e of edges) indegree[e.to]++;

  const queue: string[] = [];
  for (const [id, deg] of Object.entries(indegree)) {
    if (deg === 0) queue.push(id);
  }

  const visited: Set<string> = new Set();
  while (queue.length) {
    const cur = queue.shift()!;
    visited.add(cur);
    for (const e of edges.filter(e => e.from === cur)) {
      indegree[e.to]--;
      if (indegree[e.to] === 0) queue.push(e.to);
    }
  }

  if (visited.size !== Object.keys(nodes).length) {
    const remaining = Object.keys(nodes).filter(id => !visited.has(id));
    throw new Error(`Cycle detected involving jobs: ${remaining.join(", ")}`);
  }

  return { nodes, edges };
}

/**
 * Serialize the graph into a plain JSON structure suitable for sending over the
 * WebSocket to the dashboard.
 */
export function serializeGraph(graph: JobGraph) {
  const nodes = Object.values(graph.nodes).map(n => ({
    id: n.id,
    name: n.job.name ?? n.id,
    status: n.status,
  }));
  const edges = graph.edges.map(e => ({ from: e.from, to: e.to }));
  return { nodes, edges };
}
