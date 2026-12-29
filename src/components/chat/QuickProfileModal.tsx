import React from 'react';
import { motion } from 'motion/react';
import { CheckSquare, Mail, MessageSquare, X } from 'lucide-react';
import UserAvatar from '../ui/UserAvatar';
import { cn } from '../../lib/utils';

interface QuickProfileModalProps {
  member: any;
  isOnline: boolean;
  isSelf: boolean;
  openTasks: any[];
  onClose: () => void;
  onStartDm: (uid: string) => void;
  onOpenTask: (taskId: string) => void;
}

export default function QuickProfileModal({
  member,
  isOnline,
  isSelf,
  openTasks,
  onClose,
  onStartDm,
  onOpenTask,
}: QuickProfileModalProps) {
  if (!member) return null;
  const uid = member.uid || member.id;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.94, y: 10 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.94, y: 10 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
      >
        {/* Top Banner */}
        <div className="h-20 bg-gradient-to-r from-[#070D19] via-[#0E223D] to-[#2098D0]/80 relative px-4 pt-3 flex justify-end items-start">
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-black/25 hover:bg-black/45 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-5 -mt-10 relative">
          <div className="flex items-end justify-between gap-3">
            <div className="relative">
              <UserAvatar
                user={member}
                sizeClass="w-16 h-16"
                textClass="text-lg"
                className="ring-4 ring-white shadow-md"
              />
              <span
                className={cn(
                  'w-4 h-4 rounded-full border-2 border-white absolute bottom-0 right-0',
                  isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                )}
              />
            </div>
            <span
              className={cn(
                'px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider border',
                isOnline
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              )}
            >
              {isOnline ? '● Online' : 'Offline'}
            </span>
          </div>

          <div className="mt-3">
            <h3 className="text-base font-extrabold text-slate-900">
              {member.name || member.email}
            </h3>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500">
              <span className="px-2 py-0.5 rounded-md bg-sky-50 text-[#116b96] font-bold uppercase text-[10px] border border-sky-200/80">
                {member.role || 'Engineer'}
              </span>
              {member.email && (
                <span className="inline-flex items-center gap-1 text-[11px] truncate">
                  <Mail className="w-3 h-3 text-slate-400" />
                  {member.email}
                </span>
              )}
            </div>
          </div>

          {/* Open Tasks Snapshot */}
          <div className="mt-4 p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-extrabold text-slate-700 inline-flex items-center gap-1.5">
                <CheckSquare className="w-3.5 h-3.5 text-[#2098D0]" />
                Active Tasks ({openTasks.length})
              </span>
            </div>
            {openTasks.length === 0 ? (
              <p className="text-[11px] text-slate-400">No open tasks assigned right now.</p>
            ) : (
              <div className="space-y-1.5">
                {openTasks.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTask(t.id);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-xl bg-white hover:bg-sky-50 border border-slate-200/80 text-[11px] font-semibold text-slate-700 hover:text-[#116b96] truncate transition-colors cursor-pointer"
                  >
                    • {t.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isSelf && uid && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartDm(uid);
              }}
              className="mt-4 w-full py-2.5 px-4 rounded-2xl bg-[#2098D0] hover:bg-[#1982b4] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer active:scale-[0.98]"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Send Direct Message (DM)</span>
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
