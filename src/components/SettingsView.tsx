import React, { useCallback, useEffect, useState } from 'react';
import {
  FolderOpen,
  Users,
  SlidersHorizontal,
  Save,
  Loader2,
  UserPlus,
  Trash2,
  KeyRound,
  Check,
  ShieldAlert,
} from 'lucide-react';
import type {
  AppSettings,
  AuthUser,
  NarrationStyleId,
  StorageStats,
  StylePreset,
  UserRole,
  VoiceId,
  VoiceOption,
} from '../types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatBytes } from '../lib/format.ts';

interface SettingsViewProps {
  currentUser: AuthUser;
  voices: VoiceOption[];
  styles: StylePreset[];
  onNotify: (message: string, type?: 'info' | 'error') => void;
  onSettingsSaved: (settings: AppSettings) => void;
}

type SettingsTab = 'storage' | 'defaults' | 'users';

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  voices,
  styles,
  onNotify,
  onSettingsSaved,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const [tab, setTab] = useState<SettingsTab>('storage');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [migrateData, setMigrateData] = useState(true);

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [envAdminEnabled, setEnvAdminEnabled] = useState(false);
  const [envAdminUsername, setEnvAdminUsername] = useState<string | null>(null);

  // Add user form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('listener');
  const [creatingUser, setCreatingUser] = useState(false);

  // Reset password inline state
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');

  const loadData = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [sRes, uRes] = await Promise.all([
        apiFetch('/api/settings'),
        apiFetch('/api/users'),
      ]);
      if (sRes.ok) {
        const sData = await sRes.json();
        setSettings(sData.settings as AppSettings);
        setStorage(sData.storage as StorageStats);
      }
      if (uRes.ok) {
        const uData = await uRes.json();
        setUsers((uData.users as AuthUser[]) || []);
        setEnvAdminEnabled(Boolean(uData.envAdminEnabled));
        setEnvAdminUsername(uData.envAdminUsername || null);
      }
    } catch {
      onNotify('Could not load server settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataDir: settings.dataDir,
          migrateData,
          maxUploadMb: settings.maxUploadMb,
          maxBatchFiles: settings.maxBatchFiles,
          defaultVoice: settings.defaultVoice,
          defaultStyle: settings.defaultStyle,
          defaultSpeed: settings.defaultSpeed,
          defaultPitch: settings.defaultPitch,
          autoCacheOffline: settings.autoCacheOffline,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Failed to save settings.', 'error');
        setSaving(false);
        return;
      }
      setSettings(data.settings as AppSettings);
      setStorage(data.storage as StorageStats);
      onSettingsSaved(data.settings as AppSettings);
      onNotify('Settings saved.');
    } catch {
      onNotify('Network error while saving settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          password: newPassword,
          role: newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not create user.', 'error');
        setCreatingUser(false);
        return;
      }
      setUsers(data.users as AuthUser[]);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('listener');
      onNotify(`Created user "${data.user.username}".`);
    } catch {
      onNotify('Network error while creating user.', 'error');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleToggle = async (user: AuthUser) => {
    const nextRole: UserRole = user.role === 'admin' ? 'listener' : 'admin';
    try {
      const res = await apiFetch(`/api/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not update role.', 'error');
        return;
      }
      setUsers(data.users as AuthUser[]);
      onNotify(`Updated ${user.username} to ${nextRole}.`);
    } catch {
      onNotify('Failed to update user role.', 'error');
    }
  };

  const handleResetPassword = async (userId: string) => {
    if (resetPasswordValue.length < 6) {
      onNotify('New password must be at least 6 characters.', 'error');
      return;
    }
    try {
      const res = await apiFetch(`/api/users/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: resetPasswordValue }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not reset password.', 'error');
        return;
      }
      setResetUserId(null);
      setResetPasswordValue('');
      onNotify('Password updated. Active sessions for that user were signed out.');
    } catch {
      onNotify('Failed to reset password.', 'error');
    }
  };

  const handleDeleteUser = async (user: AuthUser) => {
    try {
      const res = await apiFetch(`/api/users/${user.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not delete user.', 'error');
        return;
      }
      setUsers(data.users as AuthUser[]);
      onNotify(`Deleted user "${user.username}".`);
    } catch {
      onNotify('Failed to delete user.', 'error');
    }
  };

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Signed in as {currentUser.displayName} ({currentUser.username}) · Listener account
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 flex items-start gap-4">
          <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Administrator access required
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Changing <code className="font-mono text-xs">DATA_DIR</code>, upload limits, server defaults, and user accounts requires an administrator role.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure storage paths, default narration parameters, and user accounts.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start sm:self-auto">
          {(
            [
              ['storage', 'Storage & Paths', FolderOpen],
              ['defaults', 'Narration Defaults', SlidersHorizontal],
              ['users', 'Users', Users],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading || !settings ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading settings...
        </div>
      ) : tab === 'storage' ? (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Library storage directory
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Controls where uploaded EPUBs, extracted covers, generated chapter M4Bs, custom voice samples, and uploaded voice models are saved.
              </p>
            </div>

            <div>
              <label htmlFor="setting-data-dir" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                DATA_DIR path
              </label>
              <input
                id="setting-data-dir"
                type="text"
                value={settings.dataDir}
                onChange={(e) => setSettings({ ...settings, dataDir: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              />
              {storage && (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Config directory stays at <code className="font-mono">{storage.configDir}</code> so changing <code className="font-mono">DATA_DIR</code> persists safely.
                  {storage.writable ? ' · Writable' : ' · Read-only'}
                </p>
              )}
            </div>

            <label className="flex items-center gap-3 cursor-pointer select-none">
              <button
                type="button"
                role="checkbox"
                aria-checked={migrateData}
                onClick={() => setMigrateData((v) => !v)}
                className={`w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                  migrateData
                    ? 'bg-[#0F766E] border-[#0F766E] text-white'
                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                }`}
              >
                {migrateData && <Check className="w-3.5 h-3.5" />}
              </button>
              <span className="text-sm text-slate-700 dark:text-slate-300">
                Copy existing books, audio files, and custom voices when changing DATA_DIR
              </span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label htmlFor="setting-max-mb" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Max EPUB upload size (MB)
                </label>
                <input
                  id="setting-max-mb"
                  type="number"
                  min={5}
                  max={500}
                  value={settings.maxUploadMb}
                  onChange={(e) => setSettings({ ...settings, maxUploadMb: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="setting-max-batch" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Max files per batch upload
                </label>
                <input
                  id="setting-max-batch"
                  type="number"
                  min={1}
                  max={50}
                  value={settings.maxBatchFiles}
                  onChange={(e) => setSettings({ ...settings, maxBatchFiles: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save storage settings
              </button>
            </div>
          </section>

          {storage && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Disk usage
                </h2>
                <span className="font-mono text-sm tabular-nums font-medium text-[#0F766E] dark:text-teal-400">
                  {formatBytes(storage.totalBytes)} total
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800">
                {[
                  ['Audio M4Bs', storage.audioBytes],
                  ['EPUB sources', storage.epubsBytes],
                  ['Voice models', storage.modelsBytes],
                  ['Voice samples', storage.voicesBytes],
                  ['Cover art', storage.coversBytes],
                ].map(([label, bytes]) => (
                  <div key={label as string} className="pt-2 sm:pt-0 sm:px-4 first:pl-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
                    <p className="mt-1 font-mono text-sm tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatBytes(bytes as number)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </form>
      ) : tab === 'defaults' ? (
        <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Default narration settings
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Applied automatically to newly uploaded books and batch conversions.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="def-voice" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default voice
              </label>
              <select
                id="def-voice"
                value={settings.defaultVoice}
                onChange={(e) => setSettings({ ...settings, defaultVoice: e.target.value as VoiceId })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.genderLabel}
                    {v.kind === 'clone' ? ' (Clone)' : v.kind === 'model' ? ' (Model)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="def-style" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default delivery style
              </label>
              <select
                id="def-style"
                value={settings.defaultStyle}
                onChange={(e) => setSettings({ ...settings, defaultStyle: e.target.value as NarrationStyleId })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="def-speed" className="font-medium text-slate-700 dark:text-slate-300">
                  Default speed
                </label>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {settings.defaultSpeed.toFixed(2)}×
                </span>
              </div>
              <input
                id="def-speed"
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                value={settings.defaultSpeed}
                onChange={(e) => setSettings({ ...settings, defaultSpeed: Number(e.target.value) })}
                className="folio-range w-full mt-2"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="def-pitch" className="font-medium text-slate-700 dark:text-slate-300">
                  Default pitch shift
                </label>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {settings.defaultPitch > 0 ? `+${settings.defaultPitch}` : settings.defaultPitch} st
                </span>
              </div>
              <input
                id="def-pitch"
                type="range"
                min={-6}
                max={6}
                step={1}
                value={settings.defaultPitch}
                onChange={(e) => setSettings({ ...settings, defaultPitch: Number(e.target.value) })}
                className="folio-range w-full mt-2"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save defaults
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          {/* Add user form */}
          <form
            onSubmit={handleCreateUser}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Add user account
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Username (e.g. alex)"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <input
                type="text"
                placeholder="Display name"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Password (min 6 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="listener">Listener</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {creatingUser ? 'Adding' : 'Add'}
                </button>
              </div>
            </div>
          </form>

          {/* User table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Last sign-in</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {envAdminEnabled && envAdminUsername && (
                  <tr className="bg-slate-50/60 dark:bg-slate-800/30">
                    <td className="py-3 px-5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">Administrator</p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {envAdminUsername} · Env managed
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-[#0F766E] dark:text-teal-400">
                      Admin
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                      Managed via ADMIN_PASSWORD
                    </td>
                    <td className="py-3 px-5 text-right text-xs text-slate-400">Locked</td>
                  </tr>
                )}

                {users.map((user) => (
                  <React.Fragment key={user.id}>
                    <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {user.displayName}
                          {user.id === currentUser.id && (
                            <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>
                          )}
                        </p>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {user.username}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => void handleRoleToggle(user)}
                          className={`text-xs font-medium cursor-pointer hover:underline ${
                            user.role === 'admin'
                              ? 'text-[#0F766E] dark:text-teal-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {user.role === 'admin' ? 'Admin' : 'Listener'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setResetUserId(resetUserId === user.id ? null : user.id);
                              setResetPasswordValue('');
                            }}
                            title="Reset password"
                            aria-label={`Reset password for ${user.username}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(user)}
                            disabled={user.id === currentUser.id}
                            title="Delete user"
                            aria-label={`Delete ${user.username}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {resetUserId === user.id && (
                      <tr className="bg-slate-50/80 dark:bg-slate-800/40">
                        <td colSpan={4} className="px-5 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="password"
                              minLength={6}
                              value={resetPasswordValue}
                              onChange={(e) => setResetPasswordValue(e.target.value)}
                              placeholder={`New password for ${user.username} (min 6 chars)`}
                              className="flex-1 min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => void handleResetPassword(user.id)}
                              className="rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D655E] cursor-pointer"
                            >
                              Update password
                            </button>
                            <button
                              type="button"
                              onClick={() => setResetUserId(null)}
                              className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
