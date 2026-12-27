import React, { useState, useMemo } from 'react';
import { 
  X, Search, Sparkles, Link2, Unlink, CheckCircle2, Clock, 
  AlertCircle, ChevronDown, ChevronUp, UserCheck, ShieldCheck, 
  Layers, ArrowRight, Filter, Info, Check, ExternalLink, Calendar,
  FileText, Star
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'react-hot-toast';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { Task, DailyReport, User } from '../../types';
import { suggestOpenTasksForReport, FuzzyTaskMatchResult } from '../../utils/reportTaskMatcher';
import { PriorityBadge } from '../ui/PriorityBadge';

interface LinkTaskToReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: DailyReport | null;
  tasks: Task[];
  users: User[];
  phases?: any[];
  onUpdated?: (reportId: string, updatedTaskIds: string[]) => void;
}

export default function LinkTaskToReportModal({
  isOpen,
  onClose,
  report,
  tasks,
  users,
  phases = [],
  onUpdated
}: LinkTaskToReportModalProps) {
  if (!isOpen || !report) return null;

  // Selected task IDs for this report (initially from report.selectedTasks)
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>(() => {
    return Array.isArray(report.selectedTasks) ? [...report.selectedTasks] : [];
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'high_match' | 'assigned_only' | 'linked_only'>('all');
  const [engineerOnly, setEngineerOnly] = useState<boolean>(true);
  const [includeCompleted, setIncludeCompleted] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isReportSnippetExpanded, setIsReportSnippetExpanded] = useState(false);

  // Author information
  const authorUser = useMemo(() => {
    return users.find(u => u.uid === report.uid);
  }, [users, report.uid]);

  const authorDisplayName = authorUser?.name || report.userName || authorUser?.email || 'Engineer';
  const authorRole = authorUser?.role || 'Team Member';

  // Compute fuzzy match suggestions
  const fuzzySuggestions: FuzzyTaskMatchResult[] = useMemo(() => {
    return suggestOpenTasksForReport(report, tasks, users, {
      engineerOnly,
      includeCompleted,
      minConfidence: 0
    });
  }, [report, tasks, users, engineerOnly, includeCompleted]);

  // Filtered suggestions based on active filterMode and live searchQuery
  const filteredSuggestions = useMemo(() => {
    let list = fuzzySuggestions;

    // Search query filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(item => 
        item.task.title.toLowerCase().includes(q) ||
        (item.task.expectedOutput || '').toLowerCase().includes(q) ||
        item.task.id.toLowerCase().includes(q) ||
        item.matchedKeywords.some(kw => kw.toLowerCase().includes(q))
      );
    }

    // Filter pill modes
    if (filterMode === 'high_match') {
      list = list.filter(item => item.confidence >= 50 || selectedTaskIds.includes(item.task.id));
    } else if (filterMode === 'assigned_only') {
      list = list.filter(item => item.isAssignedToAuthor || selectedTaskIds.includes(item.task.id));
    } else if (filterMode === 'linked_only') {
      list = list.filter(item => selectedTaskIds.includes(item.task.id));
    }

    return list;
  }, [fuzzySuggestions, searchQuery, filterMode, selectedTaskIds]);

  // Statistics
  const stats = useMemo(() => {
    const totalOpenForEngineer = tasks.filter(t => t.assignedTo === report.uid && t.status !== 'Completed').length;
    const highMatches = fuzzySuggestions.filter(s => s.confidence >= 55).length;
    const currentlyLinkedCount = selectedTaskIds.length;
    return { totalOpenForEngineer, highMatches, currentlyLinkedCount };
  }, [tasks, report.uid, fuzzySuggestions, selectedTaskIds]);

  // Toggle single task link
  const toggleTaskSelection = (taskId: string) => {
    setSelectedTaskIds(prev => {
      if (prev.includes(taskId)) {
        return prev.filter(id => id !== taskId);
      } else {
        return [...prev, taskId];
      }
    });
  };

  // Quick link all high matches (confidence >= 50%)
  const handleSelectAllHighMatches = () => {
    const highMatchIds = fuzzySuggestions
      .filter(s => s.confidence >= 50)
      .map(s => s.task.id);
    
    setSelectedTaskIds(prev => Array.from(new Set([...prev, ...highMatchIds])));
    toast.success(`Selected ${highMatchIds.length} fuzzy-matched open tasks`);
  };

  // Save changes to Firestore
  const handleSaveLinks = async () => {
    if (!report.id) return;
    setIsSaving(true);

    try {
      // 1. Update report's selectedTasks
      await updateDoc(doc(db, 'dailyReports', report.id), {
        selectedTasks: selectedTaskIds
      });

      // 2. Synchronize tasks' linkedReportIds in parallel
      const tasksToUpdate = tasks.filter(t => {
        const wasLinked = Array.isArray(t.linkedReportIds) && t.linkedReportIds.includes(report.id);
        const shouldBeLinked = selectedTaskIds.includes(t.id);
        return wasLinked !== shouldBeLinked;
      });

      await Promise.all(
        tasksToUpdate.map(async (t) => {
          const currentLinks = Array.isArray(t.linkedReportIds) ? [...t.linkedReportIds] : [];
          let updatedLinks: string[];
          if (selectedTaskIds.includes(t.id)) {
            updatedLinks = Array.from(new Set([...currentLinks, report.id]));
          } else {
            updatedLinks = currentLinks.filter(id => id !== report.id);
          }
          await updateDoc(doc(db, 'tasks', t.id), {
            linkedReportIds: updatedLinks
          });
        })
      );

      toast.success(
        selectedTaskIds.length > 0 
          ? `Successfully linked ${selectedTaskIds.length} task(s) to this report!`
          : 'Report task links updated.'
      );

      if (onUpdated) {
        onUpdated(report.id, selectedTaskIds);
      }

      onClose();
    } catch (error: any) {
      console.error('Error saving task links to daily report:', error);
      toast.error('Failed to update task links: ' + (error?.message || 'Database error'));
    } finally {
      setIsSaving(false);
    }
  };

  const getPhaseName = (phaseId: string) => {
    const ph = phases.find(p => p.id === phaseId);
    return ph ? ph.name : phaseId;
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 15 }}
        transition={{ duration: 0.2 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden border border-slate-200/80 flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-linear-to-r from-slate-900 via-indigo-950 to-slate-900 text-white relative flex-shrink-0">
          <button
            onClick={onClose}
            className="absolute top-5 right-5 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pr-10">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-inner">
                <Link2 className="w-6 h-6 text-indigo-400" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold font-display text-white">
                    Link Task to Daily Report
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-indigo-500/30 text-indigo-200 border border-indigo-400/30 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-indigo-300" />
                    Fuzzy Matcher
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-0.5">
                  Suggesting open tasks based on fuzzy semantic matching with report accomplishments.
                </p>
              </div>
            </div>

            {/* Engineer Info Tag */}
            <div className="flex items-center gap-2.5 bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 text-xs">
              <div className="w-7 h-7 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-xs uppercase shadow-xs">
                {authorDisplayName.charAt(0)}
              </div>
              <div className="text-left">
                <p className="font-bold text-white leading-tight">{authorDisplayName}</p>
                <p className="text-[10px] text-slate-300">{report.date} • {report.hoursWorked || 8} hrs logged</p>
              </div>
            </div>
          </div>

          {/* Report accomplishments preview snippet */}
          <div className="mt-4 pt-3 border-t border-white/10">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="font-bold flex items-center gap-1 text-slate-200">
                <FileText className="w-3.5 h-3.5 text-indigo-400" />
                Report Accomplishments Context:
              </span>
              <button
                type="button"
                onClick={() => setIsReportSnippetExpanded(!isReportSnippetExpanded)}
                className="text-[11px] text-indigo-300 hover:text-white flex items-center gap-1 font-semibold transition-colors"
              >
                <span>{isReportSnippetExpanded ? 'Collapse' : 'Show Details'}</span>
                {isReportSnippetExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>
            
            <p className={`mt-1.5 text-xs text-slate-300 bg-white/5 rounded-xl p-2.5 border border-white/5 leading-relaxed font-sans ${
              isReportSnippetExpanded ? 'whitespace-pre-wrap' : 'line-clamp-2'
            }`}>
              {report.accomplishments || 'No accomplishment text provided.'}
            </p>
          </div>
        </div>

        {/* Smart Matching Stats Banner */}
        <div className="bg-slate-50 border-b border-slate-200/80 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs flex-shrink-0">
          <div className="flex items-center gap-2 text-slate-600">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-semibold text-slate-700">
              Fuzzy Matcher found <span className="font-bold text-indigo-700">{stats.highMatches}</span> relevant matches out of <span className="font-bold text-slate-900">{fuzzySuggestions.length}</span> open tasks.
            </span>
          </div>

          <div className="flex items-center gap-2">
            {stats.highMatches > 0 && (
              <button
                type="button"
                onClick={handleSelectAllHighMatches}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-all cursor-pointer"
              >
                <Check className="w-3 h-3" />
                Select High Matches ({stats.highMatches})
              </button>
            )}

            <span className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">
              {selectedTaskIds.length} Linked
            </span>
          </div>
        </div>

        {/* Filter Controls & Search */}
        <div className="p-4 sm:p-5 border-b border-slate-100 bg-white flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between flex-shrink-0">
          {/* Search bar */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Fuzzy search tasks by title, deliverables, or keywords..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
              >
                ×
              </button>
            )}
          </div>

          {/* Scope toggles & filter chips */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                filterMode === 'all'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Suggestions ({fuzzySuggestions.length})
            </button>

            <button
              type="button"
              onClick={() => setFilterMode('high_match')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                filterMode === 'high_match'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200/60'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              High Matches ({stats.highMatches})
            </button>

            <button
              type="button"
              onClick={() => setFilterMode('linked_only')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                filterMode === 'linked_only'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/60'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              Linked ({selectedTaskIds.length})
            </button>

            {/* Engineer filter toggle */}
            <button
              type="button"
              onClick={() => setEngineerOnly(!engineerOnly)}
              title={engineerOnly ? "Showing tasks assigned to this engineer. Click to show all team tasks." : "Showing all team tasks. Click to restrict to this engineer."}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                engineerOnly
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <UserCheck className="w-3 h-3 text-purple-600" />
              <span>{engineerOnly ? `Assigned to ${authorDisplayName.split(' ')[0]}` : 'All Engineers'}</span>
            </button>
          </div>
        </div>

        {/* Suggestions List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 bg-slate-50/50">
          {filteredSuggestions.length === 0 ? (
            <div className="text-center py-12 px-4 bg-white rounded-2xl border border-dashed border-slate-200">
              <Info className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">No matching tasks found</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                {engineerOnly 
                  ? `There are no open tasks assigned to ${authorDisplayName} matching this filter. Try switching to "All Engineers" or clearing the search query.`
                  : 'Try adjusting your search keywords or toggle completed tasks.'}
              </p>
              {engineerOnly && (
                <button
                  onClick={() => setEngineerOnly(false)}
                  className="mt-3 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200"
                >
                  Search Across All Team Open Tasks
                </button>
              )}
            </div>
          ) : (
            filteredSuggestions.map((item) => {
              const isSelected = selectedTaskIds.includes(item.task.id);
              const isHighConfidence = item.confidence >= 65;
              const isMediumConfidence = item.confidence >= 40 && item.confidence < 65;

              return (
                <div
                  key={item.task.id}
                  onClick={() => toggleTaskSelection(item.task.id)}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer text-left relative ${
                    isSelected
                      ? 'bg-indigo-50/50 border-indigo-300 ring-2 ring-indigo-500/20 shadow-xs'
                      : 'bg-white hover:bg-slate-50/80 border-slate-200 shadow-2xs hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      {/* Checkbox */}
                      <div className="pt-0.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}} // Handled by card click
                          className="w-4.5 h-4.5 rounded-md text-indigo-600 border-slate-300 focus:ring-indigo-500 cursor-pointer"
                        />
                      </div>

                      {/* Task Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                            {item.task.title}
                          </h4>

                          {/* Confidence Score Pill */}
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide border ${
                            isHighConfidence
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : isMediumConfidence
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}>
                            <Sparkles className="w-2.5 h-2.5" />
                            {item.confidence}% Match
                          </span>

                          {/* Task Status */}
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            item.task.status === 'Completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.task.status === 'In Progress'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}>
                            {item.task.status}
                          </span>

                          {/* Priority */}
                          {item.priority && (
                            <PriorityBadge priority={item.priority} className="text-[9px] font-black" />
                          )}
                        </div>

                        {/* Expected Output / Deliverable */}
                        {item.expectedOutput && (
                          <p className="text-xs text-slate-600 font-medium line-clamp-2 mt-1 bg-slate-50/80 p-2 rounded-lg border border-slate-100">
                            <span className="font-bold text-slate-700">Expected Output: </span>
                            {item.expectedOutput}
                          </p>
                        )}

                        {/* Match Rationale & Keywords Badges */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {item.matchReasons.map((reason, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md"
                            >
                              ✓ {reason}
                            </span>
                          ))}

                          {item.matchedKeywords.length > 0 && (
                            <span className="inline-flex items-center text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md">
                              🎯 Keywords: {item.matchedKeywords.join(', ')}
                            </span>
                          )}

                          {item.task.phaseId && (
                            <span className="text-[10px] text-slate-500 font-medium ml-auto">
                              Phase: {getPhaseName(item.task.phaseId)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Quick Link/Unlink Action Button */}
                    <div className="shrink-0 flex items-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleTaskSelection(item.task.id);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                          isSelected
                            ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                            : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Unlink</span>
                          </>
                        ) : (
                          <>
                            <Link2 className="w-3.5 h-3.5" />
                            <span>Link Task</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600 self-start sm:self-auto">
            <span className="font-bold text-slate-900">{selectedTaskIds.length}</span> task(s) selected to link with report
            <span className="text-slate-400 font-mono text-[11px]">({report.id.slice(0, 8)})</span>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveLinks}
              disabled={isSaving}
              className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 transition-all cursor-pointer shadow-sm flex items-center justify-center gap-2"
            >
              {isSaving ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Saving Links...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Apply & Link Tasks ({selectedTaskIds.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
