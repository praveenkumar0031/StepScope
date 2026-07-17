import { usePipelineStore } from './store';
import { XCircle, CheckCircle2, Clock, TerminalSquare, Box, HardDrive, Hash, Activity } from 'lucide-react';

export function StepInspector({ jobId, onClose }: { jobId: string, onClose: () => void }) {
  const node = usePipelineStore(state => state.nodes.find(n => n.id === jobId));
  const stepDetails = usePipelineStore(state => state.stepDetails[jobId] || {});
  const jobEnv = usePipelineStore(state => state.jobEnvironments[jobId]);

  if (!node) return null;

  return (
    <div className="absolute top-6 right-6 w-[420px] bg-[#090c10]/80 backdrop-blur-xl border border-slate-700/50 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex flex-col max-h-[calc(100vh-3rem)] z-50 transition-all duration-300">
      <div className="p-5 border-b border-slate-700/50 flex justify-between items-start bg-slate-800/30 rounded-t-2xl">
        <div>
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-3">
            {node.status === 'success' && <div className="p-1.5 bg-green-500/20 rounded-full"><CheckCircle2 className="w-5 h-5 text-green-400" /></div>}
            {node.status === 'failed' && <div className="p-1.5 bg-red-500/20 rounded-full"><XCircle className="w-5 h-5 text-red-400" /></div>}
            {node.status === 'running' && <div className="p-1.5 bg-blue-500/20 rounded-full animate-spin"><Activity className="w-5 h-5 text-blue-400" /></div>}
            {node.name}
          </h2>
          <span className="text-xs text-slate-400 font-mono mt-1 block opacity-60">ID: {jobId}</span>
        </div>
        <button onClick={onClose} className="text-slate-500 hover:text-white hover:bg-slate-700 p-1.5 rounded-lg transition-all">
          <XCircle className="w-5 h-5" />
        </button>
      </div>
      
      <div className="flex-1 overflow-y-auto p-5 space-y-8">
        
        {/* Environment Section */}
        {jobEnv && (
          <div className="space-y-3">
            <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-[0.2em]">Environment Context</h3>
            <div className="bg-slate-900/50 rounded-xl p-4 border border-slate-700/50 space-y-3 text-sm text-slate-300 shadow-inner">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3"><Box className="w-4 h-4 text-blue-400" /><span className="text-slate-400">Runner</span></div>
                <span className="font-mono bg-blue-950/40 text-blue-300 px-2 py-0.5 rounded border border-blue-500/20">{jobEnv.runnerType || 'local'}</span>
              </div>
              {jobEnv.image && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3"><Hash className="w-4 h-4 text-purple-400" /><span className="text-slate-400">Image</span></div>
                  <span className="font-mono text-purple-300 bg-purple-950/40 px-2 py-0.5 rounded border border-purple-500/20 truncate max-w-[150px]" title={jobEnv.image}>{jobEnv.image}</span>
                </div>
              )}
              {jobEnv.containerId && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3"><Activity className="w-4 h-4 text-green-400" /><span className="text-slate-400">Container</span></div>
                  <span className="font-mono text-green-300 bg-green-950/40 px-2 py-0.5 rounded border border-green-500/20">{jobEnv.containerId.substring(0, 8)}</span>
                </div>
              )}
            </div>

            {jobEnv.lifecycleEvents && jobEnv.lifecycleEvents.length > 0 && (
              <div className="mt-4 pl-2 border-l-2 border-slate-700/50">
                <div className="space-y-2">
                  {jobEnv.lifecycleEvents.map((e, idx) => (
                    <div key={idx} className="flex items-center gap-3 text-xs text-slate-400">
                      <CheckCircle2 className="w-3.5 h-3.5 text-green-500/70" />
                      <span className="font-mono">{e.status.replace(/_/g, ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Outputs Section */}
        {jobEnv && jobEnv.outputs && Object.keys(jobEnv.outputs).length > 0 && (
          <div className="space-y-3">
            <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-[0.2em]">Job Outputs</h3>
            <div className="bg-slate-900/50 rounded-xl p-1 border border-slate-700/50">
              {Object.entries(jobEnv.outputs).map(([key, value]) => (
                <div key={key} className="flex items-center justify-between p-3 border-b border-slate-700/50 last:border-0">
                  <span className="font-mono text-xs text-blue-400">{key}</span>
                  <span className="font-mono text-xs text-slate-300 bg-slate-800/80 px-2 py-1 rounded truncate max-w-[180px]" title={value}>{value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Artifacts Section */}
        {jobEnv && jobEnv.artifacts && jobEnv.artifacts.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-[0.2em]">Produced Artifacts</h3>
            <div className="space-y-2">
              {jobEnv.artifacts.map((artifact, idx) => (
                <div key={idx} className="bg-slate-900/50 rounded-xl p-3 border border-slate-700/50 flex justify-between items-center text-sm hover:border-orange-500/30 transition-colors cursor-pointer group">
                  <div className="flex items-center gap-3">
                    <div className="p-1.5 bg-orange-500/10 rounded-lg group-hover:bg-orange-500/20">
                      <HardDrive className="w-4 h-4 text-orange-400" />
                    </div>
                    <span className="font-medium text-slate-200">{artifact.name}</span>
                  </div>
                  {artifact.size !== undefined && (
                    <span className="text-[11px] text-slate-500 font-mono bg-slate-800 px-2 py-0.5 rounded">{(artifact.size / 1024).toFixed(1)} KB</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Steps Section */}
        <div className="space-y-3">
          <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-[0.2em]">Execution Steps</h3>
          <div className="space-y-3 relative">
            <div className="absolute left-3 top-2 bottom-2 w-px bg-slate-700/50 z-0"></div>
            {Object.values(stepDetails).map(step => (
              <div key={step.id} className="relative z-10 bg-slate-900/80 rounded-xl p-4 border border-slate-700/50 shadow-sm ml-8 before:content-[''] before:absolute before:-left-[25px] before:top-5 before:w-[24px] before:h-px before:bg-slate-700/50">
                <div className="absolute -left-[32px] top-3.5 bg-[#090c10] rounded-full p-1 border border-slate-700">
                  {step.status === 'success' ? <CheckCircle2 className="w-3.5 h-3.5 text-green-500" /> :
                   step.status === 'failed' ? <XCircle className="w-3.5 h-3.5 text-red-500" /> :
                   step.status === 'running' ? <Activity className="w-3.5 h-3.5 text-blue-500 animate-pulse" /> :
                   <Clock className="w-3.5 h-3.5 text-slate-500" />}
                </div>
                
                <div className="flex justify-between items-start mb-3">
                  <span className="font-semibold text-slate-200 text-sm">{step.name || step.id}</span>
                  <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full ${
                    step.status === 'success' ? 'bg-green-950/40 text-green-400 border border-green-500/20' :
                    step.status === 'failed' ? 'bg-red-950/40 text-red-400 border border-red-500/20' :
                    step.status === 'running' ? 'bg-blue-950/40 text-blue-400 border border-blue-500/20' :
                    step.status === 'skipped' ? 'bg-slate-800/50 text-slate-400 border border-slate-600/20' :
                    'bg-slate-800 text-slate-500 border border-slate-700/50'
                  }`}>
                    {step.status}
                  </span>
                </div>
                
                <div className="flex gap-2 mt-2 text-xs">
                  {step.durationMs !== undefined && (
                    <div className="flex items-center gap-1.5 text-slate-400 bg-[#05080f]/50 px-2 py-1 rounded border border-slate-800/50">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span className="font-mono">{step.durationMs}ms</span>
                    </div>
                  )}
                  {step.exitCode !== undefined && (
                    <div className="flex items-center gap-1.5 text-slate-400 bg-[#05080f]/50 px-2 py-1 rounded border border-slate-800/50">
                      <TerminalSquare className="w-3 h-3 text-slate-500" />
                      <span className="font-mono">Code {step.exitCode}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {Object.keys(stepDetails).length === 0 && (
              <div className="text-slate-500 italic text-sm ml-8">Awaiting steps...</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
