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
  Activity,
  Server,
  Cloud,
  RotateCcw,
  PlugZap,
  Clock,
  AlertTriangle,
  BookUp,
} from 'lucide-react';
import type {
  AppSettings,
  AudiobookshelfLibrary,
  AudiobookshelfTestResult,
  AuthUser,
  IntegrationSecretsStatus,
  LocalTtsTestResult,
  NarrationStyleId,
  StorageStats,
  StylePreset,
  UsageSnapshot,
  UserRole,
  VoiceId,
  VoiceOption,
} from '../types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatBytes, formatNumber, formatReadableDuration } from '../lib/format.ts';

interface SettingsViewProps {
  currentUser: AuthUser;
  voices: VoiceOption[];
  styles: StylePreset[];
  onNotify: (message: string, type?: 'info' | 'error') => void;
  onSettingsSaved: (settings: AppSettings) => void;
}

type SettingsTab = 'storage' | 'engine' | 'audiobookshelf' | 'defaults' | 'users';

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
  const [usage, setUsage] = useState<UsageSnapshot | null>(null);
  const [geminiApiConfigured, setGeminiApiConfigured] = useState(false);
  const [secretStatus, setSecretStatus] = useState<IntegrationSecretsStatus>({
    audiobookshelfApiKey: 'none',
    localTtsApiKey: 'none',
    localTtsPin: 'none',
  });
  const [absApiKeyInput, setAbsApiKeyInput] = useState('');
  const [localTtsApiKeyInput, setLocalTtsApiKeyInput] = useState('');
  const [localTtsPinInput, setLocalTtsPinInput] = useState('');
  const [clearingSecret, setClearingSecret] = useState<string | null>(null);
  const [migrateData, setMigrateData] = useState(true);

  // Local TTS test state
  const [testingLocal, setTestingLocal] = useState(false);
  const [testResult, setTestResult] = useState<LocalTtsTestResult | null>(null);
  const [discoveredVoices, setDiscoveredVoices] = useState<string[]>([]);
  const [resettingUsage, setResettingUsage] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Audiobookshelf test & library discovery state
  const [testingAbs, setTestingAbs] = useState(false);
  const [absTestResult, setAbsTestResult] = useState<AudiobookshelfTestResult | null>(null);
  const [absLibraries, setAbsLibraries] = useState<AudiobookshelfLibrary[]>([]);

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

  const refreshUsage = useCallback(async () => {
    try {
      const res = await apiFetch('/api/usage');
      if (res.ok) {
        const data = await res.json();
        setUsage(data.usage as UsageSnapshot);
      }
    } catch {
      // Ignore transient refresh failure
    }
  }, []);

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
        setUsage((sData.usage as UsageSnapshot) || null);
        setGeminiApiConfigured(Boolean(sData.apiConfigured));
        if (sData.secretStatus) {
          setSecretStatus(sData.secretStatus as IntegrationSecretsStatus);
        }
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

  // Live-refresh usage stats while on the Engine & Usage tab
  useEffect(() => {
    if (!isAdmin || tab !== 'engine') return;
    const poll = window.setInterval(() => {
      void refreshUsage();
    }, 5000);
    const tick = window.setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [isAdmin, tab, refreshUsage]);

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
          ttsProvider: settings.ttsProvider,
          localTtsUrl: settings.localTtsUrl,
          localTtsModel: settings.localTtsModel,
          localTtsVoice: settings.localTtsVoice,
          dailyRequestLimit: settings.dailyRequestLimit,
          rpmLimit: settings.rpmLimit,
          pauseOnSoftLimit: settings.pauseOnSoftLimit,
          audiobookshelfEnabled: settings.audiobookshelfEnabled,
          audiobookshelfUrl: settings.audiobookshelfUrl,
          audiobookshelfLibraryId: settings.audiobookshelfLibraryId,
          audiobookshelfFolderId: settings.audiobookshelfFolderId,
          audiobookshelfScanAfterUpload: settings.audiobookshelfScanAfterUpload,
          ...(secretStatus.audiobookshelfApiKey !== 'env' && absApiKeyInput.trim()
            ? { audiobookshelfApiKey: absApiKeyInput.trim() }
            : {}),
          ...(secretStatus.localTtsApiKey !== 'env' && localTtsApiKeyInput.trim()
            ? { localTtsApiKey: localTtsApiKeyInput.trim() }
            : {}),
          ...(secretStatus.localTtsPin !== 'env' && localTtsPinInput.trim()
            ? { localTtsPin: localTtsPinInput.trim() }
            : {}),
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
      if (data.usage) setUsage(data.usage as UsageSnapshot);
      if (typeof data.apiConfigured === 'boolean') setGeminiApiConfigured(data.apiConfigured);
      if (data.secretStatus) {
        setSecretStatus(data.secretStatus as IntegrationSecretsStatus);
      }
      setAbsApiKeyInput('');
      setLocalTtsApiKeyInput('');
      setLocalTtsPinInput('');
      onSettingsSaved(data.settings as AppSettings);
      onNotify('Settings saved.');
    } catch {
      onNotify('Network error while saving settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearSecret = async (
    field: 'clearAudiobookshelfApiKey' | 'clearLocalTtsApiKey' | 'clearLocalTtsPin',
    label: string,
  ) => {
    setClearingSecret(field);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || `Failed to clear ${label}.`, 'error');
        return;
      }
      if (data.secretStatus) {
        setSecretStatus(data.secretStatus as IntegrationSecretsStatus);
      }
      if (data.settings) {
        onSettingsSaved(data.settings as AppSettings);
      }
      onNotify(`Cleared saved ${label}.`);
    } catch {
      onNotify(`Network error while clearing ${label}.`, 'error');
    } finally {
      setClearingSecret(null);
    }
  };

  const handleTestAudiobookshelf = async () => {
    if (!settings) return;
    setTestingAbs(true);
    setAbsTestResult(null);
    try {
      const res = await apiFetch('/api/settings/test-audiobookshelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: settings.audiobookshelfUrl,
          ...(secretStatus.audiobookshelfApiKey !== 'env' && absApiKeyInput.trim()
            ? { apiKey: absApiKeyInput.trim() }
            : {}),
        }),
      });
      const data = (await res.json()) as AudiobookshelfTestResult;
      setAbsTestResult(data);
      if (data.ok && data.libraries && data.libraries.length > 0) {
        setAbsLibraries(data.libraries);
        const existingLib = data.libraries.find((l) => l.id === settings.audiobookshelfLibraryId);
        const targetLib = existingLib || data.libraries[0];
        const existingFolder = targetLib.folders.find((f) => f.id === settings.audiobookshelfFolderId);
        const targetFolderId = existingFolder?.id || targetLib.folders[0]?.id || '';
        setSettings((prev) =>
          prev
            ? {
                ...prev,
                audiobookshelfUrl: data.endpoint || prev.audiobookshelfUrl,
                audiobookshelfLibraryId: targetLib.id,
                audiobookshelfFolderId: targetFolderId,
              }
            : prev,
        );
      }
      onNotify(data.message, data.ok ? 'info' : 'error');
    } catch {
      setAbsTestResult({ ok: false, message: 'Network error while testing Audiobookshelf server.' });
      onNotify('Network error while testing Audiobookshelf server.', 'error');
    } finally {
      setTestingAbs(false);
    }
  };

  const handleTestLocalTts = async () => {
    if (!settings) return;
    setTestingLocal(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/settings/test-local-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: settings.localTtsUrl,
          ...(secretStatus.localTtsApiKey !== 'env' && localTtsApiKeyInput.trim()
            ? { apiKey: localTtsApiKeyInput.trim() }
            : {}),
          ...(secretStatus.localTtsPin !== 'env' && localTtsPinInput.trim()
            ? { pin: localTtsPinInput.trim() }
            : {}),
        }),
      });
      const data = (await res.json()) as LocalTtsTestResult;
      setTestResult(data);
      if (data.voices && data.voices.length > 0) {
        setDiscoveredVoices(data.voices);
      }
      onNotify(data.message, data.ok ? 'info' : 'error');
    } catch {
      setTestResult({ ok: false, message: 'Network error while testing local TTS server.' });
      onNotify('Network error while testing local TTS server.', 'error');
    } finally {
      setTestingLocal(false);
    }
  };

  const handleResetUsage = async () => {
    setResettingUsage(true);
    try {
      const res = await apiFetch('/api/usage/reset', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not reset usage counters.', 'error');
        return;
      }
      setUsage(data.usage as UsageSnapshot);
      onNotify("Reset today's usage counters and cooldown.");
    } catch {
      onNotify('Failed to reset usage counters.', 'error');
    } finally {
      setResettingUsage(false);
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

        <div className="inline-flex items-center flex-wrap gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start sm:self-auto">
          {(
            [
              ['storage', 'Storage & Paths', FolderOpen],
              ['engine', 'Engine & Usage', Activity],
              ['audiobookshelf', 'Audiobookshelf', BookUp],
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
      ) : tab === 'engine' ? (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          {/* TTS Engine Selector */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Speech synthesis engine
              </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Choose between Gemini cloud narration or a self-hosted OpenAI-compatible server such as VoiceStudio (with cloning &amp; design), Kokoro-FastAPI, Piper HTTP, or OpenedAI-Speech.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, ttsProvider: 'gemini' })}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    settings.ttsProvider === 'gemini'
                      ? 'border-[#0F766E] bg-teal-50/60 dark:bg-teal-950/30 ring-1 ring-[#0F766E]/30'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <Cloud className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
                      Gemini TTS (Cloud)
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {geminiApiConfigured ? 'API key set' : 'Key missing'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    High-fidelity built-in voices (including Talia) with live streaming and style direction. Subject to your Gemini API rate and daily quotas.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, ttsProvider: 'local' })}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    settings.ttsProvider === 'local'
                      ? 'border-[#0F766E] bg-teal-50/60 dark:bg-teal-950/30 ring-1 ring-[#0F766E]/30'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <Server className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
                      Local TTS Server
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      No cloud limits
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Connect to VoiceStudio, Kokoro-FastAPI, or any OpenAI-compatible <code className="font-mono text-[11px]">/v1/audio/speech</code> server on your machine or LAN.
                  </p>
                </button>
              </div>

              {settings.ttsProvider === 'local' && (
                <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                      Quick presets:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSettings({
                          ...settings,
                          localTtsUrl: settings.localTtsUrl && settings.localTtsUrl.includes(':3900')
                            ? settings.localTtsUrl
                            : 'http://localhost:3900',
                          localTtsModel: 'tts-1',
                          localTtsVoice: 'default',
                        })
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#0F766E] hover:text-[#0F766E] dark:hover:text-teal-400 transition-colors cursor-pointer"
                    >
                      VoiceStudio (:3900)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSettings({
                          ...settings,
                          localTtsUrl: settings.localTtsUrl && settings.localTtsUrl.includes(':8880')
                            ? settings.localTtsUrl
                            : 'http://kokoro:8880',
                          localTtsModel: 'kokoro',
                          localTtsVoice: 'af_heart',
                        })
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#0F766E] hover:text-[#0F766E] dark:hover:text-teal-400 transition-colors cursor-pointer"
                    >
                      Kokoro-FastAPI (:8880)
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="local-tts-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Server base URL
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="local-tts-url"
                          type="url"
                          placeholder="http://localhost:3900"
                          value={settings.localTtsUrl}
                          onChange={(e) => setSettings({ ...settings, localTtsUrl: e.target.value })}
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                        />
                        <button
                          type="button"
                          onClick={() => void handleTestLocalTts()}
                          disabled={testingLocal || !settings.localTtsUrl.trim()}
                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {testingLocal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
                          Test connection
                        </button>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                        VoiceStudio on another LAN PC: <code className="font-mono text-[11px]">http://192.168.x.x:3900</code> (enable Sharing &amp; Remote Access or <code className="font-mono text-[11px]">--host 0.0.0.0</code> on VoiceStudio).
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="local-tts-api-key" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Local TTS API key <span className="font-normal text-slate-400">(optional)</span>
                        </label>
                        {secretStatus.localTtsApiKey === 'settings' && (
                          <button
                            type="button"
                            disabled={clearingSecret === 'clearLocalTtsApiKey'}
                            onClick={() => void handleClearSecret('clearLocalTtsApiKey', 'Local TTS API key')}
                            className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            Clear saved
                          </button>
                        )}
                      </div>
                      {secretStatus.localTtsApiKey === 'env' ? (
                        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                          Managed via <code className="font-mono text-[11px]">LOCAL_TTS_API_KEY</code> in <code className="font-mono text-[11px]">.env</code>
                        </div>
                      ) : (
                        <input
                          id="local-tts-api-key"
                          type="password"
                          autoComplete="off"
                          placeholder={
                            secretStatus.localTtsApiKey === 'settings'
                              ? 'Saved securely — enter new key to replace'
                              : 'Bearer token (e.g. OMNIVOICE_API_KEY)'
                          }
                          value={localTtsApiKeyInput}
                          onChange={(e) => setLocalTtsApiKeyInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                        />
                      )}
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {secretStatus.localTtsApiKey === 'env'
                          ? 'Environment variable takes precedence over Settings.'
                          : secretStatus.localTtsApiKey === 'settings'
                          ? 'Stored encrypted on the server (never sent back to the browser).'
                          : 'Set here or via LOCAL_TTS_API_KEY in .env.'}
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="local-tts-pin" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          VoiceStudio Share PIN <span className="font-normal text-slate-400">(optional)</span>
                        </label>
                        {secretStatus.localTtsPin === 'settings' && (
                          <button
                            type="button"
                            disabled={clearingSecret === 'clearLocalTtsPin'}
                            onClick={() => void handleClearSecret('clearLocalTtsPin', 'VoiceStudio Share PIN')}
                            className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            Clear saved
                          </button>
                        )}
                      </div>
                      {secretStatus.localTtsPin === 'env' ? (
                        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                          Managed via <code className="font-mono text-[11px]">LOCAL_TTS_PIN</code> in <code className="font-mono text-[11px]">.env</code>
                        </div>
                      ) : (
                        <input
                          id="local-tts-pin"
                          type="password"
                          autoComplete="off"
                          inputMode="numeric"
                          placeholder={
                            secretStatus.localTtsPin === 'settings'
                              ? 'Saved securely — enter new PIN to replace'
                              : '6-digit Share PIN from VoiceStudio'
                          }
                          value={localTtsPinInput}
                          onChange={(e) => setLocalTtsPinInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                        />
                      )}
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {secretStatus.localTtsPin === 'env'
                          ? 'Environment variable takes precedence over Settings.'
                          : secretStatus.localTtsPin === 'settings'
                          ? 'Stored encrypted on the server (never sent back to the browser).'
                          : 'Set here or via LOCAL_TTS_PIN in .env.'}
                      </p>
                    </div>

                    <div>
                      <label htmlFor="local-tts-model" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Model name
                      </label>
                      <input
                        id="local-tts-model"
                        type="text"
                        placeholder="tts-1 or kokoro"
                        value={settings.localTtsModel}
                        onChange={(e) => setSettings({ ...settings, localTtsModel: e.target.value })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100"
                      />
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Use <code className="font-mono">tts-1</code> or <code className="font-mono">omnivoice</code> for VoiceStudio, or <code className="font-mono">kokoro</code> for Kokoro-FastAPI.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="local-tts-voice" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Default local voice ID
                      </label>
                      <input
                        id="local-tts-voice"
                        type="text"
                        list="local-tts-voices-list"
                        placeholder="default or profile_id"
                        value={settings.localTtsVoice}
                        onChange={(e) => setSettings({ ...settings, localTtsVoice: e.target.value })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100"
                      />
                      {discoveredVoices.length > 0 && (
                        <datalist id="local-tts-voices-list">
                          {discoveredVoices.map((v) => (
                            <option key={v} value={v} />
                          ))}
                        </datalist>
                      )}
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Click Test connection to discover VoiceStudio profiles or Kokoro voices.
                      </p>
                    </div>
                  </div>

                  {testResult && (
                    <div
                      className={`rounded-lg px-3.5 py-2.5 text-xs border space-y-1 ${
                        testResult.ok
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                          : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                      }`}
                    >
                      <p>{testResult.message}</p>
                      {testResult.ok && testResult.engines && testResult.engines.length > 0 && (
                        <p className="opacity-90">
                          Engines: {testResult.engines.map((e) => `${e.name}${e.cloning ? ' (cloning)' : ''}`).join(' · ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
          </section>

          {/* Usage & Soft Limits */}
          {usage && (() => {
            const cooldownSec =
              usage.cooldownUntil ? Math.max(0, Math.ceil((Date.parse(usage.cooldownUntil) - nowTick) / 1000)) : 0;
            const dailyPct =
              settings.dailyRequestLimit > 0
                ? Math.min(100, Math.round((usage.today.geminiRequests / settings.dailyRequestLimit) * 100))
                : 0;
            const rpmPct =
              settings.rpmLimit > 0
                ? Math.min(100, Math.round((usage.requestsLastMinute / settings.rpmLimit) * 100))
                : 0;
            const maxDayReqs = Math.max(1, ...usage.history.map((d) => d.requests));

            return (
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Usage &amp; rate limits
                    </h2>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Tracked locally by Bindery. Official Gemini API account quotas and billing limits are managed in Google AI Studio.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResetUsage()}
                    disabled={resettingUsage}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer self-start whitespace-nowrap"
                  >
                    {resettingUsage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                    Reset today
                  </button>
                </div>

                {cooldownSec > 0 && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium">
                        Rate-limit cooldown active ({cooldownSec}s remaining)
                      </p>
                      {usage.lastRateLimitMessage && (
                        <p className="mt-0.5 opacity-90">{usage.lastRateLimitMessage}</p>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Requests today</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNumber(usage.today.requests)}
                      {settings.dailyRequestLimit > 0 && (
                        <span className="text-xs font-normal text-slate-500"> / {formatNumber(settings.dailyRequestLimit)}</span>
                      )}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {usage.today.geminiRequests} Gemini · {usage.today.localRequests} local
                    </p>
                    {settings.dailyRequestLimit > 0 && (
                      <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${dailyPct >= 90 ? 'bg-red-500' : dailyPct >= 70 ? 'bg-amber-500' : 'bg-[#0F766E]'}`}
                          style={{ width: `${dailyPct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Gemini last 60s</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNumber(usage.requestsLastMinute)}
                      {settings.rpmLimit > 0 && (
                        <span className="text-xs font-normal text-slate-500"> / {formatNumber(settings.rpmLimit)}</span>
                      )}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {usage.today.rateLimitHits} limit hit{usage.today.rateLimitHits === 1 ? '' : 's'} today
                    </p>
                    {settings.rpmLimit > 0 && (
                      <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${rpmPct >= 90 ? 'bg-red-500' : rpmPct >= 70 ? 'bg-amber-500' : 'bg-[#0F766E]'}`}
                          style={{ width: `${rpmPct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Characters today</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNumber(usage.today.characters)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatNumber(usage.totalCharacters)} all-time
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Audio today</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatReadableDuration(usage.today.audioSeconds)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatReadableDuration(usage.totalAudioSeconds)} all-time
                    </p>
                  </div>
                </div>

                {/* Compact 7-day request history */}
                <div className="pt-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Last 7 days (requests)
                  </p>
                  <div className="grid grid-cols-7 gap-2 items-end h-20">
                    {usage.history.map((day) => {
                      const heightPct = day.requests > 0 ? Math.max(10, Math.round((day.requests / maxDayReqs) * 100)) : 4;
                      const label = day.date.slice(5);
                      return (
                        <div key={day.date} className="flex flex-col items-center gap-1 h-full justify-end">
                          <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                            {day.requests > 0 ? day.requests : ''}
                          </span>
                          <div className="w-full flex-1 flex items-end">
                            <div
                              title={`${day.date}: ${day.requests} requests (${day.geminiRequests} Gemini, ${day.localRequests} local)`}
                              className={`w-full rounded-t transition-all ${
                                day.requests > 0
                                  ? 'bg-[#0F766E]/85 dark:bg-teal-500/80'
                                  : 'bg-slate-200 dark:bg-slate-800'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">{label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Soft limits */}
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="daily-limit" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Daily Gemini request limit (0 = unlimited)
                      </label>
                      <input
                        id="daily-limit"
                        type="number"
                        min={0}
                        max={100000}
                        value={settings.dailyRequestLimit}
                        onChange={(e) => setSettings({ ...settings, dailyRequestLimit: Number(e.target.value) })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="rpm-limit" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Per-minute Gemini limit / RPM (0 = unlimited)
                      </label>
                      <input
                        id="rpm-limit"
                        type="number"
                        min={0}
                        max={1000}
                        value={settings.rpmLimit}
                        onChange={(e) => setSettings({ ...settings, rpmLimit: Number(e.target.value) })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-3 cursor-pointer select-none">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={settings.pauseOnSoftLimit}
                      onClick={() => setSettings({ ...settings, pauseOnSoftLimit: !settings.pauseOnSoftLimit })}
                      className={`w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                        settings.pauseOnSoftLimit
                          ? 'bg-[#0F766E] border-[#0F766E] text-white'
                          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                      }`}
                    >
                      {settings.pauseOnSoftLimit && <Check className="w-3.5 h-3.5" />}
                    </button>
                    <span className="text-sm text-slate-700 dark:text-slate-300">
                      Automatically pause conversion queue when a configured limit is reached
                    </span>
                  </label>
                </div>

                <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save engine &amp; limits
                  </button>
                </div>
              </section>
            );
          })()}
        </form>
      ) : tab === 'audiobookshelf' ? (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Audiobookshelf integration
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Automatically merge finished chapters into a chapterized <code className="font-mono text-xs">.m4b</code> audiobook with embedded cover art and upload it directly to your Audiobookshelf library.
              </p>
            </div>

            <label className="flex items-start gap-3 cursor-pointer select-none">
              <button
                type="button"
                role="checkbox"
                aria-checked={settings.audiobookshelfEnabled}
                onClick={() =>
                  setSettings({ ...settings, audiobookshelfEnabled: !settings.audiobookshelfEnabled })
                }
                className={`mt-0.5 w-5 h-5 rounded flex items-center justify-center border shrink-0 transition-colors ${
                  settings.audiobookshelfEnabled
                    ? 'bg-[#0F766E] border-[#0F766E] text-white'
                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                }`}
              >
                {settings.audiobookshelfEnabled && <Check className="w-3.5 h-3.5" />}
              </button>
              <div>
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Automatically load completed M4B audiobooks into Audiobookshelf
                </span>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Triggers as soon as all chapters of a book finish converting. You can also send or re-send any book manually from its detail page.
                </p>
              </div>
            </label>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
              <div>
                <label
                  htmlFor="abs-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Audiobookshelf server URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="abs-url"
                    type="url"
                    placeholder="http://192.168.1.50:13378"
                    value={settings.audiobookshelfUrl}
                    onChange={(e) => setSettings({ ...settings, audiobookshelfUrl: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => void handleTestAudiobookshelf()}
                    disabled={testingAbs || !settings.audiobookshelfUrl.trim()}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {testingAbs ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
                    Test &amp; load libraries
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Use the LAN IP or URL of your Audiobookshelf instance (for example <code className="font-mono text-[11px]">http://192.168.1.50:13378</code>).
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="abs-api-key"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Audiobookshelf API key
                  </label>
                  {secretStatus.audiobookshelfApiKey === 'settings' && (
                    <button
                      type="button"
                      disabled={clearingSecret === 'clearAudiobookshelfApiKey'}
                      onClick={() => void handleClearSecret('clearAudiobookshelfApiKey', 'Audiobookshelf API key')}
                      className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      Clear saved
                    </button>
                  )}
                </div>
                {secretStatus.audiobookshelfApiKey === 'env' ? (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                    Managed via <code className="font-mono text-[11px]">AUDIOBOOKSHELF_API_KEY</code> in <code className="font-mono text-[11px]">.env</code> (overrides Settings).
                  </div>
                ) : (
                  <input
                    id="abs-api-key"
                    type="password"
                    autoComplete="off"
                    placeholder={
                      secretStatus.audiobookshelfApiKey === 'settings'
                        ? 'Saved securely — enter new API key to replace'
                        : 'Paste API key from Audiobookshelf (Settings → Users → API Keys)'
                    }
                    value={absApiKeyInput}
                    onChange={(e) => setAbsApiKeyInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                )}
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {secretStatus.audiobookshelfApiKey === 'settings'
                    ? 'Stored encrypted on the server and never sent back to the browser. Make sure the user has upload permission in Audiobookshelf.'
                    : 'Generate an API key in Audiobookshelf under Settings → Users → API Keys (with upload permission), or set AUDIOBOOKSHELF_API_KEY in .env.'}
                </p>
              </div>

              {absTestResult && (
                <div
                  className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                    absTestResult.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                  }`}
                >
                  {absTestResult.message}
                </div>
              )}

              {(() => {
                const selectedLib = absLibraries.find((l) => l.id === settings.audiobookshelfLibraryId);
                const folders = selectedLib?.folders ?? [];
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="abs-library"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Target library
                      </label>
                      {absLibraries.length > 0 ? (
                        <select
                          id="abs-library"
                          value={settings.audiobookshelfLibraryId}
                          onChange={(e) => {
                            const nextLibId = e.target.value;
                            const nextLib = absLibraries.find((l) => l.id === nextLibId);
                            setSettings({
                              ...settings,
                              audiobookshelfLibraryId: nextLibId,
                              audiobookshelfFolderId: nextLib?.folders[0]?.id || '',
                            });
                          }}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                        >
                          <option value="">Select a library...</option>
                          {absLibraries.map((lib) => (
                            <option key={lib.id} value={lib.id}>
                              {lib.name} ({lib.mediaType})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="abs-library"
                          type="text"
                          placeholder="Click Test & load libraries or enter Library ID"
                          value={settings.audiobookshelfLibraryId}
                          onChange={(e) =>
                            setSettings({ ...settings, audiobookshelfLibraryId: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                        />
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="abs-folder"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Target library folder
                      </label>
                      {folders.length > 0 ? (
                        <select
                          id="abs-folder"
                          value={settings.audiobookshelfFolderId}
                          onChange={(e) =>
                            setSettings({ ...settings, audiobookshelfFolderId: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                        >
                          {folders.map((folder) => (
                            <option key={folder.id} value={folder.id}>
                              {folder.fullPath || folder.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="abs-folder"
                          type="text"
                          placeholder="Folder ID (auto-filled after loading libraries)"
                          value={settings.audiobookshelfFolderId}
                          onChange={(e) =>
                            setSettings({ ...settings, audiobookshelfFolderId: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                        />
                      )}
                    </div>
                  </div>
                );
              })()}

              <label className="flex items-center gap-3 cursor-pointer select-none pt-1">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={settings.audiobookshelfScanAfterUpload}
                  onClick={() =>
                    setSettings({
                      ...settings,
                      audiobookshelfScanAfterUpload: !settings.audiobookshelfScanAfterUpload,
                    })
                  }
                  className={`w-5 h-5 rounded flex items-center justify-center border shrink-0 transition-colors ${
                    settings.audiobookshelfScanAfterUpload
                      ? 'bg-[#0F766E] border-[#0F766E] text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                  }`}
                >
                  {settings.audiobookshelfScanAfterUpload && <Check className="w-3.5 h-3.5" />}
                </button>
                <span className="text-sm text-slate-700 dark:text-slate-300">
                  Trigger an Audiobookshelf library scan right after uploading
                </span>
              </label>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Audiobookshelf settings
              </button>
            </div>
          </section>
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
