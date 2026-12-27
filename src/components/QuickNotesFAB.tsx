import React, { useState } from 'react';
import { collection, addDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { 
  StickyNote, 
  X, 
  Send, 
  Lock, 
  Users, 
  Tag, 
  Sparkles,
  Info
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';
import { playTaskSound } from '../lib/sound';
import { ModalShell } from './ui/ModalShell';

const QUICK_TAGS = [
  { label: '🚀 Task Update', text: '[Task Update]: ' },
  { label: '⚠️ Hardware Alert', text: '[Hardware Alert]: ' },
  { label: '💡 Brainstorm', text: '[Brainstorm]: ' },
  { label: '☕ Off-desk / Break', text: '[Break]: ' },
  { label: '📅 Workday Reminder', text: '[Reminder]: ' }
];

export default function QuickNotesFAB() {
  const { profile } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteType, setNoteType] = useState<'personal' | 'team'>('team');
  const [saving, setSaving] = useState(false);

  // If user is not authenticated, don't show the FAB
  if (!profile?.uid) return null;

  const handleAddTag = (text: string) => {
    if (noteText.startsWith(text)) return;
    setNoteText(prev => text + prev);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) {
      toast.error('Please enter some text for your note.');
      return;
    }

    try {
      setSaving(true);
      
      if (noteType === 'personal') {
        // Save to stickyNotes collection
        await addDoc(collection(db, 'stickyNotes'), {
          uid: profile.uid,
          text: noteText.trim(),
          color: 'bg-indigo-50 border-indigo-200 text-indigo-950', // standard style
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        toast.success('Spontaneous personal note saved!');
      } else {
        // Save to activityLogs as a Workday Team Reminder
        await addDoc(collection(db, 'activityLogs'), {
          type: 'announcement',
          userId: profile.uid,
          userName: profile.name,
          userRole: profile.role || 'Member',
          description: noteText.trim(),
          targetId: 'spontaneous',
          targetTitle: 'Workday Reminder',
          timestamp: new Date().toISOString()
        });
        toast.success('Spontaneous team reminder posted to Activity Feed!');
      }

      playTaskSound();
      setNoteText('');
      setIsOpen(false);
    } catch (error: any) {
      toast.error(`Failed to post note: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* Floating Action Button */}
      <div className="fixed bottom-6 right-6 z-40">
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => setIsOpen(true)}
          className="flex items-center gap-2.5 px-4.5 py-3.5 bg-primary text-white rounded-2xl shadow-xl hover:shadow-primary/20 hover:bg-primary-dark transition-all duration-300 font-bold text-sm cursor-pointer border border-primary/20"
        >
          <StickyNote className="w-5 h-5 animate-pulse" />
          <span>Quick Note</span>
        </motion.button>
      </div>

      {/* Modal Overlay */}
      <ModalShell isOpen={isOpen} onClose={() => setIsOpen(false)}>
        {/* Modal Body */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-lg bg-white rounded-3xl p-6 shadow-2xl border border-slate-200/80 overflow-hidden"
        >
              <div className="flex items-start justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-primary/10 text-primary rounded-xl">
                    <Sparkles className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 tracking-tight">Create Spontaneous Note</h3>
                    <p className="text-xs text-slate-400 mt-0.5">Quickly drop a workday note or team update.</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-slate-700 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveNote} className="space-y-4">
                {/* Note Destination / Type */}
                <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200/50">
                  <button
                    type="button"
                    onClick={() => setNoteType('team')}
                    className={`flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all ${
                      noteType === 'team'
                        ? 'bg-white text-slate-900 shadow-sm border border-slate-200/50'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Public Team Reminder</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setNoteType('personal')}
                    className={`flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all ${
                      noteType === 'personal'
                        ? 'bg-white text-slate-900 shadow-sm border border-slate-200/50'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>My Personal Note</span>
                  </button>
                </div>

                {/* Suggestions/Quick Tags */}
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                    <Tag className="w-3 h-3" />
                    <span>Insert Quick Tag</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TAGS.map((tag) => (
                      <button
                        key={tag.label}
                        type="button"
                        onClick={() => handleAddTag(tag.text)}
                        className="px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200/60 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-800 transition-all"
                      >
                        {tag.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Input Area */}
                <div className="space-y-1">
                  <textarea
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    placeholder={
                      noteType === 'team'
                        ? "E.g., Hardware bench 3 is open for testing. Please clean up after use!"
                        : "E.g., Reminder to update V1 firmware documentation by end of day."
                    }
                    rows={4}
                    disabled={saving}
                    className="w-full px-4 py-3 text-sm bg-slate-50 border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary focus:bg-white transition-all resize-none font-medium text-slate-800 placeholder-slate-400"
                  />
                </div>

                {/* Info Tip */}
                <div className="flex items-start gap-2.5 p-3 bg-indigo-50/50 border border-indigo-100/50 rounded-xl text-indigo-950 text-xs font-medium">
                  <Info className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                  <p className="leading-relaxed text-slate-500">
                    {noteType === 'team'
                      ? 'Team reminders are posted instantly to the live activity feed so everyone on the team can stay in sync.'
                      : 'Personal notes are private scratchpads pinned securely directly to your personal dashboard.'}
                  </p>
                </div>

                {/* Footer Buttons */}
                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    disabled={saving}
                    className="px-4 py-2 text-xs font-extrabold text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-xl transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex items-center gap-1.5 px-4.5 py-2.5 bg-primary text-white rounded-xl text-xs font-extrabold shadow-sm hover:bg-primary-dark hover:shadow-primary/10 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{saving ? 'Posting...' : 'Post Note'}</span>
                  </button>
                </div>
              </form>
        </motion.div>
      </ModalShell>
    </>
  );
}
