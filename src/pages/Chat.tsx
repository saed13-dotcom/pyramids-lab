import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { collection, query, onSnapshot, addDoc, orderBy, where, setDoc, doc, writeBatch, updateDoc, arrayUnion, arrayRemove, limit } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useUsers } from '../contexts/AppDataContext';
import { useFileUpload } from '../hooks/useFileUpload';
import { Send, User, Paperclip, Loader, FileText, Image as ImageIcon, Search, MessageSquare, Pin, Mic, Bell, Smile, MoreVertical, CheckCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { uploadToDrive } from '../lib/drive';
import { playNotificationSound } from '../lib/sound';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import CodeBlock from '../components/CodeBlock';
import type { Theme } from 'emoji-picker-react';

const EmojiPicker = React.lazy(() => import('emoji-picker-react'));

export default function Chat() {
  const { profile } = useAuth();
  const { users: allUsers } = useUsers();
  const { setIsUploading } = useFileUpload();
  const [targetUser, setTargetUser] = useState<any | null>({ uid: 'group_all', name: 'General Chat', role: 'All Team Members' });
  const [messages, setMessages] = useState<any[]>([]);
  const users = useMemo(
    () => allUsers.filter(u => u.uid !== profile?.uid && !(Array.isArray(u.aliasIds) && profile?.uid && u.aliasIds.includes(profile.uid))),
    [allUsers, profile?.uid]
  );
  const [unreadMessages, setUnreadMessages] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editInput, setEditInput] = useState('');
  
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isTyping, setIsTyping] = useState<Record<string, boolean>>({});
  const [isRecording, setIsRecording] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const targetUserRef = useRef<any>(targetUser);
  targetUserRef.current = targetUser;
  const usersRef = useRef<any[]>(users);
  usersRef.current = users;

  // Listen for typing indicators
  useEffect(() => {
    if (!profile?.uid || !targetUser?.uid || targetUser.uid === 'group_all') return;
    const threadId = [profile.uid, targetUser.uid].sort().join('_');
    const q = query(collection(db, 'typing'), where('threadId', '==', threadId), where('isTyping', '==', true));
    
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const typingUsers: Record<string, boolean> = {};
        snapshot.forEach(doc => {
          if (doc.data().uid !== profile.uid) {
             typingUsers[doc.data().uid] = true;
          }
        });
        setIsTyping(typingUsers);
      },
      (err) => console.warn('Typing indicator listener paused:', (err as any)?.code || err.message)
    );

    return () => unsubscribe();
  }, [targetUser?.uid, profile?.uid]);

  const updateTypingStatus = async (typing: boolean) => {
    if (!profile || !targetUser || targetUser.uid === 'group_all') return;
    const threadId = [profile.uid, targetUser.uid].sort().join('_');
    const typingRef = doc(db, 'typing', `${threadId}_${profile.uid}`);
    try {
      if (typing) {
        await setDoc(typingRef, { threadId, uid: profile.uid, isTyping: true, updatedAt: new Date().toISOString() });
      } else {
        await setDoc(typingRef, { threadId, uid: profile.uid, isTyping: false, updatedAt: new Date().toISOString() });
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Preselect target user from localStorage if requested
  useEffect(() => {
    const preselectUid = localStorage.getItem('chat_preselect_uid');
    if (!preselectUid) return;
    if (preselectUid === 'group_all') {
      localStorage.removeItem('chat_preselect_uid');
      setTargetUser({ uid: 'group_all', name: 'General Chat', role: 'All Team Members' });
    } else if (users.length > 0) {
      const matched = users.find(u => u.uid === preselectUid);
      if (matched) {
        localStorage.removeItem('chat_preselect_uid');
        setTargetUser(matched);
      }
    }
  }, [users]);

  // Fetch messages for selected thread
  useEffect(() => {
    if (!profile?.uid || !targetUser?.uid) {
      setMessages([]);
      return;
    }

    const threadId = targetUser.uid === 'group_all' 
      ? 'group_all' 
      : [profile.uid, targetUser.uid].sort().join('_');
    
    // Clear unread count for this thread when opened
    setUnreadMessages(prev => ({ ...prev, [threadId]: 0 }));
    
    // Create query with pagination
    const q = query(
      collection(db, 'messages'), 
      where('threadId', '==', threadId), 
      orderBy('createdAt', 'desc'), 
      limit(20)
    );
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any)).reverse();
      setMessages(msgs);

      // Mark unread messages from other user as read
      const unreadMsgs = msgs.filter(m => !m.read && m.createdBy !== profile.uid);
      if (unreadMsgs.length > 0) {
        const batch = writeBatch(db);
        unreadMsgs.forEach(m => {
          const docRef = doc(db, 'messages', m.id);
          batch.update(docRef, { read: true });
        });
        batch.commit().catch(err => console.error("Error marking messages as read:", err));
      }
    }, (error) => {
      console.error('Messages listener error:', error);
    });

    return () => unsubscribe();
  }, [targetUser?.uid, profile?.uid]);

  // Listen for recent messages across threads to trigger badges and notifications
  useEffect(() => {
    if (!profile?.uid) return;

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(event.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);

    const q = query(collection(db, 'messages'), orderBy('createdAt', 'desc'), limit(100));
    
    let isInitialLoad = true;

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const currentTarget = targetUserRef.current;
        const currentThreadId = currentTarget
          ? (currentTarget.uid === 'group_all' ? 'group_all' : [profile.uid, currentTarget.uid].sort().join('_'))
          : null;

        if (isInitialLoad) {
          isInitialLoad = false;
          // Count existing unread messages ignoring notifications
          const unreadCounts: Record<string, number> = {};
          snapshot.docs.forEach((docSnap) => {
            const data = docSnap.data();
            if (data.createdBy !== profile.uid && !data.read) {
              const threadId = data.threadId;
              if (threadId && threadId !== currentThreadId) {
                unreadCounts[threadId] = (unreadCounts[threadId] || 0) + 1;
              }
            }
          });
          setUnreadMessages(unreadCounts);
          return;
        }

        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const message = { id: change.doc.id, ...change.doc.data() } as any;
            // Ignore own messages
            if (message.createdBy === profile.uid) return;

            const threadId = message.threadId;

            // Play Sound specifically when someone else messages
            playNotificationSound();

            const sender = usersRef.current.find(u => u.uid === message.createdBy)?.name || 'Someone';

            toast(`${sender}: ${message.text || 'New message'}`, { icon: '💬' });

            // Only notify verbally / unread if not the current target
            if (threadId !== currentThreadId) {
              setUnreadMessages(prev => ({
                ...prev,
                [threadId]: (prev[threadId] || 0) + 1
              }));
              
              // Browser Notification
              if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
                new Notification(`New message from ${sender}`, { 
                    body: message.text || (message.files?.length ? 'Sent an attachment' : 'New message'),
                    icon: '/vite.svg'
                });
              }
            } else if (document.hidden) {
               // If they are on the right chat but window is blurred
               if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
                new Notification(`New message from ${sender}`, { 
                    body: message.text || (message.files?.length ? 'Sent an attachment' : 'New message'),
                    icon: '/vite.svg'
                });
              }
            }
          }
        });
      },
      (err) => console.warn('Global chat unread listener paused:', (err as any)?.code || err.message)
    );

    return () => {
      unsubscribe();
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [profile?.uid]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      mediaRecorderRef.current?.stream?.getTracks().forEach(track => track.stop());
    };
  }, []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorderRef.current = new MediaRecorder(stream);
      chunksRef.current = [];
      mediaRecorderRef.current.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      mediaRecorderRef.current.onstop = async () => {
        try {
          const audioBlob = new Blob(chunksRef.current, { type: 'audio/webm' });
          if (audioBlob.size === 0) return;
          const file = new File([audioBlob], 'voice-message.webm', { type: 'audio/webm' });
          const uploadedFile = await uploadToDrive(file, () => {});
          await handleSendMessage(undefined, [{
            name: uploadedFile.name,
            url: uploadedFile.url,
            size: uploadedFile.size,
            type: uploadedFile.type,
            uploadedAt: new Date().toISOString(),
            uploadedBy: profile?.uid,
            sourceId: 'chat',
            sourceTitle: 'Voice Message',
            sourceType: 'Audio'
          }]);
        } catch (uploadErr) {
          console.error('Voice message upload failed:', uploadErr);
          toast.error('Failed to send voice message');
        }
      };
      mediaRecorderRef.current.start();
      setIsRecording(true);
    } catch (e) {
      console.error(e);
      toast.error('Microphone access is needed to record voice messages.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current) {
      if (mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaRecorderRef.current.stream.getTracks().forEach(track => track.stop());
      setIsRecording(false);
    }
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleEmojiClick = (emojiData: any) => {
    setInputText((prev) => prev + emojiData.emoji);
  };

  const handleSendMessage = async (e?: React.FormEvent, uploadedFiles?: any[]) => {
    e?.preventDefault();
    const textToSend = inputText.trim();
    if ((!textToSend && (!uploadedFiles || uploadedFiles.length === 0)) || !profile || !targetUser) return;

    setIsSending(true);
    setInputText('');

    const threadId = targetUser.uid === 'group_all' 
      ? 'group_all' 
      : [profile.uid, targetUser.uid].sort().join('_');

    try {
      const messageData: any = {
        text: textToSend || '',
        createdBy: profile.uid,
        createdAt: new Date().toISOString(),
        threadId: threadId,
        read: false,
        reactions: {},
        ...(activeThreadId && { parentId: activeThreadId })
      };

      if (uploadedFiles && uploadedFiles.length > 0) {
        messageData.attachments = uploadedFiles.map(file => ({
          name: file.name || 'Unknown',
          url: file.url || '',
          size: file.size || 0,
          type: file.type || 'application/octet-stream',
          uploadedAt: file.uploadedAt || new Date().toISOString(),
          uploadedBy: file.uploadedBy || profile.uid,
          sourceId: file.sourceId || 'chat',
          sourceTitle: file.sourceTitle || 'Attachment',
          sourceType: file.sourceType || 'Report'
        }));
      }

      // Final check for undefined values
      Object.keys(messageData).forEach(key => messageData[key] === undefined && delete messageData[key]);

      console.log('Attempting to add message to messages collection:', messageData);
      await addDoc(collection(db, 'messages'), messageData);
      
      // Update last seen to track online status (never creates ghost user doc)
      await updateDoc(doc(db, 'users', profile.uid), { lastSeen: new Date().toISOString() }).catch(() => {});
      
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'messages');
    } finally {
      setIsSending(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setUploadProgress(0);
    try {
      const uploadedFiles = [];
      const totalFiles = files.length;

      for (let i = 0; i < totalFiles; i++) {
        const file = files[i];
        const baseProgress = (i / totalFiles) * 100;
        
        const uploadedFile = await uploadToDrive(file, (progress) => {
          setUploadProgress(baseProgress + (progress / totalFiles));
        });
        
        uploadedFiles.push({
          name: uploadedFile.name,
          url: uploadedFile.url,
          size: uploadedFile.size,
          type: uploadedFile.type,
          uploadedAt: new Date().toISOString(),
          uploadedBy: profile?.uid,
          sourceId: 'chat',
          sourceTitle: 'Chat Attachment',
          sourceType: 'Report'
        });
      }
      
      await handleSendMessage(undefined, uploadedFiles);

    } catch (error) {
      console.error("Upload error:", error);
      toast.error("Failed to upload files");
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
      if (e.target) e.target.value = '';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage(e as unknown as React.FormEvent);
    }
  };

  const handleReaction = async (message: any, emoji: string) => {
    if (!profile) return;
    const messageRef = doc(db, 'messages', message.id);
    const reactions = message.reactions || {};
    const users = reactions[emoji] || [];

    try {
      if (users.includes(profile.uid)) {
        await updateDoc(messageRef, {
          [`reactions.${emoji}`]: arrayRemove(profile.uid)
        });
      } else {
        await updateDoc(messageRef, {
          [`reactions.${emoji}`]: arrayUnion(profile.uid)
        });
      }
    } catch (error) {
      console.error("Error updating reaction:", error);
    }
  };

  const handlePin = async (message: any) => {
    if (!profile) return;
    const messageRef = doc(db, 'messages', message.id);
    try {
      await updateDoc(messageRef, {
        pinned: !message.pinned
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'messages');
    }
  };

  const handleEditSave = async (message: any) => {
    if (!profile) return;
    const messageRef = doc(db, 'messages', message.id);
    try {
      await updateDoc(messageRef, {
        text: editInput,
        editedAt: new Date().toISOString()
      });
      setEditingMessageId(null);
      setEditInput('');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'messages');
    }
  };

  // Filter users based on search
  const filteredUsers = users.filter(u => u.name?.toLowerCase().includes(searchQuery.toLowerCase()) || u.role?.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="bg-slate-50 md:bg-white rounded-2xl md:shadow-lg border border-transparent md:border-slate-200 h-[calc(100dvh-5rem)] md:h-[calc(100vh-[100px])] flex overflow-hidden lg:max-w-7xl mx-auto">
      
      {/* Sidebar: Users List */}
      <div className={`w-full md:w-80 lg:w-96 flex-shrink-0 border-r border-slate-200 flex flex-col bg-slate-50/50 ${targetUser ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-5 border-b border-slate-200 bg-white shadow-sm z-10 relative">
          <h2 className="text-2xl font-black text-slate-800 tracking-tight mb-4">Messages</h2>
          <div className="relative group">
            <Search className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-primary transition-colors" />
            <input
              type="text"
              placeholder="Search conversations..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-100 border-transparent focus:bg-white focus:border-primary/50 focus:ring-2 focus:ring-primary/20 rounded-xl text-sm font-medium transition-all outline-none"
            />
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-2 py-3 space-y-1">
           <button
             onClick={() => setTargetUser({ uid: 'group_all', name: 'General Chat', role: 'All Team Members' })}
             className={`w-full text-left p-3 rounded-xl transition-all flex items-center gap-4 relative overflow-hidden ${targetUser?.uid === 'group_all' ? 'bg-primary shadow-sm text-white' : 'hover:bg-slate-100 text-slate-700'}`}
           >
             <div className="relative flex-shrink-0 z-10">
               <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-lg shadow-sm ${targetUser?.uid === 'group_all' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'}`}>
                 <MessageSquare className="w-5 h-5" />
               </div>
               {unreadMessages['group_all'] > 0 && targetUser?.uid !== 'group_all' && (
                 <div className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[10px] w-5 h-5 flex items-center justify-center rounded-full font-bold shadow-md ring-2 ring-white">
                   {unreadMessages['group_all']}
                 </div>
               )}
             </div>
             <div className="flex-1 min-w-0 z-10">
               <h3 className={`font-bold text-[15px] truncate ${targetUser?.uid === 'group_all' ? 'text-white' : 'text-slate-900'}`}>General Chat</h3>
               <p className={`text-[13px] truncate ${targetUser?.uid === 'group_all' ? 'text-primary-100' : 'text-slate-500'}`}>All Team Members</p>
             </div>
           </button>

          {filteredUsers.length > 0 ? (
            filteredUsers.map(user => {
              const threadId = [profile.uid, user.uid].sort().join('_');
              const isSelected = targetUser?.uid === user.uid;
              const hasUnread = unreadMessages[threadId] > 0 && !isSelected;
              return (
              <button
                key={user.uid}
                onClick={() => setTargetUser(user)}
                className={`w-full text-left p-3 rounded-xl transition-all flex items-center gap-4 relative overflow-hidden ${isSelected ? 'bg-slate-200/70 shadow-inner' : 'hover:bg-slate-100'} ${hasUnread ? 'bg-primary/5' : ''}`}
              >
                <div className="relative flex-shrink-0 z-10">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-lg shadow-sm border border-slate-100 ${isSelected ? 'bg-white text-primary' : 'bg-white text-slate-600'}`}>
                    {user.name ? user.name.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
                  </div>
                  {user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000 && (
                     <div className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-emerald-500 rounded-full border-2 border-white" />
                  )}
                  {hasUnread && (
                     <div className="absolute -top-1.5 -right-1.5 bg-primary text-white text-[10px] w-5 h-5 flex items-center justify-center rounded-full font-bold shadow-sm ring-2 ring-white">
                       {unreadMessages[threadId]}
                     </div>
                  )}
                </div>
                <div className="flex-1 min-w-0 z-10">
                  <div className="flex justify-between items-baseline mb-0.5">
                    <h3 className={`font-bold text-[15px] truncate ${hasUnread ? 'text-slate-900' : 'text-slate-700'}`}>{user.name}</h3>
                    {user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000 ? (
                      <span className="text-[10px] font-bold text-emerald-500 uppercase tracking-widest">Active</span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        {user.lastSeen ? new Date(user.lastSeen).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''}
                      </span>
                    )}
                  </div>
                  <p className={`text-[13px] truncate ${hasUnread ? 'text-slate-900 font-semibold' : 'text-slate-500 font-medium'}`}>{user.role}</p>
                </div>
              </button>
              );
            })
          ) : (
             <div className="p-8 text-center text-slate-400 text-sm font-medium">
               No team members found.
             </div>
          )}
        </div>
      </div>

      {/* Main Area: Chat Window */}
      <div className={`flex-1 flex-col relative bg-[#F8FAFC] ${!targetUser ? 'hidden md:flex' : 'flex'}`}>
        {targetUser ? (
          <>
            {/* Chat Header */}
            <div className="px-6 py-4 bg-white/80 backdrop-blur-md border-b border-slate-200 flex items-center justify-between gap-3 z-20 shadow-sm relative sticky top-0">
              <div className="flex items-center gap-4">
                <button 
                  onClick={() => setTargetUser(null)} 
                  className="md:hidden p-2 -ml-2 text-slate-500 hover:text-slate-900 bg-slate-100 rounded-xl"
                >
                  ←
                </button>
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center font-bold text-white shadow-sm ring-2 ring-white ${targetUser.uid === 'group_all' ? 'bg-primary' : 'bg-slate-800'}`}>
                  {targetUser.uid === 'group_all' ? <MessageSquare className="w-5 h-5" /> : (targetUser.name ? targetUser.name.charAt(0).toUpperCase() : <User className="w-5 h-5" />)}
                </div>
                <div>
                  <h3 className="font-extrabold text-[16px] text-slate-900 tracking-tight">{targetUser.name}</h3>
                  <div className="text-xs mt-0.5">
                    {targetUser.uid !== 'group_all' ? (
                      (() => {
                        const isOnline = targetUser.lastSeen && (new Date().getTime() - new Date(targetUser.lastSeen).getTime() < 300000);
                        return isOnline ? (
                          <span className="text-emerald-500 font-bold flex items-center gap-1.5 uppercase tracking-widest text-[10px]">
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                            </span> 
                            Online
                          </span>
                        ) : (
                          <span className="text-slate-400 font-medium tracking-wide">
                            {targetUser.lastSeen ? `Last seen: ${new Date(targetUser.lastSeen).toLocaleString()}` : 'Offline'}
                          </span>
                        );
                      })()
                    ) : (
                      <span className="text-slate-400 font-medium tracking-wide">Company Communication</span>
                    )}
                  </div>
                </div>
              </div>
              <button 
                onClick={async () => {
                  try {
                    await handleSendMessage(undefined, [{
                      name: 'Alert',
                      url: '',
                      size: 0,
                      type: 'text/plain',
                      uploadedAt: new Date().toISOString(),
                      uploadedBy: profile?.uid,
                      sourceId: 'chat',
                      sourceTitle: 'Ping Alert',
                      sourceType: 'System'
                    }]);
                    toast.success('Alert sent to user', { icon: '🔔' });
                  } catch(e) {
                    console.error('Failed to send ping', e);
                  }
                }}
                className="p-2 text-slate-400 hover:text-amber-500 hover:bg-amber-50 rounded-xl transition-all flex items-center justify-center border border-transparent shadow-sm"
                title="Send Notification Alert"
              >
                <Bell className="w-5 h-5" />
              </button>
            </div>

            {/* Chat Messages */}
            <div className="flex-1 overflow-y-auto p-4 md:p-6 flex flex-col space-y-6 w-full relative" style={{ backgroundImage: 'radial-gradient(#e2e8f0 1px, transparent 1px)', backgroundSize: '24px 24px' }}>
              {activeThreadId && (
                <div className="sticky top-2 bg-white/90 backdrop-blur-sm p-3 rounded-xl border border-primary/20 flex justify-between items-center mb-4 shadow-sm mx-auto max-w-lg w-full z-10">
                  <div className="overflow-hidden">
                    <p className="text-[11px] font-bold text-primary uppercase tracking-wider mb-0.5 flex items-center">
                      <MessageSquare className="w-3 h-3 mr-1" /> Replying to
                    </p>
                    <p className="text-sm text-slate-700 truncate font-medium">
                      {messages.find(m => m.id === activeThreadId)?.text || 'Attachment/Media'}
                    </p>
                  </div>
                  <button 
                    onClick={() => setActiveThreadId(null)} 
                    className="text-xs text-slate-400 hover:text-rose-500 p-2 font-bold transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {messages.filter(m => activeThreadId ? (m.id === activeThreadId || m.parentId === activeThreadId) : true).map((message, idx, arr) => {
                  const isOwn = message.createdBy === profile?.uid;
                  const messageUser = users.find(u => u.uid === message.createdBy);
                  const isGroupChat = targetUser.uid === 'group_all';
                  
                  // Logic to group consecutive messages
                  const isPrevSameSender = idx > 0 && arr[idx - 1].createdBy === message.createdBy;
                  
                  return (
                    <div key={message.id} className={`flex ${isOwn ? 'justify-end' : 'justify-start'} ${isPrevSameSender ? 'mt-1' : 'mt-4'}`}>
                      {!isOwn && isGroupChat && !isPrevSameSender && (
                        <div className="w-8 h-8 rounded-full bg-slate-200 flex-shrink-0 flex items-center justify-center mr-2 text-slate-500 text-xs font-bold mt-auto self-end mb-[22px]">
                          {messageUser?.name?.charAt(0).toUpperCase() || '?'}
                        </div>
                      )}
                      {(!isGroupChat || isOwn || isPrevSameSender) && !isOwn && isGroupChat && (
                        <div className="w-8 h-8 mr-2 flex-shrink-0" />
                      )}

                      <div className={`flex flex-col group max-w-[85%] md:max-w-[65%] ${isOwn ? 'items-end' : 'items-start'}`}>
                        {isGroupChat && !isOwn && !isPrevSameSender && (
                          <span className="text-[11px] font-bold text-slate-500 ml-1 mb-1 tracking-wide">
                            {messageUser?.name || 'Unknown User'}
                          </span>
                        )}
                        <div className={`shadow-sm relative ${
                            isOwn 
                              ? `bg-primary text-white border-primary border ${isPrevSameSender ? 'rounded-2xl rounded-tr-sm' : 'rounded-2xl rounded-tr-sm'}` 
                              : `bg-white border text-slate-800 border-slate-200 ${isPrevSameSender ? 'rounded-2xl rounded-tl-sm' : 'rounded-2xl rounded-tl-[4px]'}`
                          } p-3.5 lg:p-4 text-[15px]`}>
                          
                        {editingMessageId === message.id ? (
                          <div className="mt-1 text-sm bg-white/10 rounded-lg p-1">
                            <textarea value={editInput} onChange={(e) => setEditInput(e.target.value)} className="w-full p-2 border-0 bg-transparent text-inherit outline-none resize-none focus:ring-0" rows={2} />
                            <div className="flex gap-2 mt-2 justify-end">
                              <button onClick={() => setEditingMessageId(null)} className="text-xs px-3 py-1.5 rounded-lg font-medium hover:bg-black/10">Cancel</button>
                              <button onClick={() => handleEditSave(message)} className="bg-white text-primary text-xs px-3 py-1.5 rounded-lg font-bold shadow-sm">Save</button>
                            </div>
                          </div>
                        ) : (
                          message.text && (
                          <div className={`whitespace-pre-wrap leading-relaxed prose prose-sm max-w-none ${isOwn ? 'prose-headings:text-white prose-p:text-white prose-strong:text-white prose-a:text-white underline-offset-2' : 'prose-headings:text-slate-900 prose-p:text-slate-800'}`}>
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm, remarkMath]}
                              rehypePlugins={[rehypeKatex]}
                              components={{
                                code({ node, inline, className, children, ...props }: any) {
                                  const match = /language-(\w+)/.exec(className || '');
                                  return !inline && match ? (
                                    <CodeBlock
                                      language={match[1]}
                                      value={String(children).replace(/\n$/, '')}
                                    />
                                  ) : (
                                    <code className={`${className} bg-black/10 rounded px-1.5 py-0.5 text-[0.85em] font-mono`} {...props}>
                                      {children}
                                    </code>
                                  );
                                }
                              }}
                            >
                              {message.text}
                            </ReactMarkdown>
                          </div>
                      )
                    )}
                        
                        {message.attachments && message.attachments.length > 0 && (
                          <div className="mt-3 space-y-2 w-full">
                            {message.attachments.map((file: any, i: number) => {
                              if (file.type && file.type.includes('audio')) {
                                return (
                                  <div key={i} className={`flex flex-col gap-2 p-3 rounded-xl ${isOwn ? 'bg-white/20' : 'bg-slate-50 border border-slate-100'} w-full max-w-sm`}>
                                    <div className="flex items-center justify-between gap-3">
                                      <Mic className="w-4 h-4 shrink-0" />
                                      <span className="text-xs font-bold truncate flex-1">{file.name}</span>
                                    </div>
                                    <audio controls src={file.url} className="w-full h-8" preload="metadata" />
                                  </div>
                                );
                              }
                              return (
                               <a key={i} href={file.url} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-3 p-2.5 rounded-xl text-sm transition-colors ${isOwn ? 'bg-white/20 hover:bg-white/30 text-white' : 'bg-slate-50 hover:bg-slate-100 border border-slate-100 text-slate-700'}`}>
                                 <div className={`p-2 rounded-lg ${isOwn ? 'bg-white/20' : 'bg-white shadow-sm'}`}>
                                   {file.type && file.type.includes('image') ? <ImageIcon className="w-4 h-4 shrink-0" /> : <FileText className="w-4 h-4 shrink-0" />}
                                 </div>
                                 <div className="flex flex-col flex-1 min-w-0">
                                   <span className="truncate font-semibold text-[13px]">{file.name}</span>
                                   <span className="text-[10px] opacity-70">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                                 </div>
                               </a>
                              );
                            })}
                          </div>
                        )}
                        </div>
                        
                        <div className={`flex items-center mt-1.5 max-w-full ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
                          <div className={`text-[10px] font-medium flex items-center gap-2 ${isOwn ? 'text-slate-400' : 'text-slate-400'}`}>
                            {message.editedAt && <span className="opacity-80">Edited</span>}
                            <span>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            
                            {isOwn && (
                              <span title={message.read ? "Read" : "Delivered"}>
                                {message.read ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-sky-500 inline ml-1" />
                                ) : (
                                  <CheckCheck className="w-3.5 h-3.5 text-slate-400 inline ml-1" />
                                )}
                              </span>
                            )}
                            {message.pinned && <Pin className="w-3 h-3 text-amber-500 ml-1" />}
                          </div>

                          {/* Hover Actions */}
                          <div className={`opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 ${isOwn ? 'mr-3' : 'ml-3'}`}>
                            {(profile?.role === 'admin' || isOwn) && (
                               <button onClick={() => handlePin(message)} className={`p-1.5 rounded-md hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors ${message.pinned ? 'text-amber-500' : ''}`} title="Pin Message">
                                 <Pin className="w-3.5 h-3.5" />
                               </button>
                            )}
                            
                            {isOwn && (new Date().getTime() - new Date(message.createdAt).getTime() < 86400000) && (
                              <button onClick={() => { setEditingMessageId(message.id); setEditInput(message.text); }} className="p-1.5 rounded-md hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors" title="Edit Message">
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
                              </button>
                            )}

                            {!message.parentId && !activeThreadId && (
                              <button 
                                 onClick={() => setActiveThreadId(message.id)}
                                 className="p-1.5 rounded-md hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors flex items-center gap-1"
                                 title="Reply in thread"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 10 20 15 15 20"></polyline><path d="M4 4v7a4 4 0 0 0 4 4h12"></path></svg>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Emoji Reactions UI */}
                        {message.reactions && Object.keys(message.reactions).length > 0 && (
                          <div className={`flex flex-wrap gap-1 mt-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                            {['👍', '🚀', '🔥', '✅', '👀', '💻', '💡'].map(emoji => {
                              const reactionUsers = message.reactions?.[emoji] || [];
                              const hasReacted = reactionUsers.includes(profile?.uid);
                              if (reactionUsers.length === 0) return null;
                              return (
                                <button
                                  key={emoji}
                                  onClick={() => handleReaction(message, emoji)}
                                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full border transition-colors flex items-center gap-1.5 ${hasReacted ? 'bg-primary/10 border-primary/30 text-primary' : 'bg-white shadow-sm border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                                >
                                  <span>{emoji}</span> <span>{reactionUsers.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {!message.reactions || Object.keys(message.reactions).length === 0 ? (
                           <div className={`flex flex-wrap gap-1 mt-0 ${isOwn ? 'justify-end' : 'justify-start'} opacity-0 group-hover:opacity-100 transition-opacity`}>
                             {['👍', '🔥', '✅'].map(emoji => (
                               <button
                                 key={emoji}
                                 onClick={() => handleReaction(message, emoji)}
                                 className="text-sm px-1.5 rounded-full transition-transform hover:scale-125"
                               >
                                 {emoji}
                               </button>
                             ))}
                           </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              }
              {Object.keys(isTyping).length > 0 && (
                <div className="flex items-center gap-2 mt-4 ml-2">
                  <div className="flex gap-1.5 bg-white p-3 rounded-2xl rounded-bl-sm border border-slate-200 shadow-sm w-fit">
                    <span className="w-1.5 h-1.5 bg-primary/40 rounded-full animate-bounce"></span>
                    <span className="w-1.5 h-1.5 bg-primary/60 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }}></span>
                    <span className="w-1.5 h-1.5 bg-primary/80 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></span>
                  </div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    {Object.keys(isTyping).map(uid => users.find(u => u.uid === uid)?.name?.split(' ')[0]).join(', ')} typing
                  </span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Chat Input */}
            <div className="p-4 md:p-6 bg-white/80 backdrop-blur-md border-t border-slate-200 z-20 shadow-[0_-10px_20px_-10px_rgba(0,0,0,0.05)] relative shrink-0">
               {uploadProgress !== null && (
                  <div className="mb-4">
                    <div className="flex justify-between items-center mb-1.5">
                      <span className="text-xs font-bold text-slate-500 uppercase tracking-widest">Uploading Attachments</span>
                      <span className="text-xs font-bold text-primary">{Math.round(uploadProgress)}%</span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-primary transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
                    </div>
                  </div>
                )}
                
              {showEmojiPicker && (
                <div className="absolute bottom-[calc(100%+10px)] right-6 z-50 shadow-2xl rounded-2xl overflow-hidden border border-slate-100 bg-white" ref={emojiPickerRef}>
                  <Suspense fallback={<div className="p-6 text-xs font-semibold text-slate-500">Loading emojis...</div>}>
                    <EmojiPicker 
                      onEmojiClick={handleEmojiClick}
                      theme={'light' as Theme}
                      searchPlaceHolder="Search emoji..."
                    />
                  </Suspense>
                </div>
              )}

              <form onSubmit={handleSendMessage} className="flex gap-2.5 items-end max-w-5xl mx-auto">
                <div className="flex gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-1 shadow-sm shrink-0">
                  <label className="cursor-pointer px-3 py-2 text-slate-400 hover:text-primary hover:bg-white rounded-xl transition-all shrink-0">
                    <input type="file" multiple className="hidden" onChange={handleFileUpload} disabled={uploadProgress !== null} />
                     <Paperclip className="w-[18px] h-[18px]" />
                  </label>
                  <button
                    type="button"
                    onClick={isRecording ? stopRecording : startRecording}
                    className={`px-3 py-2 rounded-xl transition-all shrink-0 ${isRecording ? 'bg-red-50 text-red-500 animate-pulse' : 'text-slate-400 hover:text-primary hover:bg-white'}`}
                  >
                    <Mic className="w-[18px] h-[18px]" />
                  </button>
                </div>
                
                <div className="flex-1 relative bg-white shadow-sm rounded-2xl border border-slate-200 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all flex items-end">
                  <textarea
                    className="w-full bg-transparent pl-4 pr-12 py-3.5 outline-none resize-none text-[15px] max-h-40 min-h-[50px] font-medium placeholder:font-normal placeholder:text-slate-400"
                    placeholder={`Message ${targetUser.uid === 'group_all' ? 'everyone' : targetUser.name}...`}
                    dir="auto"
                    rows={1}
                    value={inputText}
                    onChange={(e) => {
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                      setInputText(e.target.value);
                      updateTypingStatus(e.target.value.length > 0);
                    }}
                    onBlur={() => updateTypingStatus(false)}
                    onKeyDown={handleKeyDown}
                  />
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                    className="absolute right-2 bottom-2 p-2 text-slate-400 hover:text-amber-500 hover:bg-amber-50 rounded-xl transition-colors"
                  >
                    <Smile className="w-[18px] h-[18px]" />
                  </button>
                </div>
                
                <button
                  type="submit"
                  disabled={(!inputText.trim() && uploadProgress === null) || isSending}
                  className="flex-shrink-0 w-[50px] h-[50px] bg-primary text-white rounded-2xl hover:bg-primary-dark shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center shrink-0 hover:scale-105 active:scale-95 disabled:hover:scale-100"
                >
                  {isSending ? <Loader className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5 ml-1" />}
                </button>
              </form>
              <div className="text-center mt-3 text-[10px] uppercase tracking-widest font-bold text-slate-400 max-w-5xl mx-auto flex items-center justify-center gap-4">
                <span><strong className="text-slate-500">Enter</strong> to send</span>
                <span><strong className="text-slate-500">Shift + Enter</strong> to align text</span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-center p-8 bg-slate-50/50">
            <div className="w-32 h-32 bg-white rounded-[2rem] flex flex-col items-center justify-center shadow-lg border border-slate-100 mb-8 relative rotate-3">
              <MessageSquare className="w-12 h-12 text-primary -mt-2 -rotate-3" />
              <div className="absolute -bottom-3 -right-3 w-12 h-12 bg-primary/20 rounded-full blur-xl" />
            </div>
            <h2 className="text-3xl font-black text-slate-900 mb-3 tracking-tight">Team Communications</h2>
            <p className="text-slate-500 max-w-sm text-[15px] font-medium leading-relaxed">
              Select a colleague from the list on the left to start a private conversation, share files, and collaborate securely.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
