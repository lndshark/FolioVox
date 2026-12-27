import React, { useState } from 'react';
import { BookOpen, Loader2, ArrowRight, ShieldCheck } from 'lucide-react';
import type { AuthUser } from '../types.ts';

interface LoginScreenProps {
  needsSetup: boolean;
  envAdminEnabled: boolean;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

const STUDIO_IMAGE = '/src/assets/images/studio_empty_desk_1798337620745.jpg';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  needsSetup,
  envAdminEnabled,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? 'Administrator' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const body = needsSetup
        ? { username: username.trim(), displayName: displayName.trim(), password }
        : { username: username.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        setSubmitting(false);
        return;
      }

      onAuthenticated(data.token as string, data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the server.');
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#0B1120] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Form side */}
        <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              <span className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center">
                <BookOpen className="w-4 h-4" />
              </span>
              FolioVox
            </div>

            <div>
              <h1 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                {needsSetup ? 'Create your admin account' : 'Sign in to your library'}
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {needsSetup
                  ? 'First-run setup: claim this self-hosted instance with an administrator login. You can add more listeners later in Settings.'
                  : 'Enter your account credentials to manage EPUB conversions, voices, and offline downloads.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="auth-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Username
                </label>
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                />
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="auth-display" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Display name
                  </label>
                  <input
                    id="auth-display"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Administrator"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  required
                  minLength={needsSetup ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={needsSetup ? 'At least 6 characters' : 'Enter password'}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                />
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="auth-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Confirm password
                  </label>
                  <input
                    id="auth-confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                  />
                </div>
              )}

              {error && (
                <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : needsSetup ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                {needsSetup ? 'Create admin & continue' : 'Sign in'}
              </button>
            </form>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            {envAdminEnabled
              ? 'Environment admin login is active via ADMIN_PASSWORD.'
              : 'Passwords are salted and hashed server-side with scrypt.'}
          </div>
        </div>

        {/* Visual side */}
        <div className="hidden lg:block lg:col-span-6 relative bg-slate-200 dark:bg-slate-800">
          <img
            src={STUDIO_IMAGE}
            alt="Open book beside studio headphones on a quiet listening desk"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent flex items-end p-8">
            <div className="space-y-1.5 text-white max-w-sm">
              <p className="font-serif text-xl font-semibold leading-snug">
                Your private audiobook studio.
              </p>
              <p className="text-xs text-slate-200/90 leading-relaxed">
                Stream chapters on the fly, convert EPUBs in batches, clone custom voices, and cache audiobooks offline.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
