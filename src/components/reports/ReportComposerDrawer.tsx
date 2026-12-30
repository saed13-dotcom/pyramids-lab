import React, { useEffect } from 'react';
import {
  X,
  ClipboardCheck,
  Send,
  Loader2,
  Upload,
  FileText,
  GitBranch,
  Check,
  MessageSquare,
  AlertTriangle,
  CheckSquare,
  Package,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';

export interface OpenChatThreadOption {
  id: string;
  label: string;
  kind: 'channel' | 'dm';
}

export interface ReportFormState {
  date: string;
  productTag: string;
  productTags: string[];
  revisionRef: string;
  hoursWorked: number;
  checkIn: string;
  checkOut: string;
  accomplishments: string;
  blockers: string;
  blockerSeverity: 'none' | 'P1' | 'P0';
  selectedTasks: string[];
  attachments: any[];
  confidenceScore: number;
  tomorrowGoals: string;
  linkedChatThreadId: string;
  linkedChatThreadLabel: string;
}

const CONFIDENCE_OPTIONS = [
  { value: 1, label: 'Blocked', activeClass: 'bg-rose-600 text-white border-rose-600' },
  { value: 2, label: 'Slow', activeClass: 'bg-orange-500 text-white border-orange-500' },
  { value: 3, label: 'Steady', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 4, label: 'Good', activeClass: 'bg-[#2098D0] text-white border-[#2098D0]' },
  { value: 5, label: 'Smooth', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
];

const SHIFT_PRESETS = [
  { label: '9–5', in: '09:00', out: '17:00' },
  { label: '10–6', in: '10:00', out: '18:00' },
  { label: '8–4', in: '08:00', out: '16:00' },
];

function calculateDuration(checkInStr: string, checkOutStr: string): number {
  if (!checkInStr || !checkOutStr) return 0;
  const [inH, inM] = checkInStr.split(':').map(Number);
  const [outH, outM] = checkOutStr.split(':').map(Number);
  if ([inH, inM, outH, outM].some((n) => Number.isNaN(n))) return 0;
  let diff = outH * 60 + outM - (inH * 60 + inM);
  if (diff < 0) diff += 24 * 60;
  return Math.round((diff / 60) * 10) / 10;
}

interface ReportComposerDrawerProps {
  isOpen: boolean;
  isEditing: boolean;
  report: ReportFormState;
  onChange: React.Dispatch<React.SetStateAction<ReportFormState>>;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  isSubmitting: boolean;
  productTrackOptions: string[];
  openTaskOptions: any[];
  taskScope: 'mine' | 'all';
  onTaskScopeChange: (scope: 'mine' | 'all') => void;
  onToggleTask: (task: any, checked: boolean) => void;
  chatThreadOptions: OpenChatThreadOption[];
  uploadProgress: number | null;
  uploadError: string | null;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveAttachment: (index: number) => void;
  isAdmin: boolean;
}

export default function ReportComposerDrawer({
  isOpen,
  isEditing,
  report,
  onChange,
  onClose,
  onSubmit,
  isSubmitting,
  productTrackOptions,
  openTaskOptions,
  taskScope,
  onTaskScopeChange,
  onToggleTask,
  chatThreadOptions,
  uploadProgress,
  uploadError,
  onFileUpload,
  onRemoveAttachment,
  isAdmin,
}: ReportComposerDrawerProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const toggleProductTag = (tag: string) => {
    onChange((prev) => {
      const current = Array.isArray(prev.productTags) ? prev.productTags : [];
      const exists = current.includes(tag);
      const nextTags = exists ? current.filter((t) => t !== tag) : [...current, tag];
      return {
        ...prev,
        productTags: nextTags,
        productTag: nextTags.join(', '),
      };
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
          >
            {/* Fixed Dark SPX Header */}
            <div className="px-5 py-4 bg-[#070D19] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="p-2 rounded-xl bg-[#2098D0]/20 text-[#5CC2F2] border border-[#2098D0]/30 shrink-0">
                  <ClipboardCheck className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold tracking-tight text-white truncate">
                    {isEditing ? 'Edit Daily Report' : 'New Daily Engineering Report'}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Select one or more products, check off tasks, and publish.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-2.5 py-1 rounded-full bg-[#2098D0]/20 border border-[#2098D0]/40 text-[#5CC2F2] text-xs font-extrabold tabular-nums">
                  {report.hoursWorked}h
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close report composer"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Form Body */}
            <form
              id="daily-report-composer-form"
              onSubmit={onSubmit}
              className="flex-1 overflow-y-auto p-5 space-y-5 custom-scrollbar"
            >
              {/* Section 1: Multi-Product Chip Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-[#2098D0]" />
                    <span>Products Worked On (Multi-Select)</span>
                  </label>
                  {report.productTags.length > 0 && (
                    <span className="text-[10px] font-bold text-[#116b96] bg-sky-50 px-2 py-0.5 rounded-full border border-sky-200/70">
                      {report.productTags.length} selected
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {productTrackOptions.map((opt) => {
                    const selected = report.productTags.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleProductTag(opt)}
                        className={cn(
                          'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer',
                          selected
                            ? 'bg-[#070D19] text-white border-[#070D19] shadow-xs'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100'
                        )}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-[#5CC2F2]" />}
                        <span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section 2: Date & Shift */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={report.date}
                    onChange={(e) => onChange((prev) => ({ ...prev, date: e.target.value }))}
                    className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-2.5 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Check-In
                  </label>
                  <input
                    type="time"
                    required
                    value={report.checkIn}
                    onChange={(e) => {
                      const checkIn = e.target.value;
                      onChange((prev) => ({
                        ...prev,
                        checkIn,
                        hoursWorked: calculateDuration(checkIn, prev.checkOut),
                      }));
                    }}
                    className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-2.5 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Check-Out
                  </label>
                  <input
                    type="time"
                    required
                    value={report.checkOut}
                    onChange={(e) => {
                      const checkOut = e.target.value;
                      onChange((prev) => ({
                        ...prev,
                        checkOut,
                        hoursWorked: calculateDuration(prev.checkIn, checkOut),
                      }));
                    }}
                    className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-2.5 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
                <div className="sm:col-span-3 flex items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-bold text-slate-400 mr-1">Quick Shift:</span>
                  {SHIFT_PRESETS.map((preset) => {
                    const active = report.checkIn === preset.in && report.checkOut === preset.out;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          onChange((prev) => ({
                            ...prev,
                            checkIn: preset.in,
                            checkOut: preset.out,
                            hoursWorked: calculateDuration(preset.in, preset.out),
                          }))
                        }
                        className={cn(
                          'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer',
                          active
                            ? 'bg-[#070D19] text-white border-[#070D19]'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section 3: Accomplishments + Commit/PCB Rev */}
              <div className="space-y-2">
                <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider block">
                  Accomplishments *
                </label>
                <textarea
                  required
                  rows={4}
                  placeholder="What did you build, test, debug, or ship today?"
                  value={report.accomplishments}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, accomplishments: e.target.value }))
                  }
                  className="block w-full text-xs sm:text-sm font-medium text-slate-800 border border-slate-200 rounded-xl p-3 bg-white focus:outline-none focus:border-[#2098D0] focus:ring-1 focus:ring-[#2098D0] leading-relaxed placeholder:text-slate-400"
                />
                <div className="relative">
                  <GitBranch className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Optional Git commit / PCB rev (e.g. a03a3dc · Smart Switch Rev2)"
                    value={report.revisionRef}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, revisionRef: e.target.value }))
                    }
                    className="block w-full pl-8 pr-3 py-2 text-[11px] font-mono text-slate-700 border border-slate-200 rounded-xl bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
              </div>

              {/* Section 4: Tasks Worked On */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Tasks Worked On ({report.selectedTasks.length})</span>
                  </label>
                  <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/70">
                    <button
                      type="button"
                      onClick={() => onTaskScopeChange('mine')}
                      className={cn(
                        'px-2.5 py-0.5 rounded-md text-[10px] font-bold cursor-pointer',
                        taskScope === 'mine' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                      )}
                    >
                      My Tasks
                    </button>
                    <button
                      type="button"
                      onClick={() => onTaskScopeChange('all')}
                      className={cn(
                        'px-2.5 py-0.5 rounded-md text-[10px] font-bold cursor-pointer',
                        taskScope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                      )}
                    >
                      All Open
                    </button>
                  </div>
                </div>
                <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50 p-2 space-y-1 custom-scrollbar">
                  {openTaskOptions.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-3">
                      No open tasks in this view.
                    </p>
                  ) : (
                    openTaskOptions.map((task) => {
                      const checked = report.selectedTasks.includes(task.id);
                      return (
                        <label
                          key={task.id}
                          className={cn(
                            'flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors',
                            checked
                              ? 'bg-sky-50 border border-sky-200 text-slate-900 font-semibold'
                              : 'hover:bg-white text-slate-700'
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => onToggleTask(task, e.target.checked)}
                            className="rounded border-slate-300 text-[#2098D0] focus:ring-[#2098D0]"
                          />
                          <span className="truncate flex-1">{task.title}</span>
                          {task.status === 'Blocked' && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 shrink-0">
                              Blocked
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Section 5: Blockers & Tomorrow Plan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      <span>Blockers</span>
                    </label>
                    <div className="flex gap-1">
                      {(['none', 'P1', 'P0'] as const).map((sev) => (
                        <button
                          key={sev}
                          type="button"
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              blockerSeverity: sev,
                              blockers: sev === 'none' ? 'None' : prev.blockers === 'None' ? '' : prev.blockers,
                            }))
                          }
                          className={cn(
                            'px-2 py-0.5 rounded text-[10px] font-extrabold uppercase border cursor-pointer',
                            report.blockerSeverity === sev
                              ? sev === 'P0'
                                ? 'bg-rose-600 text-white border-rose-600'
                                : sev === 'P1'
                                  ? 'bg-amber-500 text-white border-amber-500'
                                  : 'bg-slate-800 text-white border-slate-800'
                              : 'bg-white text-slate-500 border-slate-200'
                          )}
                        >
                          {sev === 'none' ? 'None' : sev}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="None — or describe the blocker..."
                    value={report.blockers}
                    onChange={(e) => {
                      const val = e.target.value;
                      onChange((prev) => ({
                        ...prev,
                        blockers: val,
                        blockerSeverity:
                          val.trim() && val.trim().toLowerCase() !== 'none'
                            ? prev.blockerSeverity === 'none'
                              ? 'P1'
                              : prev.blockerSeverity
                            : 'none',
                      }));
                    }}
                    className="block w-full text-xs text-slate-800 border border-slate-200 rounded-xl p-2.5 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider block">
                    Tomorrow&apos;s Plan
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Key next step for tomorrow..."
                    value={report.tomorrowGoals}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, tomorrowGoals: e.target.value }))
                    }
                    className="block w-full text-xs text-slate-800 border border-slate-200 rounded-xl p-2.5 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
              </div>

              {/* Section 6: Link to Open Chat Conversation */}
              <div className="p-3.5 rounded-2xl bg-sky-50/60 border border-sky-200/70 space-y-2">
                <label className="text-[11px] font-extrabold text-[#116b96] uppercase tracking-wider flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#2098D0]" />
                  <span>Link to Open Chat Conversation (Optional)</span>
                </label>
                <select
                  value={report.linkedChatThreadId}
                  onChange={(e) => {
                    const id = e.target.value;
                    const opt = chatThreadOptions.find((t) => t.id === id);
                    onChange((prev) => ({
                      ...prev,
                      linkedChatThreadId: id,
                      linkedChatThreadLabel: opt?.label || '',
                    }));
                  }}
                  className="block w-full text-xs font-semibold text-slate-800 border border-sky-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                >
                  <option value="">No linked chat conversation</option>
                  {chatThreadOptions.map((thread) => (
                    <option key={thread.id} value={thread.id}>
                      {thread.kind === 'channel' ? `# ${thread.label}` : `💬 DM: ${thread.label}`}
                    </option>
                  ))}
                </select>
              </div>

              {/* Section 7: Confidence + Attachments */}
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider block">
                    Progress Confidence
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {CONFIDENCE_OPTIONS.map((opt) => {
                      const active = report.confidenceScore === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            onChange((prev) => ({ ...prev, confidenceScore: opt.value }))
                          }
                          className={cn(
                            'py-2 rounded-xl border text-center transition-all cursor-pointer',
                            active
                              ? opt.activeClass
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          )}
                        >
                          <div className="text-xs font-black leading-none">{opt.value}</div>
                          <div className="text-[9px] font-semibold mt-0.5 truncate px-0.5">
                            {opt.label}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-xl bg-slate-50/60 hover:bg-slate-100/70 cursor-pointer transition-colors">
                    <span className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      <Upload className="w-4 h-4 text-[#2098D0]" />
                      <span>Attach files / logs / schematics</span>
                    </span>
                    <span className="text-[10px] font-bold text-slate-400">Browse</span>
                    <input type="file" className="hidden" onChange={onFileUpload} multiple />
                  </label>

                  {uploadProgress !== null && (
                    <div className="space-y-1">
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#2098D0] transition-all"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                      <p className="text-[10px] font-bold text-slate-400">
                        Uploading {Math.round(uploadProgress)}%
                      </p>
                    </div>
                  )}

                  {uploadError && (
                    <p className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {uploadError}
                    </p>
                  )}

                  {report.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {report.attachments.map((att, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700"
                        >
                          <FileText className="w-3 h-3 text-[#2098D0]" />
                          <span className="max-w-[160px] truncate">{att.name}</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => onRemoveAttachment(idx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </form>

            {/* Fixed Bottom Submit Footer — Always Visible! */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="daily-report-composer-form"
                disabled={isSubmitting || uploadProgress !== null}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-6 rounded-xl text-xs font-extrabold text-white bg-[#2098D0] hover:bg-[#1b84b6] disabled:opacity-50 transition-colors cursor-pointer shadow-sm"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {isSubmitting
                    ? 'Saving...'
                    : uploadProgress !== null
                      ? 'Uploading...'
                      : isEditing
                        ? 'Save Changes'
                        : 'Publish Report'}
                </span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
