type CloudState = { subjects: unknown[]; posts: unknown[]; notifications: unknown[] };
type Account = { username: string; name: string };
type LoginPayload = { username: string; password: string };
export type TelegramSettings = { configured: boolean; chatId: string; botTokenMasked: string };
export type PortalSection = { id: string; name: string; description: string; image_url: string; updated_at?: number };
type CloudAttachment = { name?: string; size?: number; type?: string; dataUrl?: string; objectKey?: string; externalUrl?: string; [key: string]: unknown };

const TOKEN_KEY = 'materials-hub.api-token';
const ACCOUNT_KEY = 'materials-hub.account';
const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

function apiUrl(path: string) {
  if (!API_BASE) throw new Error('المزامنة السحابية غير مهيأة لهذا الإصدار.');
  return `${API_BASE}${path}`;
}

function currentToken() {
  try { return window.localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function rememberedAccount(): Account | null {
  try {
    const account = JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) || 'null') as Account | null;
    return account && typeof account.username === 'string' && typeof account.name === 'string' ? account : null;
  } catch { return null; }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = currentToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...init, headers, cache: 'no-store' });
  } catch {
    throw new Error('تعذر الاتصال بخادم المنشورات. تحقق من الإنترنت ثم أعد المحاولة.');
  }
  const payload = await response.json().catch(() => ({})) as { error?: string; code?: string } & T;
  if (!response.ok) throw new Error(payload.error || `تعذر إكمال الطلب (HTTP ${response.status}).`);
  return payload;
}

function sectionQuery(sectionId = 'materials', extra = '') {
  const params = new URLSearchParams(extra.replace(/^\?/, ''));
  if (sectionId) params.set('section', sectionId);
  const query = params.toString();
  return query ? `?${query}` : '';
}

export async function cloudState(admin = false, sectionId = 'materials'): Promise<CloudState> {
  return request<CloudState>(`/api/state${sectionQuery(sectionId, admin ? '?scope=admin' : '')}`);
}

async function uploadAttachment(attachment: CloudAttachment): Promise<string> {
  if (!attachment.dataUrl) throw new Error('بيانات الملف غير موجودة.');
  const blob = await fetch(attachment.dataUrl).then((response) => response.blob());
  if (blob.size > 10 * 1024 * 1024) throw new Error(`الملف «${attachment.name || ''}» أكبر من الحد المسموح (10 ميغابايت).`);
  const result = await request<{ key: string }>('/api/files', {
    method: 'POST',
    headers: {
      'Content-Type': attachment.type || blob.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(attachment.name || 'attachment'),
    },
    body: blob,
  });
  return result.key;
}

async function removeUploadedFile(key: string) {
  await request<{ ok: true }>(`/api/files/${encodeURIComponent(key)}`, { method: 'DELETE' });
}

async function performSaveCloudState(state: CloudState, sectionId: string): Promise<CloudState> {
  const uploaded: string[] = [];
  try {
    const posts = [];
    for (const rawPost of state.posts) {
      if (!rawPost || typeof rawPost !== 'object') { posts.push(rawPost); continue; }
      const post = rawPost as Record<string, unknown>;
      const attachments = Array.isArray(post.attachments) ? post.attachments : null;
      if (!attachments) { posts.push(rawPost); continue; }
      const normalizedAttachments: CloudAttachment[] = [];
      for (const rawAttachment of attachments) {
        if (!rawAttachment || typeof rawAttachment !== 'object') { normalizedAttachments.push(rawAttachment as CloudAttachment); continue; }
        const attachment = rawAttachment as CloudAttachment;
        if (attachment.dataUrl && !attachment.objectKey) {
          const key = await uploadAttachment(attachment);
          uploaded.push(key);
          const normalized = { ...attachment, objectKey: key };
          delete normalized.dataUrl;
          normalizedAttachments.push(normalized);
        } else {
          const normalized = { ...attachment };
          delete normalized.dataUrl;
          normalizedAttachments.push(normalized);
        }
      }
      posts.push({ ...post, attachments: normalizedAttachments });
    }
    const normalizedState: CloudState = { ...state, posts };
    await request<{ ok: true }>(`/api/state${sectionQuery(sectionId)}`, { method: 'PUT', body: JSON.stringify({ state: normalizedState }) });
    return normalizedState;
  } catch (error) {
    await Promise.all(uploaded.map((key) => removeUploadedFile(key).catch(() => undefined)));
    throw error;
  }
}

let saveQueue: Promise<void> = Promise.resolve();
export function saveCloudState(state: CloudState, sectionId = 'materials'): Promise<CloudState> {
  const operation = saveQueue.then(() => performSaveCloudState(state, sectionId));
  saveQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export function attachmentUrl(file: { dataUrl?: string; objectKey?: string; externalUrl?: string }) {
  return file.externalUrl || file.dataUrl || (file.objectKey ? apiUrl(`/api/files/${encodeURIComponent(file.objectKey)}`) : '');
}

export function hasStoredCloudToken() {
  return Boolean(currentToken());
}

export async function currentAccount(): Promise<{ account: Account | null; storage: string }> {
  if (!API_BASE) return { account: null, storage: 'local' };
  if (!currentToken()) {
    try { window.localStorage.removeItem(ACCOUNT_KEY); } catch { /* optional storage */ }
    return { account: null, storage: 'cloudflare' };
  }
  try {
    const result = await request<{ account: Account | null; storage: string }>('/api/auth/me');
    try {
      if (result.account) window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(result.account));
      else window.localStorage.removeItem(ACCOUNT_KEY);
    } catch { /* account cache is optional */ }
    return result;
  } catch (error) {
    if (error instanceof Error && /جلسة|دخول|انتهت/i.test(error.message)) {
      try { window.localStorage.removeItem(TOKEN_KEY); window.localStorage.removeItem(ACCOUNT_KEY); } catch { /* optional storage */ }
      throw error;
    }
    const account = rememberedAccount();
    if (account && currentToken()) return { account, storage: 'cloudflare-cached' };
    throw error;
  }
}

export async function loginCloud(payload: LoginPayload) {
  const result = await request<{ account: Account; token: string }>('/api/auth/login', {
    method: 'POST', body: JSON.stringify(payload),
  });
  try { window.localStorage.setItem(TOKEN_KEY, result.token); } catch {
    throw new Error('تعذر حفظ جلسة الدخول على هذا الجهاز. فعّل التخزين في المتصفح ثم أعد المحاولة.');
  }
  try { window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(result.account)); } catch { /* account cache is optional */ }
  return { account: result.account };
}

export async function logoutCloud() {
  try {
    if (currentToken()) await request<{ ok: true }>('/api/auth/logout', { method: 'POST' });
  } finally {
    try { window.localStorage.removeItem(TOKEN_KEY); window.localStorage.removeItem(ACCOUNT_KEY); } catch { /* optional storage */ }
  }
}

export async function changeCloudPassword(currentPassword: string, newPassword: string) {
  return request<{ ok: true }>('/api/auth/change-password', {
    method: 'POST', body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function telegramSettings(sectionId = 'materials') {
  return request<TelegramSettings>(`/api/telegram/settings${sectionQuery(sectionId)}`);
}

export async function saveTelegramSettings(payload: { botToken: string; chatId: string; currentPassword?: string; sectionId?: string }) {
  return request<{ ok: true; settings: TelegramSettings }>(`/api/telegram/settings${sectionQuery(payload.sectionId || 'materials')}`, {
    method: 'PUT', body: JSON.stringify(payload),
  });
}

export async function resetCloudContent(sectionId = 'materials') {
  return request<{ ok: true; state: CloudState }>(`/api/admin/reset-content${sectionQuery(sectionId)}`, { method: 'POST' });
}

export async function getCloudSchedule(sectionId = 'materials') {
  const result = await request<{ schedule: unknown | null }>(`/api/schedule${sectionQuery(sectionId)}`);
  return result.schedule;
}

export async function saveCloudSchedule(schedule: unknown, sectionId = 'materials') {
  return request<{ ok: true; schedule: unknown }>(`/api/schedule${sectionQuery(sectionId)}`, {
    method: 'PUT', body: JSON.stringify({ schedule }),
  });
}

export async function portalSections() {
  return (await request<{ sections: PortalSection[] }>('/api/portal/sections')).sections;
}

export async function createPortalSection(payload: { id: string; name: string; description: string; imageUrl: string }) {
  return request<{ ok: true; section: PortalSection }>('/api/portal/sections', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updatePortalSection(payload: { id: string; name: string; description: string; imageUrl: string }) {
  return request<{ ok: true; section: PortalSection }>('/api/portal/sections', { method: 'PUT', body: JSON.stringify(payload) });
}

export async function deletePortalSection(id: string) {
  return request<{ ok: true }>('/api/portal/sections', { method: 'DELETE', body: JSON.stringify({ id }) });
}

export const configured = Boolean(API_BASE);
