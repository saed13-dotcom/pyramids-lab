import React, { useState } from 'react';
import { Sparkles, Loader2, RefreshCw, Check, ArrowRight, Wand2, ShieldAlert } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'react-hot-toast';

export type AiDraftTone = 'Constructive' | 'Technical' | 'Sprint Delivery';

export interface AiDraftTargetContext {
  type: 'reply' | 'comment';
  reportId: string;
  reportAuthorName: string;
  reportAuthorRole?: string;
  reportDate?: string;
  hoursWorked?: number;
  accomplishments?: string;
  blockers?: string;
  tomorrowGoals?: string;
  reviewStatus?: string;
  currentCommentsCount?: number;
}

interface AiReviewDraftButtonProps {
  reportContext: AiDraftTargetContext;
  currentInputText?: string;
  onApplyDraft: (draftText: string) => void;
  variant?: 'reply' | 'comment';
  className?: string;
}

export const AiReviewDraftButton: React.FC<AiReviewDraftButtonProps> = ({
  reportContext,
  currentInputText = '',
  onApplyDraft,
  variant = 'reply',
  className = ''
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [tone, setTone] = useState<AiDraftTone>('Constructive');
  const [revisionDirective, setRevisionDirective] = useState<string>('Standard Review');
  const [loading, setLoading] = useState(false);
  const [generatedDraft, setGeneratedDraft] = useState<string | null>(null);

  const toneDescriptions: Record<AiDraftTone, { label: string; tag: string; badge: string }> = {
    'Constructive': {
      label: 'Constructive Coaching',
      tag: 'Supportive leadership, praising closed achievements while probing on dependencies',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    },
    'Technical': {
      label: 'Deep Technical Guidance',
      tag: 'Firm engineering standards, test coverage, hardware lab benchmarks & QA checks',
      badge: 'bg-indigo-50 text-indigo-700 border-indigo-200'
    },
    'Sprint Delivery': {
      label: 'Sprint & Timeline Focus',
      tag: 'Milestone deadlines, velocity, blockers unblocking, sprint board alignment',
      badge: 'bg-amber-50 text-amber-700 border-amber-200'
    }
  };

  const handleGenerate = async (selectedTone = tone, selectedDirective = revisionDirective) => {
    setLoading(true);
    setGeneratedDraft(null);

    try {
      const isReply = variant === 'reply';
      const prompt = `You are a high-performing Engineering Director & Tech Lead at Smart Pyramids Hardware & IoT Systems.
Draft a concise, professional, and actionable ${isReply ? 'official leadership review reply' : 'log comment'} on an engineer's daily work report.

CONTEXT OF REPORT:
- Engineer: ${reportContext.reportAuthorName} (${reportContext.reportAuthorRole || 'Engineer'})
- Date: ${reportContext.reportDate || 'Today'}
- Hours Logged: ${reportContext.hoursWorked || 8}h
- Accomplishments Reported:
"""${reportContext.accomplishments || 'None listed'}"""
- Blockers / Roadblocks:
"""${reportContext.blockers || 'None listed'}"""
- Tomorrow's Target:
"""${reportContext.tomorrowGoals || 'None listed'}"""
- Current Status: ${reportContext.reviewStatus || 'Pending'}
- Review Directive: ${selectedDirective}
${currentInputText?.trim() ? `- Existing user notes to incorporate: "${currentInputText.trim()}"` : ''}

DESIRED TONE & OBJECTIVE:
Tone: "${selectedTone}"
- If "Constructive": Be encouraging, acknowledge the effort clearly, and suggest constructive enhancements or checks without being patronizing.
- If "Technical": Focus on technical accuracy, hardware testing protocols, firmware validation, edge cases, code review, or lab instruments verification.
- If "Sprint Delivery": Focus on unblocking blockers, milestone deadlines, sprint deliverables, dependency handover, and immediate next steps.

INSTRUCTIONS:
1. Write directly in first person as the reviewer/lead (no preface, no "Here is a draft:", no quotation marks around output).
2. Keep it between 2 to 4 impactful sentences (or 1 succinct bulleted action list) that can be posted immediately.
3. If blockers are mentioned, address them explicitly with actionable advice or unblocking steps.
4. If status is "Needs Revision" or directive is "Request Revision", explain specifically what additional details or tests are required before sign-off.`;

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: prompt,
          model: 'gemini-4-hydrogen',
          mode: 'general'
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate AI draft');
      }

      const text = (data.text || '').trim();
      setGeneratedDraft(text);
      toast.success(`Generated ${selectedTone} draft`);
    } catch (err: any) {
      console.error('Error drafting review with AI:', err);
      toast.error(err?.message || 'Could not draft review reply');
    } finally {
      setLoading(false);
    }
  };

  const handleApply = () => {
    if (!generatedDraft) return;
    onApplyDraft(generatedDraft);
    setIsOpen(false);
    toast.success('Inserted AI draft into input');
  };

  const isReply = variant === 'reply';

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen && !generatedDraft) {
            handleGenerate(tone, revisionDirective);
          }
        }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer shadow-2xs select-none ${
          isReply
            ? 'bg-gradient-to-r from-indigo-50 to-purple-50 text-indigo-700 hover:from-indigo-100 hover:to-purple-100 border border-indigo-200/80'
            : 'bg-gradient-to-r from-slate-50 to-indigo-50 text-slate-700 hover:text-indigo-700 hover:from-indigo-50 hover:to-indigo-100 border border-slate-200'
        }`}
        title={`Draft ${isReply ? 'official leadership review' : 'comment'} using AI`}
      >
        <Sparkles className="w-3.5 h-3.5 text-indigo-600 animate-pulse" />
        <span className="hidden sm:inline">Smart Draft AI</span>
        <span className="sm:hidden">AI</span>
      </button>

      {/* Popover Drafting Palette */}
      <AnimatePresence>
        {isOpen && (
          <>
            {/* Backdrop click away */}
            <div
              className="fixed inset-0 z-40 bg-black/10 backdrop-blur-[1px]"
              onClick={() => setIsOpen(false)}
            />

            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.15 }}
              className="absolute bottom-full right-0 mb-2 w-80 sm:w-96 z-50 bg-white rounded-2xl shadow-2xl border border-indigo-100 p-4 text-left"
              style={{ maxHeight: '85vh', overflowY: 'auto' }}
            >
              {/* Header */}
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                    <Wand2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <span>AI {isReply ? 'Review' : 'Comment'} Generator</span>
                    </h5>
                    <p className="text-[10px] text-slate-400">
                      Context: {reportContext.reportAuthorName} ({reportContext.reviewStatus || 'Submitted'})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center text-xs"
                >
                  ✕
                </button>
              </div>

              {/* Tone Selector */}
              <div className="space-y-1.5 mb-3">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Select Feedback Tone:
                </label>
                <div className="grid grid-cols-3 gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200/80">
                  {(['Constructive', 'Technical', 'Sprint Delivery'] as AiDraftTone[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTone(t);
                        handleGenerate(t, revisionDirective);
                      }}
                      className={`px-2 py-1.5 rounded-lg text-[10px] font-bold transition-all text-center cursor-pointer ${
                        tone === t
                          ? 'bg-white text-indigo-700 shadow-2xs border border-indigo-100 font-extrabold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-slate-500 italic px-1">
                  {toneDescriptions[tone].tag}
                </p>
              </div>

              {/* Revision Directive Quick Toggles */}
              <div className="space-y-1.5 mb-3">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                  <span>Revision Focus:</span>
                  {reportContext.reviewStatus === 'Needs Revision' && (
                    <span className="text-[9px] font-bold text-rose-600 flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> Marked Needs Revision
                    </span>
                  )}
                </label>
                <div className="flex flex-wrap gap-1">
                  {[
                    { id: 'Standard Review', label: 'Balanced Feedback' },
                    { id: 'Approve & Praise', label: '✅ Validate Work' },
                    { id: 'Request Revision', label: '🔄 Ask Revisions' },
                    { id: 'Unblock Roadblock', label: '⚡ Resolve Blocker' }
                  ].map((dir) => (
                    <button
                      key={dir.id}
                      type="button"
                      onClick={() => {
                        setRevisionDirective(dir.id);
                        handleGenerate(tone, dir.id);
                      }}
                      className={`px-2 py-1 text-[10px] rounded-lg font-medium border transition-colors cursor-pointer ${
                        revisionDirective === dir.id
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-700 font-bold'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {dir.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* AI Draft Output Preview */}
              <div className="mb-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Drafted Message
                  </span>
                  {generatedDraft && !loading && (
                    <button
                      type="button"
                      onClick={() => handleGenerate(tone, revisionDirective)}
                      className="text-[10px] text-indigo-600 hover:text-indigo-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Regenerate
                    </button>
                  )}
                </div>

                <div className="min-h-[85px] max-h-[140px] overflow-y-auto p-2.5 rounded-xl bg-slate-50 border border-slate-200/90 text-xs text-slate-800 font-medium whitespace-pre-wrap leading-relaxed relative">
                  {loading ? (
                    <div className="h-20 flex flex-col items-center justify-center gap-2 text-indigo-600">
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span className="text-[11px] font-semibold text-slate-500">Drafting review reply with AI...</span>
                    </div>
                  ) : generatedDraft ? (
                    generatedDraft
                  ) : (
                    <span className="text-slate-400 italic">Click generate to draft a response...</span>
                  )}
                </div>
              </div>

              {/* Actions Footer */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApply}
                  disabled={!generatedDraft || loading}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Insert into Input</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
