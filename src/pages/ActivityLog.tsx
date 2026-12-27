import React from 'react';
import ActivityLog from '../components/ActivityLog';
import { Activity } from 'lucide-react';
import { motion } from 'motion/react';

export default function ActivityLogPage() {
  return (
    <div className="space-y-6">
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200/65 pb-6">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight leading-none font-display flex items-center gap-2">
            <Activity className="w-8 h-8 text-accent animate-pulse" /> Team Activity Logs
          </h1>
          <p className="text-slate-500 font-medium text-xs sm:text-sm mt-1.5">
            Detailed chronological record of professional hardware, assembly, and software R&D progress.
          </p>
        </div>
      </header>

      <ActivityLog />
    </div>
  );
}
