import React, { useState } from 'react';
import { 
  CheckCircle2, AlertTriangle, Package, CheckSquare, 
  Send, RefreshCw, ArrowRight, Zap, Loader2, ExternalLink, ShieldCheck
} from 'lucide-react';
import { ActionProposal, AiActionService } from '../../services/aiActionService';
import { cn } from '../../lib/utils';
import { toast } from 'react-hot-toast';

interface ActionProposalCardProps {
  proposal: ActionProposal;
  currentUser?: any;
  onExecuted?: (proposal: ActionProposal) => void;
  className?: string;
}

export const ActionProposalCard: React.FC<ActionProposalCardProps> = ({
  proposal: initialProposal,
  currentUser,
  onExecuted,
  className
}) => {
  const [proposal, setProposal] = useState<ActionProposal>(initialProposal);
  const [isExecuting, setIsExecuting] = useState(false);
  const [showPayload, setShowPayload] = useState(false);

  const handleExecute = async () => {
    setIsExecuting(true);
    toast.loading(`Executing action: ${proposal.title}...`, { id: proposal.id });

    try {
      const res = await AiActionService.executeAction(proposal, currentUser);
      if (res.success) {
        toast.success(res.message, { id: proposal.id });
        const updated: ActionProposal = {
          ...proposal,
          status: 'executed',
          result: res.result,
          executedAt: new Date().toISOString()
        };
        setProposal(updated);
        onExecuted?.(updated);
      } else {
        toast.error(`Execution failed: ${res.message}`, { id: proposal.id });
        setProposal(prev => ({ ...prev, status: 'failed', error: res.message }));
      }
    } catch (err: any) {
      toast.error(`Error: ${err?.message || 'Execution error'}`, { id: proposal.id });
      setProposal(prev => ({ ...prev, status: 'failed', error: err?.message }));
    } finally {
      setIsExecuting(false);
    }
  };

  const getActionBadge = () => {
    switch (proposal.type) {
      case 'create_product':
        return {
          icon: <Package className="w-3.5 h-3.5" />,
          label: 'Create Hardware Product',
          color: 'bg-emerald-50 text-emerald-700 border-emerald-200'
        };
      case 'create_task':
        return {
          icon: <CheckSquare className="w-3.5 h-3.5" />,
          label: 'Create Sprint Task',
          color: 'bg-blue-50 text-blue-700 border-blue-200'
        };
      case 'resolve_blocker':
        return {
          icon: <Zap className="w-3.5 h-3.5" />,
          label: 'Resolve Technical Blocker',
          color: 'bg-amber-50 text-amber-700 border-amber-200'
        };
      case 'reassign_task':
        return {
          icon: <RefreshCw className="w-3.5 h-3.5" />,
          label: 'Reassign Task',
          color: 'bg-purple-50 text-purple-700 border-purple-200'
        };
      case 'send_telegram_alert':
        return {
          icon: <Send className="w-3.5 h-3.5" />,
          label: 'Dispatch Telegram Alert',
          color: 'bg-sky-50 text-sky-700 border-sky-200'
        };
      default:
        return {
          icon: <Zap className="w-3.5 h-3.5" />,
          label: 'System Action',
          color: 'bg-slate-50 text-slate-700 border-slate-200'
        };
    }
  };

  const badge = getActionBadge();

  return (
    <div className={cn(
      "rounded-2xl border transition-all overflow-hidden my-3 text-left shadow-2xs",
      proposal.status === 'executed' 
        ? "bg-emerald-50/30 border-emerald-200" 
        : proposal.status === 'failed'
        ? "bg-rose-50/30 border-rose-200"
        : "bg-white border-slate-200/90 hover:border-slate-300",
      className
    )}>
      {/* Top Header Strip */}
      <div className="p-3.5 sm:p-4 flex items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/60">
        <div className="flex items-center gap-2">
          <span className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold border uppercase tracking-wider", badge.color)}>
            {badge.icon}
            <span>{badge.label}</span>
          </span>
          <span className="text-[10px] font-medium text-slate-400">
            Interactive Proposal
          </span>
        </div>

        <div>
          {proposal.status === 'executed' ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
              <span>Executed in App ✓</span>
            </span>
          ) : proposal.status === 'failed' ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-200">
              <AlertTriangle className="w-3 h-3 text-rose-600" />
              <span>Execution Failed</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              <span>Ready to Execute</span>
            </span>
          )}
        </div>
      </div>

      {/* Main Body */}
      <div className="p-3.5 sm:p-4 space-y-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 leading-snug">{proposal.title}</h4>
          <p className="text-xs text-slate-600 mt-1 font-medium leading-relaxed">{proposal.description}</p>
        </div>

        {/* Payload Parameters preview */}
        <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/70 text-xs space-y-1.5 font-mono">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400 font-sans pb-1 border-b border-slate-200/50">
            <span>Action Payload Preview</span>
            <button
              type="button"
              onClick={() => setShowPayload(!showPayload)}
              className="text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
            >
              {showPayload ? 'Collapse JSON' : 'Inspect Raw'}
            </button>
          </div>

          {!showPayload ? (
            <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
              {Object.entries(proposal.payload).slice(0, 4).map(([k, v]) => (
                <div key={k} className="truncate">
                  <span className="text-slate-400 font-semibold">{k}: </span>
                  <span className="text-slate-800 font-bold">{String(v)}</span>
                </div>
              ))}
            </div>
          ) : (
            <pre className="text-[10px] text-slate-700 overflow-x-auto p-2 bg-white rounded-lg border border-slate-200">
              {JSON.stringify(proposal.payload, null, 2)}
            </pre>
          )}
        </div>

        {/* Result message if executed */}
        {proposal.status === 'executed' && (
          <div className="flex items-center gap-2 p-2.5 bg-emerald-50 text-emerald-800 rounded-xl text-xs font-semibold border border-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Updated live database document successfully. Changes are now visible across the app.</span>
          </div>
        )}

        {/* Action Button Strip */}
        <div className="pt-2 flex items-center justify-between gap-3">
          <span className="text-[10px] text-slate-400">
            {proposal.status === 'executed' 
              ? `Completed at ${new Date(proposal.executedAt || Date.now()).toLocaleTimeString()}`
              : 'Applies real-time mutation to Firestore'}
          </span>

          {proposal.status !== 'executed' && (
            <button
              type="button"
              onClick={handleExecute}
              disabled={isExecuting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
            >
              {isExecuting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Executing...</span>
                </>
              ) : (
                <>
                  <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                  <span>Execute Live in App</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
