let inMemoryToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && inMemoryToken && onUnauthorizedCallback) {
    onUnauthorizedCallback();
  }
  return response;
}

export async function downloadWithAuth(url: string, fallbackFileName: string): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({ error: 'Download failed.' }));
    throw new Error(errData.error || 'Download failed.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objUrl;
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  anchor.download = match ? match[1] : fallbackFileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}
