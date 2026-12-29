import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { IntegrationSecretsStatus, SecretSource } from '../src/types.ts';
import { CONFIG_DIR } from './config.ts';

export type SecretKeyName = 'audiobookshelfApiKey' | 'localTtsApiKey' | 'localTtsPin';

interface StoredSecrets {
  audiobookshelfApiKey: string;
  localTtsApiKey: string;
  localTtsPin: string;
}

const ENV_VAR_MAP: Record<SecretKeyName, string> = {
  audiobookshelfApiKey: 'AUDIOBOOKSHELF_API_KEY',
  localTtsApiKey: 'LOCAL_TTS_API_KEY',
  localTtsPin: 'LOCAL_TTS_PIN',
};

const VAULT_KEY_FILE = path.join(CONFIG_DIR, '.vault-key');
const SECRETS_FILE = path.join(CONFIG_DIR, 'secrets.enc.json');

const EMPTY_SECRETS: StoredSecrets = {
  audiobookshelfApiKey: '',
  localTtsApiKey: '',
  localTtsPin: '',
};

let cachedSecrets: StoredSecrets | null = null;

function getOrCreateVaultKey(): Buffer {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  if (fs.existsSync(VAULT_KEY_FILE)) {
    const hex = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const key = crypto.randomBytes(32);
  const tmp = `${VAULT_KEY_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, VAULT_KEY_FILE);
  try {
    fs.chmodSync(VAULT_KEY_FILE, 0o600);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
  return key;
}

function loadStoredSecrets(): StoredSecrets {
  if (cachedSecrets) return cachedSecrets;
  try {
    if (!fs.existsSync(SECRETS_FILE)) {
      cachedSecrets = { ...EMPTY_SECRETS };
      return cachedSecrets;
    }
    const envelope = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8')) as {
      v?: number;
      iv?: string;
      tag?: string;
      data?: string;
    };
    if (
      envelope.v !== 1 ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.tag !== 'string' ||
      typeof envelope.data !== 'string'
    ) {
      cachedSecrets = { ...EMPTY_SECRETS };
      return cachedSecrets;
    }
    const key = getOrCreateVaultKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<StoredSecrets>;
    cachedSecrets = {
      audiobookshelfApiKey: typeof parsed.audiobookshelfApiKey === 'string' ? parsed.audiobookshelfApiKey : '',
      localTtsApiKey: typeof parsed.localTtsApiKey === 'string' ? parsed.localTtsApiKey : '',
      localTtsPin: typeof parsed.localTtsPin === 'string' ? parsed.localTtsPin : '',
    };
    return cachedSecrets;
  } catch {
    cachedSecrets = { ...EMPTY_SECRETS };
    return cachedSecrets;
  }
}

function saveStoredSecrets(next: StoredSecrets): void {
  const key = getOrCreateVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(next), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const payload = JSON.stringify(
    {
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    },
    null,
    2,
  );
  const tmp = `${SECRETS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, SECRETS_FILE);
  try {
    fs.chmodSync(SECRETS_FILE, 0o600);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
  cachedSecrets = { ...next };
}

export function isEnvSecretSet(name: SecretKeyName): boolean {
  const raw = process.env[ENV_VAR_MAP[name]];
  return Boolean(raw && raw.trim().length > 0);
}

export function getEffectiveSecret(name: SecretKeyName): string {
  const envVal = process.env[ENV_VAR_MAP[name]]?.trim();
  if (envVal) return envVal;
  return loadStoredSecrets()[name] || '';
}

export function getSecretSource(name: SecretKeyName): SecretSource {
  if (isEnvSecretSet(name)) return 'env';
  if (loadStoredSecrets()[name]) return 'settings';
  return 'none';
}

export function getSecretStatus(): IntegrationSecretsStatus {
  return {
    audiobookshelfApiKey: getSecretSource('audiobookshelfApiKey'),
    localTtsApiKey: getSecretSource('localTtsApiKey'),
    localTtsPin: getSecretSource('localTtsPin'),
  };
}

export function sanitizeSecretInput(
  raw: unknown,
  label: string,
  maxLen = 512,
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: `${label} must be a string.` };
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLen) {
    return { ok: false, error: `${label} is too long (maximum ${maxLen} characters).` };
  }
  if (/[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: `${label} contains invalid control characters.` };
  }
  return { ok: true, value: trimmed };
}

export function updateStoredSecrets(patch: {
  audiobookshelfApiKey?: string;
  clearAudiobookshelfApiKey?: boolean;
  localTtsApiKey?: string;
  clearLocalTtsApiKey?: boolean;
  localTtsPin?: string;
  clearLocalTtsPin?: boolean;
}): { ok: true; changedLocal: boolean; changedAbs: boolean } | { ok: false; error: string } {
  const current = { ...loadStoredSecrets() };
  let changedLocal = false;
  let changedAbs = false;

  const applyField = (
    name: SecretKeyName,
    label: string,
    maxLen: number,
    nextRaw: string | undefined,
    clearFlag: boolean | undefined,
  ): string | null => {
    if (clearFlag) {
      if (isEnvSecretSet(name)) {
        return `${ENV_VAR_MAP[name]} is managed by .env and cannot be cleared from Settings.`;
      }
      if (current[name] !== '') {
        current[name] = '';
        if (name === 'audiobookshelfApiKey') changedAbs = true;
        else changedLocal = true;
      }
      return null;
    }
    if (nextRaw !== undefined) {
      const checked = sanitizeSecretInput(nextRaw, label, maxLen);
      if (!checked.ok) return checked.error;
      if (checked.value) {
        if (isEnvSecretSet(name)) {
          return `${ENV_VAR_MAP[name]} is already defined in .env and overrides Settings.`;
        }
        if (current[name] !== checked.value) {
          current[name] = checked.value;
          if (name === 'audiobookshelfApiKey') changedAbs = true;
          else changedLocal = true;
        }
      }
    }
    return null;
  };

  const err1 = applyField(
    'audiobookshelfApiKey',
    'Audiobookshelf API key',
    512,
    patch.audiobookshelfApiKey,
    patch.clearAudiobookshelfApiKey,
  );
  if (err1) return { ok: false, error: err1 };

  const err2 = applyField(
    'localTtsApiKey',
    'Local TTS API key',
    512,
    patch.localTtsApiKey,
    patch.clearLocalTtsApiKey,
  );
  if (err2) return { ok: false, error: err2 };

  const err3 = applyField(
    'localTtsPin',
    'Local TTS PIN',
    64,
    patch.localTtsPin,
    patch.clearLocalTtsPin,
  );
  if (err3) return { ok: false, error: err3 };

  if (changedAbs || changedLocal) {
    saveStoredSecrets(current);
  }
  return { ok: true, changedLocal, changedAbs };
}
