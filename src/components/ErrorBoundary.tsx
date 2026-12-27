import React, { Component, ErrorInfo, ReactNode } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  Database,
  Home,
  ExternalLink,
  RotateCcw,
  Terminal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  extractFirestoreErrorMeta,
  FIRESTORE_DATABASE_ID,
  FIRESTORE_PRICING_URL,
  FIRESTORE_UPGRADE_URL,
  getFirestoreDiagnosticsSnapshot,
  logFirestoreEvent,
} from '../lib/firestoreDiagnostics';

interface Props {
  children: ReactNode;
  scope?: 'app' | 'route';
}

interface ParsedFirestoreError {
  error: string;
  operationType?: string;
  path?: string | null;
  authInfo?: {
    userId?: string;
    email?: string;
  };
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isRestoring: boolean;
  showLogs: boolean;
}

function parseFirestorePayload(error: Error | null): ParsedFirestoreError | null {
  if (!error?.message) return null;
  const trimmed = error.message.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as ParsedFirestoreError;
    if (parsed && typeof parsed.error === 'string' && ('operationType' in parsed || 'path' in parsed)) {
      return parsed;
    }
  } catch {
    // Not structured JSON
  }
  return null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    isRestoring: false,
    showLogs: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error, errorInfo: null, isRestoring: false };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught React application error:', error, errorInfo);
    const meta = extractFirestoreErrorMeta(error);
    const parsed = parseFirestorePayload(error);
    logFirestoreEvent({
      level: 'error',
      source: 'ErrorBoundary',
      operation: parsed?.operationType || 'render',
      path: parsed?.path || 'react-tree',
      code: meta.code,
      message: meta.message,
    });
    this.setState({ errorInfo });
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      isRestoring: false,
      showLogs: false,
    });
  };

  private handleReload = () => {
    window.location.href = '/';
  };

  private handleRestoreDatabase = async () => {
    try {
      this.setState({ isRestoring: true });
      const { restoreCompleteDatabase } = await import('../lib/databaseRecovery');
      await restoreCompleteDatabase();
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (e) {
      console.error('Recovery failed:', e);
    } finally {
      this.setState({ isRestoring: false });
    }
  };

  public render() {
    if (this.state.hasError) {
      const parsedFs = parseFirestorePayload(this.state.error);
      const meta = extractFirestoreErrorMeta(this.state.error);
      const isQuota = meta.category === 'quota_exceeded';
      const isPermission = meta.category === 'permission_denied';
      const isOffline = meta.category === 'offline';
      const diagnostics = getFirestoreDiagnosticsSnapshot();
      const isRouteScope = this.props.scope === 'route';

      return (
        <div
          className={
            isRouteScope
              ? 'w-full py-10 px-4 flex items-center justify-center'
              : 'min-h-screen bg-slate-900 text-white flex items-center justify-center p-6'
          }
        >
          <div className="max-w-2xl w-full bg-slate-900 text-white border border-slate-700/80 rounded-3xl p-6 sm:p-8 shadow-2xl">
            <div className="w-14 h-14 bg-rose-500/20 text-rose-400 rounded-2xl flex items-center justify-center mb-5 mx-auto border border-rose-500/30">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <h1 className="text-xl sm:text-2xl font-black text-center text-white mb-2.5">
              {isQuota
                ? 'Firestore Daily Read Quota Exceeded'
                : isPermission
                  ? 'Firestore Access Denied'
                  : isOffline
                    ? 'Firestore Connection Offline'
                    : 'Application Encountered an Unexpected Error'}
            </h1>

            <p className="text-slate-300 text-center text-sm leading-relaxed mb-5">
              {isQuota
                ? `Firestore database ${FIRESTORE_DATABASE_ID} has exhausted its free daily read quota. Your data is safe — quota resets tomorrow, or you can upgrade the database in Firebase Console.`
                : isPermission
                  ? 'A Firestore read or write was blocked by security rules. Review the operation details and signed-in account below.'
                  : isOffline
                    ? 'The client could not reach Firestore. Verify network connectivity and Firebase configuration.'
                    : 'A runtime error occurred while rendering this view. Inspect the connection diagnostics below or try recovering.'}
            </p>

            {/* Structured Error Details */}
            {this.state.error && (
              <div className="bg-slate-950/90 p-4 rounded-xl text-left font-mono text-xs text-rose-300 mb-5 max-h-44 overflow-y-auto border border-slate-800 space-y-1.5">
                {parsedFs ? (
                  <>
                    <div>
                      <span className="text-slate-400">code:</span> {meta.code}
                    </div>
                    <div>
                      <span className="text-slate-400">operation:</span> {parsedFs.operationType}
                    </div>
                    <div>
                      <span className="text-slate-400">path:</span> {parsedFs.path || '(none)'}
                    </div>
                    {parsedFs.authInfo?.email && (
                      <div>
                        <span className="text-slate-400">user:</span> {parsedFs.authInfo.email}
                      </div>
                    )}
                    <div className="pt-1 border-t border-slate-800 text-rose-200 break-words">
                      {parsedFs.error}
                    </div>
                  </>
                ) : (
                  <div className="break-words">{this.state.error.toString()}</div>
                )}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              {isQuota ? (
                <>
                  <a
                    href={FIRESTORE_UPGRADE_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm transition-all shadow-lg shadow-rose-600/25"
                  >
                    <span>Upgrade Firestore Database</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <a
                    href={FIRESTORE_PRICING_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-bold text-sm transition-all"
                  >
                    <span>Spark Tier Quotas</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={this.handleReset}
                    className="flex-1 flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm transition-all shadow-lg shadow-indigo-600/30 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Try Again</span>
                  </button>
                  <button
                    type="button"
                    onClick={this.handleReload}
                    className="flex-1 flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 font-bold text-sm transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Reload Application</span>
                  </button>
                </>
              )}
            </div>

            {isQuota && (
              <div className="mt-2.5 flex gap-2.5">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry View</span>
                </button>
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-all cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reload App</span>
                </button>
              </div>
            )}

            {/* Collapsible Connection Diagnostics Log */}
            <div className="mt-5 pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => this.setState((s) => ({ showLogs: !s.showLogs }))}
                className="w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>
                    Firestore Connection Log ({diagnostics.logs.length} events • Status:{' '}
                    {diagnostics.overallStatus})
                  </span>
                </span>
                {this.state.showLogs ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {this.state.showLogs && (
                <div className="mt-3 bg-slate-950 rounded-xl p-3 max-h-44 overflow-y-auto font-mono text-[11px] space-y-1 border border-slate-800">
                  {diagnostics.logs.length === 0 ? (
                    <p className="text-slate-500">No Firestore connection events recorded.</p>
                  ) : (
                    diagnostics.logs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2 text-slate-300">
                        <span className="text-slate-500 shrink-0">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-rose-400 font-bold shrink-0'
                              : 'text-emerald-400 shrink-0'
                          }
                        >
                          [{entry.code}]
                        </span>
                        <span className="text-sky-400 shrink-0">{entry.path}</span>
                        <span className="break-words min-w-0">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {!isQuota && (
              <div className="mt-5 pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
                <a
                  href="/"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>Back to Home</span>
                </a>
                <button
                  type="button"
                  onClick={this.handleRestoreDatabase}
                  disabled={this.state.isRestoring}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 disabled:opacity-60 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{this.state.isRestoring ? 'Restoring...' : 'Restore Database'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
