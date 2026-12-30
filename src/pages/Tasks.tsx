import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  buildDiscussInChatUrl,
  dispatchMentionNotifications,
  extractMentionedUidsFromText,
} from '../lib/chatHelpers';
import { collection, query, onSnapshot, addDoc, updateDoc, doc, deleteDoc, orderBy, getDocs, where, limit } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { uploadToDrive } from '../lib/drive';
import { Plus, Trash2, Edit2, CheckSquare, Clock, AlertCircle, X, Search, Filter, Calendar, Paperclip, FileText, Download, Upload, ExternalLink, RefreshCw, Sparkles, GripVertical, ChevronDown, ChevronUp, SlidersHorizontal, UserCheck, Eye, ListFilter, Activity, CheckCircle2, FileUp, MessageSquare, History } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { motion, AnimatePresence } from 'motion/react';
import { getGeminiClient, Type } from '../lib/gemini';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import ReactMarkdown from 'react-markdown';
import { emitLabTaskEvent } from '../services/labWebhookService';
import { notifyTelegramEvent } from '../lib/telegramNotifier';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import toast from 'react-hot-toast';
import { syncReportingSummaryToFirestore } from '../services/reportingSyncService';
import { useAppData } from '../contexts/AppDataContext';
import { useDriveStatus } from '../hooks/useDriveStatus';
import { useFileUpload } from '../hooks/useFileUpload';
import { getUserName as resolveUserName, matchesUserRecord } from '../utils/userHelpers';
import StatusBadge, { getStatusColorClasses } from '../components/ui/StatusBadge';
import PriorityBadge, { getPriorityBadgeClasses } from '../components/ui/PriorityBadge';
import ModalShell from '../components/ui/ModalShell';

function formatSafeDistance(ts?: string | null): string {
  if (!ts) return 'recently';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return 'recently';
  try {
    return formatDistanceToNow(d, { addSuffix: true });
  } catch {
    return 'recently';
  }
}

function formatSafeDate(ts?: string | null, withTime = false): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
}

export default function Tasks() {
  const navigate = useNavigate();
  const { profile, isAdmin, isPreviewMode } = useAuth();
  const { tasks, phases, products, users, loading: dataLoading, errors: dataErrors, retryConnection } = useAppData();

  const currentUserRecord = useMemo(() => {
    if (!profile) return null;
    return users.find(u => matchesUserRecord(u, profile.uid) || (profile.email && matchesUserRecord(u, profile.email))) || profile;
  }, [users, profile]);

  const profileMatchesUid = (targetUid?: string | null): boolean => {
    if (!targetUid || !profile) return false;
    if (targetUid === profile.uid || (profile.legacyUid && targetUid === profile.legacyUid)) return true;
    return matchesUserRecord(currentUserRecord, targetUid);
  };

  const canEditTask = (task: any): boolean => {
    if (!task) return false;
    return isAdmin || profileMatchesUid(task.assignedTo) || profileMatchesUid(task.createdBy);
  };
  const [activityLogs, setActivityLogs] = useState<any[]>([]);
  const { isDriveConnected: driveConnected, isCentralized } = useDriveStatus();
  const { setIsUploading } = useFileUpload();
  const [isGenerating, setIsGenerating] = useState(false);

  const [confetti, setConfetti] = useState<{ id: number; x: number; y: number; color: string; tx: number; ty: number; rot: number; scale: number }[]>([]);

  const triggerConfetti = (originX?: number, originY?: number) => {
    const colors = ['#10B981', '#3B82F6', '#EF4444', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6'];
    const count = 75;
    const newConfetti = Array.from({ length: count }).map((_, i) => {
      const angle = Math.random() * Math.PI * 2;
      const distance = 80 + Math.random() * 200;
      const tx = Math.cos(angle) * distance;
      const ty = Math.sin(angle) * distance + 150;
      const rot = Math.random() * 360 * 3;
      const scale = 0.4 + Math.random() * 0.8;
      const color = colors[Math.floor(Math.random() * colors.length)];
      return {
        id: Math.random() + i,
        x: originX || (typeof window !== 'undefined' ? window.innerWidth / 2 : 500),
        y: originY || (typeof window !== 'undefined' ? window.innerHeight * 0.4 : 300),
        color,
        tx,
        ty,
        rot,
        scale
      };
    });
    setConfetti(prev => [...prev, ...newConfetti].slice(-180));
  };

  useEffect(() => {
    if (confetti.length > 0) {
      const timer = setTimeout(() => {
        setConfetti([]);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [confetti.length]);

  const [newTask, setNewTask] = useState({
    productId: '',
    phaseId: '',
    title: '',
    assignedTo: '',
    status: 'Pending',
    priority: 'Medium',
    expectedOutput: '',
    dueDate: '',
    estimatedEffort: ''
  });

  const [editingTask, setEditingTask] = useState<any | null>(null);
  const [viewingTask, setViewingTask] = useState<any | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<string | null>(null);
  const [fileUploads, setFileUploads] = useState<Record<string, { progress: number, status: 'uploading' | 'success' | 'error', error?: string }>>({});

  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [taskSummary, setTaskSummary] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // SMTP Task Deadline Daily Summaries State
  const [isSendingSummaries, setIsSendingSummaries] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [previewStats, setPreviewStats] = useState<any>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  const handleSendDailyTaskSummaries = async () => {
    setIsSendingSummaries(true);
    try {
      const res = await fetch('/api/send-task-deadline-summaries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceSend: true })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Task Deadline Summaries sent via SMTP to ${data.sentCount || 0} recipient(s)!`);
      } else {
        toast.error(data.error || 'Failed to send daily task summaries via SMTP.');
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Network error connecting to server.');
    } finally {
      setIsSendingSummaries(false);
    }
  };

  const handleOpenPreview = async () => {
    setIsLoadingPreview(true);
    setIsPreviewOpen(true);
    try {
      const res = await fetch('/api/preview-task-deadline-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetEmail: profile?.email,
          targetUserId: profile?.uid,
          tasks,
          users
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPreviewHtml(data.html);
        setPreviewStats(data.stats);
      } else {
        toast.error(data.error ? `Failed to load email preview: ${data.error}` : 'Failed to load email preview.');
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Network error loading preview.');
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const deadlineMetrics = useMemo(() => {
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    let overdue = 0;
    let dueToday = 0;
    let upcoming = 0;

    tasks.forEach(t => {
      if (t.status !== 'Completed' && t.dueDate) {
        if (t.dueDate < todayStr) overdue++;
        else if (t.dueDate === todayStr) dueToday++;
        else upcoming++;
      }
    });

    return { overdue, dueToday, upcoming, totalPending: overdue + dueToday + upcoming };
  }, [tasks]);

  const [taskComments, setTaskComments] = useState<any[]>([]);
  const [newCommentText, setNewCommentText] = useState('');

  useEffect(() => {
    if (!viewingTask) {
      setTaskComments([]);
      return;
    }
    const qComments = query(collection(db, 'tasks', viewingTask.id, 'comments'), orderBy('createdAt', 'asc'));
    const unsubscribeComments = onSnapshot(qComments, (snapshot) => {
      setTaskComments(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.warn('Task comments listener error:', error);
    });

    return () => unsubscribeComments();
  }, [viewingTask]);

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingTask || !newCommentText.trim() || !profile) return;
    const text = newCommentText.trim();
    
    try {
      await addDoc(collection(db, 'tasks', viewingTask.id, 'comments'), {
        taskId: viewingTask.id,
        text,
        createdBy: profile.uid,
        createdAt: new Date().toISOString()
      });
      setNewCommentText('');

      notifyTelegramEvent({
        category: 'task',
        action: 'New Comment on Task',
        title: viewingTask.title || 'Task',
        actor: profile.name || profile.email || 'Engineer',
        details: text.slice(0, 260),
        path: `/tasks?taskId=${encodeURIComponent(viewingTask.id)}`,
      });

      const { uids: mentionedUids } = extractMentionedUidsFromText(text, users, profile.uid);
      const notifyTargets = new Set<string>(mentionedUids);
      if (viewingTask.assignedTo && viewingTask.assignedTo !== profile.uid) {
        notifyTargets.add(viewingTask.assignedTo);
      }
      if (notifyTargets.size > 0) {
        dispatchMentionNotifications({
          recipientUids: Array.from(notifyTargets),
          users,
          senderUid: profile.uid,
          senderName: profile.name || profile.email || 'Engineer',
          title: `💬 Comment on Task: ${viewingTask.title}`,
          message: text,
          url: `/tasks?taskId=${encodeURIComponent(viewingTask.id)}`,
          type: 'task_comment',
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `tasks/${viewingTask.id}/comments`);
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    
    if (!over) return;
    
    const activeId = active.id as string;
    const overId = over.id as string; // This might be a status column ID 'Pending' | 'In Progress' | 'Completed'
    
    if (activeId !== overId) {
      const activeTask = tasks.find(t => t.id === activeId);
      
      // Permission check
      if (activeTask && !canEditTask(activeTask)) {
         toast.error('You do not have permission to edit this task.');
         return;
      }

      // Check if overId is a valid status
      const targetStatus = ['Pending', 'In Progress', 'Completed'].includes(overId as string) 
        ? overId 
        : over.data.current?.status;
      
      if (activeTask && targetStatus && activeTask.status !== targetStatus) {
        try {
          const updateData: any = { 
            status: targetStatus,
            updatedAt: new Date().toISOString()
          };
          if (targetStatus === 'Completed') {
            updateData.completedAt = new Date().toISOString();
          } else {
            updateData.completedAt = null;
          }
          await updateDoc(doc(db, 'tasks', activeId), updateData);
          
          notifyTelegramEvent({
            category: 'task',
            action: targetStatus === 'Completed' ? 'Task Completed' : 'Task Status Changed',
            title: activeTask.title || 'Task',
            actor: profile?.name || profile?.email || 'Engineer',
            details: `${activeTask.status} → ${targetStatus}`,
            priority: activeTask.priority === 'Critical' ? 'p0' : activeTask.priority === 'High' ? 'high' : 'normal',
            path: `/tasks?taskId=${encodeURIComponent(activeId)}`,
          });

          // Auto sync updated reporting metrics to Firestore
          syncReportingSummaryToFirestore().catch(e => console.warn('Reporting sync notice:', e?.message));

          if (targetStatus === 'Completed') {
            triggerConfetti();
            toast.success('Task completed! 🎉');
          }

          // Notify other interested user (creator or assignee)
          const notifyUserIds = [];
          if (activeTask.assignedTo && activeTask.assignedTo !== profile?.uid) {
            notifyUserIds.push(activeTask.assignedTo);
          }
          if (activeTask.createdBy && activeTask.createdBy !== profile?.uid) {
            notifyUserIds.push(activeTask.createdBy);
          }
          
          if (notifyUserIds.length > 0) {
            fetch('/api/push/notify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userIds: notifyUserIds,
                title: '🔄 Task Status Updated',
                body: `Task "${activeTask.title}" changed to: ${targetStatus} by ${profile?.name || 'Colleague'}`,
                url: '/tasks'
              })
            }).catch(err => console.error('Error sending push notify status change:', err));
          }
        } catch (error: any) {
          console.error('Error updating task status via drag:', error);
          toast.error(isPreviewMode ? 'Sign in with Google to save task changes.' : (error?.message || 'Failed to update task status.'));
        }
      }
    }
  };

  // URL State for Filters
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const taskIdParam = searchParams.get('taskId');
    if (!taskIdParam || tasks.length === 0) return;
    const found = tasks.find((t: any) => t.id === taskIdParam);
    if (found) {
      setViewingTask(found);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('taskId');
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, tasks, setSearchParams]);
  
  const searchTerm = searchParams.get('q') || '';
  const filterStatus = searchParams.get('status') || '';
  const filterPriority = searchParams.get('priority') || '';
  const filterAssignee = searchParams.get('assignee') || 'all';
  const filterPhase = searchParams.get('phase') || '';
  const filterProduct = searchParams.get('product') || '';
  const sortBy = searchParams.get('sortBy') || 'dueDate';
  const sortOrder = (searchParams.get('sortOrder') as 'asc' | 'desc') || 'asc';

  // Local state for debounced search input
  const [searchInput, setSearchInput] = useState(searchTerm);

  useEffect(() => {
    setSearchInput(searchTerm);
  }, [searchTerm]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== searchTerm) {
        setSearchParams(prev => {
          const next = new URLSearchParams(prev);
          if (searchInput) next.set('q', searchInput);
          else next.delete('q');
          return next;
        }, { replace: true });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, searchTerm, setSearchParams]);

  const updateFilter = (key: string, value: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };

  const updateFilters = (updates: Record<string, string>) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      Object.entries(updates).forEach(([key, value]) => {
        if (value) next.set(key, value);
        else next.delete(key);
      });
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    const qLogs = query(collection(db, 'activityLogs'), orderBy('timestamp', 'desc'), limit(100));
    const unsubscribeLogs = onSnapshot(qLogs, (snapshot) => {
      setActivityLogs(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.warn('Failed to listen to activityLogs in Tasks:', error);
    });

    return () => {
      unsubscribeLogs();
    };
  }, []);

  const handleAddTask = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    try {
      const { productId, ...restNewTask } = newTask;
      const taskData: any = { 
        ...restNewTask, 
        ...(productId ? { productId } : {}),
        createdAt: new Date().toISOString(),
        createdBy: profile?.uid || ''
      };
      
      // If not admin, force assign to self
      if (!isAdmin) {
        taskData.assignedTo = profile?.uid || '';
      }

      if (taskData.estimatedEffort) {
        taskData.estimatedEffort = Number(taskData.estimatedEffort);
      }
      
      const docRef = await addDoc(collection(db, 'tasks'), taskData);

      // Auto sync updated reporting summary to Firestore document /reporting/summary
      syncReportingSummaryToFirestore().catch(e => console.warn('Reporting sync notice:', e?.message));

      // Log activity to Firestore
      if (profile) {
         logActivity(
           'task_created',
           `created task: "${taskData.title}"`,
           docRef.id,
           taskData.title,
           { name: profile.name, role: profile.role, uid: profile.uid }
         ).catch(err => console.error('Failed to log activity:', err));
      }
      
      // Notify assignee if it's someone else
      const assignedName = users.find(u => u.uid === taskData.assignedTo)?.name || profile?.name || 'Unassigned';
      notifyTelegramEvent({
        category: 'task',
        action: 'New Task Created',
        title: taskData.title || 'New Task',
        actor: profile?.name || profile?.email || 'Admin',
        details: `Assigned to: ${assignedName} | Priority: ${taskData.priority || 'Medium'} | Status: ${taskData.status || 'Pending'}`,
        priority: taskData.priority === 'Critical' ? 'p0' : taskData.priority === 'High' ? 'high' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(docRef.id)}`,
      });
      emitLabTaskEvent({
        title: taskData.title,
        assignee: users.find(u => u.uid === taskData.assignedTo)?.name || profile?.name,
        priority: (taskData.priority === 'High' || taskData.priority === 'Critical') ? 'high' : taskData.priority === 'Low' ? 'low' : 'normal',
        status: taskData.status || 'Pending',
        link: `${window.location.origin}/tasks`
      }).catch(e => console.warn('Lab webhook notice:', e));
      if (taskData.assignedTo && taskData.assignedTo !== profile?.uid) {
         fetch('/api/push/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
               userIds: [taskData.assignedTo],
               title: '📋 New Task Assigned',
               body: `${profile?.name || 'Admin'} assigned a new task to you: "${taskData.title}"`,
               url: '/tasks'
            })
         }).catch(err => console.error('Error sending push notification:', err));
      }

      setNewTask({ productId: '', phaseId: '', title: '', assignedTo: '', status: 'Pending', priority: 'Medium', expectedOutput: '', dueDate: '', estimatedEffort: '' });
      toast.success('Task created successfully!');
      return true;
    } catch (error: any) {
      console.error('Error creating task:', error);
      toast.error(isPreviewMode ? 'Sign in with Google to create tasks.' : (error?.message || 'Failed to create task.'));
      return false;
    }
  };

  const generateTaskExplanation = async (title: string, setter: (data: any) => void) => {
    if (!title) {
      toast.error('Please provide a task title first.');
      return;
    }
    setIsGenerating(true);
    try {
      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a detailed explanation and expected outputs for a task titled: "${title}".`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            // @ts-ignore
            type: Type.OBJECT,
            properties: {
              explanation: { type: Type.STRING, description: "Detailed explanation of what is required for the task." },
              expectedOutput: { type: Type.STRING, description: "Detailed list of expected outputs/deliverables for the task." }
            },
            required: ['explanation', 'expectedOutput']
          }
        }
      });
      const data = JSON.parse(response.text || '{}');
      setter(`${data.explanation}\n\nExpected Outputs:\n${data.expectedOutput}`);
    } catch (error) {
      console.error('AI generation failed:', error);
      toast.error(`Failed to generate task details: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const generateTaskExplanationWithAI = () => generateTaskExplanation(editingTask?.title || '', (val) => setEditingTask((prev: any) => ({ ...prev, expectedOutput: val })));
  const generateNewTaskExplanationWithAI = () => generateTaskExplanation(newTask.title, (val) => setNewTask((prev: any) => ({ ...prev, expectedOutput: val })));

  const summarizeTaskOutput = async (text: string) => {
    if (!text) return;
    setIsGenerating(true);
    try {
      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Please provide a concise summary of the following task expected output:\n\n${text}`,
      });
      setTaskSummary(response.text || 'No summary generated');
    } catch (error) {
      console.error('AI summarization failed:', error);
      toast.error(`Failed to summarize: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    const newFileUploads = { ...fileUploads };
    for (let i = 0; i < files.length; i++) {
      newFileUploads[files[i].name] = { progress: 0, status: 'uploading' };
    }
    setFileUploads(newFileUploads);

    try {
      console.log('Starting file upload for task', editingTask?.id, 'with', files.length, 'files');
      
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        
        try {
          const uploadedFile = await uploadToDrive(file, (progress) => {
            setFileUploads(prev => ({
              ...prev,
              [file.name]: { ...prev[file.name], progress }
            }));
          });
        
          setFileUploads(prev => ({
            ...prev,
            [file.name]: { ...prev[file.name], status: 'success', progress: 100 }
          }));

          const newAttachment = {
            name: uploadedFile.name,
            url: uploadedFile.url,
            size: uploadedFile.size,
            type: uploadedFile.mimeType || 'application/octet-stream',
            uploadedAt: uploadedFile.uploadedAt || new Date().toISOString(),
            id: uploadedFile.id,
            source: uploadedFile.source || 'gdrive-central'
          };

          setEditingTask((prev: any) => {
            const updatedTask = {
              ...prev,
              attachments: [...(prev.attachments || []), newAttachment]
            };
            
            if (prev.id) {
              updateDoc(doc(db, 'tasks', prev.id), {
                attachments: updatedTask.attachments
              }).catch(err => console.error('Auto-save failed:', err));

              addDoc(collection(db, 'files'), {
                name: newAttachment.name,
                url: newAttachment.url,
                type: newAttachment.type,
                size: newAttachment.size,
                uploadedAt: newAttachment.uploadedAt,
                uploadedBy: profile?.uid || '',
                sourceId: prev.id,
                sourceTitle: prev.title,
                sourceType: 'Task'
              }).catch(err => console.error('Failed to add to files collection:', err));
            }
            
            return updatedTask;
          });
        } catch (error: any) {
          console.error(`Error uploading file ${file.name}:`, error);
          setFileUploads(prev => ({
            ...prev,
            [file.name]: { ...prev[file.name], status: 'error', error: error?.message || 'Failed to upload' }
          }));
          toast.error(`Failed to upload ${file.name}: ${error?.message || 'Upload error'}`);
        }
      }
      console.log('All files processed');
    } catch (error: any) {
      console.error('Error uploading files:', error);
      toast.error(`Error uploading files: ${error?.message || error}`);
    } finally {
      setIsUploading(false);
    }
  };

  const handleUpdateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    console.log('Updating task:', editingTask.id, editingTask);
    
    // Check if user is admin or the task assignee/creator
    const canFullEdit = canEditTask(editingTask);

    try {
      const taskRef = doc(db, 'tasks', editingTask.id);
      const originalTask = tasks.find(t => t.id === editingTask.id);
      const updateData: any = {
        status: editingTask.status,
        expectedOutput: editingTask.expectedOutput,
        priority: editingTask.priority || 'Medium',
        attachments: editingTask.attachments || [],
        updatedAt: new Date().toISOString(),
        ...(canFullEdit ? {
          title: editingTask.title,
          phaseId: editingTask.phaseId,
          assignedTo: isAdmin ? editingTask.assignedTo : profile?.uid, // Prevent non-admins from reassigning to others
          dueDate: editingTask.dueDate || '',
          estimatedEffort: editingTask.estimatedEffort ? Number(editingTask.estimatedEffort) : null
        } : {})
      };
      if (!updateData.dueDate) delete updateData.dueDate;
      if (updateData.estimatedEffort === null) delete updateData.estimatedEffort;
      
      if (originalTask) {
        if (originalTask.status !== editingTask.status) {
          if (editingTask.status === 'Completed') {
            updateData.completedAt = new Date().toISOString();
          } else {
            updateData.completedAt = null;
          }
        }
      } else if (editingTask.status === 'Completed') {
        updateData.completedAt = new Date().toISOString();
      }
      
      await updateDoc(taskRef, updateData);
      notifyTelegramEvent({
        category: 'task',
        action: 'Task Updated',
        title: updateData.title || originalTask?.title || 'Task',
        actor: profile?.name || profile?.email || 'Engineer',
        details: `Status: ${updateData.status || originalTask?.status || 'Pending'} | Priority: ${updateData.priority || originalTask?.priority || 'Medium'}`,
        priority: (updateData.priority || originalTask?.priority) === 'Critical' ? 'p0' : (updateData.priority || originalTask?.priority) === 'High' ? 'high' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(editingTask.id)}`,
      });
      if (originalTask) {
        if (originalTask.status !== updateData.status && updateData.status === 'Completed') {
          triggerConfetti();
        }
        const notifyUserIds = [];
        let notifTitle = '';
        let notifBody = '';

        if (originalTask.assignedTo !== updateData.assignedTo) {
          if (updateData.assignedTo && updateData.assignedTo !== profile?.uid) {
            notifyUserIds.push(updateData.assignedTo);
            notifTitle = '📋 New Task Assigned';
            notifBody = `The task "${updateData.title || originalTask.title}" was assigned to you by ${profile?.name || 'Admin'}`;
          }
        } else if (originalTask.status !== updateData.status) {
          if (originalTask.assignedTo && originalTask.assignedTo !== profile?.uid) {
            notifyUserIds.push(originalTask.assignedTo);
          }
          if (originalTask.createdBy && originalTask.createdBy !== profile?.uid) {
            notifyUserIds.push(originalTask.createdBy);
          }
          notifTitle = '🔄 Task Status Updated';
          notifBody = `Task "${updateData.title || originalTask.title}" changed to: ${updateData.status} by ${profile?.name || 'Colleague'}`;
        }

        if (notifyUserIds.length > 0) {
          fetch('/api/push/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userIds: notifyUserIds,
              title: notifTitle,
              body: notifBody,
              url: '/tasks'
            })
          }).catch(err => console.error('Error sending push notification:', err));
        }
      }

      console.log('Task updated successfully');
      setEditingTask(null);
      toast.success('Task updated successfully!');
    } catch (error: any) {
      console.error('Error updating task:', error);
      toast.error(isPreviewMode ? 'Sign in with Google to save task edits.' : (error?.message || 'Failed to update task.'));
    }
  };

  const handleStatusChange = async (taskId: string, newStatus: string, clickX?: number, clickY?: number) => {
    try {
      const taskObj = tasks.find(t => t.id === taskId);
      if (!taskObj || !canEditTask(taskObj)) {
         toast.error('You do not have permission to edit this task.');
         return;
      }
      const updateData: any = { 
        status: newStatus,
        updatedAt: new Date().toISOString()
      };
      if (newStatus === 'Completed') {
        updateData.completedAt = new Date().toISOString();
      } else {
        updateData.completedAt = null;
      }
      await updateDoc(doc(db, 'tasks', taskId), updateData);
      notifyTelegramEvent({
        category: 'task',
        action: newStatus === 'Completed' ? 'Task Completed' : 'Task Status Changed',
        title: taskObj.title || 'Task',
        actor: profile?.name || profile?.email || 'Engineer',
        details: `${taskObj.status} → ${newStatus}`,
        priority: taskObj.priority === 'Critical' ? 'p0' : taskObj.priority === 'High' ? 'high' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(taskId)}`,
      });
      
      // Auto sync updated reporting summary to Firestore document /reporting/summary
      syncReportingSummaryToFirestore().catch(e => console.warn('Reporting sync notice:', e?.message));
      
      if (newStatus === 'Completed') {
         triggerConfetti(clickX, clickY);
         toast.success('Task completed! 🎉');
         emitLabTaskEvent({
           title: taskObj?.title || 'Completed Task',
           assignee: profile?.name,
           priority: 'normal',
           status: 'Completed',
           link: `${window.location.origin}/tasks`
         }).catch(e => console.warn('Lab webhook notice:', e));
      }

      // Log activity to Firestore
      if (profile && taskObj) {
         logActivity(
           newStatus === 'Completed' ? 'task_completed' : 'task_updated',
           newStatus === 'Completed' ? `completed task: "${taskObj.title}"` : `marked task "${taskObj.title}" as ${newStatus}`,
           taskId,
           taskObj.title,
           { name: profile.name, role: profile.role, uid: profile.uid }
         ).catch(err => console.error('Failed to log status activity:', err));
      }
      
      if (taskObj.status !== newStatus) {
        const notifyUserIds = [];
        if (taskObj.assignedTo && taskObj.assignedTo !== profile?.uid) {
           notifyUserIds.push(taskObj.assignedTo);
        }
        if (taskObj.createdBy && taskObj.createdBy !== profile?.uid) {
           notifyUserIds.push(taskObj.createdBy);
        }
        
        if (notifyUserIds.length > 0) {
           fetch('/api/push/notify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                 userIds: notifyUserIds,
                 title: '🔄 Task Status Updated',
                 body: `Task "${taskObj.title}" changed to: ${newStatus} by ${profile?.name || 'Colleague'}`,
                 url: '/tasks'
              })
           }).catch(err => console.error('Error sending push notify status change:', err));
        }
      }
    } catch (error: any) {
      console.error('Error updating task status:', error);
      toast.error(isPreviewMode ? 'Sign in with Google to update task status.' : (error?.message || 'Failed to update task status.'));
    }
  };

  const handlePriorityChange = async (taskId: string, newPriority: string) => {
    try {
      const taskObj = tasks.find(t => t.id === taskId);
      if (!taskObj || !canEditTask(taskObj)) {
         toast.error('You do not have permission to edit this task.');
         return;
      }
      await updateDoc(doc(db, 'tasks', taskId), { priority: newPriority });
      notifyTelegramEvent({
        category: 'task',
        action: 'Task Priority Changed',
        title: taskObj.title || 'Task',
        actor: profile?.name || profile?.email || 'Engineer',
        details: `${taskObj.priority || 'Medium'} → ${newPriority}`,
        priority: newPriority === 'Critical' ? 'p0' : newPriority === 'High' ? 'high' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(taskId)}`,
      });
      
      // Log activity to Firestore
      if (profile && taskObj) {
         logActivity(
           'task_updated',
           `marked priority of task "${taskObj.title}" as ${newPriority}`,
           taskId,
           taskObj.title,
           { name: profile.name, role: profile.role, uid: profile.uid }
         ).catch(err => console.error('Failed to log priority activity:', err));
      }
      toast.success('Priority updated successfully');
    } catch (error: any) {
      console.error('Error updating priority:', error);
      toast.error(isPreviewMode ? 'Sign in with Google to update priority.' : (error?.message || 'Failed to update priority.'));
    }
  };

  const confirmDeleteTask = async () => {
    if (!taskToDelete) return;
    try {
      const taskObj = tasks.find(t => t.id === taskToDelete);
      if (!taskObj || !canEditTask(taskObj)) {
         toast.error('You do not have permission to delete this task.');
         return;
      }
      
      // Find files associated with this task
      const q = query(collection(db, 'files'), where('sourceId', '==', taskToDelete));
      const snapshot = await getDocs(q);
      
      // Delete files from Firestore
      await Promise.all(
        snapshot.docs.map((fileDoc) => deleteDoc(doc(db, 'files', fileDoc.id)))
      );

      await deleteDoc(doc(db, 'tasks', taskToDelete));
      notifyTelegramEvent({
        category: 'task',
        action: 'Task Deleted',
        title: taskObj.title || 'Task',
        actor: profile?.name || profile?.email || 'Admin',
        path: '/tasks',
      });
      setTaskToDelete(null);
      toast.success('Task deleted successfully');
    } catch (error: any) {
      console.error('Error deleting task:', error);
      toast.error(isPreviewMode ? 'Sign in with Google to delete tasks.' : (error?.message || 'Failed to delete task.'));
    }
  };

  const handleDeleteAttachment = async (taskId: string, attachment: any) => {
    try {
      const task = tasks.find(t => t.id === taskId);
      if (!task || (!isAdmin && task.assignedTo !== profile?.uid && task.createdBy !== profile?.uid)) {
        toast.error('Only the task owner or an administrator can delete attachments.');
        return;
      }
      
      if (attachment.source === 'gdrive-central' && attachment.id) {
        await fetch(`/api/upload/${attachment.id}`, {
          method: 'DELETE'
        }).catch(e => console.error("Failed to delete from central Drive", e));
      }
      
      if (task) {
        const updatedAttachments = (task.attachments || []).filter((a: any) => a.url !== attachment.url);
        await updateDoc(doc(db, 'tasks', taskId), {
          attachments: updatedAttachments
        });

        // Also delete from files collection
        const q = query(collection(db, 'files'), where('url', '==', attachment.url));
        const snapshot = await getDocs(q);
        await Promise.all(
          snapshot.docs.map((fileDoc) => deleteDoc(doc(db, 'files', fileDoc.id)))
        );
      }
    } catch (error) {
      console.error("Error deleting attachment", error);
    }
  };

  const getPhaseName = (phaseId: string) => {
    const phase = phases.find(p => p.id === phaseId);
    return phase ? phase.name : 'Unknown Phase';
  };

  const getUserName = (uid: string) => resolveUserName(users, uid, 'Unknown User');

  // Filter tasks
  const filteredTasks = useMemo(() => {
    const selectedAssigneeUser =
      filterAssignee && filterAssignee !== 'all'
        ? users.find(u => matchesUserRecord(u, filterAssignee))
        : null;

    return tasks.filter(task => {
      const assignedUser = users.find(u => matchesUserRecord(u, task.assignedTo));
      const phase = phases.find(p => p.id === task.phaseId);
      const product = phase ? products.find(pr => pr.id === phase.productId) : null;
      
      const searchString = [
        task.title,
        task.expectedOutput,
        assignedUser?.name,
        product?.name,
        phase?.name,
        task.status,
        task.priority,
        task.dueDate
      ].filter(Boolean).join(' ').toLowerCase();
      
      const matchesSearch = !searchTerm || searchString.includes(searchTerm.toLowerCase());
      const matchesStatus = filterStatus ? (task.status || 'Pending') === filterStatus : true;
      const matchesPriority = filterPriority ? (task.priority || 'Medium') === filterPriority : true;
      const matchesAssignee =
        !filterAssignee || filterAssignee === 'all'
          ? true
          : selectedAssigneeUser
            ? matchesUserRecord(selectedAssigneeUser, task.assignedTo)
            : task.assignedTo === filterAssignee;
      const matchesPhase = filterPhase ? task.phaseId === filterPhase : true;
      const matchesProduct = filterProduct ? phase?.productId === filterProduct : true;
      
      return matchesSearch && matchesStatus && matchesPriority && matchesAssignee && matchesPhase && matchesProduct;
    });
  }, [tasks, searchTerm, filterStatus, filterPriority, filterAssignee, filterPhase, filterProduct, users, phases, products]);

  const sortedTasks = useMemo(() => {
    const sorted = [...filteredTasks];
    
    sorted.sort((a, b) => {
      let aVal = a[sortBy] || '';
      let bVal = b[sortBy] || '';
      
      // Special handling for priority
      if (sortBy === 'priority') {
        const priorityScore: Record<string, number> = { 'High': 3, 'Medium': 2, 'Low': 1 };
        const scoreA = priorityScore[a.priority || 'Medium'] || 2;
        const scoreB = priorityScore[b.priority || 'Medium'] || 2;
        return sortOrder === 'asc' ? scoreA - scoreB : scoreB - scoreA;
      }
      
      // Special handling for assignee (map UID to name)
      if (sortBy === 'assignedTo') {
        const userA = users.find(u => matchesUserRecord(u, a.assignedTo));
        const userB = users.find(u => matchesUserRecord(u, b.assignedTo));
        aVal = userA ? userA.name : '';
        bVal = userB ? userB.name : '';
      }
      
      // Special handling for due date (convert to date)
      if (sortBy === 'dueDate') {
        const aTime = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
        const bTime = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
        aVal = Number.isNaN(aTime) ? Infinity : aTime;
        bVal = Number.isNaN(bTime) ? Infinity : bTime;
      }
      
      if (aVal < bVal) return sortOrder === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
    
    return sorted;
  }, [filteredTasks, sortBy, sortOrder, users]);

  // Group filtered tasks by phase and ensure orphan/uncategorized tasks always render
  const groupedTasks = useMemo(() => {
    return sortedTasks.reduce((acc, task) => {
      const key = task.phaseId || '__uncategorized__';
      if (!acc[key]) acc[key] = [];
      acc[key].push(task);
      return acc;
    }, {} as Record<string, any[]>);
  }, [sortedTasks]);

  const taskPhaseSections = useMemo(() => {
    const knownPhaseIds = new Set(phases.map(p => p.id));
    const sections: Array<{ id: string; productName: string; phaseName: string; tasks: any[] }> = [];

    phases.forEach((phase) => {
      const phaseTasks = groupedTasks[phase.id] || [];
      if (phaseTasks.length > 0) {
        sections.push({
          id: phase.id,
          productName: products.find(p => p.id === phase.productId)?.name || 'General Product',
          phaseName: phase.name || 'Unnamed Phase',
          tasks: phaseTasks,
        });
      }
    });

    const uncategorizedTasks = sortedTasks.filter(t => !t.phaseId || !knownPhaseIds.has(t.phaseId));
    if (uncategorizedTasks.length > 0) {
      sections.push({
        id: '__uncategorized__',
        productName: phases.length === 0 ? 'All Products' : 'General',
        phaseName: phases.length === 0 ? 'Active Tasks' : 'General / Unassigned Phase',
        tasks: uncategorizedTasks,
      });
    }

    return sections;
  }, [phases, products, groupedTasks, sortedTasks]);

  return (
    <motion.div 
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="space-y-6 max-w-7xl mx-auto px-1"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-display flex items-center gap-2">
            Tasks Board
          </h1>
          <p className="text-sm text-slate-500 mt-1">Manage and track your technical deliverables of phases across products.</p>
        </div>
        
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <button 
            onClick={() => window.location.reload()}
            className="text-xs p-2.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-all flex items-center gap-1.5"
            title="Refresh database records"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Task Deadline Notifications & SMTP Summary Control Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 rounded-2xl shadow-lg border border-indigo-900/40 space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold tracking-wide uppercase flex items-center gap-1">
                <Clock className="w-3 h-3 text-indigo-400" /> Daily Deadline Summaries
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium">
                SMTP Integrated
              </span>
            </div>
            <h3 className="text-lg font-bold text-white tracking-tight font-display flex items-center gap-2">
              Daily Task Deadline Notification System
            </h3>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              Automated daily summaries evaluate stored task deadlines in Firestore and dispatch emails to team members every morning at 8:00 AM (Cairo Time) via SMTP.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <button
              onClick={handleOpenPreview}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all border border-white/15 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-4 h-4 text-indigo-300" />
              <span>Preview Email Summary</span>
            </button>

            <button
              onClick={handleSendDailyTaskSummaries}
              disabled={isSendingSummaries}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-600/30 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Paperclip className={`w-4 h-4 ${isSendingSummaries ? 'animate-spin' : ''}`} />
              <span>{isSendingSummaries ? 'Sending via SMTP...' : 'Send Daily Summaries Now'}</span>
            </button>
          </div>
        </div>

        {/* Real-time Deadline Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10 text-xs">
          <div className="bg-white/5 border border-white/10 rounded-xl p-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 flex items-center justify-center font-bold text-sm shrink-0">
              {deadlineMetrics.overdue}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-red-300 uppercase tracking-wider">Overdue Tasks</div>
              <div className="text-[11px] text-slate-400">Past deadline</div>
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-xl p-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold text-sm shrink-0">
              {deadlineMetrics.dueToday}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-amber-300 uppercase tracking-wider">Due Today</div>
              <div className="text-[11px] text-slate-400">Action required</div>
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-xl p-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-sm shrink-0">
              {deadlineMetrics.upcoming}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-indigo-300 uppercase tracking-wider">Upcoming</div>
              <div className="text-[11px] text-slate-400">Next 7 days</div>
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-xl p-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-sm shrink-0">
              {deadlineMetrics.totalPending}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-emerald-300 uppercase tracking-wider">Total Active</div>
              <div className="text-[11px] text-slate-400">Tracked in Firestore</div>
            </div>
          </div>
        </div>
      </div>

      {/* Modern Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        {/* Core Filters Row */}
        <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
          <div className="relative flex-1 w-full">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
              <Search className="h-4.5 w-4.5 text-slate-400" />
            </div>
            <input
              type="text"
              placeholder="Search tasks by title, deliverable, or assignee..."
              className="pl-10 pr-9 block w-full rounded-xl border-slate-200 focus:border-slate-800 focus:ring-0 text-sm p-3 border bg-slate-50/50 hover:bg-slate-50 transition-colors"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput('')}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto shrink-0 self-stretch sm:self-auto justify-end">
            <button
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`flex items-center gap-2 px-4 py-3 rounded-xl border text-xs font-bold transition-all ${
                showAdvancedFilters || filterStatus || filterPriority || (filterAssignee && filterAssignee !== 'all') || filterPhase || filterProduct
                  ? 'bg-slate-100 border-slate-300 text-slate-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <ListFilter className="w-4 h-4" />
              <span>More Filters</span>
              {((filterStatus ? 1 : 0) + (filterPriority ? 1 : 0) + (filterAssignee && filterAssignee !== 'all' ? 1 : 0) + (filterPhase ? 1 : 0) + (filterProduct ? 1 : 0)) > 0 && (
                <span className="bg-slate-900 text-white text-[9px] w-4.5 h-4.5 rounded-full flex items-center justify-center font-bold">
                  {((filterStatus ? 1 : 0) + (filterPriority ? 1 : 0) + (filterAssignee && filterAssignee !== 'all' ? 1 : 0) + (filterPhase ? 1 : 0) + (filterProduct ? 1 : 0))}
                </span>
              )}
            </button>

            <div className="flex bg-slate-100 rounded-xl p-1 border border-slate-200/60 shrink-0">
              <button
                onClick={() => setViewMode('list')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                List
              </button>
              <button
                onClick={() => setViewMode('kanban')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === 'kanban'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Kanban
              </button>
            </div>

            <button
              onClick={() => {
                setNewTask({
                  productId: '',
                  phaseId: '',
                  title: '',
                  assignedTo: '',
                  status: 'Pending',
                  priority: 'Medium',
                  expectedOutput: '',
                  dueDate: '',
                  estimatedEffort: ''
                });
                setIsCreateOpen(true);
              }}
              className="bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1 px-4 py-2.5 text-xs font-bold rounded-xl transition-all shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Task</span>
            </button>
          </div>
        </div>

        {/* Quick Tabs Row */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <button
              onClick={() => updateFilters({ assignee: '', status: '', priority: '' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                !filterStatus && !filterPriority && filterAssignee === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Board
            </button>
            
            <button
              onClick={() => updateFilters({ assignee: profile?.uid || '', status: '', priority: '' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                profile?.uid && profileMatchesUid(filterAssignee) && !filterStatus && !filterPriority
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              My Tasks
            </button>

            <span className="w-px h-4 bg-slate-200 self-center mx-1" />

            <button
              onClick={() => updateFilter('status', filterStatus === 'Pending' ? '' : 'Pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                filterStatus === 'Pending'
                  ? 'bg-amber-500/15 border-amber-500/30 text-amber-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              • Pending
            </button>

            <button
              onClick={() => updateFilter('status', filterStatus === 'In Progress' ? '' : 'In Progress')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                filterStatus === 'In Progress'
                  ? 'bg-blue-500/15 border-blue-500/30 text-blue-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              • In Progress
            </button>

            <button
              onClick={() => updateFilter('status', filterStatus === 'Completed' ? '' : 'Completed')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                filterStatus === 'Completed'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              • Completed
            </button>

            <span className="w-px h-4 bg-slate-200 self-center mx-1" />

            <button
              onClick={() => updateFilter('priority', filterPriority === 'High' ? '' : 'High')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                filterPriority === 'High'
                  ? 'bg-rose-500/15 border-rose-500/30 text-rose-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              High Priority
            </button>
          </div>

          {/* Reset Action */}
          {(searchTerm || filterStatus || filterPriority || (filterAssignee && filterAssignee !== 'all') || filterPhase || filterProduct) && (
            <button
              onClick={() => {
                setSearchInput('');
                updateFilters({
                  q: '',
                  status: '',
                  priority: '',
                  assignee: '',
                  phase: '',
                  product: '',
                  sortBy: 'dueDate',
                  sortOrder: 'asc',
                });
              }}
              className="px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50 rounded-lg hover:text-rose-800 transition-colors flex items-center gap-1 font-bold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Reset filter</span>
            </button>
          )}
        </div>
      </div>

      {/* Advanced Drawer Filter Expand Block */}
      <AnimatePresence>
        {showAdvancedFilters && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden bg-slate-50 rounded-2xl border border-slate-200"
          >
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Assignee</label>
                <select
                  className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-primary focus:ring-0 text-xs p-2.5 border"
                  value={filterAssignee || 'all'}
                  onChange={(e) => updateFilter('assignee', e.target.value)}
                >
                  <option value="all">All Assignees</option>
                  {users.map(u => (
                    <option key={u.uid || u.id} value={u.uid || u.id}>{u.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Product</label>
                <select
                  className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-primary focus:ring-0 text-xs p-2.5 border"
                  value={filterProduct}
                  onChange={(e) => updateFilter('product', e.target.value)}
                >
                  <option value="">All Products</option>
                  {products.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Phase</label>
                <select
                  className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-primary focus:ring-0 text-xs p-2.5 border"
                  value={filterPhase}
                  onChange={(e) => updateFilter('phase', e.target.value)}
                >
                  <option value="">All Phases</option>
                  {phases.map(p => {
                    const product = products.find(prod => prod.id === p.productId);
                    return (
                      <option key={p.id} value={p.id}>{product?.name || 'Unknown Product'} - {p.name}</option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Sort By</label>
                  <select
                    className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-primary focus:ring-0 text-xs p-2.5 border"
                    value={sortBy}
                    onChange={(e) => updateFilter('sortBy', e.target.value)}
                  >
                    <option value="dueDate">Due Date</option>
                    <option value="priority">Priority</option>
                    <option value="title">Title</option>
                    <option value="assignedTo">Assignee</option>
                    <option value="status">Status</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Ordering</label>
                  <select
                    className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-primary focus:ring-0 text-xs p-2.5 border"
                    value={sortOrder}
                    onChange={(e) => updateFilter('sortOrder', e.target.value)}
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </select>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create New Task Slide-over drawer */}
      <ModalShell
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        align="right"
        backdropClassName="bg-black/40 backdrop-blur-xs"
      >
        <motion.div
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', damping: 28, stiffness: 220 }}
          className="relative w-full max-w-xl bg-white h-full shadow-2xl flex flex-col z-10 border-l border-slate-200"
        >
              <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 font-display flex items-center gap-1.5">
                    <CheckSquare className="w-5 h-5 text-slate-700" /> Create Dynamic Task
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">Specify parameters to map out a clear software or project outcome.</p>
                </div>
                <button
                  onClick={() => setIsCreateOpen(false)}
                  className="text-slate-400 hover:text-slate-600 p-2 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={async (e) => {
                const ok = await handleAddTask(e);
                if (ok) setIsCreateOpen(false);
              }} className="flex-1 flex flex-col justify-between overflow-hidden">
                <div className="p-6 space-y-5 overflow-y-auto max-h-[calc(100vh-140px)] no-scrollbar bg-white">
                  <div>
                    <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Task Title <span className="text-rose-500">*</span></label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Architect full-stack deployment pipeline with automated caching"
                      className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border"
                      value={newTask.title}
                      onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Product <span className="text-rose-500">*</span></label>
                      <select
                        required
                        className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border"
                        value={newTask.productId}
                        onChange={(e) => setNewTask({ ...newTask, productId: e.target.value, phaseId: '' })}
                      >
                        <option value="" disabled>Select product...</option>
                        {products.map(p => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                        Phase {phases.some(p => p.productId === newTask.productId) && <span className="text-rose-500">*</span>}
                      </label>
                      {(() => {
                        const productPhases = phases.filter(p => p.productId === newTask.productId);
                        return (
                          <select
                            required={productPhases.length > 0}
                            disabled={!newTask.productId}
                            className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border disabled:bg-slate-50 disabled:text-slate-400"
                            value={newTask.phaseId}
                            onChange={(e) => setNewTask({ ...newTask, phaseId: e.target.value })}
                          >
                            <option value="" disabled={productPhases.length > 0}>
                              {productPhases.length > 0 ? 'Select phase...' : 'General (No phase)'}
                            </option>
                            {productPhases.map(p => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Assignee <span className="text-rose-500">*</span></label>
                      <select
                        required
                        disabled={!isAdmin}
                        className={`block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border ${!isAdmin ? 'bg-slate-50 text-slate-500 cursor-not-allowed' : ''}`}
                        value={isAdmin ? newTask.assignedTo : profile?.uid}
                        onChange={(e) => setNewTask({ ...newTask, assignedTo: e.target.value })}
                      >
                        {isAdmin ? (
                          <>
                            <option value="" disabled>Select user...</option>
                            {users.map(u => (
                              <option key={u.uid} value={u.uid}>{u.name} {u.role ? `(${u.role.toUpperCase()})` : ''}</option>
                            ))}
                          </>
                        ) : (
                          <option value={profile?.uid}>{profile?.name}</option>
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Priority <span className="text-rose-500">*</span></label>
                      <select
                        required
                        className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border"
                        value={newTask.priority}
                        onChange={(e) => setNewTask({ ...newTask, priority: e.target.value })}
                      >
                        <option value="High">🔴 High</option>
                        <option value="Medium">🟠 Medium</option>
                        <option value="Low">⚪ Low</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Due Date <span className="text-rose-500">*</span></label>
                      <input
                        type="date"
                        required
                        className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border"
                        value={newTask.dueDate}
                        onChange={(e) => setNewTask({ ...newTask, dueDate: e.target.value })}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Estimated Effort <span className="text-rose-500">*</span></label>
                      <div className="relative">
                        <input
                          type="number"
                          required
                          min="0.5"
                          step="0.5"
                          placeholder="8"
                          className="block w-full rounded-xl border-slate-200 shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border pr-12"
                          value={newTask.estimatedEffort || ''}
                          onChange={(e) => setNewTask({ ...newTask, estimatedEffort: e.target.value })}
                        />
                        <span className="absolute right-3 top-[14px] text-[10px] font-bold text-slate-400 uppercase tracking-wide">hrs</span>
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-100 p-4 rounded-xl bg-slate-50/50">
                    <div className="flex justify-between items-center mb-2">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">Expected Deliverable / Output <span className="text-rose-500">*</span></label>
                      <button
                        type="button"
                        onClick={generateNewTaskExplanationWithAI}
                        disabled={isGenerating || !newTask.title}
                        className="inline-flex items-center px-2 py-1 text-[9px] font-bold uppercase tracking-wider rounded-lg border border-slate-200 bg-white hover:bg-slate-100 transition-colors disabled:opacity-40"
                      >
                        <Sparkles className="w-3.5 h-3.5 mr-1 text-slate-600" />
                        {isGenerating ? 'AI Writing...' : 'Write with AI'}
                      </button>
                    </div>
                    <textarea
                      required
                      rows={5}
                      placeholder="List the precise verification tests or documents required for completion..."
                      className="block w-full rounded-xl border-slate-200 bg-white shadow-xs focus:border-slate-800 focus:ring-0 text-xs p-3 border"
                      value={newTask.expectedOutput}
                      onChange={(e) => setNewTask({ ...newTask, expectedOutput: e.target.value })}
                    />
                  </div>
                </div>

                <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsCreateOpen(false)}
                    className="px-4 py-2.5 text-xs font-bold rounded-lg text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-xs font-bold rounded-lg text-white bg-slate-900 hover:bg-slate-800 transition-all shadow-xs"
                  >
                    Add Task
                  </button>
                </div>
              </form>
        </motion.div>
      </ModalShell>

      {/* Main Boards Section */}
      <div className="space-y-6">
        {dataLoading.tasks && tasks.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200/80">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-800">Loading tasks...</p>
            <p className="text-xs text-slate-400 mt-1">Syncing board deliverables from Firestore.</p>
          </div>
        ) : dataErrors.tasks && tasks.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-rose-200 border-dashed space-y-3">
            <span className="bg-rose-50 p-3.5 rounded-full inline-block text-rose-500">
              <AlertCircle className="w-6 h-6" />
            </span>
            <p className="text-sm font-semibold text-slate-800">Unable to load tasks</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">{dataErrors.tasks.message}</p>
            <button
              type="button"
              onClick={retryConnection}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Sync
            </button>
          </div>
        ) : viewMode === 'list' ? (
          <AnimatePresence>
            {taskPhaseSections.map((section, phaseIndex) => (
              <motion.div 
                key={section.id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: Math.min(phaseIndex * 0.04, 0.25) }}
                className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden"
              >
                <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-100 flex justify-between items-center">
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                     <span className="bg-slate-200/60 text-slate-700 text-[10px] font-extrabold px-1.5 py-0.5 rounded uppercase border border-slate-300/20">
                        {section.productName}
                     </span>
                     <span className="text-slate-300 font-normal">/</span>
                     <span className="font-display font-semibold">{section.phaseName}</span>
                  </h3>
                  <span className="bg-slate-200/40 text-slate-600 text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200">
                    {section.tasks.length} task{section.tasks.length !== 1 ? 's' : ''}
                  </span>
                </div>
                
                <ul className="divide-y divide-slate-100">
                  <AnimatePresence>
                  {section.tasks.map((task, taskIndex) => {
                    const isAssignee = profileMatchesUid(task.assignedTo);
                    const isCreator = profileMatchesUid(task.createdBy);
                    const canEdit = isAdmin || isAssignee || isCreator;

                      return (
                        <motion.li 
                          key={task.id}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, scale: 0.98 }}
                          transition={{ duration: 0.2, delay: taskIndex * 0.03 }}
                          className="p-5 hover:bg-slate-50/40 transition-all cursor-pointer relative"
                          onClick={() => { setViewingTask(task); setTaskSummary(null); }}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                            <div className="flex-1 space-y-2">
                              <div className="flex items-start gap-3">
                                {canEdit && (
                                  <motion.button
                                    whileTap={{ scale: 0.85 }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const newStatus = task.status === 'Completed' ? 'In Progress' : 'Completed';
                                      handleStatusChange(task.id, newStatus, e.clientX, e.clientY);
                                    }}
                                    className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-all ${
                                      task.status === 'Completed'
                                        ? 'bg-emerald-500 border-emerald-500 text-white shadow-xs shadow-emerald-500/25'
                                        : 'border-slate-300 hover:border-emerald-500 bg-white hover:bg-emerald-50/20'
                                    }`}
                                    title={task.status === 'Completed' ? "Mark incomplete" : "Mark completed"}
                                  >
                                    {task.status === 'Completed' ? (
                                      <motion.svg 
                                        initial={{ scale: 0, pathLength: 0 }}
                                        animate={{ scale: 1, pathLength: 1 }}
                                        transition={{ type: 'spring', stiffness: 400, damping: 25 }}
                                        className="w-3 h-3 stroke-white fill-none stroke-[3.5]" 
                                        viewBox="0 0 24 24"
                                      >
                                        <motion.path 
                                          initial={{ pathLength: 0 }}
                                          animate={{ pathLength: 1 }}
                                          transition={{ duration: 0.2 }}
                                          strokeLinecap="round" 
                                          strokeLinejoin="round" 
                                          d="M4.5 12.75l6 6 9-13.5" 
                                        />
                                      </motion.svg>
                                    ) : (
                                      <div className="w-1.5 h-1.5 rounded-full bg-transparent group-hover:bg-slate-300 transition-colors" />
                                    )}
                                  </motion.button>
                                )}

                                <div className="space-y-2 flex-1 min-w-0">
                                  {/* Title and stats badges row */}
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className={`text-sm font-semibold tracking-tight font-display pr-2 transition-all duration-300 ${
                                      task.status === 'Completed' ? 'text-slate-400 line-through decoration-emerald-500/40' : 'text-slate-900'
                                    }`}>{task.title}</h4>
                                    
                                    {canEdit ? (
                                      <select
                                        value={task.status}
                                        onChange={(e) => {
                                          e.stopPropagation();
                                          handleStatusChange(task.id, e.target.value);
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase cursor-pointer focus:ring-0 select-none appearance-none ${getStatusColorClasses(task.status)}`}
                                      >
                                        <option value="Pending" className="bg-white text-slate-900">Pending</option>
                                        <option value="In Progress" className="bg-white text-slate-900">In Progress</option>
                                        <option value="Completed" className="bg-white text-slate-900">Completed</option>
                                      </select>
                                    ) : (
                                      <StatusBadge status={task.status} className="uppercase" />
                                    )}

                                    {canEdit ? (
                                      <select
                                        value={task.priority || 'Medium'}
                                        onChange={(e) => {
                                          e.stopPropagation();
                                          handlePriorityChange(task.id, e.target.value);
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                        className={`inline-flex items-center px-2.5 py-0.5 rounded text-[10px] font-bold uppercase border-0 cursor-pointer focus:ring-0 select-none appearance-none ${
                                          (task.priority || 'Medium') === 'High' ? 'bg-rose-50 text-rose-700' :
                                          (task.priority || 'Medium') === 'Low' ? 'bg-slate-100 text-slate-600' :
                                          'bg-orange-50 text-orange-700'
                                        }`}
                                      >
                                        <option value="High" className="bg-white text-slate-900">High</option>
                                        <option value="Medium" className="bg-white text-slate-900">Medium</option>
                                        <option value="Low" className="bg-white text-slate-900">Low</option>
                                      </select>
                                    ) : (
                                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                        (task.priority || 'Medium') === 'High' ? 'bg-rose-50 text-rose-700' :
                                        (task.priority || 'Medium') === 'Low' ? 'bg-slate-100 text-slate-600' :
                                        'bg-orange-50 text-orange-700'
                                      }`}>
                                        {task.priority || 'Medium'}
                                      </span>
                                    )}

                                    {task.dueDate && (
                                      <span className="inline-flex items-center text-xs text-slate-400 gap-1 font-medium">
                                        <Calendar className="w-3 h-3 text-slate-400" />
                                        <span>{task.dueDate}</span>
                                      </span>
                                    )}
                                    
                                    {task.estimatedEffort && (
                                      <span className="inline-flex items-center text-xs text-slate-400 gap-1 font-medium" title="Estimated effort">
                                        <Clock className="w-3 h-3 text-slate-400" />
                                        <span>{task.estimatedEffort} {task.estimatedEffort === 1 ? 'hr' : 'hrs'}</span>
                                      </span>
                                    )}

                                    <TaskActivityHoverPreview task={task} activityLogs={activityLogs} />
                                  </div>

                                  {/* Assignee pill */}
                                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                                    <span className="font-medium text-slate-400">Assigned:</span>
                                    {(() => {
                                      const assignedUser = users.find(u => matchesUserRecord(u, task.assignedTo));
                                      return assignedUser ? (
                                        <span className="font-semibold text-slate-800 text-xs bg-slate-100 p-1 px-2 rounded-lg flex items-center gap-1">
                                          <UserCheck className="w-3.5 h-3.5 text-slate-500" />
                                          {assignedUser.name} {assignedUser.role && `— ${assignedUser.role.toUpperCase()}`}
                                        </span>
                                      ) : (
                                        <span className="italic text-slate-400">Unassigned</span>
                                      );
                                    })()}
                                  </div>

                                  {/* Expected Output Brief */}
                                  <div className="bg-slate-50/50 p-3 rounded-lg border border-slate-100 flex justify-between items-start gap-4 max-w-4xl text-xs">
                                    <div className="flex-1 min-w-0">
                                      <span className="font-bold text-[10px] text-slate-400 uppercase tracking-widest block mb-0.5">Verification Deliverable:</span>
                                      <ExpandableMarkdownText text={task.expectedOutput} truncateLength={100} />
                                    </div>
                                    {task.attachments && task.attachments.length > 0 && (
                                      <div className="flex items-center text-[10px] uppercase font-bold text-slate-600 bg-slate-200/40 px-2 py-0.5 rounded border border-slate-200 self-center shrink-0">
                                        <Paperclip className="w-3 h-3 mr-1" />
                                        {task.attachments.length} Archive{task.attachments.length !== 1 ? 's' : ''}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Hover Edit and Delete Trigger section */}
                            <div className="shrink-0 flex items-center gap-1">
                              {canEdit && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingTask(task);
                                  }}
                                  className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
                                  title="Edit detailed parameters"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                              )}
                              {(isAdmin || isAssignee || isCreator) && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setTaskToDelete(task.id);
                                  }}
                                  className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                  title="Permanently remove"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>
                        </motion.li>
                      );
                    })}
                    </AnimatePresence>
                  </ul>
                </motion.div>
            ))}
          </AnimatePresence>
        ) : (
          <DndContext 
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
              {['Pending', 'In Progress', 'Completed'].map((status) => (
                <KanbanColumn 
                  key={status} 
                  status={status} 
                  tasks={sortedTasks.filter(t => (t.status || 'Pending') === status)} 
                  products={products} 
                  phases={phases} 
                  users={users}
                  activityLogs={activityLogs}
                  onTaskClick={(task) => { setViewingTask(task); setTaskSummary(null); }}
                  onPriorityChange={handlePriorityChange}
                  onAddTaskWithStatus={(colStatus) => {
                    setNewTask({
                      productId: '',
                      phaseId: '',
                      title: '',
                      assignedTo: '',
                      status: colStatus,
                      priority: 'Medium',
                      expectedOutput: '',
                      dueDate: '',
                      estimatedEffort: ''
                    });
                    setIsCreateOpen(true);
                  }}
                />
              ))}
            </div>
          </DndContext>
        )}
        
        {!dataLoading.tasks && !dataErrors.tasks && sortedTasks.length === 0 && tasks.length > 0 && (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed space-y-3">
            <span className="bg-slate-50 p-3.5 rounded-full inline-block text-slate-400">
              <Search className="w-6 h-6" />
            </span>
            <p className="text-sm font-semibold text-slate-800">No tasks match your current filters</p>
            <p className="text-xs text-slate-400 max-w-xs mx-auto">Showing 0 of {tasks.length} board tasks. Clear your active filters to see all tasks.</p>
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                updateFilters({ q: '', status: '', priority: '', assignee: '', phase: '', product: '' });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Show All Tasks ({tasks.length})
            </button>
          </div>
        )}
        {!dataLoading.tasks && !dataErrors.tasks && tasks.length === 0 && (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed space-y-3">
            <span className="bg-slate-50 p-3.5 rounded-full inline-block text-slate-400">
              <Plus className="w-6 h-6" />
            </span>
            <p className="text-sm font-semibold text-slate-800">No tasks created yet</p>
            <p className="text-xs text-slate-400 max-w-xs mx-auto">Create a task using the + Task button to begin tracking deliverables.</p>
          </div>
        )}
      </div>

      {/* Task Details Modal */}
      <AnimatePresence>
      {viewingTask && !editingTask && (() => {
        const currentTask = tasks.find(t => t.id === viewingTask.id) || viewingTask;
        const canEdit = canEditTask(currentTask);
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-xl shadow-xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-semibold text-slate-900">Task Details</h3>
              <button 
                onClick={() => { setViewingTask(null); setTaskSummary(null); }} 
                className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-full hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6 space-y-6 overflow-y-auto">
              <div>
                <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Title</h4>
                <p className="text-xl font-medium text-slate-900">{currentTask.title}</p>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                <div>
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Status</h4>
                  {canEdit ? (
                    <select
                      value={currentTask.status}
                      onChange={(e) => handleStatusChange(currentTask.id, e.target.value)}
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-semibold uppercase tracking-wider border-0 focus:ring-0 cursor-pointer select-none appearance-none ${
                        currentTask.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' :
                        currentTask.status === 'In Progress' ? 'bg-blue-100 text-blue-800' :
                        'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <option value="Pending" className="bg-white text-slate-900">Pending</option>
                      <option value="In Progress" className="bg-white text-slate-900">In Progress</option>
                      <option value="Completed" className="bg-white text-slate-900">Completed</option>
                    </select>
                  ) : (
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-medium ${
                      currentTask.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' :
                      currentTask.status === 'In Progress' ? 'bg-primary/10 text-primary' :
                      'bg-amber-100 text-amber-800'
                    }`}>
                      {currentTask.status === 'Completed' && <CheckSquare className="w-4 h-4 mr-1.5" />}
                      {currentTask.status === 'In Progress' && <Clock className="w-4 h-4 mr-1.5" />}
                      {currentTask.status === 'Pending' && <AlertCircle className="w-4 h-4 mr-1.5" />}
                      {currentTask.status}
                    </span>
                  )}
                </div>
                
                <div>
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Priority</h4>
                  {canEdit ? (
                    <select
                      value={currentTask.priority || 'Medium'}
                      onChange={(e) => handlePriorityChange(currentTask.id, e.target.value)}
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-sm font-bold uppercase tracking-wider focus:ring-0 cursor-pointer select-none appearance-none ${getPriorityBadgeClasses(currentTask.priority)}`}
                    >
                      <option value="High" className="bg-white text-slate-900">🔴 High</option>
                      <option value="Medium" className="bg-white text-slate-900">🟠 Medium</option>
                      <option value="Low" className="bg-white text-slate-900">⚪ Low</option>
                    </select>
                  ) : (
                    <PriorityBadge priority={currentTask.priority} className="px-2.5 py-0.5 rounded-md text-sm tracking-wider" />
                  )}
                </div>
                
                <div>
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Assigned To</h4>
                  <div className="flex items-center">
                    {(() => {
                      const assignedUser = users.find(u => matchesUserRecord(u, currentTask.assignedTo));
                      return assignedUser ? (
                        <div className="flex items-center gap-2">
                          <span className="text-base font-semibold text-slate-900">{assignedUser.name}</span>
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-blue-100 text-blue-800 border border-blue-200">
                            {assignedUser.role}
                          </span>
                        </div>
                      ) : (
                        <span className="text-base text-slate-500 italic">Unassigned</span>
                      );
                    })()}
                    {isAdmin && (
                      <button
                        onClick={() => {
                          setViewingTask(null);
                          setEditingTask(currentTask);
                        }}
                        className="ml-3 text-xs text-primary hover:text-primary-dark font-medium"
                      >
                        Change
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Due Date</h4>
                  <p className="text-base text-slate-900 flex items-center">
                    {currentTask.dueDate ? (
                      <>
                        <Calendar className="w-4 h-4 mr-1.5 text-slate-500" />
                        {currentTask.dueDate}
                      </>
                    ) : (
                      <span className="text-slate-400 italic">Not set</span>
                    )}
                  </p>
                </div>

                <div>
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Effort</h4>
                  <p className="text-base text-slate-900 flex items-center">
                    {currentTask.estimatedEffort ? (
                      <>
                        <Clock className="w-4 h-4 mr-1.5 text-slate-500" />
                        {currentTask.estimatedEffort} {currentTask.estimatedEffort === 1 ? 'hr' : 'hrs'}
                      </>
                    ) : (
                      <span className="text-slate-400 italic">Not set</span>
                    )}
                  </p>
                </div>
              </div>
              
              <div>
                <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-1">Product & Phase</h4>
                <div className="flex items-center gap-2 p-3 bg-slate-50 rounded-md border border-slate-100">
                  <span className="bg-primary/10 text-primary text-xs font-bold px-2 py-0.5 rounded tracking-widest uppercase">
                    {products.find(p => p.id === phases.find(ph => ph.id === currentTask.phaseId)?.productId)?.name || 'Unknown Product'}
                  </span>
                  <span className="text-base text-slate-900 font-medium">
                    {getPhaseName(currentTask.phaseId)}
                  </span>
                </div>
              </div>
              
              <div>
                <div className="flex justify-between items-center mb-1">
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider">Expected Output / Deliverable</h4>
                  <button
                    onClick={() => summarizeTaskOutput(currentTask.expectedOutput)}
                    disabled={isGenerating || !currentTask.expectedOutput}
                    className="inline-flex items-center px-2 py-1 border border-primary/20 text-xs font-medium rounded-md text-primary bg-primary/10 hover:bg-primary/20 focus:outline-none transition-all disabled:opacity-50"
                  >
                    <Sparkles className="w-3 h-3 mr-1.5" />
                    {isGenerating ? 'Summarizing...' : 'Summarize'}
                  </button>
                </div>
                <div className="bg-slate-50 rounded-md p-4 border border-slate-100">
                  <ExpandableMarkdownText text={currentTask.expectedOutput} truncateLength={300} />
                  {taskSummary && (
                    <div className="mt-4 pt-4 border-t border-slate-200">
                      <h5 className="text-sm font-bold text-slate-700 mb-2 flex items-center">
                        <Sparkles className="w-4 h-4 mr-1 text-primary" /> AI Summary
                      </h5>
                      <div className="prose prose-sm prose-slate max-w-none">
                        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{taskSummary}</ReactMarkdown>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Attachments Section */}
              <div>
                <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-2">Deliverables & Documentation</h4>

                {currentTask.attachments && currentTask.attachments.length > 0 ? (
                  <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                    {currentTask.attachments.map((file: any, index: number) => (
                      <li key={index} className="p-3 bg-white flex items-center justify-between hover:bg-slate-50">
                        <div className="flex items-center space-x-3 overflow-hidden">
                          <div className="flex-shrink-0 p-2 bg-slate-100 rounded-lg">
                            <FileText className="w-5 h-5 text-slate-500" />
                          </div>
                          <div className="truncate">
                            <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                            <p className="text-xs text-slate-500">
                              {(file.size / 1024 / 1024).toFixed(2)} MB{formatSafeDate(file.uploadedAt) ? ` • ${formatSafeDate(file.uploadedAt)}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center space-x-2 flex-shrink-0 ml-4">
                          <a 
                            href={file.url} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="p-1.5 text-slate-500 hover:text-primary hover:bg-primary/10 rounded-md transition-colors"
                            title="Download"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                          {isAdmin && (
                            <button
                              onClick={() => handleDeleteAttachment(currentTask.id, file)}
                              className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 border-dashed rounded-lg p-6 text-center">
                    <Paperclip className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm text-slate-500">No deliverables uploaded yet.</p>
                  </div>
                )}
              </div>

              {/* Recent Activity Section */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-indigo-500" />
                    <span>Recent Task Activity</span>
                  </h4>
                  <span className="text-[10px] text-slate-400 font-medium">Last 3 logs</span>
                </div>
                {(() => {
                  const modalLogs = activityLogs.filter(log => {
                    if (log.targetId && log.targetId === currentTask.id) return true;
                    if (log.targetTitle && currentTask.title && log.targetTitle.trim().toLowerCase() === currentTask.title.trim().toLowerCase()) return true;
                    if (log.description && currentTask.title && log.description.toLowerCase().includes(currentTask.title.toLowerCase())) return true;
                    return false;
                  }).slice(0, 3);

                  return modalLogs.length > 0 ? (
                    <div className="space-y-2">
                      {modalLogs.map((log: any, idx: number) => (
                        <div key={log.id || idx} className="p-3 bg-slate-50 rounded-lg border border-slate-100 flex items-start gap-3">
                          <div className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 mt-0.5 shrink-0">
                            <Activity className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800">
                                {log.userName || 'Team member'} {log.userRole && <span className="text-[10px] text-indigo-600 font-normal">({log.userRole})</span>}
                              </span>
                              <span className="text-[11px] text-slate-400 font-mono">
                                {formatSafeDistance(log.timestamp)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5">{log.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-lg border border-slate-100">
                      No logged events yet for this task.
                    </p>
                  );
                })()}
              </div>

              {/* Comments Section */}
              <div className="pt-6 border-t border-slate-200">
                <h4 className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-4">Comments</h4>
                
                <div className="space-y-4 mb-4 max-h-60 overflow-y-auto pr-2">
                  {taskComments.length > 0 ? (
                    taskComments.map(comment => {
                      const user = users.find(u => u.uid === comment.createdBy || u.id === comment.createdBy || (Array.isArray(u.aliasIds) && u.aliasIds.includes(comment.createdBy)));
                      return (
                        <div key={comment.id} className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                          <div className="flex justify-between items-start mb-1">
                            <span className="font-semibold text-sm text-slate-900">{user?.name || 'Unknown User'}</span>
                            <span className="text-xs text-slate-500">{formatSafeDate(comment.createdAt, true)}</span>
                          </div>
                          <p className="text-sm text-slate-700 whitespace-pre-wrap">{
                            // Simple mentions highlight mapping
                            comment.text.split(/(@\w+)/g).map((part: string, i: number) => {
                              if (part.startsWith('@')) {
                                const matchedUser = users.find(u => u.name?.toLowerCase().includes(part.substring(1).toLowerCase()));
                                if (matchedUser) {
                                  return <span key={i} className="text-primary font-medium bg-primary/10 px-1 rounded">{part}</span>;
                                }
                              }
                              return part;
                            })
                          }</p>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-sm text-slate-500 italic text-center py-4">No comments yet. Be the first to start the discussion!</p>
                  )}
                </div>

                <form onSubmit={handleAddComment} className="mt-4 flex gap-2">
                  <textarea
                    rows={2}
                    placeholder="Add a comment... Use @ to mention someone"
                    className="flex-1 w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-2 border resize-none"
                    value={newCommentText}
                    onChange={(e) => setNewCommentText(e.target.value)}
                  />
                  <button
                    type="submit"
                    disabled={!newCommentText.trim()}
                    className="self-end inline-flex justify-center py-2 px-4 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50"
                  >
                    Post
                  </button>
                </form>
              </div>
            </div>
            
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setViewingTask(null);
                  setTaskSummary(null);
                  navigate(buildDiscussInChatUrl({ refType: 'task', refId: currentTask.id }));
                }}
                className="inline-flex items-center gap-1.5 py-2 px-4 border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[#116b96] text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Discuss in Chat
              </button>
              <div className="flex items-center space-x-3">
              {canEditTask(currentTask) && (
                 <button
                   onClick={() => {
                     setEditingTask(currentTask);
                     setViewingTask(null);
                     setTaskSummary(null);
                   }}
                   className="inline-flex justify-center py-2 px-6 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-colors"
                 >
                   Edit Task
                 </button>
              )}
              <button
                onClick={() => { setViewingTask(null); setTaskSummary(null); }}
                className="inline-flex justify-center py-2 px-6 border border-slate-300 shadow-sm text-sm font-medium rounded-md text-slate-700 bg-white hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-colors"
              >
                Close
              </button>
              </div>
            </div>
          </motion.div>
        </div>
        );
      })()}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
      {taskToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-semibold text-slate-900">Confirm Delete</h3>
              <button 
                onClick={() => setTaskToDelete(null)} 
                className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-full hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              <p className="text-slate-700">Are you sure you want to delete this task? This action cannot be undone.</p>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end space-x-3">
              <button
                onClick={() => setTaskToDelete(null)}
                className="inline-flex justify-center py-2 px-4 border border-slate-300 shadow-sm text-sm font-medium rounded-md text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteTask}
                className="inline-flex justify-center py-2 px-4 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-rose-600 hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-rose-500"
              >
                Delete
              </button>
            </div>
          </motion.div>
        </div>
      )}
      </AnimatePresence>

      {/* Edit Task Modal */}
      <AnimatePresence>
      {editingTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-xl shadow-xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-semibold text-slate-900">Edit Task</h3>
              <button 
                onClick={() => setEditingTask(null)} 
                className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-full hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleUpdateTask} className="flex flex-col overflow-hidden">
              <div className="p-6 space-y-4 overflow-y-auto">
                {canEditTask(editingTask) && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-slate-700">Title</label>
                      <input
                        type="text"
                        required
                        className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                        value={editingTask.title}
                        onChange={(e) => setEditingTask({ ...editingTask, title: e.target.value })}
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-slate-700">Phase</label>
                        <select
                          required={phases.length > 0}
                          className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                          value={editingTask.phaseId || ''}
                          onChange={(e) => setEditingTask({ ...editingTask, phaseId: e.target.value })}
                        >
                          {!phases.some(p => p.id === editingTask.phaseId) && (
                            <option value={editingTask.phaseId || ''}>
                              {editingTask.phaseId ? 'General / Archived Phase' : 'General (No phase)'}
                            </option>
                          )}
                          {phases.map(p => {
                            const product = products.find(prod => prod.id === p.productId);
                            return (
                              <option key={p.id} value={p.id}>
                                {product?.name || 'Unknown Product'} - {p.name}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700">Assign To</label>
                        <select
                          disabled={!isAdmin}
                          className={`mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary ${!isAdmin ? 'bg-slate-100 cursor-not-allowed' : ''}`}
                          value={editingTask.assignedTo || ''}
                          onChange={(e) => setEditingTask({ ...editingTask, assignedTo: e.target.value })}
                        >
                          {isAdmin ? (
                            <>
                              <option value="">Unassigned</option>
                              {users.map(u => (
                                <option key={u.uid || u.id} value={u.uid || u.id}>{u.name} {u.role ? `— ${u.role.toUpperCase()}` : ''}</option>
                              ))}
                            </>
                          ) : (
                            <option value={editingTask.assignedTo || ''}>
                              {(() => {
                                const found = users.find(u => matchesUserRecord(u, editingTask.assignedTo));
                                return found?.name || found?.email || (editingTask.assignedTo ? 'Unknown User' : 'Unassigned');
                              })()}
                            </option>
                          )}
                        </select>
                      </div>
                    </div>
                  </>
                )}
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Status</label>
                    <select
                      className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                      value={editingTask.status}
                      onChange={(e) => setEditingTask({ ...editingTask, status: e.target.value })}
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </div>
                  {canEditTask(editingTask) && (
                    <>
                      <div>
                        <label className="block text-sm font-medium text-slate-700">Priority</label>
                        <select
                          className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                          value={editingTask.priority || 'Medium'}
                          onChange={(e) => setEditingTask({ ...editingTask, priority: e.target.value })}
                        >
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700">Due Date (Optional)</label>
                        <input
                          type="date"
                          className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                          value={editingTask.dueDate || ''}
                          onChange={(e) => setEditingTask({ ...editingTask, dueDate: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700">Estimated Effort</label>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          placeholder="e.g. 8"
                          className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                          value={editingTask.estimatedEffort || ''}
                          onChange={(e) => setEditingTask({ ...editingTask, estimatedEffort: e.target.value })}
                        />
                      </div>
                    </>
                  )}
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700">Expected Output / Deliverable</label>
                  <div className="flex gap-2 mb-2">
                    <button
                      type="button"
                      onClick={generateTaskExplanationWithAI}
                      disabled={isGenerating}
                      className="inline-flex items-center px-3 py-1.5 border border-primary/20 text-xs font-medium rounded-md text-primary bg-primary/10 hover:bg-primary/20 focus:outline-none transition-all"
                    >
                      <Sparkles className="w-3 h-3 mr-1.5" />
                      {isGenerating ? 'Generating...' : 'Generate with AI'}
                    </button>
                  </div>
                  <textarea
                    required
                    rows={4}
                    className="mt-1 block w-full rounded-md border-slate-300 shadow-sm p-2 border focus:border-primary focus:ring-primary"
                    value={editingTask.expectedOutput}
                    onChange={(e) => setEditingTask({ ...editingTask, expectedOutput: e.target.value })}
                  />
                </div>
                
                {/* Attachments Upload */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Attachments</label>
                  <div className="flex items-center justify-center w-full">
                    <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer bg-gray-50 hover:bg-gray-100">
                      <div className="flex flex-col items-center justify-center pt-5 pb-6">
                        <Upload className="w-8 h-8 mb-2 text-gray-500" />
                        <p className="text-sm text-gray-500">Click to upload files</p>
                      </div>
                      <input type="file" className="hidden" onChange={handleFileUpload} multiple />
                    </label>
                  </div>

                  {Object.entries(fileUploads).length > 0 && (
                    <div className="mt-4 space-y-2">
                        {Object.entries(fileUploads).map(([name, state]) => (
                            <div key={name} className="flex flex-col text-xs">
                                <div className="flex justify-between items-center mb-1">
                                    <span className="truncate flex-1 font-medium text-gray-700">{name}</span>
                                    <span className={`font-semibold ${state.status === 'error' ? 'text-red-600' : 'text-blue-600'}`}>
                                        {state.status === 'uploading' ? `${Math.round(state.progress)}%` : state.status}
                                    </span>
                                </div>
                                <div className="bg-gray-200 rounded-full h-1.5 overflow-hidden">
                                    <div 
                                      className={`h-1.5 rounded-full transition-all duration-300 ${state.status === 'error' ? 'bg-red-600' : 'bg-blue-600'}`} 
                                      style={{ width: `${state.progress}%` }}
                                    ></div>
                                </div>
                                {state.error && <p className="text-red-600 mt-1">{state.error}</p>}
                            </div>
                        ))}
                    </div>
                  )}
                  
                  {editingTask.attachments && editingTask.attachments.length > 0 && (
                    <ul className="mt-4 divide-y divide-gray-200 border border-gray-200 rounded-lg overflow-hidden">
                      {editingTask.attachments.map((att: any, index: number) => (
                        <li key={index} className="p-3 bg-white flex items-center justify-between hover:bg-gray-50">
                          <div className="flex items-center space-x-3 overflow-hidden">
                            <div className="flex-shrink-0 p-2 bg-gray-100 rounded-lg">
                              <FileText className="w-5 h-5 text-gray-500" />
                            </div>
                            <div className="truncate">
                              <p className="text-sm font-medium text-gray-900 truncate">{att.name}</p>
                              <p className="text-xs text-gray-500">
                                {att.size ? `${(att.size / 1024 / 1024).toFixed(2)} MB` : ''}
                                {att.size && formatSafeDate(att.uploadedAt) ? ' • ' : ''}
                                {formatSafeDate(att.uploadedAt)}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center space-x-2 flex-shrink-0 ml-4">
                            <a 
                              href={att.url} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                              title="View"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => setEditingTask({ ...editingTask, attachments: editingTask.attachments.filter((_: any, i: number) => i !== index) })}
                                className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                                title="Remove"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              
              <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="inline-flex justify-center py-2 px-4 border border-gray-300 shadow-sm text-sm font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Object.values(fileUploads).some(u => u.status === 'uploading')}
                  className="inline-flex justify-center py-2 px-4 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-50"
                >
                  {Object.values(fileUploads).some(u => u.status === 'uploading') ? 'Uploading Files...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
      </AnimatePresence>

      {/* Email Preview Modal */}
      <AnimatePresence>
        {isPreviewOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 font-display">Daily Task Deadline Summary Email Preview</h3>
                    <p className="text-xs text-slate-500">Live preview of the HTML template dispatched to users via SMTP</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsPreviewOpen(false)}
                  className="text-slate-400 hover:text-slate-600 p-2 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 bg-slate-100/60">
                {isLoadingPreview ? (
                  <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-500">
                    <RefreshCw className="w-8 h-8 animate-spin text-indigo-600" />
                    <p className="text-xs font-semibold">Generating live email preview from Firestore task deadlines...</p>
                  </div>
                ) : (
                  <div className="max-w-3xl mx-auto shadow-md rounded-2xl overflow-hidden border border-slate-200 bg-white">
                    <iframe
                      title="Email Preview"
                      srcDoc={previewHtml}
                      className="w-full h-[550px] border-0"
                    />
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="text-xs text-slate-500">
                  {previewStats ? (
                    <span>Stats: <strong>{previewStats.overdueCount}</strong> Overdue, <strong>{previewStats.dueTodayCount}</strong> Due Today, <strong>{previewStats.upcomingCount}</strong> Upcoming</span>
                  ) : 'Ready'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsPreviewOpen(false)}
                    className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    Close Preview
                  </button>
                  <button
                    onClick={() => {
                      setIsPreviewOpen(false);
                      handleSendDailyTaskSummaries();
                    }}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Send Summaries Now via SMTP</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Full-screen Confetti Overlay */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" style={{ zIndex: 9999 }}>
        {confetti.map((c) => (
          <motion.div
            key={c.id}
            initial={{ 
              x: c.x, 
              y: c.y, 
              scale: 0,
              rotate: 0,
              opacity: 1 
            }}
            animate={{ 
              x: c.x + c.tx, 
              y: c.y + c.ty - 120,
              scale: [0, c.scale, c.scale, 0],
              rotate: c.rot,
              opacity: [0, 1, 1, 0]
            }}
            transition={{ 
              duration: 1.5 + Math.random() * 1.2,
              ease: "easeOut"
            }}
            style={{
              position: 'fixed',
              width: Math.random() > 0.5 ? '10px' : '6px',
              height: Math.random() > 0.5 ? '10px' : '14px',
              backgroundColor: c.color,
              borderRadius: Math.random() > 0.4 ? '50%' : '2px',
            }}
          />
        ))}
      </div>
    </motion.div>
  );
}

function ExpandableMarkdownText({ text, truncateLength = 150 }: { text: string, truncateLength?: number }) {
  const [expanded, setExpanded] = useState(false);
  
  if (!text) return null;

  const isLong = text.length > truncateLength;
  const displayText = expanded || !isLong ? text : text.slice(0, truncateLength) + '...';

  return (
    <div className="text-sm text-slate-700 flex-1">
      <div className={`prose prose-sm prose-slate max-w-none ${!expanded && isLong ? 'line-clamp-2' : ''}`}>
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{displayText}</ReactMarkdown>
      </div>
      {isLong && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(!expanded);
          }}
          className="text-primary hover:text-primary-dark text-xs font-semibold mt-1 focus:outline-none"
        >
          {expanded ? 'Show Less' : 'Show More'}
        </button>
      )}
    </div>
  );
}

function KanbanColumn({ 
  status, 
  tasks, 
  products, 
  phases, 
  users, 
  activityLogs,
  onTaskClick, 
  onPriorityChange,
  onAddTaskWithStatus 
}: { 
  status: string; 
  tasks: any[]; 
  products: any[]; 
  phases: any[]; 
  users: any[];
  activityLogs: any[];
  onTaskClick: (task: any) => void;
  onPriorityChange: (taskId: string, newPriority: string) => Promise<void>;
  onAddTaskWithStatus: (status: string) => void;
}) {
  const { setNodeRef } = useSortable({
    id: status,
    data: {
      type: 'Column',
    },
  });

  return (
    <div className="bg-slate-50/70 p-4 rounded-2xl border border-slate-200/60 flex flex-col" ref={setNodeRef}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center">
          <span className={`w-2 h-2 rounded-full mr-2 shrink-0 ${
            status === 'Completed' ? 'bg-emerald-500' :
            status === 'In Progress' ? 'bg-blue-500' :
            'bg-amber-500'
          }`} />
          <span>{status}</span>
          <span className="ml-2 bg-slate-200/50 text-slate-600 border border-slate-200 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full">{tasks.length}</span>
        </h3>
        
        <button
          onClick={() => onAddTaskWithStatus(status)}
          className="p-1 text-slate-400 hover:text-slate-850 hover:bg-slate-200/50 rounded-lg transition-colors"
          title={`Create task in ${status}`}
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-2.5 min-h-[150px]">
        <SortableContext items={tasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map(task => (
            <KanbanTask 
              key={task.id} 
              task={task} 
              products={products} 
              phases={phases} 
              users={users}
              activityLogs={activityLogs}
              onTaskClick={onTaskClick}
              onPriorityChange={onPriorityChange}
            />
          ))}
        </SortableContext>
      </div>
    </div>
  );
}

function KanbanTask({ 
  task, 
  products, 
  phases, 
  users, 
  activityLogs,
  onTaskClick,
  onPriorityChange
}: { 
  task: any; 
  products: any[]; 
  phases: any[]; 
  users: any[];
  activityLogs: any[];
  onTaskClick: (task: any) => void;
  onPriorityChange: (taskId: string, newPriority: string) => Promise<void>;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ 
    id: task.id, 
    data: {
      type: 'Task',
      task,
    }
  });

  const { profile, isAdmin } = useAuth();
  const isAssignee = Boolean(profile && (task.assignedTo === profile.uid || (profile.legacyUid && task.assignedTo === profile.legacyUid)));
  const isCreator = Boolean(profile && (task.createdBy === profile.uid || (profile.legacyUid && task.createdBy === profile.legacyUid)));
  const canEdit = isAdmin || isAssignee || isCreator;

  const phase = phases.find(p => p.id === task.phaseId);
  const product = products.find(p => p.id === phase?.productId);
  const assignedUser = users.find(u => matchesUserRecord(u, task.assignedTo));
  const initials = assignedUser ? (assignedUser.name || assignedUser.email || '?').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase() : '?';

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  
  return (
    <div 
      ref={setNodeRef} 
      style={style} 
      onClick={() => onTaskClick(task)}
      className={`bg-white p-4 rounded-xl border transition-all duration-200 hover:shadow-xs cursor-pointer select-none relative group ${
        isDragging 
          ? 'border-sky-500 ring-2 ring-sky-500/10 cursor-grabbing shadow-md' 
          : task.status === 'Completed'
            ? 'border-emerald-200 bg-emerald-50/15'
            : 'border-slate-200/80 hover:border-slate-300'
      }`}
    >
      <div className="flex justify-between items-start gap-3 mb-2">
        <div className="flex items-start gap-2 min-w-0">
          {task.status === 'Completed' && (
            <span className="bg-emerald-100 text-emerald-800 p-0.5 rounded mt-0.5 shrink-0 flex items-center justify-center">
              <CheckSquare className="w-3 h-3 text-emerald-600" />
            </span>
          )}
          <h4 className={`font-semibold text-xs tracking-tight leading-snug line-clamp-2 pr-1 transition-all duration-300 ${
            task.status === 'Completed' ? 'text-slate-400 line-through decoration-emerald-500/30' : 'text-slate-800'
          }`}>{task.title}</h4>
        </div>
        
        {/* Grip handle only allows dragging starting on layout icon */}
        <div 
          {...attributes} 
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          className="p-1 cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 hover:bg-slate-50 rounded transition-all shrink-0 -mt-1 -mr-1"
          title="Drag to change status"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>
      </div>
      
      {product && (
        <div className="mb-2.5 flex items-center gap-1.5 flex-wrap">
          <span className="bg-slate-100 text-slate-600 text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase border border-slate-200/50">
            {product.name}
          </span>
          <span className="text-[10px] text-slate-400 font-medium truncate max-w-[120px]">
            {phase?.name}
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 mt-2">
        {/* Badges Column */}
        <div className="flex items-center gap-1.5 flex-wrap max-w-[180px]">
          {canEdit ? (
            <select
              value={task.priority || 'Medium'}
              onChange={(e) => {
                e.stopPropagation();
                onPriorityChange(task.id, e.target.value);
              }}
              onClick={(e) => e.stopPropagation()}
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-bold uppercase border-0 cursor-pointer focus:ring-0 select-none appearance-none ${
                (task.priority || 'Medium') === 'High' ? 'bg-rose-50 text-rose-600' :
                (task.priority || 'Medium') === 'Low' ? 'bg-slate-100 text-slate-500' :
                'bg-orange-50 text-orange-600'
              }`}
            >
              <option value="High" className="bg-white text-slate-900">🔴 High</option>
              <option value="Medium" className="bg-white text-slate-900">🟠 Medium</option>
              <option value="Low" className="bg-white text-slate-900">⚪ Low</option>
            </select>
          ) : (
            <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-bold uppercase tracking-wider ${
              (task.priority || 'Medium') === 'High' ? 'bg-rose-50 text-rose-600' :
              (task.priority || 'Medium') === 'Low' ? 'bg-slate-100 text-slate-500' :
              'bg-orange-50 text-orange-600'
            }`}>
              {task.priority || 'Medium'}
            </span>
          )}
          {task.dueDate && (
            <span className="flex items-center gap-0.5 text-[10px] text-slate-400 font-medium">
              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate max-w-[70px]">{task.dueDate.replace(/^\d{4}-/, '')}</span>
            </span>
          )}

          <TaskActivityHoverPreview task={task} activityLogs={activityLogs} compact />
        </div>

        {/* Assignee Monogram Avatar bubble */}
        {assignedUser ? (
          <div 
            className="w-5.5 h-5.5 rounded-full text-[9px] font-extrabold text-white bg-slate-800 flex items-center justify-center shrink-0 border border-slate-100 shadow-xs"
            title={`Assigned to ${assignedUser.name}`}
          >
            {initials}
          </div>
        ) : (
          <div 
            className="w-5.5 h-5.5 rounded-full text-[9px] font-extrabold text-slate-400 bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200 border-dashed"
            title="Unassigned"
          >
            ?
          </div>
        )}
      </div>
    </div>
  );
}

function TaskActivityHoverPreview({
  task,
  activityLogs,
  compact = false
}: {
  task: any;
  activityLogs: any[];
  compact?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [coords, setCoords] = useState<{ top?: number; bottom?: number; left: number; placeAbove: boolean } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const timeoutRef = useRef<any>(null);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popoverWidth = 320;
    const estimatedHeight = 250;

    // Check whether to place above or below based on viewport space
    const placeAbove = rect.top > estimatedHeight + 30;
    
    // Horizontal positioning within viewport bounds
    let left = rect.left - (compact ? 130 : 20);
    if (left + popoverWidth > window.innerWidth - 16) {
      left = window.innerWidth - popoverWidth - 16;
    }
    if (left < 16) left = 16;

    if (placeAbove) {
      setCoords({
        bottom: window.innerHeight - rect.top + 8,
        left,
        placeAbove: true,
      });
    } else {
      setCoords({
        top: rect.bottom + 8,
        left,
        placeAbove: false,
      });
    }
  };

  const handleMouseEnter = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    updatePosition();
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    if (isLocked) return;
    timeoutRef.current = setTimeout(() => {
      setIsOpen(false);
    }, 250);
  };

  const handleToggleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isOpen && isLocked) {
      setIsLocked(false);
      setIsOpen(false);
    } else {
      updatePosition();
      setIsOpen(true);
      setIsLocked(true);
    }
  };

  // Close on Escape or click outside when locked
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsLocked(false);
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node) &&
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
        setIsLocked(false);
      }
    };

    const handleScroll = () => {
      if (!isLocked) {
        setIsOpen(false);
      } else {
        updatePosition();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen, isLocked]);

  const taskLogs = useMemo(() => {
    if (!task) return [];
    const matched = (activityLogs || []).filter((log: any) => {
      if (log.targetId && log.targetId === task.id) return true;
      if (log.targetTitle && task.title && log.targetTitle.trim().toLowerCase() === task.title.trim().toLowerCase()) return true;
      if (log.description && task.title && log.description.toLowerCase().includes(task.title.toLowerCase())) return true;
      return false;
    });

    if (matched.length > 0) {
      return matched.slice(0, 3);
    }

    // Synthesize fallback activity items from task state so preview is always informative
    const syntheticLogs: any[] = [];
    
    // Comments if any
    if (Array.isArray(task.comments) && task.comments.length > 0) {
      task.comments.slice(-2).reverse().forEach((c: any, i: number) => {
        syntheticLogs.push({
          id: `synth-comment-${i}`,
          type: 'comment_added',
          description: c.text || 'Added a comment',
          userName: c.userName || 'Team member',
          userRole: 'Comment',
          timestamp: c.createdAt || c.timestamp
        });
      });
    }

    // Status update log
    if (task.status) {
      syntheticLogs.push({
        id: `synth-status-${task.id}`,
        type: 'task_status',
        description: `Task status is currently set to "${task.status}"`,
        userName: task.assignedToName || 'System',
        userRole: 'Status',
        timestamp: task.updatedAt || task.createdAt || new Date().toISOString()
      });
    }

    // Task Creation log
    syntheticLogs.push({
      id: `synth-created-${task.id}`,
      type: 'task_created',
      description: `Task created with ${task.priority || 'Medium'} priority`,
      userName: task.createdByName || 'Creator',
      userRole: 'Creation',
      timestamp: task.createdAt || new Date(Date.now() - 3600000 * 24).toISOString()
    });

    return syntheticLogs.slice(0, 3);
  }, [task, activityLogs]);

  const formatLogTime = (ts?: string) => {
    if (!ts) return 'recently';
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return 'recently';
      return formatDistanceToNow(d, { addSuffix: true });
    } catch {
      return 'recently';
    }
  };

  const getLogIcon = (type?: string, desc?: string) => {
    const text = (desc || '').toLowerCase();
    if (type === 'task_completed' || text.includes('completed') || text.includes('done')) {
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
    }
    if (type === 'file_uploaded' || text.includes('file') || text.includes('attachment') || text.includes('upload')) {
      return <FileUp className="w-3.5 h-3.5 text-indigo-500 shrink-0" />;
    }
    if (type === 'comment_added' || text.includes('comment')) {
      return <MessageSquare className="w-3.5 h-3.5 text-violet-500 shrink-0" />;
    }
    if (type === 'task_created' || text.includes('created')) {
      return <Plus className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
    }
    return <Activity className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  };

  return (
    <div 
      ref={triggerRef}
      className="relative inline-flex items-center"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={handleToggleClick}
        className={`inline-flex items-center gap-1 rounded-md text-[10px] font-semibold transition-all cursor-pointer ${
          compact
            ? 'px-1.5 py-0.5 bg-slate-100/90 hover:bg-indigo-50 text-slate-500 hover:text-indigo-600 border border-slate-200/70 hover:border-indigo-300'
            : 'px-2 py-0.5 bg-slate-100/90 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200/80 hover:border-indigo-300'
        } ${isOpen ? 'ring-2 ring-indigo-500/25 bg-indigo-50 text-indigo-700 border-indigo-300' : ''}`}
        title="Hover or click to preview task activity logs"
      >
        <Activity className={`w-3 h-3 ${taskLogs.length > 0 ? 'text-indigo-500 animate-pulse' : 'text-slate-400'}`} />
        <span className="font-mono text-[10px]">
          {compact ? `${taskLogs.length}` : `${taskLogs.length} ${taskLogs.length === 1 ? 'log' : 'logs'}`}
        </span>
      </button>

      {isOpen && coords && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          style={{
            position: 'fixed',
            top: coords.top !== undefined ? coords.top : undefined,
            bottom: coords.bottom !== undefined ? coords.bottom : undefined,
            left: coords.left,
            zIndex: 99999,
          }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={(e) => e.stopPropagation()}
          className="w-80 bg-white/98 backdrop-blur-md rounded-2xl shadow-2xl border border-slate-200/90 p-3.5 text-left pointer-events-auto select-text"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="p-1 rounded-lg bg-indigo-50 text-indigo-600">
                <Activity className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <h5 className="text-xs font-bold text-slate-800 truncate">
                  Task Activity Preview
                </h5>
                <p className="text-[10px] text-slate-400 truncate max-w-[160px]">
                  {task.title}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200/60">
                Last {Math.max(taskLogs.length, 1)}
              </span>
              {isLocked && (
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); setIsLocked(false); }}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-100 cursor-pointer"
                  title="Close preview"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Logs List */}
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
            {taskLogs.map((log: any, idx: number) => (
              <div 
                key={log.id || idx} 
                className="p-2 rounded-xl bg-slate-50/80 hover:bg-slate-50 border border-slate-100 transition-colors space-y-1"
              >
                <div className="flex items-center justify-between text-[11px] gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 min-w-0">
                    {getLogIcon(log.type, log.description)}
                    <span className="truncate text-xs font-medium text-slate-900">
                      {log.userName || 'Team member'}
                    </span>
                    {log.userRole && (
                      <span className="text-[9px] font-bold text-indigo-600 bg-indigo-50 px-1 rounded uppercase shrink-0">
                        {log.userRole}
                      </span>
                    )}
                  </div>
                  <span className="text-[9px] text-slate-400 font-mono shrink-0 whitespace-nowrap">
                    {formatLogTime(log.timestamp)}
                  </span>
                </div>

                <p className="text-[11px] text-slate-600 leading-snug pl-5">
                  {log.description}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[9px] text-slate-400">
            <span>Hover or click badge to toggle</span>
            <span className="text-indigo-600 font-semibold">Press Esc to close</span>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
