import React, { useMemo, useState } from 'react';
import { 
  AlertTriangle, CheckCircle2, Clock, Zap, Users, Package, 
  RefreshCw, ShieldAlert, Wrench, ArrowRight, Check, Sparkles, Send, Loader2
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '../../lib/utils';
import { AiActionService, ActionProposal } from '../../services/aiActionService';
import { toast } from 'react-hot-toast';

interface DiagnosticSolverPanelProps {
  tasks: any[];
  products: any[];
  dailyReports: any[];
  inventory: any[];
  users: any[];
  currentUser?: any;
  onExecuteProposal?: (proposal: ActionProposal) => void;
}

export const DiagnosticSolverPanel: React.FC<DiagnosticSolverPanelProps> = ({
  tasks,
  products,
  dailyReports,
  inventory,
  users,
  currentUser,
  onExecuteProposal
}) => {
  const [filterType, setFilterType] = useState<'all' | 'blockers' | 'overdue' | 'inventory' | 'reports'>('all');
  const [executingId, setExecutingId] = useState<string | null>(null);

  const todayStr = format(new Date(), 'yyyy-MM-dd');

  // Diagnostics computation
  const diagnostics = useMemo(() => {
    // 1. Blocked Tasks
    const blockedTasks = tasks.filter(t => t.blocker || t.isBlocked || t.blockers);

    // 2. Overdue Tasks
    const overdueTasks = tasks.filter(t => {
      if (String(t.status || '').toLowerCase() === 'completed' || !t.dueDate) return false;
      return t.dueDate < todayStr;
    });

    // 3. Reporting Gaps today
    const submittedUids = new Set(dailyReports.filter(r => r.date === todayStr).map(r => r.uid));
    const activeUsers = users.filter(u => !(u as any).disabled);
    const missingReportingUsers = activeUsers.filter(u => !submittedUids.has(u.uid || u.id));

    // 4. Low stock inventory
    const lowStockItems = inventory.filter(i => (i.quantity || 0) <= (i.reorderLevel || 10));

    // 5. Stalled products
    const activeProducts = products.filter(p => (p.status || 'Active') === 'Active');
    const stalledProducts = activeProducts.filter(p => {
      const productTasks = tasks.filter(t => t.productId === p.id || t.productName === p.name);
      const inProgress = productTasks.filter(t => {
        const st = String(t.status || '').toLowerCase().replace(/[\s-]+/g, '_');
        return st === 'in_progress';
      });
      return inProgress.length === 0;
    });

    const totalIssues = blockedTasks.length + overdueTasks.length + lowStockItems.length + (missingReportingUsers.length > 0 ? 1 : 0);

    return {
      blockedTasks,
      overdueTasks,
      missingReportingUsers,
      lowStockItems,
      stalledProducts,
      totalIssues
    };
  }, [tasks, products, dailyReports, inventory, users, todayStr]);

  // Execute quick fix directly
  const handleDirectFix = async (proposal: ActionProposal) => {
    setExecutingId(proposal.id);
    toast.loading(`Executing fix: ${proposal.title}...`, { id: proposal.id });

    try {
      const res = await AiActionService.executeAction(proposal, currentUser);
      if (res.success) {
        toast.success(res.message, { id: proposal.id });
        onExecuteProposal?.({ ...proposal, status: 'executed', result: res.result });
      } else {
        toast.error(`Fix failed: ${res.message}`, { id: proposal.id });
      }
    } catch (e: any) {
      toast.error(e?.message || 'Failed to execute fix', { id: proposal.id });
    } finally {
      setExecutingId(null);
    }
  };

  return (
    <div className="space-y-4 text-left">
      {/* Top Diagnostic Summary Bar */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 relative overflow-hidden shadow-sm">
        <div className="absolute top-0 right-0 w-48 h-48 bg-primary/20 rounded-full blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div>
            <div className="flex items-center gap-2 text-indigo-400 font-bold text-xs uppercase tracking-wider mb-1">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>Real-Time System Diagnostics</span>
            </div>
            <h3 className="text-xl font-bold font-display text-white">
              {diagnostics.totalIssues === 0 ? 'All Systems Healthy' : `${diagnostics.totalIssues} Problem Items Detected`}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Automated telemetry inspecting tasks, daily logs, hardware gates, and inventory stocks.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className={cn(
              "px-3 py-1 rounded-xl text-xs font-extrabold border uppercase",
              diagnostics.totalIssues === 0 
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                : "bg-amber-500/20 text-amber-300 border-amber-500/30"
            )}>
              {diagnostics.totalIssues === 0 ? 'Nominal ✓' : 'Attention Req'}
            </span>
          </div>
        </div>

        {/* Quick KPI Strip */}
        <div className="grid grid-cols-4 gap-2 pt-4 mt-4 border-t border-slate-800/80 text-center">
          <div className="bg-slate-800/50 rounded-xl p-2 border border-slate-800">
            <div className="text-base font-extrabold font-mono text-rose-400 tabular-nums">{diagnostics.blockedTasks.length}</div>
            <div className="text-[10px] text-slate-400 font-semibold uppercase">Blockers</div>
          </div>
          <div className="bg-slate-800/50 rounded-xl p-2 border border-slate-800">
            <div className="text-base font-extrabold font-mono text-amber-400 tabular-nums">{diagnostics.overdueTasks.length}</div>
            <div className="text-[10px] text-slate-400 font-semibold uppercase">Overdue</div>
          </div>
          <div className="bg-slate-800/50 rounded-xl p-2 border border-slate-800">
            <div className="text-base font-extrabold font-mono text-blue-400 tabular-nums">{diagnostics.lowStockItems.length}</div>
            <div className="text-[10px] text-slate-400 font-semibold uppercase">Low Stock</div>
          </div>
          <div className="bg-slate-800/50 rounded-xl p-2 border border-slate-800">
            <div className="text-base font-extrabold font-mono text-purple-400 tabular-nums">{diagnostics.missingReportingUsers.length}</div>
            <div className="text-[10px] text-slate-400 font-semibold uppercase">Log Gaps</div>
          </div>
        </div>
      </div>

      {/* Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setFilterType('all')}
          className={cn(
            "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap",
            filterType === 'all' ? "bg-slate-900 text-white shadow-2xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          )}
        >
          All Issues ({diagnostics.totalIssues})
        </button>
        <button
          type="button"
          onClick={() => setFilterType('blockers')}
          className={cn(
            "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
            filterType === 'blockers' ? "bg-rose-600 text-white shadow-2xs" : "bg-rose-50 text-rose-700 hover:bg-rose-100"
          )}
        >
          <span>Blockers</span>
          <span className="font-mono tabular-nums">({diagnostics.blockedTasks.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterType('overdue')}
          className={cn(
            "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
            filterType === 'overdue' ? "bg-amber-600 text-white shadow-2xs" : "bg-amber-50 text-amber-700 hover:bg-amber-100"
          )}
        >
          <span>Overdue Tasks</span>
          <span className="font-mono tabular-nums">({diagnostics.overdueTasks.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterType('inventory')}
          className={cn(
            "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
            filterType === 'inventory' ? "bg-blue-600 text-white shadow-2xs" : "bg-blue-50 text-blue-700 hover:bg-blue-100"
          )}
        >
          <span>BOM Inventory</span>
          <span className="font-mono tabular-nums">({diagnostics.lowStockItems.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterType('reports')}
          className={cn(
            "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
            filterType === 'reports' ? "bg-purple-600 text-white shadow-2xs" : "bg-purple-50 text-purple-700 hover:bg-purple-100"
          )}
        >
          <span>Missing Reports</span>
          <span className="font-mono tabular-nums">({diagnostics.missingReportingUsers.length})</span>
        </button>
      </div>

      {/* Diagnostics Cards Stream */}
      <div className="space-y-3 max-h-[580px] overflow-y-auto pr-1 no-scrollbar">
        {diagnostics.totalIssues === 0 && (
          <div className="p-8 text-center bg-white border border-slate-200/80 rounded-2xl">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
            <h4 className="text-sm font-bold text-slate-900">Zero active technical bottlenecks</h4>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              All tasks are progressing on schedule, component inventory is sufficient, and daily logs are in order.
            </p>
          </div>
        )}

        {/* 1. Blocked Tasks Diagnoses */}
        {(filterType === 'all' || filterType === 'blockers') && diagnostics.blockedTasks.map(task => {
          const proposal: ActionProposal = {
            id: `fix-blocker-${task.id}`,
            type: 'resolve_blocker',
            title: `Unblock "${task.title}"`,
            description: `Clear recorded impediment and transition status to In Progress`,
            payload: {
              taskId: task.id,
              resolutionNotes: 'Blocker cleared via AI Copilot diagnostic unblock action'
            },
            status: 'pending',
            createdAt: new Date().toISOString()
          };

          return (
            <div key={task.id} className="bg-white p-4 rounded-2xl border border-rose-200/80 shadow-2xs hover:border-rose-300 transition-all space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 uppercase tracking-wide">
                    Task Blocked
                  </span>
                  <span className="text-xs font-semibold text-slate-400 font-mono">Stage: {task.phase || 'EVT'}</span>
                </div>
                <span className="text-[11px] font-bold text-slate-700">Assignee: {task.assignedUserName || 'Member'}</span>
              </div>

              <div>
                <h5 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">{task.title}</h5>
                <div className="mt-1.5 p-2.5 bg-rose-50/70 border border-rose-200/60 rounded-xl text-xs text-rose-900 font-medium">
                  <strong>Impediment:</strong> {task.blocker || task.blockers || 'Roadblock dependencies reported'}
                </div>
              </div>

              {/* 1-Click Fix action */}
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                <span className="text-[10px] text-slate-400 font-medium">Recommended Action: Clear blocker & resume sprint</span>
                <button
                  type="button"
                  onClick={() => handleDirectFix(proposal)}
                  disabled={executingId === proposal.id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {executingId === proposal.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  <span>1-Click Unblock</span>
                </button>
              </div>
            </div>
          );
        })}

        {/* 2. Overdue Tasks Diagnoses */}
        {(filterType === 'all' || filterType === 'overdue') && diagnostics.overdueTasks.map(task => {
          const proposal: ActionProposal = {
            id: `fix-overdue-${task.id}`,
            type: 'create_task',
            title: `Expedite Resolution for "${task.title}"`,
            description: `Priority task to complete overdue deliverable originally due ${task.dueDate}`,
            payload: {
              title: `[EXPEDITE] ${task.title}`,
              description: `High-priority follow-up to unblock overdue deliverable for ${task.assignedUserName || 'team'}.`,
              priority: 'High',
              phase: task.phase || 'EVT',
              dueDate: new Date(Date.now() + 2 * 86400000).toISOString().split('T')[0]
            },
            status: 'pending',
            createdAt: new Date().toISOString()
          };

          return (
            <div key={task.id} className="bg-white p-4 rounded-2xl border border-amber-200/80 shadow-2xs hover:border-amber-300 transition-all space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 uppercase tracking-wide">
                    Overdue Deliverable
                  </span>
                  <span className="text-xs font-semibold text-rose-600 font-mono">Due: {task.dueDate}</span>
                </div>
                <span className="text-[11px] font-bold text-slate-700">{task.assignedUserName || 'Member'}</span>
              </div>

              <div>
                <h5 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">{task.title}</h5>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{task.description || 'Deliverable pending completion'}</p>
              </div>

              {/* 1-Click Fix action */}
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                <span className="text-[10px] text-slate-400 font-medium">Recommended Action: Dispatch expedite sprint task</span>
                <button
                  type="button"
                  onClick={() => handleDirectFix(proposal)}
                  disabled={executingId === proposal.id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {executingId === proposal.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  <span>Create Expedite Task</span>
                </button>
              </div>
            </div>
          );
        })}

        {/* 3. Low Stock Inventory Diagnoses */}
        {(filterType === 'all' || filterType === 'inventory') && diagnostics.lowStockItems.map(item => {
          const proposal: ActionProposal = {
            id: `fix-inv-${item.id}`,
            type: 'create_task',
            title: `Procure Stock: ${item.name} (${item.sku || 'BOM'})`,
            description: `Order component replenish batch. Current stock: ${item.quantity}, Reorder threshold: ${item.reorderLevel}`,
            payload: {
              title: `Procure & Restock: ${item.name}`,
              description: `Urgent procurement for hardware components. Current level: ${item.quantity} vs threshold: ${item.reorderLevel}. Supplier: ${item.supplier || 'Electronics'}.`,
              priority: 'High',
              phase: 'DVT',
              dueDate: new Date(Date.now() + 4 * 86400000).toISOString().split('T')[0]
            },
            status: 'pending',
            createdAt: new Date().toISOString()
          };

          return (
            <div key={item.id} className="bg-white p-4 rounded-2xl border border-blue-200/80 shadow-2xs hover:border-blue-300 transition-all space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 text-blue-800 uppercase tracking-wide">
                  Low Component Stock
                </span>
                <span className="text-xs font-bold text-rose-600 font-mono">
                  {item.quantity} in stock (Min: {item.reorderLevel})
                </span>
              </div>

              <div>
                <h5 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">{item.name}</h5>
                <p className="text-xs text-slate-500 mt-0.5">SKU: <strong className="text-slate-700">{item.sku || 'N/A'}</strong> • Unit Cost: ${item.unitCost || 0}</p>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                <span className="text-[10px] text-slate-400 font-medium">Recommended: Issue hardware procurement ticket</span>
                <button
                  type="button"
                  onClick={() => handleDirectFix(proposal)}
                  disabled={executingId === proposal.id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {executingId === proposal.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Package className="w-3.5 h-3.5" />
                  )}
                  <span>1-Click Restock Task</span>
                </button>
              </div>
            </div>
          );
        })}

        {/* 4. Missing Daily Reports Diagnosis */}
        {(filterType === 'all' || filterType === 'reports') && diagnostics.missingReportingUsers.length > 0 && (
          <div className="bg-white p-4 rounded-2xl border border-purple-200/80 shadow-2xs hover:border-purple-300 transition-all space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 uppercase tracking-wide">
                Missing Daily Logs
              </span>
              <span className="text-xs font-bold text-purple-700 font-mono">
                {diagnostics.missingReportingUsers.length} Pending Today
              </span>
            </div>

            <div>
              <h5 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                {diagnostics.missingReportingUsers.length} Team Members haven't submitted today's standup log
              </h5>
              <p className="text-xs text-slate-500 mt-1">
                Affected: {diagnostics.missingReportingUsers.slice(0, 4).map(u => u.name || u.email).join(', ')}
                {diagnostics.missingReportingUsers.length > 4 ? ` +${diagnostics.missingReportingUsers.length - 4} more` : ''}
              </p>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-[10px] text-slate-400 font-medium">Recommended: Dispatch automated Telegram/Lab notice</span>
              <button
                type="button"
                onClick={() => {
                  const proposal: ActionProposal = {
                    id: `alert-digest-${Date.now()}`,
                    type: 'send_telegram_alert',
                    title: 'Send Standup Reminder Alert',
                    description: `Notify ${diagnostics.missingReportingUsers.length} team members to complete daily reports`,
                    payload: {
                      message: `🔔 Smart Pyramids Lab Reminder: ${diagnostics.missingReportingUsers.length} engineers have not submitted today's daily log (${todayStr}). Please record your hours and deliverables.`
                    },
                    status: 'pending',
                    createdAt: new Date().toISOString()
                  };
                  handleDirectFix(proposal);
                }}
                disabled={executingId !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send Lab Reminder</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
