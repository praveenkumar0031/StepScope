import { Handle, Position } from 'reactflow';
import { CheckCircle2, XCircle, Clock, Loader2, Slash } from 'lucide-react';

interface JobNodeProps {
  data: {
    label: string;
    status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  };
}

export function JobNode({ data }: JobNodeProps) {
  let statusColor = '';
  let bgClass = '';
  let Icon = Clock;

  switch (data.status) {
    case 'running':
      statusColor = 'text-blue-400 border-blue-500/50 shadow-[0_0_15px_rgba(59,130,246,0.3)]';
      bgClass = 'bg-blue-950/40';
      Icon = Loader2;
      break;
    case 'success':
      statusColor = 'text-green-400 border-green-500/50 shadow-[0_0_15px_rgba(34,197,94,0.15)]';
      bgClass = 'bg-green-950/30';
      Icon = CheckCircle2;
      break;
    case 'failed':
      statusColor = 'text-red-400 border-red-500/50 shadow-[0_0_15px_rgba(239,68,68,0.2)]';
      bgClass = 'bg-red-950/30';
      Icon = XCircle;
      break;
    case 'skipped':
      statusColor = 'text-slate-400 border-slate-600 border-dashed opacity-70';
      bgClass = 'bg-slate-900/50';
      Icon = Slash;
      break;
    default:
      statusColor = 'text-slate-300 border-slate-700 shadow-md';
      bgClass = 'bg-slate-800/80';
      Icon = Clock;
      break;
  }

  return (
    <div className={`relative px-4 py-3 rounded-xl border-2 backdrop-blur-md transition-all duration-300 hover:scale-[1.02] cursor-pointer min-w-[180px] ${bgClass} ${statusColor}`}>
      <Handle type="target" position={Position.Top} className="w-2 h-2 !bg-slate-500 !border-0" />
      
      <div className="flex items-center gap-3">
        <div className={`shrink-0 ${data.status === 'running' ? 'animate-spin' : ''}`}>
          <Icon className="w-5 h-5" />
        </div>
        <div className="flex flex-col">
          <span className="font-semibold text-sm tracking-wide">{data.label}</span>
          <span className="text-[10px] uppercase tracking-wider opacity-70">{data.status}</span>
        </div>
      </div>
      
      <Handle type="source" position={Position.Bottom} className="w-2 h-2 !bg-slate-500 !border-0" />
    </div>
  );
}
