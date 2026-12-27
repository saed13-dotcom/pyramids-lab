import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  X, Sparkles, Calendar, User, Volume2, Copy, Check, 
  Download, Loader2, FileText, Square
} from 'lucide-react';
import { motion } from 'motion/react';
import { format, subDays } from 'date-fns';
import { toast } from 'react-hot-toast';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { buildAllReportEmployees, resolveReportAuthorName } from '../../utils/userHelpers';

interface AiReportSummarizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  reports: any[];
  users: any[];
  initialDate?: string;
  initialUserId?: string;
}

export default function AiReportSummarizerModal({
  isOpen,
  onClose,
  reports,
  users,
  initialDate,
  initialUserId
}: AiReportSummarizerModalProps) {
  // Filter parameters
  const [selectedDate, setSelectedDate] = useState(() => initialDate || format(subDays(new Date(), 1), 'yyyy-MM-dd'));
  const [selectedUserId, setSelectedUserId] = useState<string>(() => initialUserId || 'all');

  // Sync initial parameters when modal opens
  useEffect(() => {
    if (isOpen) {
      if (initialDate) setSelectedDate(initialDate);
      if (initialUserId) setSelectedUserId(initialUserId);
    }
  }, [isOpen, initialDate, initialUserId]);

  // Generation & Audio state
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const { copied, copy } = useCopyToClipboard({ toastMessage: 'Summary copied to clipboard' });
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const allReportEmployees = useMemo(
    () => buildAllReportEmployees(users, reports),
    [users, reports]
  );

  // Compute matching reports for the selected criteria
  const matchingReports = reports.filter(r => {
    const reportDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
    const dateMatch = reportDate === selectedDate;
    const userMatch = selectedUserId === 'all' || r.uid === selectedUserId;
    return dateMatch && userMatch;
  });

  // Stop audio speech when modal closes
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleGenerateSummary = async () => {
    if (matchingReports.length === 0) {
      toast.error('No reports found for the selected date and engineer.');
      return;
    }

    setLoading(true);
    setSummary(null);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setIsPlayingAudio(false);
    }

    try {
      const selectedUserObj = allReportEmployees.find(u => (u.uid || u.id) === selectedUserId);
      const targetEntity = selectedUserId === 'all' ? 'All Team Members' : (selectedUserObj?.name || 'Selected Engineer');

      const reportsPayload = matchingReports.map(r => ({
        employeeName: resolveReportAuthorName(users, r, reports, 'Former Employee'),
        role: r.userRole || r.role || 'R&D',
        hours: r.hoursWorked || r.hours || 8,
        rating: r.rating || r.confidenceScore || 5,
        accomplishments: r.accomplishments || r.tasksCompleted || 'Not specified',
        planForTomorrow: r.tomorrowGoals || r.planForTomorrow || 'Not specified',
        blockers: r.blockers || 'None'
      }));

      const prompt = `You are the Operations & Performance Intelligence AI Assistant at Smart Pyramids IoT & Hardware Lab.
Analyze and synthesize the engineering daily work reports recorded for date: (${selectedDate}) for target scope: (${targetEntity}).

Report Submissions:
${JSON.stringify(reportsPayload, null, 2)}

Please generate an executive, high-fidelity engineering summary in Markdown with the following clear sections:
1. 📊 **Executive Overview & Performance Metrics**: (Total logged hours, average self-rating confidence, completion pace).
2. ✅ **Key Accomplishments & Delivered Milestones**: (Concrete points of what was achieved and deliverables closed).
3. 🎯 **Upcoming Targets & Next Steps**: (What the team/engineer is tackling next).
4. ⚠️ **Impediments, Dependencies & Blockers**: (Highlight any technical bottlenecks, component shortages, or blocker dependencies with recommended mitigations. If none, confirm explicitly).
5. 💡 **Strategic Technical Guidance**: (Actionable advice for leadership and project delivery).

Maintain an executive, objective, and professional tone with formatted markdown bullet points and structured highlights.`;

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
        throw new Error(data.error || 'Failed to generate AI summary');
      }

      setSummary(data.text || 'No summary text could be parsed.');
      toast.success('AI executive summary generated successfully!');
    } catch (err: any) {
      console.error('Error generating summary:', err);
      toast.error(err?.message || 'Failed to generate summary');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleAudio = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.error('Voice readout is not supported in this browser.');
      return;
    }

    if (isPlayingAudio) {
      window.speechSynthesis.cancel();
      setIsPlayingAudio(false);
      return;
    }

    if (!summary) return;

    // Clean markdown symbols for natural speech synthesis
    const cleanSpeechText = summary
      .replace(/```[\s\S]*?```/g, '')
      .replace(/[#*_~`>[\]()]/g, '')
      .replace(/[•\-|]/g, ' ')
      .trim();

    if (!cleanSpeechText) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanSpeechText.slice(0, 3000));
    utterance.lang = 'en-US';
    utterance.rate = 0.95;
    utterance.pitch = 1.0;

    utterance.onstart = () => setIsPlayingAudio(true);
    utterance.onend = () => setIsPlayingAudio(false);
    utterance.onerror = () => setIsPlayingAudio(false);

    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    toast.success('Reading report summary aloud...');
  };

  const handleCopy = () => {
    if (!summary) return;
    copy(summary);
  };

  const handleDownloadMarkdown = () => {
    if (!summary) return;
    const blob = new Blob([summary], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `report-summary-${selectedDate}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Summary downloaded as markdown file');
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        className="w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
        dir="ltr"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-linear-to-r from-indigo-50 via-purple-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">AI Report Summarizer & Voice Hub</h3>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200">
                  Gemini 2.5 Flash
                </span>
              </div>
              <p className="text-xs text-slate-500">Request intelligence summaries for any past date or specific engineer with voice playback</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-left">
          
          {/* Controls Bar */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              
              {/* Date Selector */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Target Date:</span>
                </label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />

                {/* Quick Presets */}
                <div className="flex items-center gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedDate(format(new Date(), 'yyyy-MM-dd'))}
                    className="px-2 py-1 text-[10px] font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDate(format(subDays(new Date(), 1), 'yyyy-MM-dd'))}
                    className="px-2 py-1 text-[10px] font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    Yesterday
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDate(format(subDays(new Date(), 2), 'yyyy-MM-dd'))}
                    className="px-2 py-1 text-[10px] font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    2 Days Ago
                  </button>
                </div>
              </div>

              {/* Employee Selector */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Target Engineer / Scope:</span>
                </label>
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                >
                  <option value="all">👥 All Team Members (Entire R&D Team)</option>
                  {allReportEmployees.map((u) => {
                    const uid = u.uid || u.id;
                    const name = u.name || u.email || 'Engineer';
                    const role = u.isDeleted ? 'Former Member' : (u.role || 'Member');
                    return (
                      <option key={uid} value={uid}>
                        👤 {name} ({role})
                      </option>
                    );
                  })}
                </select>

                <p className="text-[11px] text-slate-500 mt-2">
                  {matchingReports.length > 0 ? (
                    <span className="text-emerald-600 font-bold">✓ Found {matchingReports.length} report(s) logged</span>
                  ) : (
                    <span className="text-amber-600 font-medium">⚠️ No reports logged for this selection yet</span>
                  )}
                </p>
              </div>

            </div>

            {/* Action Button */}
            <div className="pt-2 flex items-center justify-between border-t border-slate-200/60">
              <span className="text-[11px] text-slate-400">Summaries & blocker audits powered by Gemini AI models</span>
              
              <button
                type="button"
                onClick={handleGenerateSummary}
                disabled={loading || matchingReports.length === 0}
                className="px-5 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-sm shadow-indigo-600/20 flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Analyzing & Summarizing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate AI Summary</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Results Viewport */}
          <div className="bg-slate-50/80 rounded-2xl border border-slate-200 p-5 min-h-[240px] flex flex-col justify-between">
            {summary ? (
              <div className="space-y-4">
                {/* Summary Toolbar */}
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-800">Executive Synthesis Report</span>
                    {isPlayingAudio && (
                      <span className="flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-full animate-pulse">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        Playing audio readout...
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleAudio}
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                        isPlayingAudio 
                          ? 'bg-rose-600 text-white hover:bg-rose-700' 
                          : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
                      }`}
                      title={isPlayingAudio ? 'Stop voice readout' : 'Listen to report summary via audio readout'}
                    >
                      {isPlayingAudio ? (
                        <>
                          <Square className="w-3 h-3 fill-white" />
                          <span>Stop Audio</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Read Aloud</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopy}
                      className="p-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg shadow-2xs transition-colors cursor-pointer"
                      title="Copy summary"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadMarkdown}
                      className="p-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg shadow-2xs transition-colors cursor-pointer"
                      title="Download Markdown file"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Markdown Render Container */}
                <div className="prose prose-slate max-w-none text-xs sm:text-sm text-slate-800 leading-relaxed overflow-x-auto text-left font-sans">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {summary}
                  </ReactMarkdown>
                </div>
              </div>
            ) : loading ? (
              <div className="flex flex-col items-center justify-center p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <p className="text-xs font-bold text-slate-800">Synthesizing work reports and extracting deliverables & blockers...</p>
                <p className="text-[11px] text-slate-400">Processing via Gemini AI with quantitative productivity checks</p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-2">
                <FileText className="w-10 h-10 opacity-30 text-slate-400" />
                <p className="text-xs font-bold text-slate-600">Select a target date & engineer, then click "Generate AI Summary"</p>
                <p className="text-[11px] text-slate-400 max-w-sm">
                  Extract comprehensive performance overviews for any past sprint day or review individual progress without opening every log manually.
                </p>
              </div>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 bg-slate-50/70">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Close
          </button>

          {summary && (
            <button
              type="button"
              onClick={handleToggleAudio}
              className="px-4 py-2 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
            >
              {isPlayingAudio ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{isPlayingAudio ? 'Stop Audio' : 'Listen Aloud'}</span>
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
