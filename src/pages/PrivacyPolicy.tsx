import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck, Lock, HardDrive, Trash2, Mail } from 'lucide-react';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-[#070D19] text-slate-200 relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(32,152,208,0.14),transparent_45%),radial-gradient(circle_at_85%_85%,rgba(15,23,42,0.9),transparent_55%)]" />

      <div className="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900/80 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white hover:border-[#2098D0]/50 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/30 text-[#5CC2F2] text-[10px] font-bold uppercase tracking-wider">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Official Policy</span>
          </span>
        </div>

        <article className="bg-[#0F172A]/90 backdrop-blur-xl rounded-3xl border border-slate-800/90 shadow-2xl shadow-black/40 p-6 sm:p-10 space-y-8">
          <header className="border-b border-slate-800 pb-6 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#5CC2F2]">
              Smart Pyramids LLC • Assiut, Egypt
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Privacy Policy — Smart Pyramids Lab
            </h1>
            <p className="text-xs text-slate-400">
              Last updated: December 27, 2026
            </p>
          </header>

          <section className="space-y-3 text-sm leading-relaxed text-slate-300">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
              <span>1. Overview &amp; Scope</span>
            </h2>
            <p>
              <strong>Smart Pyramids Lab</strong> is an internal R&amp;D engineering management portal operated by{' '}
              <strong>Smart Pyramids LLC</strong> (Assiut, Egypt). It is used exclusively by authorized company
              engineers, hardware/firmware specialists, and administrators to manage product lifecycles, daily
              engineering reports, pilot quality control, inventory, and shared technical documentation.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-slate-300">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#38BDF8]" />
              <span>2. Information We Collect</span>
            </h2>
            <ul className="list-disc pl-5 space-y-2 text-slate-300">
              <li>
                <strong>Account Identity (Firebase Authentication):</strong> When signing in with Google, we receive
                your email address, display name, and account UID to verify team membership and apply role-based access
                controls.
              </li>
              <li>
                <strong>Workspace &amp; Engineering Data (Cloud Firestore):</strong> Tasks, daily engineering logs,
                product specifications, DVT/PVT test records, inventory transactions, and team chat messages created
                within the portal.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-slate-300">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#38BDF8]" />
              <span>3. Google Drive API Usage &amp; Limited Use</span>
            </h2>
            <p>
              With explicit administrator consent, Smart Pyramids Lab connects to a shared Google Drive account via the
              Google Drive API solely to:
            </p>
            <ul className="list-disc pl-5 space-y-2 text-slate-300">
              <li>Browse folders and preview engineering documents, schematics, and reports inside the portal.</li>
              <li>Upload team files and archive daily engineering report PDFs into the designated project folder.</li>
            </ul>
            <p className="text-xs text-slate-400 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
              OAuth offline refresh tokens used for persistent team Drive access are encrypted at rest with{' '}
              <strong>AES-256-GCM</strong> on the server. Smart Pyramids Lab&apos;s use and transfer of information
              received from Google APIs adheres strictly to the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#5CC2F2] hover:underline font-semibold"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements. We never sell Google user data, use it for advertising, or
              share it with unauthorized third parties.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-slate-300">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-[#38BDF8]" />
              <span>4. Data Retention, Security &amp; Revocation</span>
            </h2>
            <p>
              Access to portal data is restricted to active, approved Smart Pyramids Lab team members enforced by
              Firebase Authentication and Cloud Firestore Security Rules. All traffic is transmitted over HTTPS.
            </p>
            <p>
              An authorized user or administrator may revoke Google Drive access at any time through{' '}
              <a
                href="https://myaccount.google.com/permissions"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#5CC2F2] hover:underline font-semibold"
              >
                Google Account Permissions
              </a>{' '}
              or request account and data review/deletion by contacting our administrator below.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-slate-300 border-t border-slate-800 pt-6">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#38BDF8]" />
              <span>5. Contact</span>
            </h2>
            <p>
              For privacy questions, access requests, or data deletion inquiries, contact Smart Pyramids LLC:
            </p>
            <ul className="space-y-1 text-slate-300 text-xs sm:text-sm">
              <li>
                <strong>Admin / Support Email:</strong>{' '}
                <a href="mailto:wrenad24@gmail.com" className="text-[#5CC2F2] hover:underline">
                  wrenad24@gmail.com
                </a>
              </li>
              <li>
                <strong>Company Email:</strong>{' '}
                <a href="mailto:info@smartpyramids.com" className="text-[#5CC2F2] hover:underline">
                  info@smartpyramids.com
                </a>
              </li>
              <li>
                <strong>Website:</strong>{' '}
                <a
                  href="https://smartpyramids.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#5CC2F2] hover:underline"
                >
                  https://smartpyramids.com
                </a>
              </li>
            </ul>
          </section>
        </article>

        <div className="mt-6 text-center">
          <Link to="/login" className="text-xs font-semibold text-slate-400 hover:text-[#5CC2F2] transition-colors">
            ← Return to Smart Pyramids Lab Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
