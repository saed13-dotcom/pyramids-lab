import React, { useState, useEffect } from 'react';
import { collection, query, onSnapshot, doc, updateDoc, deleteDoc, where, getDocs, writeBatch, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth, Role } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { isPrimaryAdmin } from '../constants/auth';
import { TIMEZONE_OPTIONS } from '../constants/timezones';
import { getInitials, getStableColor } from '../utils/avatarHelpers';
import UserAvatar from '../components/ui/UserAvatar';
import ModalShell from '../components/ui/ModalShell';
import { Task } from '../types';
import { toggleUserBlockStatus } from '../services/userAccessService';
import TeamAvailabilityFocus from '../components/TeamAvailabilityFocus';
import RemindersPanel from '../components/RemindersPanel';
import AdminComplianceDashboard from '../components/AdminComplianceDashboard';
import { 
  Users, 
  Shield, 
  Wrench, 
  Cpu, 
  Cloud, 
  Palette,
  Trash2, 
  AlertTriangle, 
  UserCheck, 
  MessageSquare, 
  Radio, 
  LayoutGrid, 
  ListOrdered, 
  Settings2,
  RefreshCw,
  Search,
  CheckCircle2,
  Mail,
  Clock,
  Plus,
  Sparkles,
  UserPlus,
  Check,
  X,
  Bell,
  Globe,
  Ban,
  ShieldCheck,
  Copy,
  KeyRound,
  Lock
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';



export default function Team() {
  const { isAdmin, profile } = useAuth();
  const navigate = useNavigate();
  
  const { users, tasks: sharedTasks, loading: appLoading } = useAppData();
  const tasks = sharedTasks as Task[];
  const loading = appLoading.users || appLoading.tasks;
  const [activeTab, setActiveTab] = useState<'availability' | 'directory' | 'roles' | 'reminders' | 'compliance'>('availability');
  
  // Admin User Deletion State
  const [userToDelete, setUserToDelete] = useState<any | null>(null);
  const [reassignToUserId, setReassignToUserId] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState(false);

  // Admin Account Blocking State
  const [userToBlock, setUserToBlock] = useState<any | null>(null);
  const [blockReason, setBlockReason] = useState<string>('Left company');
  const [blockReassignToUserId, setBlockReassignToUserId] = useState<string>('');
  const [isBlocking, setIsBlocking] = useState(false);
  const [unblockingUserId, setUnblockingUserId] = useState<string | null>(null);

  const [directorySearch, setDirectorySearch] = useState('');
  const [directoryRoleFilter, setDirectoryRoleFilter] = useState<string>('all');
  const [directoryStatusFilter, setDirectoryStatusFilter] = useState<'all' | 'active' | 'blocked'>('all');

  // Add Member Modal State
  const [isAddMemberModalOpen, setIsAddMemberModalOpen] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<Role>('designer');
  const [newMemberTimezone, setNewMemberTimezone] = useState<string>('Africa/Cairo');
  const [newMemberSpecialty, setNewMemberSpecialty] = useState('Smart Switch Faceplates, Laser Icons & CMF');
  const [newMemberStatus, setNewMemberStatus] = useState<string>('Available');
  const [newMemberNote, setNewMemberNote] = useState('Designing smart switch faceplate artwork, capacitive laser icons & UI templates');
  const [newMemberCanViewAllReports, setNewMemberCanViewAllReports] = useState(false);
  const [isSavingMember, setIsSavingMember] = useState(false);

  // Employee Sign-In Policy State
  const [restrictSignInToEmployees, setRestrictSignInToEmployees] = useState<boolean>(true);
  const [isUpdatingSignInPolicy, setIsUpdatingSignInPolicy] = useState<boolean>(false);

  useEffect(() => {
    const unsubPolicy = onSnapshot(
      doc(db, 'settings', 'signInPolicy'),
      (snap) => {
        if (snap.exists() && typeof snap.data()?.restrictToEmployees === 'boolean') {
          setRestrictSignInToEmployees(snap.data().restrictToEmployees);
        } else {
          setRestrictSignInToEmployees(true);
        }
      },
      () => {
        // Keep default restricted policy if settings doc isn't readable yet
      }
    );
    return () => unsubPolicy();
  }, []);

  const handleToggleSignInRestriction = async () => {
    if (!isAdmin) return;
    const nextValue = !restrictSignInToEmployees;
    try {
      setIsUpdatingSignInPolicy(true);
      await setDoc(
        doc(db, 'settings', 'signInPolicy'),
        {
          restrictToEmployees: nextValue,
          updatedAt: new Date().toISOString(),
          updatedBy: profile?.uid || '',
        },
        { merge: true }
      );
      toast.success(
        nextValue
          ? 'Sign-in is now restricted to registered employees only.'
          : 'Open Google sign-in enabled (any Google account can register).'
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/signInPolicy');
    } finally {
      setIsUpdatingSignInPolicy(false);
    }
  };

  const handleTimezoneChange = async (userId: string, newTimezone: string) => {
    try {
      await updateDoc(doc(db, 'users', userId), { timezone: newTimezone });
      toast.success(`Timezone updated to ${newTimezone}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
  };

  useEffect(() => {
    // Auto-seed Graphic Designer if roster is populated (admin-only) and no designer exists yet
    if (isAdmin && !loading && users.length > 0 && !users.some((u: any) => u.role === 'designer')) {
      const designerDocId = 'designer-smart-switch-ui';
      setDoc(doc(db, 'users', designerDocId), {
        uid: designerDocId,
        name: 'Graphic Designer (Faceplates & UI)',
        email: 'design@smartpyramids.lab',
        role: 'designer',
        availability: 'Available',
        statusMessage: 'Designing Smart Switch capacitive faceplates, laser-engraved icons & UI layouts',
        specialization: 'Smart Switch Faceplates, CMF & Laser Vector Icons',
        lastSeen: new Date().toISOString(),
        createdAt: new Date().toISOString()
      }, { merge: true }).catch(() => {});
    }
  }, [isAdmin, loading, users]);

  const handleQuickAddDesigner = async () => {
    try {
      const designerDocId = 'designer-smart-switch-ui';
      await setDoc(doc(db, 'users', designerDocId), {
        uid: designerDocId,
        name: 'Graphic Designer (Faceplates & UI)',
        email: 'design@smartpyramids.lab',
        role: 'designer' as Role,
        availability: 'Available',
        statusMessage: 'Designing Smart Switch capacitive faceplates, laser-engraved icons & UI layouts',
        specialization: 'Smart Switch Faceplates, CMF & Laser Vector Icons',
        lastSeen: new Date().toISOString(),
        createdAt: new Date().toISOString()
      }, { merge: true });

      // Add faceplate design task
      const qPhases = query(collection(db, 'phases'));
      const phaseSnap = await getDocs(qPhases);
      const phaseId = phaseSnap.docs[0]?.id || 'initial-dev';

      await setDoc(doc(collection(db, 'tasks')), {
        title: 'Design 4-Gang Smart Switch Tempered Glass Faceplate & Laser Engraved Touch Icons',
        assignedTo: designerDocId,
        phaseId: phaseId,
        status: 'In Progress',
        expectedOutput: 'Vector faceplate artwork (DXF/AI), laser etch icon stencils, and capacitive touch pad dimensions',
        estimatedEffort: 16,
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
      });

      toast.success('Graphic Designer (Smart Switch Faceplates & UI) added to Team Hub!');
    } catch (err: any) {
      handleFirestoreError(err, OperationType.CREATE, 'users');
    }
  };

  const handleAddMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim() || !newMemberEmail.trim()) {
      toast.error('Please enter member name and email address');
      return;
    }

    try {
      setIsSavingMember(true);
      const newDocRef = doc(collection(db, 'users'));
      await setDoc(newDocRef, {
        uid: newDocRef.id,
        name: newMemberName.trim(),
        email: newMemberEmail.trim().toLowerCase(),
        role: newMemberRole,
        canViewAllReports: newMemberRole === 'admin' ? true : newMemberCanViewAllReports,
        isBlocked: false,
        availability: newMemberStatus || 'Available',
        statusMessage: newMemberNote.trim() || (newMemberRole === 'designer' ? 'Designing smart switch faceplates and UI vectors' : 'Ready for hardware & software sprint tasks'),
        specialization: newMemberSpecialty.trim(),
        timezone: newMemberTimezone || 'Africa/Cairo',
        lastSeen: new Date().toISOString(),
        createdAt: new Date().toISOString()
      });

      if (newMemberRole === 'designer') {
        const qPhases = query(collection(db, 'phases'));
        const phaseSnap = await getDocs(qPhases);
        const phaseId = phaseSnap.docs[0]?.id || 'initial-dev';

        await setDoc(doc(collection(db, 'tasks')), {
          title: 'Design 4-Gang Smart Switch Tempered Glass Faceplate & Laser Engraved Touch Icons',
          assignedTo: newDocRef.id,
          phaseId: phaseId,
          status: 'In Progress',
          expectedOutput: 'Vector faceplate artwork (DXF/AI), laser etch icon stencils, and capacitive touch pad dimensions',
          estimatedEffort: 16,
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
        });
      }

      toast.success(`${getRoleDisplayName(newMemberRole)} "${newMemberName}" added to team!`);
      setIsAddMemberModalOpen(false);
      setNewMemberName('');
      setNewMemberEmail('');
      setNewMemberRole('designer');
      setNewMemberSpecialty('Smart Switch Faceplates, Laser Icons & CMF');
      setNewMemberNote('Designing smart switch faceplate artwork, capacitive laser icons & UI templates');
      setNewMemberCanViewAllReports(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'users');
    } finally {
      setIsSavingMember(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!userToDelete || !reassignToUserId) {
      toast.error('Please select a user to reassign tasks to.');
      return;
    }

    try {
      setIsDeleting(true);

      const candidateUids = Array.from(
        new Set([userToDelete.id, userToDelete.uid].filter((v): v is string => Boolean(v)))
      );

      // Fetch all tasks assigned to the user
      const qTasksAssigned = query(collection(db, 'tasks'), where('assignedTo', '==', userToDelete.id));
      const tasksSnapshot = await getDocs(qTasksAssigned);

      // Fetch all dailyReports authored by this user so we preserve their identity permanently
      // (reports are NEVER deleted when removing a team member)
      const reportDocsMap = new Map<string, any>();
      for (const uidVal of candidateUids) {
        const qUserReports = query(collection(db, 'dailyReports'), where('uid', '==', uidVal));
        const reportsSnapshot = await getDocs(qUserReports);
        reportsSnapshot.docs.forEach((repDoc) => {
          reportDocsMap.set(repDoc.id, repDoc);
        });
      }

      const deletedAtIso = new Date().toISOString();
      const preservedName = userToDelete.name || userToDelete.email || 'Former Employee';
      const preservedEmail = userToDelete.email || '';
      const preservedRole = userToDelete.role || 'member';

      // Commit updates in chunks of <= 400 operations to stay well below Firestore's 500-op batch limit
      type BatchOp = (b: ReturnType<typeof writeBatch>) => void;
      const operations: BatchOp[] = [];

      // 1. Reassign all tasks
      tasksSnapshot.docs.forEach((taskDoc) => {
        operations.push((b) =>
          b.update(doc(db, 'tasks', taskDoc.id), {
            assignedTo: reassignToUserId
          })
        );
      });

      // 2. Stamp preserved author metadata onto every dailyReport (never delete reports)
      reportDocsMap.forEach((repDoc) => {
        const existingData = repDoc.data() || {};
        operations.push((b) =>
          b.update(doc(db, 'dailyReports', repDoc.id), {
            userName: existingData.userName || preservedName,
            userEmail: existingData.userEmail || preservedEmail,
            userRole: existingData.userRole || preservedRole,
            authorDeleted: true,
            authorDeletedAt: deletedAtIso
          })
        );
      });

      // 3. Delete only the user profile document (historical reports stay intact)
      operations.push((b) => b.delete(doc(db, 'users', userToDelete.id)));

      const CHUNK_SIZE = 400;
      for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        operations.slice(i, i + CHUNK_SIZE).forEach((op) => op(batch));
        await batch.commit();
      }

      if (profile) {
        await logActivity(
          'user_deleted',
          `deleted user "${userToDelete.name}", reassigned ${tasksSnapshot.size} task(s), and preserved ${reportDocsMap.size} historical report(s)`,
          userToDelete.id,
          userToDelete.name,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }

      toast.success(
        `User removed, ${tasksSnapshot.size} tasks reassigned, and ${reportDocsMap.size} historical report(s) permanently preserved.`
      );
      setUserToDelete(null);
      setReassignToUserId('');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${userToDelete.id}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBlockUser = async () => {
    if (!isAdmin || !userToBlock) return;
    if (profile?.uid === userToBlock.id || isPrimaryAdmin(userToBlock.email)) {
      toast.error('You cannot block this account.');
      return;
    }

    try {
      setIsBlocking(true);
      const reason = blockReason.trim() || 'Left company';
      const result = await toggleUserBlockStatus(userToBlock.id, {
        isBlocked: true,
        reason,
        reassignToUserId: blockReassignToUserId || undefined,
      });

      toast.success(
        result.reassignedTasksCount > 0
          ? `${userToBlock.name}'s account has been blocked and ${result.reassignedTasksCount} open task(s) reassigned.`
          : `${userToBlock.name}'s account has been blocked and access revoked.`
      );
      setUserToBlock(null);
      setBlockReason('Left company');
      setBlockReassignToUserId('');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to block user account.');
    } finally {
      setIsBlocking(false);
    }
  };

  const handleUnblockUser = async (targetUser: any) => {
    if (!isAdmin || !targetUser) return;
    try {
      setUnblockingUserId(targetUser.id);
      await toggleUserBlockStatus(targetUser.id, { isBlocked: false });
      toast.success(`Access restored for ${targetUser.name}.`);
    } catch (error: any) {
      toast.error(error?.message || 'Failed to restore account access.');
    } finally {
      setUnblockingUserId(null);
    }
  };

  const handleToggleCanViewAllReports = async (userId: string, currentVal: boolean) => {
    try {
      const newVal = !currentVal;
      await updateDoc(doc(db, 'users', userId), { canViewAllReports: newVal });
      toast.success(newVal ? 'Granted permission to view all team reports' : 'Restricted view to personal reports only');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
    }
  };

  const handleRoleChange = async (userId: string, newRole: Role) => {
    try {
      const updateData: any = { role: newRole };
      if (newRole === 'admin') {
        updateData.canViewAllReports = true;
      }
      await updateDoc(doc(db, 'users', userId), updateData);
      toast.success('User role updated successfully');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
    }
  };

  const getRoleIcon = (role: Role) => {
    switch (role) {
      case 'admin': return <Shield className="w-3.5 h-3.5" />;
      case 'hardware': return <Wrench className="w-3.5 h-3.5" />;
      case 'firmware': return <Cpu className="w-3.5 h-3.5" />;
      case 'cloud': return <Cloud className="w-3.5 h-3.5" />;
      case 'designer': return <Palette className="w-3.5 h-3.5" />;
      default: return <Users className="w-3.5 h-3.5" />;
    }
  };

  const getRoleBadgeColor = (role: Role) => {
    switch (role) {
      case 'admin': return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'hardware': return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'firmware': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'cloud': return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'designer': return 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200';
      default: return 'bg-slate-50 text-slate-700 border-slate-200';
    }
  };

  const getRoleDisplayName = (role: Role) => {
    switch (role) {
      case 'admin': return 'Admin';
      case 'hardware': return 'Hardware Engineer';
      case 'firmware': return 'Firmware Engineer';
      case 'cloud': return 'Cloud Engineer';
      case 'designer': return 'Graphic Designer (Faceplates & UI)';
      default: return role;
    }
  };

  const activeUsers = users.filter((u) => !u.isBlocked);
  const blockedUsers = users.filter((u) => Boolean(u.isBlocked));

  const allowedSignInEmails = activeUsers
    .map((u) => (typeof u.email === 'string' ? u.email.trim().toLowerCase() : ''))
    .filter((email) => email.includes('@') && !email.endsWith('.lab'));

  const handleCopyAllowedEmails = async (separator: ', ' | '\n') => {
    const uniqueEmails = Array.from(new Set(allowedSignInEmails));
    if (uniqueEmails.length === 0) {
      toast.error('No active employee emails found.');
      return;
    }
    try {
      await navigator.clipboard.writeText(uniqueEmails.join(separator));
      toast.success(`Copied ${uniqueEmails.length} employee email(s) to clipboard!`);
    } catch {
      toast.error('Failed to copy to clipboard.');
    }
  };

  const activeOnlineCount = activeUsers.filter(u => {
    return u.lastSeen && new Date().getTime() - new Date(u.lastSeen).getTime() < 300000;
  }).length;

  const roleCounts = {
    all: users.length,
    designer: users.filter(u => u.role === 'designer').length,
    hardware: users.filter(u => u.role === 'hardware').length,
    firmware: users.filter(u => u.role === 'firmware').length,
    cloud: users.filter(u => u.role === 'cloud').length,
    admin: users.filter(u => u.role === 'admin').length,
  };

  const filteredDirectoryUsers = users.filter(u => {
    if (directoryRoleFilter !== 'all' && u.role !== directoryRoleFilter) return false;
    if (directoryStatusFilter === 'active' && u.isBlocked) return false;
    if (directoryStatusFilter === 'blocked' && !u.isBlocked) return false;
    if (!directorySearch.trim()) return true;
    const q = directorySearch.toLowerCase();
    return (
      u.name?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.role?.toLowerCase().includes(q) ||
      u.statusMessage?.toLowerCase().includes(q) ||
      u.blockedReason?.toLowerCase().includes(q)
    );
  });

  return (
    <motion.div 
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="space-y-6 pb-12"
    >
      {/* Header Banner */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2.5xl sm:text-3xl font-black text-slate-900 tracking-tight font-display flex items-center gap-2.5">
              Team Hub & Availability
            </h1>
            <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs">
              <Radio className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
              {activeOnlineCount} Online Now
            </span>
            {blockedUsers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('directory');
                  setDirectoryStatusFilter('blocked');
                }}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                title="View blocked accounts"
              >
                <Ban className="w-3.5 h-3.5 text-rose-600" />
                {blockedUsers.length} Blocked
              </button>
            )}
          </div>
          <p className="text-slate-500 text-xs sm:text-sm font-medium mt-1">
            Real-time status broadcast, task focus synchronization, engineering floor coordination, and faceplate graphics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Action Buttons */}
          <button
            type="button"
            onClick={() => setActiveTab('compliance')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black transition-all shadow-sm cursor-pointer active:scale-95 border ${
              activeTab === 'compliance'
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
            }`}
            title="Visualize member timezones, active roles, and check-in compliance"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Compliance & Timezones</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reminders')}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 transition-all shadow-sm cursor-pointer"
            title="Send 9 PM reminder to all members"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>⏰ Send 9 PM Reminder</span>
          </button>

          {roleCounts.designer === 0 && (
            <button
              type="button"
              onClick={handleQuickAddDesigner}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black text-white bg-fuchsia-600 hover:bg-fuchsia-700 active:scale-95 transition-all shadow-sm cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>+ Add Graphic Designer</span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setNewMemberRole('designer');
                setIsAddMemberModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 transition-all shadow-sm cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Add Member</span>
            </button>
          )}

          {/* Tab Navigation */}
          <div className="flex flex-wrap bg-slate-100 p-1 rounded-2xl border border-slate-200/60 shadow-inner self-start md:self-auto gap-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('availability')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'availability' 
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Radio className="w-3.5 h-3.5 text-indigo-600" />
              <span>Live Availability</span>
            </button>
            
            <button
              type="button"
              onClick={() => setActiveTab('directory')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'directory' 
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              <span>Team Directory</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('compliance')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'compliance' 
                  ? 'bg-indigo-600 text-white shadow-sm border border-indigo-600' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Shield className={`w-3.5 h-3.5 ${activeTab === 'compliance' ? 'text-white' : 'text-indigo-600'}`} />
              <span>Admin Compliance</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('reminders')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'reminders' 
                  ? 'bg-emerald-600 text-white shadow-sm border border-emerald-600' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Clock className={`w-3.5 h-3.5 ${activeTab === 'reminders' ? 'text-white' : 'text-emerald-600'}`} />
              <span>9 PM Reminders</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('roles')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  activeTab === 'roles' 
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60' 
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5 text-rose-600" />
                <span>Admin Roles</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Quick Compliance Alert Chip if overdue check-ins exist */}
      {(() => {
        const overdueCount = activeUsers.filter((u: any) => {
          const raw = u.lastCheckIn || u.lastSeen || u.updatedAt || u.createdAt;
          if (!raw) return true;
          const diff = (Date.now() - new Date(raw).getTime()) / (1000 * 60 * 60);
          return diff > 48;
        }).length;
        if (overdueCount === 0) return null;
        return (
          <div
            onClick={() => setActiveTab('compliance')}
            className="flex items-center justify-between p-3 px-4 rounded-2xl bg-amber-50/90 border border-amber-200/80 text-amber-900 text-xs font-bold cursor-pointer hover:bg-amber-100/80 transition-all shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>{overdueCount} {overdueCount === 1 ? 'member is' : 'members are'} overdue</strong> for daily check-in. Review compliance in the Admin Hub.
              </span>
            </div>
            <span className="text-[11px] font-black text-amber-700 underline flex items-center gap-1">
              Open Compliance Hub →
            </span>
          </div>
        );
      })()}

      {/* Role Distribution Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('all'); }}
          className={`bg-white p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-slate-300 ${directoryRoleFilter === 'all' && activeTab === 'directory' ? 'ring-2 ring-slate-900 border-slate-900' : 'border-slate-200/80'}`}
        >
          <div className="flex items-center justify-between text-slate-500 text-xs font-bold">
            <span className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-slate-700" /> Total Roster</span>
            <span className="text-slate-900 font-extrabold text-sm">{roleCounts.all}</span>
          </div>
        </div>

        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('designer'); }}
          className={`bg-fuchsia-50/70 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-fuchsia-300 ${directoryRoleFilter === 'designer' && activeTab === 'directory' ? 'ring-2 ring-fuchsia-600 border-fuchsia-600' : 'border-fuchsia-200/70'}`}
        >
          <div className="flex items-center justify-between text-fuchsia-700 text-xs font-extrabold">
            <span className="flex items-center gap-1.5"><Palette className="w-3.5 h-3.5 text-fuchsia-600" /> Designer</span>
            <span className="bg-fuchsia-200/80 text-fuchsia-900 px-2 py-0.5 rounded-full text-xs font-black">{roleCounts.designer}</span>
          </div>
        </div>

        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('hardware'); }}
          className={`bg-amber-50/70 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-amber-300 ${directoryRoleFilter === 'hardware' && activeTab === 'directory' ? 'ring-2 ring-amber-600 border-amber-600' : 'border-amber-200/70'}`}
        >
          <div className="flex items-center justify-between text-amber-700 text-xs font-extrabold">
            <span className="flex items-center gap-1.5"><Wrench className="w-3.5 h-3.5 text-amber-600" /> Hardware</span>
            <span className="bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded-full text-xs font-black">{roleCounts.hardware}</span>
          </div>
        </div>

        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('firmware'); }}
          className={`bg-emerald-50/70 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-emerald-300 ${directoryRoleFilter === 'firmware' && activeTab === 'directory' ? 'ring-2 ring-emerald-600 border-emerald-600' : 'border-emerald-200/70'}`}
        >
          <div className="flex items-center justify-between text-emerald-700 text-xs font-extrabold">
            <span className="flex items-center gap-1.5"><Cpu className="w-3.5 h-3.5 text-emerald-600" /> Firmware</span>
            <span className="bg-emerald-200/80 text-emerald-900 px-2 py-0.5 rounded-full text-xs font-black">{roleCounts.firmware}</span>
          </div>
        </div>

        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('cloud'); }}
          className={`bg-indigo-50/70 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-indigo-300 ${directoryRoleFilter === 'cloud' && activeTab === 'directory' ? 'ring-2 ring-indigo-600 border-indigo-600' : 'border-indigo-200/70'}`}
        >
          <div className="flex items-center justify-between text-indigo-700 text-xs font-extrabold">
            <span className="flex items-center gap-1.5"><Cloud className="w-3.5 h-3.5 text-indigo-600" /> Cloud</span>
            <span className="bg-indigo-200/80 text-indigo-900 px-2 py-0.5 rounded-full text-xs font-black">{roleCounts.cloud}</span>
          </div>
        </div>

        <div 
          onClick={() => { setActiveTab('directory'); setDirectoryRoleFilter('admin'); }}
          className={`bg-rose-50/70 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs hover:border-rose-300 ${directoryRoleFilter === 'admin' && activeTab === 'directory' ? 'ring-2 ring-rose-600 border-rose-600' : 'border-rose-200/70'}`}
        >
          <div className="flex items-center justify-between text-rose-700 text-xs font-extrabold">
            <span className="flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-rose-600" /> Admin</span>
            <span className="bg-rose-200/80 text-rose-900 px-2 py-0.5 rounded-full text-xs font-black">{roleCounts.admin}</span>
          </div>
        </div>
      </div>

      {/* Main Tab Views */}
      {loading ? (
        <div className="py-16 text-center space-y-3">
          <div className="w-10 h-10 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-bold text-slate-500">Connecting to Team Hub...</p>
        </div>
      ) : activeTab === 'availability' ? (
        /* TAB 1: Real-time Availability & Focus Board */
        <TeamAvailabilityFocus 
          users={activeUsers} 
          tasks={tasks} 
          onAddDesigner={handleQuickAddDesigner}
          onAddMember={() => setIsAddMemberModalOpen(true)}
        />
      ) : activeTab === 'directory' ? (
        /* TAB 2: Team Directory & Workload Summary */
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Workspace Member Directory</h3>
              <p className="text-xs text-slate-500 mt-0.5">Contact coordinates, active tasks, and velocity across all active members.</p>
            </div>
            
            <div className="relative w-full sm:w-72">
              <input
                type="text"
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                placeholder="Search directory..."
                className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* Directory Role & Status Filter Chips */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-400 mr-1 uppercase tracking-wider">Role Filter:</span>
              {[
                { id: 'all', label: 'All Roles', icon: <Users className="w-3 h-3" />, count: roleCounts.all },
                { id: 'designer', label: 'Graphic Designer', icon: <Palette className="w-3 h-3 text-fuchsia-600" />, count: roleCounts.designer, highlight: true },
                { id: 'hardware', label: 'Hardware', icon: <Wrench className="w-3 h-3 text-amber-600" />, count: roleCounts.hardware },
                { id: 'firmware', label: 'Firmware', icon: <Cpu className="w-3 h-3 text-emerald-600" />, count: roleCounts.firmware },
                { id: 'cloud', label: 'Cloud', icon: <Cloud className="w-3 h-3 text-indigo-600" />, count: roleCounts.cloud },
                { id: 'admin', label: 'Admin', icon: <Shield className="w-3 h-3 text-rose-600" />, count: roleCounts.admin },
              ].map((rf) => (
                <button
                  key={rf.id}
                  type="button"
                  onClick={() => setDirectoryRoleFilter(rf.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    directoryRoleFilter === rf.id 
                      ? 'bg-slate-900 text-white border-slate-900 shadow-2xs' 
                      : rf.highlight && rf.count === 0
                      ? 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 hover:bg-fuchsia-100'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {rf.icon}
                  <span>{rf.label}</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                    directoryRoleFilter === rf.id ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                  }`}>
                    {rf.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/70">
              {([
                { id: 'all', label: `All (${users.length})` },
                { id: 'active', label: `Active (${activeUsers.length})` },
                { id: 'blocked', label: `Blocked (${blockedUsers.length})` },
              ] as const).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setDirectoryStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    directoryStatusFilter === st.id
                      ? st.id === 'blocked'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredDirectoryUsers.length === 0 ? (
              directoryRoleFilter === 'designer' ? (
                <div className="col-span-full bg-gradient-to-br from-fuchsia-50/70 via-white to-pink-50/50 rounded-3xl p-10 text-center border border-fuchsia-200 shadow-sm space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-fuchsia-100 text-fuchsia-600 flex items-center justify-center mx-auto shadow-inner">
                    <Palette className="w-7 h-7" />
                  </div>
                  <div className="space-y-1 max-w-md mx-auto">
                    <h4 className="text-base font-black text-slate-900">Graphic Designer Not Found in Directory</h4>
                    <p className="text-xs text-slate-600">
                      Add a Graphic Designer dedicated to Smart Switch faceplates, custom laser icon vectors, and capacitive touch panel UI.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleQuickAddDesigner}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black text-white bg-fuchsia-600 hover:bg-fuchsia-700 shadow-sm transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>+ Add Graphic Designer to Roster</span>
                  </button>
                </div>
              ) : (
                <div className="col-span-full bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm space-y-3">
                  <Users className="w-12 h-12 text-slate-300 mx-auto" />
                  <h4 className="text-base font-extrabold text-slate-800">No team members match the directory criteria</h4>
                  <p className="text-xs text-slate-500">Try adjusting your role filter or search query.</p>
                </div>
              )
            ) : (
              filteredDirectoryUsers.map((user) => {
                const isBlocked = Boolean(user.isBlocked);
                const isOnline = !isBlocked && user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000;
                const canManageAccount = isAdmin && profile?.uid !== user.id && !isPrimaryAdmin(user.email);
                const userTasks = tasks.filter(t => 
                  t.assignedTo === user.id || 
                  t.assignedTo === user.uid || 
                  (user.email && t.assignedTo?.toLowerCase() === user.email.toLowerCase())
                );
                const completedTasks = userTasks.filter(t => t.status === 'Completed').length;
                const pendingTasks = userTasks.length - completedTasks;

                return (
                  <div 
                    key={user.id} 
                    className={`rounded-2xl p-4.5 flex flex-col justify-between transition-all hover:shadow-xs border ${
                      isBlocked
                        ? 'bg-rose-50/40 border-rose-200/80 opacity-90'
                        : 'bg-slate-50/50 border-slate-200/80 hover:bg-white hover:border-indigo-200'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <UserAvatar user={user} sizeClass="w-11 h-11" shapeClass="rounded-2xl" textClass="text-xs font-black" />
                            <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${isBlocked ? 'bg-rose-500' : isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <h4 className={`text-sm font-extrabold truncate ${isBlocked ? 'text-slate-600 line-through' : 'text-slate-900'}`}>
                                {user.name}
                              </h4>
                              {isBlocked && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-200 shrink-0">
                                  <Ban className="w-2.5 h-2.5" />
                                  Blocked
                                </span>
                              )}
                            </div>
                            <span className={`inline-flex items-center gap-1 px-2 py-0.2 rounded-md text-[10px] font-bold border mt-0.5 ${getRoleBadgeColor(user.role)}`}>
                              {getRoleIcon(user.role)}
                              <span>{getRoleDisplayName(user.role)}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {profile?.uid !== user.id && !isBlocked && (
                            <button
                              type="button"
                              onClick={() => {
                                localStorage.setItem('chat_preselect_uid', user.id);
                                navigate('/chat');
                              }}
                              className="p-2 text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 rounded-xl transition-colors cursor-pointer"
                              title={`Chat with ${user.name}`}
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                          )}

                          {canManageAccount && (
                            isBlocked ? (
                              <button
                                type="button"
                                disabled={unblockingUserId === user.id}
                                onClick={() => handleUnblockUser(user)}
                                className="p-2 text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                                title={`Unblock ${user.name}`}
                              >
                                <ShieldCheck className="w-4 h-4" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setUserToBlock(user);
                                  setBlockReason('Left company');
                                  setBlockReassignToUserId('');
                                }}
                                className="p-2 text-amber-700 hover:text-rose-700 bg-amber-50 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                title={`Block ${user.name}'s account`}
                              >
                                <Ban className="w-4 h-4" />
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {isBlocked && (
                        <div className="px-2.5 py-1.5 rounded-xl bg-rose-100/70 border border-rose-200/80 text-[11px] font-semibold text-rose-800 flex items-center justify-between gap-2">
                          <span className="truncate">
                            Reason: <strong>{user.blockedReason || 'Left company'}</strong>
                          </span>
                          {user.blockedAt && (
                            <span className="text-[10px] text-rose-600 shrink-0">
                              {new Date(user.blockedAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      )}

                      {user.role === 'designer' && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          <span className="text-[9px] bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200/80 font-bold px-2 py-0.5 rounded-md">
                            🎨 Smart Switch Faceplates
                          </span>
                          <span className="text-[9px] bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200/80 font-bold px-2 py-0.5 rounded-md">
                            ✨ Laser Touch Icons
                          </span>
                        </div>
                      )}

                      <div className="space-y-1 text-xs text-slate-500 pt-1">
                        <div className="flex items-center gap-1.5 truncate">
                          <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate font-medium">{user.email}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="text-[11px]">
                            {user.lastSeen ? `Last active: ${new Date(user.lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'No recent login'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
                          <span className="flex items-center gap-1.5 truncate">
                            <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{user.timezone ? (user.timezone.split('/')[1] || user.timezone) : 'Cairo (UTC+2)'}</span>
                          </span>
                          <span className="font-mono tabular-nums text-slate-700 font-bold shrink-0" title="Member local time">
                            {(() => {
                              try {
                                return new Date().toLocaleTimeString('en-US', { timeZone: user.timezone || 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
                              } catch {
                                return '';
                              }
                            })()}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-200/60 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">{userTasks.length} Total Tasks</span>
                      <div className="flex items-center gap-2 font-bold">
                        <span className="text-emerald-600">{completedTasks} done</span>
                        <span className="text-slate-300">•</span>
                        <span className="text-amber-600">{pendingTasks} pending</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : activeTab === 'reminders' ? (
        /* TAB 3: 9 PM Scheduled Reminders & Push Dispatcher */
        <RemindersPanel users={activeUsers} />
      ) : activeTab === 'compliance' ? (
        /* TAB 4: Admin Member Compliance, Timezone & Role Analytics Dashboard */
        <AdminComplianceDashboard users={activeUsers} tasks={tasks} />
      ) : (
        /* TAB 5: Admin & Role Management (Admin only) */
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Shield className="w-4 h-4 text-rose-600" />
                Role & Access Governance
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign engineering permissions, hardware roles, and manage team roster accounts safely.
              </p>
            </div>
            
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setNewMemberRole('designer');
                  setIsAddMemberModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 transition-all shadow-xs cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ Add Team Member</span>
              </button>

              <span className="px-3 py-1 bg-rose-50 text-rose-700 border border-rose-200 text-xs font-black rounded-xl">
                Admin Only
              </span>
            </div>
          </div>

          {/* People Who Can Sign In (Linked to Employees Roster) */}
          <div className="rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/70 via-white to-slate-50/60 p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-700 text-xs font-extrabold">
                    <KeyRound className="w-3.5 h-3.5" />
                    People Who Can Sign In
                  </span>
                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    restrictSignInToEmployees
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}>
                    <Lock className="w-3 h-3" />
                    {restrictSignInToEmployees ? 'Linked to Active Employees Only' : 'Open Sign-In (Any Google Account)'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                  Google sign-in is automatically linked to the active employees listed below ({allowedSignInEmails.length} authorized email{allowedSignInEmails.length !== 1 ? 's' : ''}). Adding, blocking, or deleting an employee immediately updates who can sign in.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopyAllowedEmails(', ')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                  title="Copy comma-separated employee emails for AI Studio Share settings"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Copy Emails ({allowedSignInEmails.length})</span>
                </button>

                <button
                  type="button"
                  disabled={isUpdatingSignInPolicy}
                  onClick={handleToggleSignInRestriction}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer disabled:opacity-50 ${
                    restrictSignInToEmployees
                      ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                      : 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{restrictSignInToEmployees ? 'Employees Only: ON' : 'Employees Only: OFF'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {activeUsers
                .filter((u) => typeof u.email === 'string' && u.email.includes('@'))
                .map((emp) => {
                  const isPendingFirstLogin = Boolean(emp.id && emp.id.length < 24 && !emp.legacyUid);
                  return (
                    <span
                      key={emp.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-slate-200/90 text-[11px] font-semibold text-slate-700 shadow-2xs"
                      title={isPendingFirstLogin ? 'Pre-registered — awaiting first Google sign-in' : 'Linked to Google account'}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${isPendingFirstLogin ? 'bg-amber-400' : 'bg-emerald-500'}`} />
                      <span className="font-bold text-slate-900">{emp.name}</span>
                      <span className="text-slate-400">({emp.email})</span>
                    </span>
                  );
                })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50/70">
                <tr>
                  <th scope="col" className="px-5 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Member
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Email Address
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Current Role
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Update Access Level
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Reports Access
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-right text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-100">
                {users.map((user) => {
                  const isBlocked = Boolean(user.isBlocked);
                  const isOnline = !isBlocked && user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000;
                  const isPrimary = isPrimaryAdmin(user.email);
                  const canManageAccount = profile?.uid !== user.id && !isPrimary;
                  const hasAllReportsAccess = !isBlocked && (user.role === 'admin' || isPrimary || Boolean(user.canViewAllReports));
                  return (
                    <tr key={user.id} className={`transition-colors ${isBlocked ? 'bg-rose-50/40 hover:bg-rose-50/70' : 'hover:bg-slate-50/60'}`}>
                      <td className="px-5 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <UserAvatar user={user} sizeClass="w-10 h-10" shapeClass="rounded-xl" textClass="text-xs" />
                            <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${isBlocked ? 'bg-rose-500' : isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className={`text-sm font-extrabold ${isBlocked ? 'text-slate-500 line-through' : 'text-slate-900'}`}>
                                {user.name}
                              </span>
                              {isBlocked && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-200">
                                  <Ban className="w-2.5 h-2.5" />
                                  Blocked
                                </span>
                              )}
                            </div>
                            {isPrimary && (
                              <span className="text-[10px] text-indigo-600 font-bold">Primary Workspace Admin</span>
                            )}
                            {isBlocked && (
                              <div className="text-[10px] text-rose-600 font-semibold mt-0.5">
                                {user.blockedReason || 'Left company'}
                                {user.blockedAt ? ` • ${new Date(user.blockedAt).toLocaleDateString()}` : ''}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-4 whitespace-nowrap text-xs font-semibold text-slate-600">
                        {user.email}
                      </td>

                      <td className="px-5 py-4 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${getRoleBadgeColor(user.role)}`}>
                          {getRoleIcon(user.role)}
                          <span>{getRoleDisplayName(user.role)}</span>
                        </span>
                      </td>

                      <td className="px-5 py-4 whitespace-nowrap">
                        <select
                          value={user.role}
                          disabled={isBlocked || isPrimary}
                          onChange={(e) => handleRoleChange(user.id, e.target.value as Role)}
                          className="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <option value="admin">Admin</option>
                          <option value="hardware">Hardware Engineer</option>
                          <option value="firmware">Firmware Engineer</option>
                          <option value="cloud">Cloud Engineer</option>
                          <option value="designer">Graphic Designer (Faceplates & UI)</option>
                        </select>
                      </td>

                      <td className="px-5 py-4 whitespace-nowrap text-center">
                        {isBlocked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            <Ban className="w-3.5 h-3.5 text-rose-600" />
                            <span>Access Revoked</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{user.role === 'admin' || isPrimary ? 'All Reports (Admin)' : 'All Team Reports'}</span>
                          </span>
                        )}
                      </td>

                      <td className="px-5 py-4 whitespace-nowrap text-right text-xs">
                        <div className="flex items-center justify-end gap-1.5">
                          {profile?.uid !== user.id && !isBlocked && (
                            <button
                              type="button"
                              onClick={() => {
                                localStorage.setItem('chat_preselect_uid', user.id);
                                navigate('/chat');
                              }}
                              className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors cursor-pointer"
                              title="Direct Chat"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                          )}

                          {canManageAccount && (
                            isBlocked ? (
                              <button
                                type="button"
                                disabled={unblockingUserId === user.id}
                                onClick={() => handleUnblockUser(user)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl font-bold transition-colors cursor-pointer disabled:opacity-50"
                                title="Restore Account Access"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Unblock</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setUserToBlock(user);
                                  setBlockReason('Left company');
                                  setBlockReassignToUserId('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-amber-800 bg-amber-50 hover:bg-rose-50 hover:text-rose-700 border border-amber-200 hover:border-rose-200 rounded-xl font-bold transition-colors cursor-pointer"
                                title="Block Account (Member Left Company)"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Block</span>
                              </button>
                            )
                          )}
                          
                          {canManageAccount && (
                            <button
                              type="button"
                              onClick={() => {
                                setUserToDelete(user);
                                setReassignToUserId('');
                              }}
                              className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                              title="Permanently Delete Team Member"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Member Modal */}
      <ModalShell isOpen={isAddMemberModalOpen} onClose={() => setIsAddMemberModalOpen(false)} backdropClassName="bg-slate-900/50 backdrop-blur-sm">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-3xl shadow-xl w-full max-w-lg overflow-hidden border border-slate-200"
        >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-indigo-50/50">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-slate-900">Add Team Member</h3>
                    <p className="text-xs text-slate-500">Add engineering or graphic design specialists to the workspace.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddMemberModalOpen(false)}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAddMemberSubmit} className="p-6 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Full Name</label>
                  <input
                    type="text"
                    required
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    placeholder="e.g. Nouran Mansour"
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Email Address</label>
                  <input
                    type="email"
                    required
                    value={newMemberEmail}
                    onChange={(e) => setNewMemberEmail(e.target.value)}
                    placeholder="e.g. design@smartpyramids.lab"
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Role & Responsibility</label>
                  <select
                    value={newMemberRole}
                    onChange={(e) => setNewMemberRole(e.target.value as Role)}
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                  >
                    <option value="designer">🎨 Graphic Designer (Smart Switch Faceplates & UI)</option>
                    <option value="hardware">🔧 Hardware Engineer</option>
                    <option value="firmware">⚙️ Firmware Engineer</option>
                    <option value="cloud">☁️ Cloud Engineer</option>
                    <option value="admin">🛡️ Admin</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Timezone (For 9 PM Reminders)</label>
                  <select
                    value={newMemberTimezone}
                    onChange={(e) => setNewMemberTimezone(e.target.value)}
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Specialization & Focus</label>
                  <input
                    type="text"
                    value={newMemberSpecialty}
                    onChange={(e) => setNewMemberSpecialty(e.target.value)}
                    placeholder="e.g. Smart Switch Faceplates, Laser Icons & CMF"
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">Initial Status Message</label>
                  <input
                    type="text"
                    value={newMemberNote}
                    onChange={(e) => setNewMemberNote(e.target.value)}
                    placeholder="e.g. Designing smart switch faceplate artwork & touch UI templates"
                    className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>

                <div className="p-3 bg-indigo-50/60 rounded-2xl border border-indigo-100 flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    id="newMemberReportsPerm"
                    checked={newMemberRole === 'admin' ? true : newMemberCanViewAllReports}
                    disabled={newMemberRole === 'admin'}
                    onChange={(e) => setNewMemberCanViewAllReports(e.target.checked)}
                    className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <label htmlFor="newMemberReportsPerm" className="text-xs cursor-pointer">
                    <span className="font-bold text-slate-800 block">Grant access to view all daily engineering reports</span>
                    <span className="text-[11px] text-slate-500 block mt-0.5">
                      Enables this engineer to view all team reports, request AI summaries with audio readout, and submit official replies.
                    </span>
                  </label>
                </div>

                <div className="flex gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsAddMemberModalOpen(false)}
                    className="flex-1 px-4 py-2.5 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingMember}
                    className="flex-1 px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isSavingMember ? (
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        Save & Add to Team
                      </>
                    )}
                  </button>
                </div>
              </form>
        </motion.div>
      </ModalShell>

      {/* Block Account Modal */}
      <ModalShell
        isOpen={Boolean(userToBlock)}
        onClose={() => {
          if (!isBlocking) {
            setUserToBlock(null);
            setBlockReason('Left company');
            setBlockReassignToUserId('');
          }
        }}
        backdropClassName="bg-slate-900/50 backdrop-blur-sm"
      >
        {userToBlock && (() => {
          const openTasksCount = tasks.filter(
            (t) =>
              t.status !== 'Completed' &&
              (t.assignedTo === userToBlock.id ||
                t.assignedTo === userToBlock.uid ||
                (userToBlock.email && t.assignedTo?.toLowerCase() === userToBlock.email.toLowerCase()))
          ).length;

          return (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-xl w-full max-w-md overflow-hidden border border-slate-200"
            >
              <div className="p-6 border-b border-slate-100 flex items-center gap-3 bg-amber-50/70">
                <div className="w-10 h-10 rounded-2xl bg-rose-100 flex items-center justify-center shrink-0">
                  <Ban className="w-5 h-5 text-rose-600" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Block Team Member Account</h3>
                  <p className="text-xs text-slate-500">Immediately revokes access while preserving history.</p>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  Blocking <strong>{userToBlock.name}</strong> ({userToBlock.email}) will immediately sign them out of active sessions and block future sign-ins and database writes. Their historical reports, tasks, and activity logs will remain intact.
                </p>

                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    Reason for Blocking
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {['Left company', 'Contract ended', 'Temporary suspension'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBlockReason(preset)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                          blockReason === preset
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="e.g. Left company"
                    className="w-full py-2 px-3 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                  />
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      Reassign Open Tasks (Optional)
                    </label>
                    <span className="text-[11px] font-extrabold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">
                      {openTasksCount} open
                    </span>
                  </div>
                  <select
                    value={blockReassignToUserId}
                    onChange={(e) => setBlockReassignToUserId(e.target.value)}
                    className="w-full py-2 px-3 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                  >
                    <option value="">Keep tasks as-is (do not reassign)</option>
                    {activeUsers
                      .filter((u) => u.id !== userToBlock.id)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role || 'Member'})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUserToBlock(null);
                      setBlockReason('Left company');
                      setBlockReassignToUserId('');
                    }}
                    className="flex-1 px-4 py-2.5 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors cursor-pointer"
                    disabled={isBlocking}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleBlockUser}
                    disabled={isBlocking}
                    className="flex-1 px-4 py-2.5 bg-rose-600 text-white rounded-xl text-xs font-bold hover:bg-rose-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isBlocking ? (
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <Ban className="w-3.5 h-3.5" />
                        Block Account
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          );
        })()}
      </ModalShell>

      {/* Delete User Modal */}
      <AnimatePresence>
        {userToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-xl w-full max-w-md overflow-hidden border border-slate-200"
            >
              <div className="p-6 border-b border-slate-100 flex items-center gap-3 bg-rose-50/50">
                <div className="w-10 h-10 rounded-2xl bg-rose-100 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-rose-600" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Remove Team Member</h3>
                  <p className="text-xs text-slate-500">Reassign tasks and preserve historical records.</p>
                </div>
              </div>

              <div className="p-6 space-y-5">
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  You are removing <strong>{userToDelete.name}</strong> from the workspace. 
                  All of their assigned tasks will be cleanly reassigned, and all of their submitted daily reports will remain permanently preserved under their name in Reports.
                </p>
                
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    Reassign All Tasks To:
                  </label>
                  <select
                    value={reassignToUserId}
                    onChange={(e) => setReassignToUserId(e.target.value)}
                    className="w-full py-2 px-3 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                  >
                    <option value="">Select a team member...</option>
                    {activeUsers.filter(u => u.id !== userToDelete.id).map(u => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role || 'Member'})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUserToDelete(null);
                      setReassignToUserId('');
                    }}
                    className="flex-1 px-4 py-2.5 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors"
                    disabled={isDeleting}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteUser}
                    disabled={isDeleting || !reassignToUserId}
                    className="flex-1 px-4 py-2.5 bg-rose-600 text-white rounded-xl text-xs font-bold hover:bg-rose-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isDeleting ? (
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        Reassign & Remove
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

