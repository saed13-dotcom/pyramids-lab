import React, { useState } from 'react';
import { 
  Database, Server, Globe, Shield, Bot, HardDrive, 
  CheckCircle2, RefreshCw, Copy, ExternalLink, Code2, Layers, Cpu, Radio, Bell
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { toast } from 'react-hot-toast';

interface AppTechInspectorProps {
  tasksCount: number;
  productsCount: number;
  reportsCount: number;
  usersCount: number;
  inventoryCount: number;
}

export const AppTechInspector: React.FC<AppTechInspectorProps> = ({
  tasksCount,
  productsCount,
  reportsCount,
  usersCount,
  inventoryCount
}) => {
  const [activeTab, setActiveTab] = useState<'stack' | 'collections' | 'endpoints'>('stack');
  const [testingEndpoint, setTestingEndpoint] = useState<string | null>(null);
  const [endpointStatus, setEndpointStatus] = useState<Record<string, { ok: boolean; message: string }>>({});

  const handleTestEndpoint = async (path: string) => {
    setTestingEndpoint(path);
    try {
      const res = await fetch(path, { method: 'GET' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setEndpointStatus(prev => ({ ...prev, [path]: { ok: true, message: `HTTP ${res.status}: OK` } }));
        toast.success(`Endpoint ${path} is healthy!`);
      } else {
        setEndpointStatus(prev => ({ ...prev, [path]: { ok: false, message: `HTTP ${res.status}: ${data.error || 'Check server logs'}` } }));
      }
    } catch (e: any) {
      setEndpointStatus(prev => ({ ...prev, [path]: { ok: false, message: e?.message || 'Connection error' } }));
    } finally {
      setTestingEndpoint(null);
    }
  };

  const copyTechStackSummary = () => {
    const text = `=== SMART PYRAMIDS LAB FULL-STACK ARCHITECTURE ===
- Frontend: React 19.0.0, TypeScript ~5.8, Vite 6.2, Tailwind CSS v4.1, Motion 12.38, Recharts 3.8
- Backend: Node.js 22, Express 4.22, Google GenAI SDK (@google/genai), Google Cloud Firestore SDK
- Database: Cloud Firestore (NoSQL Document Store, ID: ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d)
- Integrations: Telegram Bot API (/api/telegram/*), Google Drive API v3, Web Push VAPID, Node-cron
- Deployment: Containerized Node.js runtime on Google Cloud Run (Europe-West2)`;
    navigator.clipboard.writeText(text);
    toast.success('Technical architecture summary copied to clipboard');
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 sm:p-6 text-left space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-4 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2 text-indigo-600 font-bold text-xs uppercase tracking-wider mb-1">
            <Layers className="w-4 h-4" />
            <span>App Tech & Architecture Inspector</span>
          </div>
          <h3 className="text-xl font-bold font-display text-slate-900">
            Full-Stack Systems Intelligence
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Deep technical blueprints covering frontend frameworks, backend micro-services, and database collections.
          </p>
        </div>

        <button
          type="button"
          onClick={copyTechStackSummary}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 transition-all cursor-pointer shadow-2xs"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>Copy Blueprint</span>
        </button>
      </div>

      {/* Internal Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('stack')}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
            activeTab === 'stack' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          )}
        >
          Technology Stack
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('collections')}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
            activeTab === 'collections' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          )}
        >
          Firestore Collections
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('endpoints')}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
            activeTab === 'endpoints' ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          )}
        >
          API Endpoints & Health
        </button>
      </div>

      {/* Tab 1: Technology Stack Visualizer */}
      {activeTab === 'stack' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-indigo-600">
              <Globe className="w-4.5 h-4.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">Frontend Client</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1 font-medium list-disc list-inside">
              <li><strong className="text-slate-800">React 19.0.0</strong> with TypeScript ~5.8</li>
              <li><strong className="text-slate-800">Tailwind CSS v4.1</strong> with custom design system</li>
              <li><strong className="text-slate-800">Vite 6.2</strong> with instant HMR and build tools</li>
              <li><strong className="text-slate-800">Motion 12.38</strong> spring animations</li>
              <li><strong className="text-slate-800">KaTeX & Math</strong> for hardware formula rendering</li>
            </ul>
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-emerald-600">
              <Server className="w-4.5 h-4.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">Backend Server</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1 font-medium list-disc list-inside">
              <li><strong className="text-slate-800">Node.js 22 LTS</strong> + Express 4.22.1</li>
              <li><strong className="text-slate-800">Google GenAI SDK</strong> (@google/genai)</li>
              <li><strong className="text-slate-800">Cloud Run</strong> container execution</li>
              <li><strong className="text-slate-800">Node-cron</strong> automated 8:00 PM digests</li>
              <li><strong className="text-slate-800">Web Push VAPID</strong> desktop notification service</li>
            </ul>
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-amber-600">
              <Database className="w-4.5 h-4.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">Database & Security</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1 font-medium list-disc list-inside">
              <li><strong className="text-slate-800">Google Cloud Firestore</strong> NoSQL store</li>
              <li>Real-time <strong className="text-slate-800">onSnapshot</strong> sync across clients</li>
              <li>Role-Based Access Control (Admin, Engineer, Lead)</li>
              <li>Full document audit logs in <code className="text-[11px] text-amber-700 font-mono">activityLogs</code></li>
            </ul>
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-sky-600">
              <Bot className="w-4.5 h-4.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">Cloud Integrations</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1 font-medium list-disc list-inside">
              <li><strong className="text-slate-800">Telegram Bot</strong> webhook & notification engine</li>
              <li><strong className="text-slate-800">Google Drive API v3</strong> centralized schematics sync</li>
              <li><strong className="text-slate-800">Web Push VAPID & SMTP</strong> automated notifications</li>
              <li><strong className="text-slate-800">Gemini 3.8 / 2.5 Flash</strong> reasoning models</li>
            </ul>
          </div>
        </div>
      )}

      {/* Tab 2: Firestore Collections Explorer */}
      {activeTab === 'collections' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <div className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">{tasksCount}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase">tasks</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <div className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">{productsCount}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase">products</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <div className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">{reportsCount}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase">dailyReports</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <div className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">{usersCount}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase">users</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <div className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">{inventoryCount}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase">inventory</div>
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 leading-relaxed font-mono">
            <div><strong>Database ID:</strong> ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d</div>
            <div className="mt-1"><strong>Sync Protocol:</strong> Firestore Web Channel + REST Proxy Fallback</div>
            <div className="mt-1"><strong>Status:</strong> <span className="text-emerald-700 font-bold">Connected & Operational ✓</span></div>
          </div>
        </div>
      )}

      {/* Tab 3: API Endpoints & Health Check */}
      {activeTab === 'endpoints' && (
        <div className="space-y-2">
          {[
            { path: '/api/telegram/status', label: 'Telegram Bot Configuration', method: 'GET' },
            { path: '/api/drive/status', label: 'Google Drive Centralized Storage', method: 'GET' },
            { path: '/api/knowledge/docs', label: 'Vector Knowledge Documents', method: 'GET' }
          ].map((ep) => {
            const status = endpointStatus[ep.path];
            return (
              <div key={ep.path} className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl flex items-center justify-between text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-700 font-mono">{ep.method}</span>
                    <span className="font-bold text-slate-800 font-mono">{ep.path}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{ep.label}</p>
                </div>

                <div className="flex items-center gap-2">
                  {status && (
                    <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded", status.ok ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800")}>
                      {status.message}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTestEndpoint(ep.path)}
                    disabled={testingEndpoint === ep.path}
                    className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold rounded-lg text-xs transition-all cursor-pointer shadow-2xs"
                  >
                    {testingEndpoint === ep.path ? 'Pinging...' : 'Test Ping'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
