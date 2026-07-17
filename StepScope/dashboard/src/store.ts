import { create } from 'zustand';

export interface GraphNode {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface StepLog {
  id: string; // unique id for log line
  stepId: string;
  type: 'stdout' | 'stderr';
  text: string;
  timestamp: number;
}

export interface StepDetails {
  id: string;
  name?: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  exitCode?: number;
  durationMs?: number;
}

export interface DockerLifecycleEvent {
  status: string;
  details?: any;
  timestamp: number;
}

export interface JobEnvironment {
  runnerType?: 'local' | 'docker';
  image?: string;
  containerId?: string;
  workspacePath?: string;
  lifecycleEvents: DockerLifecycleEvent[];
  artifacts: { name: string; path: string; size?: number }[];
  outputs: Record<string, string>;
}

export interface PipelineStore {
  connected: boolean;
  nodes: GraphNode[];
  edges: GraphEdge[];
  logs: StepLog[];
  stepDetails: Record<string, Record<string, StepDetails>>; // jobId -> stepId -> details
  jobEnvironments: Record<string, JobEnvironment>; // jobId -> environment
  setConnected: (val: boolean) => void;
  setGraph: (nodes: GraphNode[], edges: GraphEdge[]) => void;
  updateJobStatus: (jobId: string, status: GraphNode['status']) => void;
  addLog: (log: Omit<StepLog, 'id' | 'timestamp'>) => void;
  updateStepStatus: (jobId: string, stepId: string, details: Partial<StepDetails>) => void;
  updateJobEnvironment: (jobId: string, update: Partial<JobEnvironment>) => void;
  addDockerLifecycleEvent: (jobId: string, event: Omit<DockerLifecycleEvent, 'timestamp'>) => void;
  addArtifact: (jobId: string, artifact: { name: string; path: string; size?: number }) => void;
  setJobOutputs: (jobId: string, outputs: Record<string, string>) => void;
}

export const usePipelineStore = create<PipelineStore>((set) => ({
  connected: false,
  nodes: [],
  edges: [],
  logs: [],
  stepDetails: {},
  jobEnvironments: {},
  setConnected: (val) => set({ connected: val }),
  setGraph: (nodes, edges) => set({ nodes, edges }),
  updateJobStatus: (jobId, status) => set((state) => ({
    nodes: state.nodes.map(n => n.id === jobId ? { ...n, status } : n)
  })),
  addLog: (log) => set((state) => ({
    logs: [...state.logs, { ...log, id: Math.random().toString(), timestamp: Date.now() }]
  })),
  updateStepStatus: (jobId, stepId, details) => set((state) => {
    const jobSteps = state.stepDetails[jobId] || {};
    const existing = jobSteps[stepId] || { id: stepId, status: 'pending' };
    return {
      stepDetails: {
        ...state.stepDetails,
        [jobId]: {
          ...jobSteps,
          [stepId]: { ...existing, ...details }
        }
      }
    };
  }),
  updateJobEnvironment: (jobId, update) => set((state) => {
    const existing = state.jobEnvironments[jobId] || { lifecycleEvents: [], artifacts: [], outputs: {} };
    return {
      jobEnvironments: {
        ...state.jobEnvironments,
        [jobId]: { ...existing, ...update }
      }
    };
  }),
  addDockerLifecycleEvent: (jobId, event) => set((state) => {
    const existing = state.jobEnvironments[jobId] || { lifecycleEvents: [], artifacts: [], outputs: {} };
    return {
      jobEnvironments: {
        ...state.jobEnvironments,
        [jobId]: {
          ...existing,
          lifecycleEvents: [...existing.lifecycleEvents, { ...event, timestamp: Date.now() }]
        }
      }
    };
  }),
  addArtifact: (jobId: string, artifact: { name: string; path: string; size?: number }) => set((state) => {
    const existing = state.jobEnvironments[jobId] || { lifecycleEvents: [], artifacts: [], outputs: {} };
    // prevent duplicates
    if (existing.artifacts.some(a => a.name === artifact.name)) return state;
    return {
      jobEnvironments: {
        ...state.jobEnvironments,
        [jobId]: { ...existing, artifacts: [...existing.artifacts, artifact] }
      }
    };
  }),
  setJobOutputs: (jobId: string, outputs: Record<string, string>) => set((state) => {
    const existing = state.jobEnvironments[jobId] || { lifecycleEvents: [], artifacts: [], outputs: {} };
    return {
      jobEnvironments: {
        ...state.jobEnvironments,
        [jobId]: { ...existing, outputs: { ...existing.outputs, ...outputs } }
      }
    };
  })
}));
