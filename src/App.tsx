import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppDataProvider } from './contexts/AppDataContext';
import { loginWithGoogle } from './firebase';
import Layout from './components/Layout';
import { Loader2, ShieldAlert, X } from 'lucide-react';
import toast, { Toaster } from 'react-hot-toast';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Products = lazy(() => import('./pages/Products'));
const ProjectsTab = lazy(() => import('./components/ProjectsTab'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Reports = lazy(() => import('./pages/Reports'));
const Team = lazy(() => import('./pages/Team'));
const Files = lazy(() => import('./pages/Files'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Chat = lazy(() => import('./pages/Chat'));
const Inventory = lazy(() => import('./pages/Inventory'));
const ActivityLogPage = lazy(() => import('./pages/ActivityLog'));
const GtmTimeline = lazy(() => import('./pages/GtmTimeline'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));

function PageLoader() {
  return (
    <div className="flex flex-col items-center justify-center py-24 gap-3" role="status" aria-live="polite">
      <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-primary" />
      <p className="text-xs font-semibold text-slate-400">Loading view...</p>
    </div>
  );
}

function ProtectedRoute({ children, requireAdmin = false, requireHardware = false }: { children: React.ReactNode, requireAdmin?: boolean, requireHardware?: boolean }) {
  const { user, profile, loading, isAdmin, isHardware } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <div className="flex flex-col items-center gap-3">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary"></div>
          <p className="text-xs font-semibold text-slate-400">Loading Smart Pyramids Lab...</p>
        </div>
      </div>
    );
  }

  if (!user || !profile || profile.isBlocked) {
    return <Navigate to="/login" replace />;
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/" replace />;
  }
  
  if (requireHardware && !isAdmin && !isHardware) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function Login() {
  const { user, profile, loading, blockedMessage, clearBlockedMessage } = useAuth();
  const [isSigningIn, setIsSigningIn] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);

  if (loading || (user && !profile)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary"></div>
          <p className="text-xs font-semibold text-slate-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (user && profile && !profile.isBlocked) {
    return <Navigate to="/" replace />;
  }

  const handleSecureGoogleLogin = async () => {
    try {
      setIsSigningIn(true);
      setAuthError(null);
      clearBlockedMessage();
      await loginWithGoogle();
    } catch (err: any) {
      console.error('Sign in error:', err);
      if (err?.code === 'auth/popup-closed-by-user') {
        toast('Sign-in cancelled', { icon: 'ℹ️' });
      } else if (err?.code === 'auth/popup-blocked') {
        const msg = 'Popup was blocked by your browser. Please allow popups and try again.';
        setAuthError(msg);
        toast.error(msg);
      } else {
        const msg = err?.message || 'Unable to sign in. Please try again.';
        setAuthError(msg);
        toast.error(msg);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-[#070D19] px-4 py-10 overflow-hidden">
      {/* Subtle SPX radial ambiance */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(32,152,208,0.16),transparent_45%),radial-gradient(circle_at_80%_80%,rgba(15,23,42,0.9),transparent_55%)]" />
      <div className="relative z-10 w-full max-w-md">
        <div className="bg-[#0F172A]/90 backdrop-blur-xl p-7 sm:p-9 rounded-3xl shadow-2xl shadow-black/50 border border-slate-800/90 flex flex-col items-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/30 text-[#5CC2F2] text-[11px] font-bold tracking-wider uppercase mb-5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#2098D0] animate-pulse" />
            <span>Smart Pyramids • SPX Lab</span>
          </div>

          <h1 className="text-2xl font-extrabold text-white tracking-tight text-center">
            Smart Pyramids Lab
          </h1>
          <p className="text-xs text-slate-400 text-center mt-1.5 mb-6 leading-relaxed max-w-xs">
            R&amp;D Engineering Portal — Hardware Lifecycle, Daily Reports, Pilot QC &amp; Team Operations
          </p>

          {blockedMessage && (
            <div className="w-full mb-5 p-4 bg-rose-950/60 border border-rose-500/40 rounded-2xl text-left">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <h3 className="text-xs font-extrabold text-rose-200 uppercase tracking-wide">
                    Sign-In Access Restricted
                  </h3>
                  <p className="text-xs font-medium text-rose-300 mt-1 leading-relaxed">
                    {blockedMessage}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearBlockedMessage}
                  className="p-1 text-rose-400 hover:text-rose-200 rounded-lg transition-colors cursor-pointer"
                  aria-label="Dismiss notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div className="w-full mb-4 p-3 bg-rose-950/60 border border-rose-500/40 rounded-xl text-xs font-semibold text-rose-300 text-center">
              {authError}
            </div>
          )}

          <button
            onClick={handleSecureGoogleLogin}
            disabled={isSigningIn}
            className="w-full flex items-center justify-center gap-3 py-3.5 px-6 bg-white hover:bg-slate-100 active:scale-[0.99] text-slate-900 text-sm font-bold rounded-2xl shadow-lg shadow-black/20 transition-all duration-150 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {isSigningIn ? (
              <span className="flex items-center gap-2.5 text-[#2098D0]">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Signing in...</span>
              </span>
            ) : (
              <>
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>Sign in with Google</span>
              </>
            )}
          </button>

          <div className="mt-6 pt-5 border-t border-slate-800/80 w-full flex flex-wrap items-center justify-center gap-3 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
            <span>EVT / DVT / PVT</span>
            <span className="text-slate-700">•</span>
            <span>SPX-Bus</span>
            <span className="text-slate-700">•</span>
            <Link to="/privacy" className="hover:text-[#5CC2F2] transition-colors">
              Privacy Policy
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppRoutes() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route
          path="gtm-timeline"
          element={
            <ProtectedRoute requireAdmin>
              <GtmTimeline />
            </ProtectedRoute>
          }
        />
        <Route
          path="projects-pitches"
          element={
            <ProtectedRoute requireAdmin>
              <div className="animate-fade-in relative z-10 w-full max-w-7xl mx-auto h-full">
                <ProjectsTab />
              </div>
            </ProtectedRoute>
          }
        />
        <Route
          path="products"
          element={
            <ProtectedRoute>
              <Products />
            </ProtectedRoute>
          }
        />
        <Route
          path="team"
          element={
            <ProtectedRoute>
              <Team />
            </ProtectedRoute>
          }
        />
        <Route
          path="performance-analytics"
          element={
            <ProtectedRoute requireAdmin>
              <Navigate to="/assistant?tab=performance" replace />
            </ProtectedRoute>
          }
        />
        <Route
          path="inventory"
          element={
            <ProtectedRoute requireHardware>
              <Inventory />
            </ProtectedRoute>
          }
        />
        <Route
          path="pricing"
          element={
            <ProtectedRoute requireAdmin>
              <Navigate to="/products?tab=pricing" replace />
            </ProtectedRoute>
          }
        />
        <Route path="tasks" element={<Tasks />} />
        <Route path="chat" element={<Chat />} />
        <Route path="files" element={<Files />} />
        <Route path="reports" element={<Reports />} />
        <Route path="weekly-progress" element={<Navigate to="/reports?tab=weekly" replace />} />
        <Route path="product-stages" element={<Navigate to="/products?tab=stages" replace />} />
        <Route
          path="activity-log"
          element={
            <ProtectedRoute requireAdmin>
              <ActivityLogPage />
            </ProtectedRoute>
          }
        />
        <Route path="assistant" element={<Assistant />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppDataProvider>
        <BrowserRouter>
          <Toaster position="top-right" />
          <AppRoutes />
        </BrowserRouter>
      </AppDataProvider>
    </AuthProvider>
  );
}
