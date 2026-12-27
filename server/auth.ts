import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { CONFIG_DIR } from './config.ts';
import type { AuthUser, UserRole } from '../src/types.ts';

interface StoredUser extends AuthUser {
  passwordHash: string;
  passwordSalt: string;
}

interface SessionEntry {
  token: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
}

const USERS_FILE = path.join(CONFIG_DIR, 'users.json');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

fs.mkdirSync(CONFIG_DIR, { recursive: true });

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHashHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadUsers(): StoredUser[] {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    return Array.isArray(parsed) ? (parsed as StoredUser[]) : [];
  } catch {
    return [];
  }
}

let users: StoredUser[] = loadUsers();
const sessions = new Map<string, SessionEntry>();

function persistUsers(): void {
  writeJsonAtomic(USERS_FILE, users);
}

export function sanitizeUser(user: StoredUser): AuthUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function getEnvAdminConfig(): { enabled: boolean; username: string; password: string } {
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  const username = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase() || 'admin';
  return {
    enabled: password.length > 0,
    username,
    password,
  };
}

export function needsInitialSetup(): boolean {
  const envAdmin = getEnvAdminConfig();
  return !envAdmin.enabled && users.length === 0;
}

export function listPublicUsers(): AuthUser[] {
  return users.map(sanitizeUser);
}

export function createSessionForUser(user: {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}): { token: string; user: AuthUser } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const entry: SessionEntry = {
    token,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(token, entry);

  const stored = users.find((u) => u.id === user.id);
  const publicUser: AuthUser = stored
    ? sanitizeUser(stored)
    : {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        createdAt: new Date(now).toISOString(),
        lastLoginAt: new Date(now).toISOString(),
      };
  return { token, user: publicUser };
}

export function revokeSession(token: string): void {
  sessions.delete(token);
}

function revokeAllSessionsForUser(userId: string): void {
  for (const [token, entry] of sessions.entries()) {
    if (entry.userId === userId) {
      sessions.delete(token);
    }
  }
}

export function getSessionFromToken(token: string | undefined): SessionEntry | null {
  if (!token) return null;
  const entry = sessions.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    sessions.delete(token);
    return null;
  }
  // Keep role/displayName synced if user was updated
  if (entry.userId !== 'env-admin') {
    const existing = users.find((u) => u.id === entry.userId);
    if (!existing) {
      sessions.delete(token);
      return null;
    }
    entry.role = existing.role;
    entry.displayName = existing.displayName;
  }
  return entry;
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token.length > 0 ? token : undefined;
  }
  return undefined;
}

export function getAuthenticatedUser(req: Request): AuthUser | null {
  const entry = getSessionFromToken(extractBearerToken(req));
  if (!entry) return null;
  if (entry.userId === 'env-admin') {
    return {
      id: 'env-admin',
      username: entry.username,
      displayName: entry.displayName,
      role: 'admin',
      createdAt: new Date(entry.createdAt).toISOString(),
    };
  }
  const stored = users.find((u) => u.id === entry.userId);
  return stored ? sanitizeUser(stored) : null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  (req as Request & { authUser?: AuthUser }).authUser = user;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  (req as Request & { authUser?: AuthUser }).authUser = user;
  next();
}

export function validateUsername(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(cleaned)) return null;
  return cleaned;
}

export function validatePassword(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length < 6 || raw.length > 128) return null;
  return raw;
}

export function bootstrapFirstAdmin(opts: {
  username: string;
  displayName?: string;
  password: string;
}): { ok: true; user: AuthUser } | { ok: false; status: number; error: string } {
  if (!needsInitialSetup()) {
    return { ok: false, status: 409, error: 'An administrator account has already been configured.' };
  }

  const username = validateUsername(opts.username);
  if (!username) {
    return {
      ok: false,
      status: 400,
      error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    };
  }
  const password = validatePassword(opts.password);
  if (!password) {
    return { ok: false, status: 400, error: 'Password must be at least 6 characters long.' };
  }

  const { salt, hash } = hashPassword(password);
  const now = new Date().toISOString();
  const created: StoredUser = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName: (opts.displayName || username).trim().slice(0, 64) || username,
    role: 'admin',
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: now,
    lastLoginAt: now,
  };
  users.push(created);
  persistUsers();
  return { ok: true, user: sanitizeUser(created) };
}

export function authenticateCredentials(
  usernameRaw: string,
  passwordRaw: string,
): AuthUser | null {
  const username = usernameRaw.trim().toLowerCase();
  if (!username || !passwordRaw) return null;

  // Configured ADMIN_PASSWORD always overrides fallback
  const envAdmin = getEnvAdminConfig();
  if (envAdmin.enabled && username === envAdmin.username) {
    const expected = Buffer.from(envAdmin.password, 'utf8');
    const provided = Buffer.from(passwordRaw, 'utf8');
    if (expected.length === provided.length && crypto.timingSafeEqual(expected, provided)) {
      return {
        id: 'env-admin',
        username: envAdmin.username,
        displayName: 'Administrator',
        role: 'admin',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
    }
    return null;
  }

  const user = users.find((u) => u.username === username);
  if (!user) return null;
  if (!verifyPassword(passwordRaw, user.passwordSalt, user.passwordHash)) {
    return null;
  }

  user.lastLoginAt = new Date().toISOString();
  persistUsers();
  return sanitizeUser(user);
}

export function createManagedUser(opts: {
  username: string;
  displayName?: string;
  password: string;
  role: UserRole;
}): { ok: true; user: AuthUser } | { ok: false; status: number; error: string } {
  const username = validateUsername(opts.username);
  if (!username) {
    return {
      ok: false,
      status: 400,
      error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    };
  }
  const password = validatePassword(opts.password);
  if (!password) {
    return { ok: false, status: 400, error: 'Password must be at least 6 characters long.' };
  }
  if (users.some((u) => u.username === username)) {
    return { ok: false, status: 409, error: 'A user with that username already exists.' };
  }
  const envAdmin = getEnvAdminConfig();
  if (envAdmin.enabled && username === envAdmin.username) {
    return { ok: false, status: 409, error: 'That username is reserved by the environment administrator.' };
  }

  const { salt, hash } = hashPassword(password);
  const user: StoredUser = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName: (opts.displayName || username).trim().slice(0, 64) || username,
    role: opts.role === 'admin' ? 'admin' : 'listener',
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  persistUsers();
  return { ok: true, user: sanitizeUser(user) };
}

export function updateManagedUser(
  userId: string,
  patch: { displayName?: string; role?: UserRole; password?: string },
): { ok: true; user: AuthUser } | { ok: false; status: number; error: string } {
  const user = users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'User not found.' };

  if (patch.role && patch.role !== 'admin' && user.role === 'admin') {
    const otherAdmins = users.filter((u) => u.id !== userId && u.role === 'admin').length;
    if (!getEnvAdminConfig().enabled && otherAdmins === 0) {
      return { ok: false, status: 400, error: 'At least one administrator account must remain.' };
    }
  }

  if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
    user.displayName = patch.displayName.trim().slice(0, 64);
  }
  if (patch.role === 'admin' || patch.role === 'listener') {
    user.role = patch.role;
  }
  if (patch.password !== undefined && patch.password.length > 0) {
    const valid = validatePassword(patch.password);
    if (!valid) {
      return { ok: false, status: 400, error: 'Password must be at least 6 characters long.' };
    }
    const { salt, hash } = hashPassword(valid);
    user.passwordSalt = salt;
    user.passwordHash = hash;
    revokeAllSessionsForUser(user.id);
  }

  persistUsers();
  return { ok: true, user: sanitizeUser(user) };
}

export function deleteManagedUser(
  userId: string,
  actorId: string,
): { ok: true } | { ok: false; status: number; error: string } {
  if (userId === actorId) {
    return { ok: false, status: 400, error: 'You cannot delete the account you are currently signed in with.' };
  }
  const idx = users.findIndex((u) => u.id === userId);
  if (idx === -1) return { ok: false, status: 404, error: 'User not found.' };

  const target = users[idx];
  if (target.role === 'admin') {
    const otherAdmins = users.filter((u) => u.id !== userId && u.role === 'admin').length;
    if (!getEnvAdminConfig().enabled && otherAdmins === 0) {
      return { ok: false, status: 400, error: 'Cannot delete the last administrator account.' };
    }
  }

  users.splice(idx, 1);
  revokeAllSessionsForUser(userId);
  persistUsers();
  return { ok: true };
}
