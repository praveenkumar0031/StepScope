import { useEffect, useState } from 'react';
import { usePipelineStore } from './store';
import { PipelineGraph } from './PipelineGraph';
import { LogPanel } from './LogPanel';
import { StepInspector } from './StepInspector';
import { Activity, ServerOff } from 'lucide-react';

const TOKEN_STORAGE_KEY = 'stepscope_token';

function getAuthToken(): string | null {
  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const hashToken = hashParams.get('token');
  if (hashToken) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, hashToken);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return hashToken;
  }
  const queryToken = new URLSearchParams(window.location.search).get('token');
  if (queryToken) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, queryToken);
    window.history.replaceState(null, '', window.location.pathname);
    return queryToken;
  }
  return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

function App() {
  const { connected, setConnected, setGraph, updateJobStatus, addLog, updateStepStatus, addDockerLifecycleEvent, updateJobEnvironment } = usePipelineStore();
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setConnected(false);
      setAuthError('Missing token — open the Dashboard URL printed by StepScope');
      return;
    }

    setAuthError(null);

    // Fetch initial graph with Bearer token
    fetch('http://127.0.0.1:4243/api/graph', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(res => {
        if (res.status === 401 || res.status === 403) {
          throw new Error('Authentication failed — reopen the Dashboard URL printed by StepScope');
        }
        if (!res.ok) throw new Error("Graph API not found");
        return res.json();
      })
      .then(data => {
        if (data.nodes && data.edges) {
          setGraph(data.nodes, data.edges);
        }
      })
      .catch(err => {
        console.error("Could not fetch initial graph:", err);
        if (String(err.message).includes('Authentication failed')) {
          setAuthError(err.message);
        }
      });

    // Connect authenticated WebSocket
    const ws = new WebSocket(`ws://127.0.0.1:4243?token=${encodeURIComponent(token)}`);

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      
      switch (data.type) {
        case 'jobStarted':
          updateJobStatus(data.payload.jobId, 'running');
          break;
        case 'jobFinished':
          updateJobStatus(data.payload.jobId, data.payload.status || (data.payload.success ? 'success' : 'failed'));
          if (data.payload.outputs) {
            usePipelineStore.getState().setJobOutputs(data.payload.jobId, data.payload.outputs);
          }
          break;
        case 'stepStarted':
          updateStepStatus(data.payload.jobId, data.payload.stepId, { 
            name: data.payload.stepName, 
            status: 'running' 
          });
          break;
        case 'stepLog':
          addLog({
            stepId: data.payload.stepId,
            type: data.payload.type,
            text: data.payload.text
          });
          break;
        case 'stepFinished':
          updateStepStatus(data.payload.jobId, data.payload.stepId, {
            status: data.payload.status || (data.payload.success ? 'success' : 'failed'),
            exitCode: data.payload.exitCode,
            durationMs: data.payload.durationMs
          });
          break;
        case 'dockerLifecycle':
          addDockerLifecycleEvent(data.payload.jobId, {
            status: data.payload.status,
            details: data.payload.details
          });
          if (data.payload.status === 'image_pulling') {
            updateJobEnvironment(data.payload.jobId, { runnerType: 'docker', image: data.payload.details?.image });
          } else if (data.payload.status === 'image_pulling_progress') {
            // Incremental pull progress — already appended to lifecycleEvents above.
            // No state update needed; the event log panel renders the detail lines.
          } else if (data.payload.status === 'image_ready') {
            // Confirm final resolved image (may differ from image_pulling if retried)
            updateJobEnvironment(data.payload.jobId, { image: data.payload.details?.image });
          } else if (data.payload.status === 'container_created') {
            updateJobEnvironment(data.payload.jobId, { containerId: data.payload.details?.containerId });
          } else if (data.payload.status === 'workspace_mounted') {
            updateJobEnvironment(data.payload.jobId, { workspacePath: data.payload.details?.workspace });
          }
          // All other/future status values are no-ops here — they're still
          // captured in lifecycleEvents by addDockerLifecycleEvent above.
          break;
        case 'artifactUploaded':
          usePipelineStore.getState().addArtifact(data.payload.jobId, {
            name: data.payload.name,
            path: data.payload.path,
            size: data.payload.size
          });
          break;
      }
    };

    return () => {
      ws.close();
    };
  }, []);

  return (
    <div className="flex h-screen w-full bg-[#05080f] overflow-hidden font-sans text-slate-300">
      {/* Sidebar for Logs */}
      <div className="w-[45%] max-w-[800px] min-w-[500px] border-r border-slate-800/60 flex flex-col bg-[#090c10] shadow-[10px_0_30px_rgba(0,0,0,0.5)] z-10 relative">
        <div className="absolute inset-0 bg-gradient-to-b from-blue-900/10 to-transparent pointer-events-none"></div>
        
        <div className="relative p-5 border-b border-slate-800/80 flex items-center justify-between bg-slate-900/40 backdrop-blur-sm z-20">
          <div className="flex items-center gap-4">
            <div className="bg-gradient-to-br from-blue-500 to-indigo-600 p-2.5 rounded-xl shadow-lg shadow-blue-500/20 ring-1 ring-white/10">
              <Activity className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold bg-gradient-to-r from-white via-blue-100 to-slate-400 bg-clip-text text-transparent tracking-tight">
                StepScope
              </h1>
              <p className="text-xs text-slate-500 uppercase tracking-widest font-semibold mt-0.5">Pipeline Simulator</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm font-medium">
            {connected ? (
              <span className="flex items-center gap-2 text-green-400 bg-green-950/40 px-3 py-1.5 rounded-full border border-green-500/20 shadow-[0_0_15px_rgba(34,197,94,0.1)]">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500"></span>
                </span>
                Connected
              </span>
            ) : (
              <span
                title={authError ?? undefined}
                className="flex items-center gap-2 text-red-400 bg-red-950/40 px-3 py-1.5 rounded-full border border-red-500/20 shadow-[0_0_15px_rgba(239,68,68,0.1)]"
              >
                <ServerOff className="w-4 h-4" />
                {authError ? 'Unauthorized' : 'Disconnected'}
              </span>
            )}
          </div>
        </div>
        
        <div className="flex-1 p-5 min-h-0 relative z-20">
          <LogPanel />
        </div>
      </div>

      {/* Main Area for DAG */}
      <div className="flex-1 relative bg-[#05080f]">
        <PipelineGraph onNodeClick={setSelectedJobId} />
        
        {/* Step Inspector Panel */}
        {selectedJobId && (
          <StepInspector jobId={selectedJobId} onClose={() => setSelectedJobId(null)} />
        )}
      </div>
    </div>
  );
}

export default App;
