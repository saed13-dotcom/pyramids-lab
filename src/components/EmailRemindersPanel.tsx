import React, { useEffect, useMemo, useState } from 'react';
import {
  Mail,
  CheckCircle2,
  AlertTriangle,
  Send,
  KeyRound,
  RefreshCw,
  Clock,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { useAppData } from '../contexts/AppDataContext';
import { useAuth } from '../contexts/AuthContext';
import { sendLateReminderEmails } from '../lib/emailNotifier';

interface SmtpStatus {
  configured: boolean;
  host?: string;
  port?: number;
  user?: string;
  fromEmail?: string;
  validation?: {
    valid: boolean;
    issues?: string[];
  };
}

export default function EmailRemindersPanel() {
  const { isAdmin, profile } = useAuth();
  const { users, tasks, dailyReports } = useAppData();

  const [status, setStatus] = useState<SmtpStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [host, setHost] = useState('smtp.hostinger.com');
  const [port, setPort] = useState('465');
  const [userEmail, setUserEmail] = useState('info@smartpyramids.com');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [testRecipient, setTestRecipient] = useState(profile?.email || 'info@smartpyramids.com');
  const [sendingTest, setSendingTest] = useState(false);
  const [sendingLate, setSendingLate] = useState(false);

  const fetchStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/smtp/status');
      const data = await res.json();
      setStatus(data);
      if (data?.host) setHost(data.host);
      if (data?.port) setPort(String(data.port));
      if (data?.user) setUserEmail(data.user);
    } catch {
      setStatus(null);
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchStatus();
    }
  }, [isAdmin]);

  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const lateEngineers = useMemo(() => {
    const submittedIds = new Set<string>();
    const submittedEmails = new Set<string>();
    for (const r of dailyReports) {
      if (r?.date !== todayStr) continue;
      if (r.uid) submittedIds.add(String(r.uid));
      if (r.userId) submittedIds.add(String(r.userId));
      if (r.userEmail) submittedEmails.add(String(r.userEmail).toLowerCase());
    }

    const active = users.filter((u: any) => {
      if (!u || u.isBlocked || u.role === 'admin') return false;
      const em = String(u.email || '').toLowerCase();
      if (!em || em === 'design@smartpyramids.lab') return false;
      if (em.startsWith('smartpyramids9')) return false;
      return true;
    });

    return active.filter((u: any) => {
      const uid = String(u.uid || u.id || '');
      const legacy = String(u.legacyUid || '');
      const em = String(u.email || '').toLowerCase();
      return !submittedIds.has(uid) && (!legacy || !submittedIds.has(legacy)) && !submittedEmails.has(em);
    });
  }, [users, dailyReports, todayStr]);

  if (!isAdmin) return null;

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() && !status?.configured) {
      toast.error('Please enter the info@smartpyramids.com mailbox password.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/smtp/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: host.trim() || 'smtp.hostinger.com',
          port: Number(port) || 465,
          user: userEmail.trim() || 'info@smartpyramids.com',
          fromEmail: userEmail.trim() || 'info@smartpyramids.com',
          ...(password.trim() ? { pass: password.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (data?.verified) {
        toast.success(data.message || 'SMTP verified with Hostinger!');
        setPassword('');
      } else if (data?.success) {
        toast(data.message || 'SMTP settings saved.', { icon: '⚠️' });
      } else {
        toast.error(data?.error || 'Failed to save SMTP settings.');
      }
      await fetchStatus();
    } catch (err: any) {
      toast.error(err?.message || 'Network error saving SMTP config.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (!testRecipient.trim() || !testRecipient.includes('@')) {
      toast.error('Enter a valid test recipient email.');
      return;
    }
    setSendingTest(true);
    try {
      const res = await fetch('/api/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toEmail: testRecipient.trim() }),
      });
      const data = await res.json();
      if (res.ok && data?.success && !data?.simulated) {
        toast.success(`Test email delivered to ${testRecipient.trim()} from ${userEmail}`);
      } else if (data?.simulated) {
        toast.error('SMTP password is not configured yet. Save the mailbox password first.');
      } else {
        toast.error(data?.error || data?.message || 'Test email failed.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send test email.');
    } finally {
      setSendingTest(false);
    }
  };

  const handleSendLateEmailsNow = async () => {
    if (lateEngineers.length === 0) {
      toast.success('All active engineers have submitted today’s report!');
      return;
    }
    setSendingLate(true);
    try {
      const payload = lateEngineers.map((u: any) => {
        const uid = String(u.uid || u.id || '');
        const pendingTasks = tasks
          .filter(
            (t: any) =>
              (t.assignedTo === uid || t.assignedTo === u.legacyUid) &&
              t.status !== 'Completed'
          )
          .slice(0, 6)
          .map((t: any) => ({ title: t.title, expectedOutput: t.expectedOutput }));
        return {
          id: uid,
          name: u.name || u.email,
          email: u.email,
          pendingTasks,
        };
      });

      const res = await sendLateReminderEmails(payload);
      if (res.ok) {
        if (res.emailDelivered) {
          toast.success(`Overdue reminder emails sent from ${userEmail} to ${payload.length} engineer(s).`);
        } else if (res.warning) {
          toast(res.warning, { icon: '⚠️', duration: 6000 });
        } else {
          toast.success(`In-app reminders sent to ${payload.length} engineer(s). Configure SMTP password to enable email delivery.`);
        }
      } else {
        toast.error(res.error || 'Failed to send overdue reminders.');
      }
    } finally {
      setSendingLate(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#2098D0]/10 text-[#2098D0] flex items-center justify-center">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Email &amp; Automated Reminders ({userEmail})
            </h3>
            <p className="text-xs text-slate-500">
              Sends automated emails on overdue daily reports and immediately after Management reviews a report.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {loadingStatus ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 bg-slate-100 px-3 py-1 rounded-full">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking SMTP...
            </span>
          ) : status?.configured ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
              <CheckCircle2 className="w-3.5 h-3.5" /> Connected ({status.user || userEmail})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
              <AlertTriangle className="w-3.5 h-3.5" /> Mailbox Password Required
            </span>
          )}
          <button
            type="button"
            onClick={fetchStatus}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50"
            title="Refresh SMTP status"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Active Automation Rules Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <div className="text-xs font-bold text-slate-800">Report Review Auto-Email</div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Automatically emails the engineer from <span className="font-semibold text-slate-700">{userEmail}</span> whenever Management updates review status, star rating, or posts a review note.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-bold text-slate-800">
                Late Report Reminders ({todayStr})
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {lateEngineers.length === 0
                  ? 'All active engineers have submitted today.'
                  : `${lateEngineers.length} engineer(s) missing today's report: ${lateEngineers.map((u: any) => u.name).join(', ')}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={sendingLate || lateEngineers.length === 0}
            onClick={handleSendLateEmailsNow}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-45 transition-colors cursor-pointer"
          >
            {sendingLate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Remind Late ({lateEngineers.length})
          </button>
        </div>
      </div>

      {/* Hostinger SMTP Config Form */}
      <form onSubmit={handleSaveConfig} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">SMTP Host</label>
          <input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2098D0]/30"
            placeholder="smtp.hostinger.com"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Port (SSL)</label>
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2098D0]/30"
            placeholder="465"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Sender Mailbox</label>
          <input
            type="email"
            value={userEmail}
            onChange={(e) => setUserEmail(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2098D0]/30"
            placeholder="info@smartpyramids.com"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Mailbox Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2098D0]/30"
            placeholder={status?.configured ? '•••••••• (saved)' : 'Enter Hostinger email password'}
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-[#2098D0] text-white hover:bg-[#1982b3] disabled:opacity-50 transition-colors cursor-pointer"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
          Save &amp; Verify
        </button>
      </form>

      {/* Quick Test Email Row */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
        <span className="text-xs font-semibold text-slate-600">Test Delivery:</span>
        <input
          type="email"
          value={testRecipient}
          onChange={(e) => setTestRecipient(e.target.value)}
          className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 w-64 focus:outline-none focus:ring-2 focus:ring-[#2098D0]/30"
          placeholder="recipient@example.com"
        />
        <button
          type="button"
          disabled={sendingTest}
          onClick={handleSendTest}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {sendingTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          Send Test Email
        </button>
      </div>
    </div>
  );
}
