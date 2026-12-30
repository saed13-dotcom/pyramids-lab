import React, { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { Task } from '../types';
import { useNavigate } from 'react-router-dom';
import { 
  CheckCircle, 
  Circle, 
  Coffee, 
  Monitor, 
  AlertCircle, 
  Calendar, 
  Users, 
  TrendingUp, 
  Activity,
  Zap,
  Briefcase,
  RefreshCw,
  MessageSquare,
  Search,
  Sparkles,
  Edit3,
  Clock,
  Check,
  Palette,
  Shield,
  Wrench,
  Cpu,
  Cloud,
  Plus
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'react-hot-toast';
import { playTaskSound } from '../lib/sound';
import { getInitials, getStableColor } from '../utils/avatarHelpers';
import { UserAvatar } from './ui/UserAvatar';

interface TeamAvailabilityFocusProps {
  users: any[];
  tasks: Task[];
  onRefresh?: () => void;
  onAddMember?: () => void;
  onAddDesigner?: () => void;
}

export type AvailabilityStatus = 'Available' | 'Focus Mode' | 'In a Meeting' | 'Away' | 'Offline';

interface StatusConfig {
  label: string;
  color: string;
  bg: string;
  border: string;
  text: string;
  icon: React.ReactNode;
}

export const STATUS_MAP: Record<AvailabilityStatus, StatusConfig> = {
  'Available': {
    label: 'Available',
    color: '#10b981', // emerald
    bg: 'bg-emerald-50/80',
    border: 'border-emerald-200/60',
    text: 'text-emerald-700',
    icon: <Activity className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />
  },
  'Focus Mode': {
    label: 'Focus Mode',
    color: '#8b5cf6', // violet
    bg: 'bg-violet-50/80',
    border: 'border-violet-200/60',
    text: 'text-violet-700',
    icon: <Zap className="w-3.5 h-3.5 text-violet-600" />
  },
  'In a Meeting': {
    label: 'In a Meeting',
    color: '#f59e0b', // amber
    bg: 'bg-amber-50/80',
    border: 'border-amber-200/60',
    text: 'text-amber-700',
    icon: <Briefcase className="w-3.5 h-3.5 text-amber-600" />
  },
  'Away': {
    label: 'Away',
    color: '#3b82f6', // blue
    bg: 'bg-blue-50/80',
    border: 'border-blue-200/60',
    text: 'text-blue-700',
    icon: <Coffee className="w-3.5 h-3.5 text-blue-600" />
  },
  'Offline': {
    label: 'Offline',
    color: '#64748b', // slate
    bg: 'bg-slate-50/80',
    border: 'border-slate-200/60',
    text: 'text-slate-600',
    icon: <Monitor className="w-3.5 h-3.5 text-slate-500" />
  }
};



export default function TeamAvailabilityFocus({ users, tasks, onRefresh, onAddMember, onAddDesigner }: TeamAvailabilityFocusProps) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [updating, setUpdating] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  
  // Custom status note
  const currentUserDoc = users.find(u => u.id === profile?.uid || u.uid === profile?.uid || u.email === profile?.email);
  const [customNote, setCustomNote] = useState<string>(currentUserDoc?.statusMessage || '');
  const [isEditingNote, setIsEditingNote] = useState(false);

  const handleManualRefresh = () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    playTaskSound();
    if (onRefresh) onRefresh();
    setTimeout(() => {
      setIsRefreshing(false);
      toast.success('Team statuses synchronized in real-time!');
    }, 600);
  };

  // Helper to update current user's availability status and message
  const handleStatusChange = async (status: AvailabilityStatus) => {
    if (!profile?.uid) return;
    try {
      setUpdating(true);
      const userRef = doc(db, 'users', profile.uid);
      await updateDoc(userRef, {
        availability: status,
        lastSeen: new Date().toISOString()
      });
      toast.success(`Your availability status is now: ${status}`);
    } catch (error: any) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setUpdating(false);
    }
  };

  // Save custom note / current focus headline
  const handleSaveCustomNote = async () => {
    if (!profile?.uid) return;
    try {
      setUpdating(true);
      const userRef = doc(db, 'users', profile.uid);
      await updateDoc(userRef, {
        statusMessage: customNote.trim(),
        lastSeen: new Date().toISOString()
      });
      setIsEditingNote(false);
      toast.success('Current focus note updated!');
    } catch (error: any) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setUpdating(false);
    }
  };

  // Filtered users
  const filteredUsers = users.filter(user => {
    // Role filter
    if (roleFilter !== 'all' && user.role !== roleFilter) return false;
    
    // Status filter
    const userStatus: AvailabilityStatus = user.availability || 'Available';
    if (statusFilter !== 'all' && userStatus !== statusFilter) return false;

    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = user.name?.toLowerCase().includes(q);
      const matchEmail = user.email?.toLowerCase().includes(q);
      const matchRole = user.role?.toLowerCase().includes(q);
      const matchMsg = user.statusMessage?.toLowerCase().includes(q);
      if (!matchName && !matchEmail && !matchRole && !matchMsg) return false;
    }

    return true;
  });

  // Calculate status aggregate metrics
  const statusCounts = users.reduce((acc, user) => {
    const isOnline = user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000;
    const status: AvailabilityStatus = user.availability || (isOnline ? 'Available' : 'Offline');
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, {} as Record<AvailabilityStatus, number>);

  return (
    <div className="space-y-6">
      {/* Set My Availability Status Widget */}
      {profile && (
        <div className="bg-gradient-to-r from-white via-indigo-50/20 to-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-center gap-3.5">
              <div className="relative">
                <div 
                  className="w-12 h-12 rounded-2xl flex items-center justify-center font-black text-base text-white shadow-md"
                  style={{ backgroundColor: getStableColor(profile.name) }}
                >
                  {getInitials(profile.name)}
                </div>
                <span className="absolute -bottom-1 -right-1 w-4 h-4 bg-emerald-500 rounded-full border-2 border-white shadow-xs" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-indigo-700 font-extrabold uppercase tracking-wider bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                    Live Status Broadcast
                  </span>
                  <span className="text-xs text-slate-400 font-medium">({profile.role || 'Team Member'})</span>
                </div>
                <div className="text-base font-extrabold text-slate-900">
                  Where is your focus today, {profile.name}?
                </div>
                {currentUserDoc?.statusMessage && !isEditingNote && (
                  <div className="text-xs text-slate-600 font-medium flex items-center gap-1.5 pt-0.5">
                    <span className="text-amber-500 font-bold">Current Focus:</span>
                    <span>"{currentUserDoc.statusMessage}"</span>
                    <button 
                      onClick={() => {
                        setCustomNote(currentUserDoc.statusMessage || '');
                        setIsEditingNote(true);
                      }}
                      className="text-slate-400 hover:text-indigo-600 p-0.5 rounded transition-colors"
                      title="Edit focus note"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Availability Status Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              {(Object.keys(STATUS_MAP) as AvailabilityStatus[]).map((status) => {
                const config = STATUS_MAP[status];
                const activeStatus = currentUserDoc?.availability || 'Available';
                const isActive = activeStatus === status;

                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => handleStatusChange(status)}
                    disabled={updating}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all border shadow-2xs ${
                      isActive 
                        ? `${config.bg} ${config.border} ${config.text} ring-2 ring-indigo-500/30 scale-[1.02] shadow-sm` 
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <span 
                      className="w-2.5 h-2.5 rounded-full inline-block shrink-0 shadow-2xs" 
                      style={{ backgroundColor: config.color }}
                    />
                    <span>{status}</span>
                    {isActive && <Check className="w-3 h-3 ml-0.5" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Focus Note Input Box */}
          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1">
              <input
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Add a quick note: e.g. 'Lab testing mmWave radar sensor' or 'Reviewing schematic BOM'..."
                className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all font-medium text-slate-800"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveCustomNote();
                }}
              />
              <Sparkles className="w-3.5 h-3.5 text-indigo-500 absolute left-3 top-2.5 pointer-events-none" />
            </div>
            <button
              type="button"
              onClick={handleSaveCustomNote}
              disabled={updating}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shrink-0 active:scale-95 shadow-sm"
            >
              Update Focus Note
            </button>
          </div>
        </div>
      )}

      {/* Real-time Status Counters & Filter Controls */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-sm space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                <h3 className="text-base font-extrabold text-slate-900 tracking-tight">Active Team Availability</h3>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                {users.length} Members
              </span>
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isRefreshing}
                className="p-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-500 hover:text-slate-900 transition-all shadow-2xs cursor-pointer"
                title="Sync Statuses"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-indigo-600' : ''}`} />
              </button>
            </div>
            <p className="text-slate-500 text-xs mt-0.5">
              Live status presence, focus areas, and active tasks across the hardware & firmware engineering team.
            </p>
          </div>

          {/* Search bar */}
          <div className="relative w-full lg:w-72">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, role, or note..."
              className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          </div>
        </div>

        {/* Real-time Status Metric Badges (clickable filters) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {(Object.keys(STATUS_MAP) as AvailabilityStatus[]).map((status) => {
            const config = STATUS_MAP[status];
            const count = statusCounts[status] || 0;
            const isFilterActive = statusFilter === status;

            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(isFilterActive ? 'all' : status)}
                className={`flex items-center justify-between p-3 rounded-2xl border transition-all duration-200 text-left ${
                  isFilterActive 
                    ? `${config.bg} ${config.border} ring-2 ring-offset-1 ring-indigo-500/30 scale-[1.02] shadow-sm` 
                    : `${config.bg} ${config.border} hover:opacity-90`
                }`}
              >
                <div className="flex items-center gap-2">
                  {config.icon}
                  <span className="text-xs font-bold text-slate-800">{config.label}</span>
                </div>
                <span className="text-xs font-black text-slate-900 bg-white/90 px-2 py-0.5 rounded-lg border border-slate-200/50 shadow-2xs">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quick Role Filter Pills */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-[11px] font-bold text-slate-400 mr-1 uppercase tracking-wider">Role Filter:</span>
            {[
              { id: 'all', label: 'All Roles', icon: <Users className="w-3 h-3" />, count: users.length },
              { id: 'designer', label: 'Graphic Designer', icon: <Palette className="w-3 h-3 text-fuchsia-600" />, count: users.filter(u => u.role === 'designer').length, highlight: true },
              { id: 'hardware', label: 'Hardware', icon: <Wrench className="w-3 h-3 text-amber-600" />, count: users.filter(u => u.role === 'hardware').length },
              { id: 'firmware', label: 'Firmware', icon: <Cpu className="w-3 h-3 text-emerald-600" />, count: users.filter(u => u.role === 'firmware').length },
              { id: 'cloud', label: 'Cloud', icon: <Cloud className="w-3 h-3 text-indigo-600" />, count: users.filter(u => u.role === 'cloud').length },
              { id: 'admin', label: 'Admin', icon: <Shield className="w-3 h-3 text-rose-600" />, count: users.filter(u => u.role === 'admin').length },
            ].map((rf) => (
              <button
                key={rf.id}
                type="button"
                onClick={() => setRoleFilter(rf.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold transition-all border ${
                  roleFilter === rf.id 
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs' 
                    : rf.highlight && rf.count === 0
                    ? 'bg-fuchsia-50/70 text-fuchsia-700 border-fuchsia-200 hover:bg-fuchsia-100'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {rf.icon}
                <span>{rf.label}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  roleFilter === rf.id ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                }`}>
                  {rf.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {onAddDesigner && users.filter(u => u.role === 'designer').length === 0 && (
              <button
                type="button"
                onClick={onAddDesigner}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black text-fuchsia-700 bg-fuchsia-50 border border-fuchsia-200 hover:bg-fuchsia-100 transition-all cursor-pointer"
              >
                <Palette className="w-3.5 h-3.5 text-fuchsia-600" />
                <span>+ Add Graphic Designer</span>
              </button>
            )}

            {(statusFilter !== 'all' || roleFilter !== 'all' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setRoleFilter('all');
                  setSearchQuery('');
                }}
                className="text-xs text-indigo-600 hover:text-indigo-800 font-bold hover:underline"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Team Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
        {filteredUsers.length === 0 ? (
          roleFilter === 'designer' ? (
            <div className="col-span-full bg-gradient-to-br from-fuchsia-50/70 via-white to-pink-50/50 rounded-3xl p-10 sm:p-12 text-center border border-fuchsia-200 shadow-sm space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-fuchsia-100 text-fuchsia-600 flex items-center justify-center mx-auto shadow-inner">
                <Palette className="w-7 h-7" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h4 className="text-base font-black text-slate-900">Graphic Designer Not on Roster Yet</h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  The Graphic Designer role handles Smart Switch faceplate vector artwork, capacitive touch laser icons, and CMF enclosure graphics.
                </p>
              </div>
              {onAddDesigner && (
                <button
                  type="button"
                  onClick={onAddDesigner}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black text-white bg-fuchsia-600 hover:bg-fuchsia-700 shadow-sm hover:shadow-md transition-all cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Graphic Designer to Team Roster</span>
                </button>
              )}
            </div>
          ) : (
            <div className="col-span-full bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm space-y-3">
              <Users className="w-12 h-12 text-slate-300 mx-auto" />
              <h4 className="text-base font-extrabold text-slate-800">No team members match the criteria</h4>
              <p className="text-xs text-slate-500">Try adjusting your status or role filters to see active team members.</p>
            </div>
          )
        ) : (
          filteredUsers.map((user) => {
            const isOnline = user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000;
            const userStatus: AvailabilityStatus = user.availability || (isOnline ? 'Available' : 'Offline');
            const statusConfig = STATUS_MAP[userStatus] || STATUS_MAP['Available'];

            // Match tasks by id, uid, email
            const userTasks = tasks.filter(t => 
              t.assignedTo === user.id || 
              t.assignedTo === user.uid || 
              (user.email && t.assignedTo?.toLowerCase() === user.email.toLowerCase())
            );
            
            const inProgressTask = userTasks.find(t => t.status === 'In Progress');
            const pendingTask = userTasks.find(t => t.status === 'Pending');
            const currentFocusTask = inProgressTask || pendingTask;

            const completedCount = userTasks.filter(t => t.status === 'Completed').length;
            const totalTasks = userTasks.length;
            const completionPercentage = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

            return (
              <motion.div
                layout
                key={user.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className="bg-white rounded-3xl border border-slate-200/90 p-5 hover:shadow-md hover:border-indigo-200 transition-all flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3.5">
                  {/* Top: Avatar, Name, Status Badge, Direct Chat button */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="relative shrink-0">
                        <UserAvatar
                          user={user}
                          sizeClass="w-12 h-12"
                          shapeClass="rounded-2xl"
                          textClass="text-sm font-black"
                        />
                        <span 
                          className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-2xs"
                          style={{ backgroundColor: statusConfig.color }}
                          title={`${userStatus} - ${isOnline ? 'Online' : 'Offline'}`}
                        />
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h4 className="text-sm font-extrabold text-slate-900 truncate leading-snug" title={user.name}>
                            {user.name}
                          </h4>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.2 rounded-md border ${
                            user.role === 'designer' 
                              ? 'text-fuchsia-700 bg-fuchsia-50 border-fuchsia-200' 
                              : user.role === 'admin'
                              ? 'text-rose-700 bg-rose-50 border-rose-200'
                              : user.role === 'hardware'
                              ? 'text-amber-700 bg-amber-50 border-amber-200'
                              : user.role === 'firmware'
                              ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                              : 'text-indigo-700 bg-indigo-50 border-indigo-100'
                          }`}>
                            {user.role === 'designer' && <Palette className="w-2.5 h-2.5 text-fuchsia-600" />}
                            {user.role === 'designer' ? 'Graphic Designer' : user.role}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">
                            {isOnline ? 'Active now' : 'Idle'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      {user.workMode && (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap ${
                          user.workMode === 'In Lab'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : user.workMode === 'Testing'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : user.workMode === 'Deep Focus'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-sky-50 text-[#116b96] border-sky-200'
                        }`}>
                          {user.workMode === 'Testing' ? 'Lab Testing' : user.workMode}
                        </span>
                      )}
                      <span className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${statusConfig.bg} ${statusConfig.border} ${statusConfig.text}`}>
                        {statusConfig.icon}
                        <span className="whitespace-nowrap">{userStatus}</span>
                      </span>
                    </div>
                  </div>

                  {/* Status Message / Focus Note if present */}
                  {user.statusMessage && (
                    <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200/60 text-xs text-slate-700 font-medium flex items-start gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <p className="line-clamp-2 leading-relaxed text-[11px]">
                        {user.statusMessage}
                      </p>
                    </div>
                  )}

                  {/* Role Specialization Tags for Graphic Designer */}
                  {user.role === 'designer' && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      <span className="text-[9px] bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200/80 font-bold px-2 py-0.5 rounded-md">
                        🎨 Smart Switch Faceplates
                      </span>
                      <span className="text-[9px] bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200/80 font-bold px-2 py-0.5 rounded-md">
                        ✨ Laser Touch Icons
                      </span>
                      <span className="text-[9px] bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200/80 font-bold px-2 py-0.5 rounded-md">
                        📐 CMF Vector Artwork
                      </span>
                    </div>
                  )}

                  {/* Task Stats Block */}
                  <div className="flex items-center justify-between text-xs text-slate-500 bg-slate-50/70 p-2.5 rounded-xl border border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-semibold">Velocity:</span>
                    </div>
                    <span className="font-extrabold text-slate-800">
                      {completedCount} / {totalTasks} tasks ({completionPercentage}%)
                    </span>
                  </div>

                  {/* Current Task Focus Info */}
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                      Current Task Focus
                    </div>

                    {currentFocusTask ? (
                      <div className="space-y-1 bg-slate-50/50 p-2.5 rounded-xl border border-slate-100">
                        <div className="flex items-start gap-2">
                          {currentFocusTask.status === 'In Progress' ? (
                            <div className="p-1 bg-amber-50 text-amber-600 rounded-lg border border-amber-200 mt-0.5 shrink-0">
                              <Activity className="w-3 h-3 animate-spin" />
                            </div>
                          ) : (
                            <div className="p-1 bg-blue-50 text-blue-600 rounded-lg border border-blue-200 mt-0.5 shrink-0">
                              <Circle className="w-3 h-3" />
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug">
                              {currentFocusTask.title}
                            </p>
                            {currentFocusTask.dueDate && (
                              <span className="flex items-center gap-1 text-[10px] text-slate-400 font-medium mt-1">
                                <Calendar className="w-2.5 h-2.5" />
                                Due: {new Date(currentFocusTask.dueDate).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 p-2.5 bg-slate-50/40 rounded-xl border border-dashed border-slate-200">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span className="text-xs text-slate-400 font-bold">No active task — Ready for assignment</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress Bar & Last Seen */}
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                    <div 
                      className="bg-indigo-600 h-full transition-all duration-500 rounded-full"
                      style={{ width: `${completionPercentage}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-medium">
                    <span>{totalTasks - completedCount} active tasks remaining</span>
                    <span>
                      {user.lastSeen ? `Last seen: ${new Date(user.lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
}

