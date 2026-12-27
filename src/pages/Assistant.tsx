import React, { useState, useRef, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  Send, Sparkles, User, Bot, Loader2, Copy, FileText, Check, 
  X, Paperclip, Mic, MicOff, MessageSquarePlus, Trash2, CheckSquare, Plus,
  Volume2, VolumeX, Square, ArrowUp, Globe, Download, Wand2, Image as ImageIcon,
  Cpu, Wrench, Shield, Layers, Radio, AlertTriangle, Zap, CheckCircle2, ChevronRight, Package, Brain
} from 'lucide-react';
import { cn } from '../lib/utils';
import { collection, onSnapshot, query, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { toast } from 'react-hot-toast';
import CodeBlock from '../components/CodeBlock';
import EnhancedTable from '../components/EnhancedTable';
import { ActionProposalCard } from '../components/assistant/ActionProposalCard';
import { DiagnosticSolverPanel } from '../components/assistant/DiagnosticSolverPanel';
import { ProductBuilderCanvas } from '../components/assistant/ProductBuilderCanvas';
import { AppTechInspector } from '../components/assistant/AppTechInspector';
import { ActionProposal, AiActionService } from '../services/aiActionService';
import AgentActionModal from '../components/assistant/AgentActionModal';
import ImageStudioModal from '../components/assistant/ImageStudioModal';

const PerformanceAnalytics = React.lazy(() => import('./PerformanceAnalytics'));

export interface AttachedFile {
  id?: string;
  name: string;
  type: string;
  size?: number;
  sizeFormatted?: string;
  base64?: string;
  content?: string;
  previewUrl?: string;
}

export type ResponseLanguage = 'auto' | 'ar' | 'en';

type Message = {
  id: string;
  role: 'user' | 'bot';
  content: string;
  files?: AttachedFile[];
  latencyMs?: number;
  isStreaming?: boolean;
  proposals?: ActionProposal[];
};

const markdownComponents = {
  // @ts-ignore
  code({ node, inline, className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || '');
    const codeString = String(children).replace(/\n$/, '');
    if (!inline && match) {
      return <CodeBlock language={match[1]} value={codeString} />;
    }
    return <code className={cn("px-1.5 py-0.5 rounded bg-slate-100 text-rose-600 font-mono text-xs", className)} {...props}>{children}</code>;
  },
  table({ children }: { children?: React.ReactNode }) {
    return <EnhancedTable>{children}</EnhancedTable>;
  },
  th({ children }: { children?: React.ReactNode }) {
    return (
      <th className="px-4 py-2.5 bg-slate-100 text-start text-xs font-bold text-slate-700 uppercase tracking-wider border-b border-slate-200">
        {children}
      </th>
    );
  },
  td({ children }: { children?: React.ReactNode }) {
    return (
      <td className="px-4 py-2.5 text-xs text-slate-600 border-b border-slate-100 whitespace-normal">
        {children}
      </td>
    );
  }
};

const QUICK_PROMPTS = [
  {
    title: "🩺 Diagnose System Bottlenecks",
    prompt: "Scan our live database for all blocked tasks, overdue milestones, and low BOM component stocks. Diagnose the root causes and propose 1-click executable fixes."
  },
  {
    title: "🚀 Architect New LoRa Gateway",
    prompt: "I want to build a new commercial hardware product: 'Smart Pyramids Industrial LoRa Gateway V2' at EVT stage with a target BOM of $45 and target retail price of $139. Architect the subsystems, BOM breakdown, and phased engineering tasks."
  },
  {
    title: "🏛️ Inspect Full-Stack Architecture",
    prompt: "Provide a comprehensive architectural analysis of our entire application stack (React 19, Tailwind v4, Cloud Run, Firestore schemas, Telegram bot cron, Google Drive schematics sync)."
  },
  {
    title: "⚡ Unblock Overdue Tasks",
    prompt: "Extract all high-priority and blocked tasks currently in our sprint backlog. Provide specific engineering solutions and action proposals to clear each blocker."
  },
  {
    title: "📊 Audit Today's Daily Reports",
    prompt: "Summarize today's engineer daily reports, highlighting total logged hours, key accomplishments, confidence scores, and any reported blockers."
  }
];

export default function Assistant() {
  const { profile, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const resolveHubTab = (raw: string | null): 'copilot' | 'performance' => {
    if (raw === 'performance' && isAdmin) return 'performance';
    return 'copilot';
  };
  const [activeHubTab, setActiveHubTab] = useState<'copilot' | 'performance'>(() => resolveHubTab(searchParams.get('tab')));

  useEffect(() => {
    setActiveHubTab(resolveHubTab(searchParams.get('tab')));
  }, [searchParams, isAdmin]);

  const handleHubTabChange = (tab: 'copilot' | 'performance') => {
    const safeTab = resolveHubTab(tab);
    setActiveHubTab(safeTab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (safeTab === 'copilot') next.delete('tab');
      else next.set('tab', safeTab);
      return next;
    }, { replace: true });
  };

  // Real-time Firestore Datasets (shared via AppDataContext)
  const { tasks: sharedTasks, dailyReports, users, products } = useAppData();
  const tasks = useMemo(
    () => [...sharedTasks].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [sharedTasks]
  );
  const [inventory, setInventory] = useState<any[]>([]);
  const [weeklyProgress, setWeeklyProgress] = useState<any[]>([]);
  const [showImageStudio, setShowImageStudio] = useState(false);

  // Split-Workspace Right Pane Active Tab
  const [activeCanvasTab, setActiveCanvasTab] = useState<'diagnostics' | 'builder' | 'tech' | 'actions'>('diagnostics');
  const [mobileActiveView, setMobileActiveView] = useState<'chat' | 'canvas'>('chat');

  // Response Language Setting (auto / ar / en)
  const [responseLang, setResponseLang] = useState<ResponseLanguage>(() => {
    try {
      const savedLang = localStorage.getItem('smart_pyramids_ai_response_lang');
      if (savedLang === 'auto' || savedLang === 'ar' || savedLang === 'en') {
        return savedLang;
      }
    } catch (e) {}
    return 'auto';
  });

  const handleSelectResponseLang = (lang: ResponseLanguage) => {
    setResponseLang(lang);
    try {
      localStorage.setItem('smart_pyramids_ai_response_lang', lang);
    } catch (e) {}
    const labels = {
      auto: 'Auto (Match Query Language)',
      en: 'English (Always respond in English)',
      ar: 'Arabic (Respond in Arabic)'
    };
    toast.success(`Response language set to: ${labels[lang]}`);
  };

  // Messages state persisted in localStorage
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = localStorage.getItem('smart_pyramids_copilot_v2_msgs');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((m: Message) => ({ ...m, isStreaming: false }));
        }
      }
    } catch (e) {}
    return [];
  });

  // Action Queue of all proposals
  const [actionQueue, setActionQueue] = useState<ActionProposal[]>([]);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  
  // Follow-up Task Modal
  const [isActionModalOpen, setIsActionModalOpen] = useState(false);
  const [actionTaskDraft, setActionTaskDraft] = useState<any>(null);

  // Audio / Speech
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Real-time Firestore Listeners (page-specific collections)
  useEffect(() => {
    const unsubInv = onSnapshot(query(collection(db, 'inventory'), limit(300)), snap => {
      setInventory(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, () => {});

    const unsubWeekly = onSnapshot(query(collection(db, 'weeklyProgress'), limit(100)), snap => {
      setWeeklyProgress(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, () => {});

    return () => {
      unsubInv();
      unsubWeekly();
    };
  }, []);

  // Persist messages to storage
  useEffect(() => {
    try {
      localStorage.setItem('smart_pyramids_copilot_v2_msgs', JSON.stringify(
        messages.map(m => ({ ...m, isStreaming: false }))
      ));
    } catch (e) {}
  }, [messages]);

  // Auto-scroll to bottom of chat
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, isStreaming]);

  // High-Density Grounded Context Builder
  const liveGroundedContext = useMemo(() => {
    const productsBlock = products.length > 0
      ? products.map((p, idx) => `  ${idx + 1}. [Product: ${p.name || p.title}] (Model: ${p.model || 'N/A'}, Stage: ${p.phase || p.stage || 'EVT'}, Progress: ${p.progress || 0}%, BOM Cost: $${p.bomCost || p.unitCost || 0}, Target Price: $${p.targetPrice || p.price || 0}, Margin: ${p.targetMargin || 20}%) - ${p.description || ''}`).join('\n')
      : '  No products registered yet.';

    const normStatus = (s: any) => String(s || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    const inProgressTasks = tasks.filter(t => normStatus(t.status) === 'in_progress');
    const pendingTasks = tasks.filter(t => ['todo', 'pending'].includes(normStatus(t.status)));
    const reviewTasks = tasks.filter(t => normStatus(t.status) === 'review');
    const completedTasks = tasks.filter(t => normStatus(t.status) === 'completed');
    const highPriorityTasks = tasks.filter(t => (t.priority || '').toLowerCase() === 'high');
    const blockedTasks = tasks.filter(t => t.blocker || t.isBlocked || t.blockers);

    const tasksBlock = `
  * Summary: Total: ${tasks.length} | In Progress: ${inProgressTasks.length} | Todo: ${pendingTasks.length} | In Review: ${reviewTasks.length} | Completed: ${completedTasks.length}
  * High Priority Tasks (${highPriorityTasks.length}):
${highPriorityTasks.slice(0, 10).map(t => `    - [ID: ${t.id}] "${t.title}" [Assignee: ${t.assignedUserName || 'Unassigned'}, Stage: ${t.phase || 'EVT'}, Due: ${t.dueDate || 'No date'}, Status: ${t.status}]`).join('\n') || '    None'}
  * Blocked Tasks (${blockedTasks.length}):
${blockedTasks.slice(0, 8).map(t => `    - [ID: ${t.id}] "${t.title}": Blocker -> ${t.blocker || t.blockers || 'Impeded'}`).join('\n') || '    None'}
`;

    const recentReports = dailyReports.slice(0, 15);
    const reportsBlock = recentReports.length > 0
      ? recentReports.map((r, idx) => `  ${idx + 1}. [Date: ${r.date || 'Today'}] Employee: ${r.userName || 'Member'} (${r.userRole || 'Engineer'}):
     - Tasks Completed: ${r.tasksCompleted || 'Not specified'}
     - Plan for Tomorrow: ${r.planForTomorrow || 'Not specified'}
     - Blockers: ${r.blockers || 'None'}
     - Hours: ${r.hoursWorked || 8}h`).join('\n')
      : '  No daily reports submitted yet.';

    const teamBlock = users.length > 0
      ? users.map((u, idx) => `  ${idx + 1}. [UID: ${u.uid || u.id}] ${u.name || u.displayName || u.email} (${u.email}) - Role: ${u.role || 'Member'}, Dept: ${u.department || 'R&D'}`).join('\n')
      : '  No team members registered.';

    const lowStockItems = inventory.filter(i => (i.quantity || 0) <= (i.reorderLevel || 10));
    const inventoryBlock = `
  * Total Components: ${inventory.length}
  * Low Stock Alerts (${lowStockItems.length}):
${lowStockItems.slice(0, 8).map(i => `    - [${i.sku || 'SKU'}] ${i.name} (Qty: ${i.quantity}, Reorder Threshold: ${i.reorderLevel}, Unit Cost: $${i.unitCost || 0})`).join('\n') || '    Healthy stock.'}
`;

    return `
=== 🏛️ PROJECT TECHNICAL ARCHITECTURE & STACK INVENTORY (SMART PYRAMIDS LAB) ===
* Application Name: Smart Pyramids Lab (Hardware R&D Engineering, Lifecycle & Sprint Intelligence)
* Business Purpose: Hardware IoT product lifecycle gates (EVT/DVT/PVT/MP), BOM margin optimization, real-time daily reports, sprint tasks, automated Telegram bot digests, and executive AI decision support.
* Tech Stack:
  - Frontend: React 19.0.0, TypeScript ~5.8.2, Vite 6.2.0, Tailwind CSS v4.1.14, React Router DOM 7.13.2, Motion 12.38.0, Recharts 3.8.1, Lucide React, KaTeX, React Markdown.
  - Backend: Node.js 22 LTS, Express 4.22.1, TSX 4.21.0 runner, Google GenAI SDK @google/genai 1.29.0, Google Cloud Firestore SDK @google-cloud/firestore 8.5.0, Google Drive API v3, Web-push 3.6.7 (VAPID), Node-cron 4.2.1.
  - Database: Google Cloud Firestore (NoSQL Document Store, ID: ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d).
  - Main Collections: users, tasks, dailyReports, products, phases, inventory, boms, weeklyProgress, activityLogs.
  - Interactive Action Tool Capability: You can propose live 1-click app actions by emitting action code blocks:
    \`\`\`action:create_product { "name": "...", "model": "...", "phase": "EVT", "bomCost": 45, "targetPrice": 120, "description": "..." } \`\`\`
    \`\`\`action:create_task { "title": "...", "priority": "High", "phase": "EVT", "dueDate": "YYYY-MM-DD", "description": "..." } \`\`\`
    \`\`\`action:resolve_blocker { "taskId": "...", "resolutionNotes": "..." } \`\`\`
    \`\`\`action:send_telegram_alert { "message": "..." } \`\`\`
    Whenever you recommend creating a product, building sprint tasks, or resolving a blocker, ALWAYS emit the action block so the user can execute it with 1 click!

=== LIVE WORKSPACE DATA (SMART PYRAMIDS LAB) ===
📦 PRODUCTS & GATES:
${productsBlock}

📊 TASKS STATUS:
${tasksBlock}

📑 DAILY REPORTS (REAL SUBMISSIONS):
${reportsBlock}

👥 TEAM:
${teamBlock}

🛠️ INVENTORY ALERTS:
${inventoryBlock}
================================================
`;
  }, [products, tasks, dailyReports, users, inventory]);

  const isArabic = (text: string) => /[\u0600-\u06FF]/.test(text);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success('Response copied to clipboard');
  };

  const downloadAsFile = (content: string, filename: string = 'smart-pyramids-copilot-export.md') => {
    try {
      const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Exported ${filename}`);
    } catch (e) {
      toast.error('Failed to export file');
    }
  };

  const handleToggleSpeech = (msgId: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.error('Text-to-speech is not supported in this browser.');
      return;
    }

    if (speakingMessageId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(null);
      return;
    }

    window.speechSynthesis.cancel();
    const cleanText = text
      .replace(/```action:[\s\S]*?```/g, '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/[#*_~`>[\]()]/g, '')
      .trim();

    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText.slice(0, 1500));
    utterance.lang = isArabic(cleanText) ? 'ar-SA' : 'en-US';
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);

    setSpeakingMessageId(msgId);
    window.speechSynthesis.speak(utterance);
  };

  const toggleVoiceRecording = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error('Voice dictation is not supported in this browser.');
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = responseLang === 'ar' ? 'ar-EG' : 'en-US';
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsListening(true);
        toast.success(responseLang === 'ar' ? 'Listening in Arabic...' : 'Listening in English...');
      };

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            transcript += event.results[i][0].transcript + ' ';
          }
        }
        if (transcript.trim()) {
          setInput(prev => (prev ? prev.trim() + ' ' + transcript.trim() : transcript.trim()));
        }
      };

      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      setIsListening(false);
    }
  };

  const processSelectedFiles = async (filesList: FileList | File[]) => {
    const filesArray = Array.from(filesList);
    if (filesArray.length === 0) return;

    const parsed: AttachedFile[] = [];
    for (const file of filesArray) {
      if (file.size > 20 * 1024 * 1024) {
        toast.error(`File ${file.name} exceeds 20MB limit`);
        continue;
      }
      const sizeFormatted = file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
        : `${(file.size / 1024).toFixed(0)} KB`;
      const id = `att-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const isImg = file.type.startsWith('image/');
      const isPdf = file.type === 'application/pdf' || file.name.endsWith('.pdf');

      if (isImg || isPdf) {
        const base64Data = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = (e) => {
            const res = e.target?.result as string;
            resolve(res ? res.split(',')[1] : '');
          };
          reader.readAsDataURL(file);
        });
        parsed.push({
          id,
          name: file.name,
          type: file.type || 'application/pdf',
          size: file.size,
          sizeFormatted,
          base64: base64Data
        });
      } else {
        const text = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve((e.target?.result as string) || '');
          reader.readAsText(file);
        });
        parsed.push({
          id,
          name: file.name,
          type: file.type || 'text/plain',
          size: file.size,
          sizeFormatted,
          content: text
        });
      }
    }
    setAttachedFiles(prev => [...prev, ...parsed]);
  };

  const handleStopGenerating = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setLoading(false);
    setMessages(prev => prev.map(m => m.isStreaming ? { ...m, isStreaming: false } : m));
  };

  const handleSend = async (customPrompt?: string) => {
    if (customPrompt === 'OPEN_IMAGE_STUDIO') {
      setShowImageStudio(true);
      return;
    }

    const textToSend = (customPrompt || input).trim();
    if ((!textToSend && attachedFiles.length === 0) || loading || isStreaming) return;

    const filesToSend = [...attachedFiles];
    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: textToSend,
      files: filesToSend.length > 0 ? filesToSend : undefined
    };

    const botMessageId = `bot-${Date.now()}`;
    setInput('');
    setAttachedFiles([]);
    setLoading(true);
    setIsStreaming(true);

    setMessages(prev => [...prev, userMessage]);

    try {
      let fullPrompt = textToSend;
      if (filesToSend.length > 0) {
        const textFiles = filesToSend.filter(f => f.content);
        if (textFiles.length > 0) {
          fullPrompt += '\n\n[Attached Text Files]:\n' + textFiles.map(f => `--- ${f.name} ---\n${f.content?.slice(0, 4000)}`).join('\n');
        }
      }

      // Build system prompt with language instruction
      const languageDirective = responseLang === 'en'
        ? "MANDATORY OUTPUT REQUIREMENT: You MUST formulate and write your entire response strictly in English, regardless of whether the user wrote in Arabic or English."
        : responseLang === 'ar'
        ? "MANDATORY OUTPUT REQUIREMENT: You MUST formulate and write your entire response strictly in professional modern Arabic, regardless of whether the user wrote in English or Arabic."
        : "Respond naturally in the same language as the user query (English for English queries, Arabic for Arabic queries).";

      const systemPrompt = `You are the Executive Engineering & Hardware Copilot for Smart Pyramids Co.
You are a Senior Principal Hardware Architect and Full-Stack Systems Engineer with complete, live access to our internal systems.

CRITICAL OPERATIONAL RULES:
1. Always ground your technical guidance in our real company data provided in the live context below.
2. Reference actual product models, hardware stage gates (EVT/DVT/PVT/MP), real BOM costs, retail pricing, employee names, actual submitted daily reports, and real tasks.
3. When solving problems, creating products, or recommending sprint actions, ALWAYS emit live interactive action proposals using the structured block format:
   \`\`\`action:create_product { "name": "...", "model": "...", "phase": "EVT", "bomCost": 40, "targetPrice": 99, "description": "..." } \`\`\`
   \`\`\`action:create_task { "title": "...", "priority": "High", "phase": "EVT", "dueDate": "YYYY-MM-DD", "description": "..." } \`\`\`
   \`\`\`action:resolve_blocker { "taskId": "...", "resolutionNotes": "..." } \`\`\`
   \`\`\`action:send_telegram_alert { "message": "..." } \`\`\`
4. ${languageDirective}
5. Be concise, highly technical, and executive-ready. Use clean markdown headings, bullet points, formula notation, and structured tables.`;

      const contents = `${systemPrompt}

${liveGroundedContext}

User Query:
${fullPrompt}`;

      setMessages(prev => [
        ...prev,
        {
          id: botMessageId,
          role: 'bot',
          content: '',
          isStreaming: true
        }
      ]);

      const startTime = Date.now();
      let accumulatedText = '';

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      try {
        const response = await fetch('/api/assistant/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: contents,
            mode: 'general',
            files: filesToSend.map(f => ({ name: f.name, type: f.type, base64: f.base64, content: f.content }))
          }),
          signal: abortController.signal
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No readable stream');

        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          
          const chunkRegex = /data:\s*(\{.*?\})(?=(?:\s*data:|$))/gs;
          let match: RegExpExecArray | null;
          let lastIndex = 0;

          while ((match = chunkRegex.exec(buffer)) !== null) {
            lastIndex = chunkRegex.lastIndex;
            let parsed: any = null;
            try {
              parsed = JSON.parse(match[1]);
            } catch (e) {
              continue;
            }
            if (parsed?.error) {
              throw new Error(parsed.error);
            }
            if (parsed?.text) {
              accumulatedText += parsed.text;
              // Parse proposals on the fly
              const proposals = AiActionService.parseActionProposalsFromText(accumulatedText);
              setMessages(prev => prev.map(m => m.id === botMessageId ? { 
                ...m, 
                content: accumulatedText, 
                isStreaming: true,
                proposals: proposals.length > 0 ? proposals : undefined
              } : m));
            }
          }

          if (lastIndex > 0) {
            buffer = buffer.substring(lastIndex);
          }
        }

        // Fallback to chat if stream empty
        if (!accumulatedText.trim()) {
          const chatRes = await fetch('/api/assistant/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: contents,
              mode: 'general',
              files: filesToSend.map(f => ({ name: f.name, type: f.type, base64: f.base64, content: f.content }))
            }),
            signal: abortController.signal
          });
          const chatData = await chatRes.json();
          if (chatData.text) {
            accumulatedText = chatData.text;
          } else if (chatData.error) {
            throw new Error(chatData.error);
          }
        }

        if (!accumulatedText.trim()) {
          throw new Error('AI returned an empty response. Please try again.');
        }

        // Final proposals parse
        const finalProposals = AiActionService.parseActionProposalsFromText(accumulatedText);
        if (finalProposals.length > 0) {
          setActionQueue(prev => [...finalProposals, ...prev]);
        }

        setMessages(prev => prev.map(m => m.id === botMessageId ? {
          ...m,
          content: accumulatedText,
          isStreaming: false,
          latencyMs: Date.now() - startTime,
          proposals: finalProposals.length > 0 ? finalProposals : undefined
        } : m));

      } catch (streamErr: any) {
        if (abortController.signal.aborted) return;
        throw streamErr;
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to connect to the AI service.';
      setMessages(prev => prev.map(m => m.id === botMessageId ? {
        ...m,
        content: `⚠️ ${errMsg}`,
        isStreaming: false
      } : m));
    } finally {
      setLoading(false);
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const clearChat = () => {
    setMessages([]);
    localStorage.removeItem('smart_pyramids_copilot_v2_msgs');
    toast.success('Chat history cleared');
  };

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col bg-slate-50 overflow-hidden text-slate-800 rounded-2xl border border-slate-200/80 shadow-2xs">
      {/* Unified AI Hub Switcher (visible when admin has access to AI Performance Hub) */}
      {isAdmin && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-white border-b border-slate-200 shrink-0">
          <div role="tablist" aria-label="AI Hub sections" className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/60">
            <button
              type="button"
              role="tab"
              aria-selected={activeHubTab === 'copilot'}
              onClick={() => handleHubTabChange('copilot')}
              className={cn(
                "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer",
                activeHubTab === 'copilot' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              )}
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>AI Agent Assistant</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeHubTab === 'performance'}
              onClick={() => handleHubTabChange('performance')}
              className={cn(
                "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer",
                activeHubTab === 'performance' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              )}
            >
              <Brain className="w-3.5 h-3.5 text-primary" />
              <span>AI Performance Hub</span>
            </button>
          </div>
          <span className="hidden sm:inline text-[11px] font-semibold text-slate-400">
            {activeHubTab === 'copilot' ? 'Executive Engineering Copilot & Diagnostics' : 'Talent Analytics & Project Matching'}
          </span>
        </div>
      )}

      {activeHubTab === 'performance' && isAdmin ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F8FAFC]">
          <Suspense fallback={
            <div className="flex flex-col items-center justify-center py-20 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
              <span className="text-xs font-semibold text-slate-400">Loading AI Performance Hub...</span>
            </div>
          }>
            <PerformanceAnalytics embedded />
          </Suspense>
        </div>
      ) : (
        <>
          {/* Mobile View Switcher Tab Bar */}
          <div className="lg:hidden flex items-center justify-between px-3 py-2 bg-white border-b border-slate-200 shrink-0">
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-full">
              <button
                type="button"
                onClick={() => setMobileActiveView('chat')}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-all",
                  mobileActiveView === 'chat' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                )}
              >
                Copilot Chat
              </button>
              <button
                type="button"
                onClick={() => setMobileActiveView('canvas')}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5",
                  mobileActiveView === 'canvas' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                )}
              >
                <span>Tools & Canvas</span>
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
              </button>
            </div>
          </div>

          {/* Main Split-Workspace Container */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        
        {/* ========================================================================= */}
        {/* LEFT PANE: Conversational Intelligence Stream (~54% on desktop)          */}
        {/* ========================================================================= */}
        <div className={cn(
          "w-full lg:w-[54%] xl:w-[56%] flex flex-col border-r border-slate-200/80 bg-white h-full overflow-hidden",
          mobileActiveView === 'canvas' && "hidden lg:flex"
        )}>
          {/* Executive Header */}
          <div className="p-3.5 sm:p-4 border-b border-slate-150 flex items-center justify-between gap-3 bg-white/90 backdrop-blur-xs">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-slate-900 text-white rounded-xl shadow-xs">
                <Cpu className="w-5 h-5 text-indigo-400" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-900 font-display">
                    Executive Engineering Copilot
                  </h2>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <span>Live Telemetry</span>
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-medium hidden sm:block">
                  Principal Full-Stack & Hardware System Architect
                </p>
              </div>
            </div>

            {/* Header Controls */}
            <div className="flex items-center gap-1.5">
              {/* Language Selector */}
              <div className="flex items-center bg-slate-100 rounded-lg p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => handleSelectResponseLang('auto')}
                  className={cn("px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer", responseLang === 'auto' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500")}
                  title="Auto-detect language"
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectResponseLang('en')}
                  className={cn("px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer", responseLang === 'en' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500")}
                  title="Force English response"
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectResponseLang('ar')}
                  className={cn("px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer", responseLang === 'ar' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500")}
                  title="Force Arabic response"
                >
                  AR
                </button>
              </div>

              {/* Clear chat */}
              <button
                type="button"
                onClick={clearChat}
                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                title="Clear conversation"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick-Prompt Recommendation Strip */}
          <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50/70 overflow-x-auto no-scrollbar flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0 mr-1">
              Quick Inquiries:
            </span>
            {QUICK_PROMPTS.map((qp, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleSend(qp.prompt)}
                disabled={loading || isStreaming}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-250 text-slate-700 font-bold rounded-lg text-[11px] whitespace-nowrap transition-all cursor-pointer shadow-2xs shrink-0 disabled:opacity-50"
              >
                {qp.title}
              </button>
            ))}
          </div>

          {/* Messages Feed */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-4 my-auto">
                <div className="w-16 h-16 rounded-2xl bg-linear-to-tr from-slate-900 to-indigo-900 flex items-center justify-center text-white shadow-md">
                  <Cpu className="w-8 h-8 text-indigo-300" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Smart Pyramids Executive Copilot
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md leading-relaxed font-medium">
                    I am connected live to your application database. I can architect new hardware products, calculate BOM margins, detect and solve technical bottlenecks, and execute 1-click app actions.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-lg text-left pt-2">
                  {QUICK_PROMPTS.slice(0, 4).map((qp, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSend(qp.prompt)}
                      className="p-3 bg-white border border-slate-250 hover:border-indigo-400 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 transition-all cursor-pointer shadow-2xs group text-left"
                    >
                      <div className="font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">{qp.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">{qp.prompt}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => {
                const isBot = message.role === 'bot';

                // Extract clean text removing action blocks for standard text view
                const displayText = message.content.replace(/```action:[\s\S]*?```/g, '').trim();

                return (
                  <div key={message.id} className={cn("flex flex-col gap-1.5", isBot ? "items-start" : "items-end")}>
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        {isBot ? 'Executive AI Copilot' : (profile?.name || 'You')}
                      </span>
                      {message.latencyMs && (
                        <span className="text-[10px] text-slate-400 font-mono">
                          {(message.latencyMs / 1000).toFixed(1)}s
                        </span>
                      )}
                    </div>

                    <div className={cn(
                      "p-4 rounded-2xl max-w-[95%] sm:max-w-[88%] text-xs leading-relaxed text-left transition-all",
                      isBot 
                        ? "bg-slate-50 border border-slate-200/90 text-slate-800 shadow-2xs" 
                        : "bg-slate-900 text-white shadow-xs ml-auto"
                    )}>
                      {/* Attached files preview */}
                      {message.files && message.files.length > 0 && (
                        <div className="flex flex-wrap gap-2 mb-3 pb-2 border-b border-white/20">
                          {message.files.map((file, fIdx) => (
                            <div key={fIdx} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-semibold text-white">
                              <FileText className="w-3.5 h-3.5" />
                              <span className="max-w-[120px] truncate">{file.name}</span>
                              <span className="text-[9px] opacity-70">({file.sizeFormatted})</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Content rendering */}
                      <div className={cn("prose prose-xs max-w-none", isBot ? "text-slate-800" : "text-white prose-invert")}>
                        <ReactMarkdown 
                          remarkPlugins={[remarkGfm, remarkMath]} 
                          rehypePlugins={[rehypeKatex]}
                          components={markdownComponents}
                        >
                          {displayText || (message.isStreaming ? '...' : '')}
                        </ReactMarkdown>
                      </div>

                      {/* Embedded Interactive Action Proposals */}
                      {message.proposals && message.proposals.length > 0 && (
                        <div className="mt-3 pt-3 border-t border-slate-200 space-y-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1">
                            <Zap className="w-3.5 h-3.5" />
                            <span>Action Proposals Ready for Execution</span>
                          </div>
                          {message.proposals.map((prop) => (
                            <ActionProposalCard
                              key={prop.id}
                              proposal={prop}
                              currentUser={profile}
                              onExecuted={(updated) => {
                                setActionQueue(prev => [updated, ...prev.filter(p => p.id !== updated.id)]);
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Bot action toolbar */}
                    {isBot && !message.isStreaming && message.content && (
                      <div className="flex items-center gap-1 px-1">
                        <button
                          type="button"
                          onClick={() => copyToClipboard(displayText)}
                          className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          title="Copy text"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleSpeech(message.id, displayText)}
                          className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition-colors cursor-pointer"
                          title="Voice readout"
                        >
                          {speakingMessageId === message.id ? (
                            <Square className="w-3.5 h-3.5 text-rose-500 fill-current" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadAsFile(message.content)}
                          className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          title="Export as Markdown"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Attached Files Input Strip */}
          {attachedFiles.length > 0 && (
            <div className="px-4 py-2 border-t border-slate-100 bg-slate-50 flex flex-wrap gap-2">
              {attachedFiles.map((file, idx) => (
                <div key={idx} className="flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 shadow-2xs">
                  <FileText className="w-3.5 h-3.5 text-indigo-500" />
                  <span className="max-w-[140px] truncate">{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachedFiles(prev => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-rose-600 ml-1 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Chat Input Bar */}
          <div className="p-3.5 sm:p-4 border-t border-slate-200 bg-white">
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-250 rounded-2xl p-1.5 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent focus-within:bg-white transition-all shadow-xs">
              <input
                type="file"
                ref={fileInputRef}
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) processSelectedFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              {/* Attachment Button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || isStreaming}
                className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors cursor-pointer"
                title="Attach schematics, code, images, or documents"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {/* Speech Dictation Button */}
              <button
                type="button"
                onClick={toggleVoiceRecording}
                disabled={loading || isStreaming}
                className={cn(
                  "p-2 rounded-xl transition-all cursor-pointer",
                  isListening ? "bg-rose-500 text-white animate-pulse" : "text-slate-500 hover:text-indigo-600 hover:bg-indigo-50"
                )}
                title={isListening ? "Stop listening" : "Voice dictation"}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              {/* Text Input */}
              <input
                type="text"
                placeholder={isListening ? "Listening to your dictation..." : "Ask copilot to diagnose problems, build products, or analyze tech..."}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                disabled={loading || isStreaming}
                className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-slate-800 placeholder:text-slate-400 px-2 min-h-[38px]"
              />

              {/* Send or Stop Button */}
              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopGenerating}
                  className="p-2.5 bg-rose-500 hover:bg-rose-600 text-white rounded-xl transition-all shadow-xs cursor-pointer flex items-center gap-1 text-xs font-bold"
                  title="Stop generating"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={loading || (!input.trim() && attachedFiles.length === 0)}
                  className="p-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-all shadow-xs cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* RIGHT PANE: Interactive Artifact Canvas (~46% on desktop)                 */}
        {/* ========================================================================= */}
        <div className={cn(
          "w-full lg:w-[46%] xl:w-[44%] flex flex-col bg-slate-50/70 h-full overflow-hidden",
          mobileActiveView === 'chat' && "hidden lg:flex"
        )}>
          {/* Canvas Navigation Tabs */}
          <div className="p-3 border-b border-slate-200/80 bg-white flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveCanvasTab('diagnostics')}
                className={cn(
                  "px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                  activeCanvasTab === 'diagnostics' 
                    ? "bg-slate-900 text-white shadow-2xs" 
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                )}
              >
                <Wrench className="w-3.5 h-3.5 text-amber-400" />
                <span>Diagnostics & Fixes</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveCanvasTab('builder')}
                className={cn(
                  "px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                  activeCanvasTab === 'builder' 
                    ? "bg-slate-900 text-white shadow-2xs" 
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                )}
              >
                <Package className="w-3.5 h-3.5 text-emerald-400" />
                <span>Product Builder</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveCanvasTab('tech')}
                className={cn(
                  "px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                  activeCanvasTab === 'tech' 
                    ? "bg-slate-900 text-white shadow-2xs" 
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                )}
              >
                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                <span>Tech Architecture</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveCanvasTab('actions')}
                className={cn(
                  "px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                  activeCanvasTab === 'actions' 
                    ? "bg-slate-900 text-white shadow-2xs" 
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                )}
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Action Queue ({actionQueue.length})</span>
              </button>
            </div>
          </div>

          {/* Canvas Scrollable Content Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            {activeCanvasTab === 'diagnostics' && (
              <DiagnosticSolverPanel
                tasks={tasks}
                products={products}
                dailyReports={dailyReports}
                inventory={inventory}
                users={users}
                currentUser={profile}
                onExecuteProposal={(p) => {
                  setActionQueue(prev => [p, ...prev.filter(item => item.id !== p.id)]);
                }}
              />
            )}

            {activeCanvasTab === 'builder' && (
              <ProductBuilderCanvas
                currentUser={profile}
                onProductCreated={(prod) => {
                  toast.success(`Product ${prod?.name} is ready for testing!`);
                }}
              />
            )}

            {activeCanvasTab === 'tech' && (
              <AppTechInspector
                tasksCount={tasks.length}
                productsCount={products.length}
                reportsCount={dailyReports.length}
                usersCount={users.length}
                inventoryCount={inventory.length}
              />
            )}

            {activeCanvasTab === 'actions' && (
              <div className="space-y-3 text-left">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Interactive Action Queue & History
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-400 font-mono">
                    {actionQueue.length} items logged
                  </span>
                </div>

                {actionQueue.length === 0 ? (
                  <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl">
                    <Zap className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <h5 className="text-xs font-bold text-slate-700">No actions executed yet</h5>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-xs mx-auto">
                      Ask the copilot to solve bottlenecks or build products, and interactive execution cards will appear here.
                    </p>
                  </div>
                ) : (
                  actionQueue.map((prop) => (
                    <ActionProposalCard
                      key={prop.id}
                      proposal={prop}
                      currentUser={profile}
                      onExecuted={(updated) => {
                        setActionQueue(prev => [updated, ...prev.filter(p => p.id !== updated.id)]);
                      }}
                    />
                  ))
                )}
              </div>
            )}
          </div>
        </div>

      </div>
        </>
      )}

      {/* Auxiliary Modals */}
      {showImageStudio && (
        <ImageStudioModal
          isOpen={showImageStudio}
          onClose={() => setShowImageStudio(false)}
        />
      )}

      {isActionModalOpen && actionTaskDraft && (
        <AgentActionModal
          isOpen={isActionModalOpen}
          onClose={() => setIsActionModalOpen(false)}
          taskDraft={actionTaskDraft}
          onSuccess={() => {
            setIsActionModalOpen(false);
            toast.success('Task created from assistant!');
          }}
        />
      )}
    </div>
  );
}
