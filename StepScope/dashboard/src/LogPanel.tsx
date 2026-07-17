import { useEffect, useRef } from 'react';
import { usePipelineStore } from './store';

export function LogPanel() {
  const logs = usePipelineStore(state => state.logs);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  return (
    <div className="flex flex-col h-full bg-[#090c10] text-[#c9d1d9] font-mono text-[13px] rounded-xl overflow-hidden border border-slate-800 shadow-2xl">
      <div className="bg-slate-900/80 backdrop-blur p-3 border-b border-slate-800 text-slate-300 font-semibold flex justify-between items-center z-10 sticky top-0">
        <span className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
          Live Terminal
        </span>
        <span className="text-xs bg-slate-800 px-2 py-1 rounded-full border border-slate-700 text-slate-400">
          {logs.length} lines
        </span>
      </div>
      
      <div className="flex-1 overflow-y-auto p-2">
        {logs.length === 0 && (
          <div className="text-slate-600 italic flex items-center justify-center h-full">Waiting for execution...</div>
        )}
        
        {/* The Log Rows Container */}
        <div className="flex flex-col min-w-max md:min-w-0">
          {logs.map((log, index) => (
            <div key={log.id} className="grid grid-cols-[40px_70px_120px_1fr] sm:grid-cols-[40px_70px_150px_1fr] gap-3 hover:bg-slate-800/50 rounded px-2 py-1 items-start group transition-colors">
              {/* Line Number */}
              <div className="text-slate-600 text-right select-none border-r border-slate-700/50 pr-2 group-hover:text-slate-400 transition-colors">
                {index + 1}
              </div>
              
              {/* Timestamp */}
              <div className="text-slate-500 select-none whitespace-nowrap">
                {new Date(log.timestamp).toLocaleTimeString([], { hour12: false, second: '2-digit' })}
              </div>
              
              {/* Step ID */}
              <div className="text-blue-400/80 select-none truncate" title={log.stepId}>
                [{log.stepId}]
              </div>
              
              {/* Log Message */}
              <div className={`break-words min-w-0 font-medium ${log.type === 'stderr' ? 'text-red-400' : 'text-slate-300 group-hover:text-white'} transition-colors`}>
                {log.text.trimEnd()}
              </div>
            </div>
          ))}
        </div>
        
        <div ref={bottomRef} className="h-4" />
      </div>
    </div>
  );
}
