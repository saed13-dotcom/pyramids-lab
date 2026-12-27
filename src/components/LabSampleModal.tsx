import React, { useState } from 'react';
import { collection, addDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { FlaskConical, X, Send, AlertTriangle, CheckCircle, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'react-hot-toast';
import { emitLabSampleEvent, LabEventPriority } from '../services/labWebhookService';
import { syncReportingSummaryToFirestore } from '../services/reportingSyncService';
import { ModalShell } from './ui/ModalShell';

interface LabSampleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSampleCreated?: (sample: any) => void;
}

export default function LabSampleModal({ isOpen, onClose, onSampleCreated }: LabSampleModalProps) {
  const { profile } = useAuth();
  const [submitting, setSubmitting] = useState(false);

  const [sampleNumber, setSampleNumber] = useState('Sample #245');
  const [testType, setTestType] = useState('Component & Circuit Continuity Inspection');
  const [details, setDetails] = useState('Voltage tolerance and wireless telemetry check');
  const [priority, setPriority] = useState<LabEventPriority>('high');
  const [status, setStatus] = useState('Under Inspection');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sampleNumber.trim()) {
      toast.error('Please enter sample number or code');
      return;
    }

    setSubmitting(true);
    try {
      const sampleData = {
        sampleNumber: sampleNumber.trim(),
        testType: testType.trim(),
        details: details.trim(),
        priority,
        status,
        createdBy: profile?.uid || 'anonymous',
        createdByName: profile?.name || 'Lab Engineer',
        createdAt: new Date().toISOString()
      };

      // 1. Save to Cloud Firestore 'samples' collection
      const docRef = await addDoc(collection(db, 'samples'), sampleData);

      // 2. Automatically sync updated reporting metrics to Firestore /reporting/summary in background
      syncReportingSummaryToFirestore().catch(e => console.warn('Reporting summary sync notice:', e?.message));

      // 3. Dispatch event to Smart Pyramids Lab Webhook
      const webhookRes = await emitLabSampleEvent({
        sampleNumber: sampleNumber.trim(),
        details: `${testType.trim() ? testType.trim() + ' • ' : ''}${details.trim()}`,
        priority,
        link: `${window.location.origin}/tasks`
      });

      if (webhookRes.success) {
        toast.success(`Sample recorded and notification broadcasted ${priority === 'high' ? '🚨' : '✨'}!`);
      } else {
        toast.success('Sample successfully recorded in database!');
        if (webhookRes.error) {
          console.warn('Webhook notice:', webhookRes.error);
        }
      }

      if (onSampleCreated) {
        onSampleCreated({ id: docRef.id, ...sampleData });
      }

      onClose();
    } catch (err: any) {
      console.error('Error creating lab sample:', err);
      toast.error(`Error saving lab sample: ${err?.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} backdropClassName="bg-slate-900/60 backdrop-blur-xs">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-left"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-indigo-50/80 via-white to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20">
              <FlaskConical className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Record New Lab Sample</h3>
              <p className="text-xs text-slate-500">
                Dispatch real-time notification to Telegram via Lab Webhook
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Sample Code / Identifier <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={sampleNumber}
              onChange={(e) => setSampleNumber(e.target.value)}
              placeholder="e.g. Sample #245"
              className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-bold text-slate-800"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as LabEventPriority)}
                className="w-full p-2.5 text-xs rounded-xl border border-slate-200 bg-white font-bold text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              >
                <option value="high">🚨 High Priority</option>
                <option value="normal">Normal Priority</option>
                <option value="low">Low Priority</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Inspection Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              >
                <option value="Under Inspection">Under Inspection</option>
                <option value="Awaiting Calibration">Awaiting Calibration</option>
                <option value="Passed">Passed Testing</option>
                <option value="Needs Re-test">Needs Re-testing</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Test Description / Type
            </label>
            <input
              type="text"
              value={testType}
              onChange={(e) => setTestType(e.target.value)}
              placeholder="e.g. Sensor calibration, wireless testing, power consumption"
              className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium text-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Additional Details (Optional)
            </label>
            <textarea
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Enter technical observations or engineering notes..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium text-slate-800 resize-none"
            />
          </div>

          {/* Webhook Preview Notice */}
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100 flex items-start gap-2.5 text-[11px] text-indigo-900 leading-relaxed">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <span>Automated payload dispatched to:</span>
              <code className="block font-mono text-[10px] text-indigo-700 font-bold mt-0.5" dir="ltr">
                POST https://smartpyramids.com/api/public/lab-webhook
              </code>
              <span className="text-[10px] text-indigo-700">Authenticated via x-lab-secret header with interactive action button.</span>
            </div>
          </div>

          {/* Buttons */}
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-md shadow-indigo-600/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Send className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
              <span>{submitting ? 'Dispatching...' : 'Record Sample & Broadcast'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </ModalShell>
  );
}
