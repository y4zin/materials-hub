const ALLOWED_ORIGINS = new Set([
  'https://y4zin.github.io',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);
const MAX_BODY_BYTES = 1_800_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_CHUNK_BYTES = 512 * 1024;
const MAX_STORED_FILE_BYTES = 400 * 1024 * 1024;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const ACCOUNT = { username: 'MAE', name: 'ممثل الدفعة' };
const EMPTY_STATE = { subjects: [], posts: [], notifications: [] };
const FILE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function corsHeaders(headers, request) {
  const origin = request.headers.get('Origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-File-Name');
    headers.set('Access-Control-Max-Age', '86400');
  }
  headers.set('Vary', 'Origin');
  return headers;
}

function json(data, status = 200, request = null) {
  const headers = corsHeaders(new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    Expires: '0',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  }), request || new Request('https://worker.invalid'));
  return new Response(JSON.stringify(data), { status, headers });
}

function emptyResponse(status, request) {
  const headers = corsHeaders(new Headers({
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    Expires: '0',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  }), request);
  return new Response(null, { status, headers });
}

function errorResponse(message, status, request) {
  return json({ error: message }, status, request);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readJson(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new HttpError(415, 'يجب إرسال JSON فقط.');
  }
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength && Number(declaredLength) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'حجم البيانات يتجاوز حد قاعدة البيانات.');
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'حجم البيانات يتجاوز حد قاعدة البيانات.');
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError(400, 'JSON غير صالح.');
  }
  if (!isObject(parsed)) throw new HttpError(400, 'صيغة الطلب غير صالحة.');
  return parsed;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function newSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function bearerToken(request) {
  const authorization = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(authorization);
  return match ? match[1] : null;
}

async function validSession(request, env) {
  const token = bearerToken(request);
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    'SELECT token_hash FROM admin_sessions WHERE token_hash = ?1 AND expires_at > ?2 LIMIT 1',
  ).bind(tokenHash, now).first();
  return Boolean(row);
}

async function cryptoKey(env) {
  const secret = typeof env.TELEGRAM_SETTINGS_KEY === 'string' ? env.TELEGRAM_SETTINGS_KEY : '';
  if (secret.length < 16) throw new HttpError(503, 'إعداد تشفير Telegram غير مهيأ على الخادم.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function base64Encode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64Decode(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function encryptTelegramToken(env, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(token));
  const payload = new Uint8Array(iv.byteLength + encrypted.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(encrypted), iv.byteLength);
  return base64Encode(payload);
}

async function decryptTelegramToken(env, encrypted) {
  const payload = base64Decode(encrypted);
  if (payload.byteLength <= 12) throw new Error('Invalid encrypted Telegram token');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.slice(0, 12) }, await cryptoKey(env), payload.slice(12));
  return new TextDecoder().decode(plain);
}

function telegramSettingsView(row) {
  if (!row) return { configured: false, chatId: '', botTokenMasked: '' };
  return { configured: true, chatId: row.chat_id, botTokenMasked: '••••••••' };
}

async function readTelegramSettings(env, sectionId = 'materials') {
  if (sectionId === 'materials') return env.DB.prepare('SELECT bot_token_encrypted, chat_id FROM telegram_settings WHERE id = 1 LIMIT 1').first();
  return env.DB.prepare('SELECT bot_token_encrypted, chat_id FROM section_telegram_settings WHERE section_id = ?1 LIMIT 1').bind(sectionId).first();
}

function normalizeTelegramChatId(value) {
  const input = String(value || '').trim();
  const publicMatch = input.match(/^https?:\/\/t\.me\/(?:s\/)?([A-Za-z0-9_]{5,})\/?(?:\?.*)?$/i);
  if (publicMatch) return `@${publicMatch[1]}`;
  const privateMatch = input.match(/^https?:\/\/t\.me\/c\/(\d+)(?:\/\d+)?\/?(?:\?.*)?$/i);
  if (privateMatch) return `-100${privateMatch[1]}`;
  if (/^\d+$/.test(input)) return `-100${input}`;
  if (/^-100\d+$/.test(input)) return input;
  return input;
}

async function handleTelegramSettings(request, env, sectionId = 'materials') {
  if (!await validSession(request, env)) return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  if (request.method === 'GET') return json(telegramSettingsView(await readTelegramSettings(env, sectionId)), 200, request);
  const body = await readJson(request);
  const rawChatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
  const chatId = normalizeTelegramChatId(rawChatId);
  const token = typeof body.botToken === 'string' ? body.botToken.trim() : '';
  const clearToken = body.clearBotToken === true;
  const current = await readTelegramSettings(env, sectionId);
  if (!chatId && !current) return errorResponse('أدخل رابط أو يوزر المجموعة أو القناة.', 400, request);
  if (/^https?:\/\/t\.me\/(?:\+|joinchat\/)/i.test(rawChatId)) return errorResponse('رابط الدعوة الخاص لا يكشف معرف القناة للبوت. استخدم المعرّف الرقمي الذي يبدأ بـ -100.', 400, request);
  if (chatId && chatId.length > 180) return errorResponse('يوزر المجموعة أو القناة طويل جدًا.', 400, request);
  if (!current && !token) return errorResponse('أدخل توكن البوت.', 400, request);
  if (clearToken && !token) return errorResponse('لا يمكن حذف توكن البوت دون إدخال توكن بديل.', 400, request);
  const changingToken = Boolean(token) || clearToken;
  if (current && changingToken) {
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const passwordHash = await sha256Hex(currentPassword);
    const credential = await env.DB.prepare(
      'SELECT password_hash FROM admin_credentials WHERE id = 1 AND username = ?1 LIMIT 1',
    ).bind('MAE').first();
    if (!credential || credential.password_hash !== passwordHash) {
      return errorResponse('كلمة مرور الممثل غير صحيحة، ولم يتم تغيير توكن البوت.', 403, request);
    }
  }
  const encryptedToken = token ? await encryptTelegramToken(env, token) : current?.bot_token_encrypted;
  if (!encryptedToken) return errorResponse('توكن البوت غير مهيأ.', 400, request);
  const now = Math.floor(Date.now() / 1000);
  if (sectionId === 'materials') {
    await env.DB.prepare(
      'INSERT INTO telegram_settings (id, bot_token_encrypted, chat_id, updated_at) VALUES (1, ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET bot_token_encrypted = excluded.bot_token_encrypted, chat_id = excluded.chat_id, updated_at = excluded.updated_at',
    ).bind(encryptedToken, chatId || current.chat_id, now).run();
  } else {
    await env.DB.prepare(
      'INSERT INTO section_telegram_settings (section_id, bot_token_encrypted, chat_id, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(section_id) DO UPDATE SET bot_token_encrypted = excluded.bot_token_encrypted, chat_id = excluded.chat_id, updated_at = excluded.updated_at',
    ).bind(sectionId, encryptedToken, chatId || current.chat_id, now).run();
  }
try {
const webhookToken = token || (encryptedToken ? await decryptTelegramToken(env, encryptedToken) : '');
if (webhookToken) {
const webhookUrl = new URL('/api/telegram/webhook', request.url).toString();
await fetch(`https://api.telegram.org/bot${webhookToken}/setWebhook`, {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ url: webhookUrl }),
});
}
} catch {}
  return json({ ok: true, settings: telegramSettingsView({ chat_id: chatId || current.chat_id }) }, 200, request);
}

async function findPublishedAttachment(env, fileKey) {
  const sources = [{ sectionId: 'materials', state: await readState(env) }];
  const rows = await env.DB.prepare('SELECT id, state_json FROM site_sections').all();
  for (const row of rows.results || []) {
    try {
      const state = JSON.parse(row.state_json);
      if (isValidState(state)) sources.push({ sectionId: row.id, state });
    } catch {}
  }
  for (const source of sources) {
    for (const post of source.state.posts || []) {
      if (!post || !['published', 'archived'].includes(post.status) || !Array.isArray(post.attachments)) continue;
      const index = post.attachments.findIndex((attachment) => attachment?.objectKey === fileKey);
      if (index >= 0) return { sectionId: source.sectionId, post, attachment: post.attachments[index], index };
    }
  }
  return null;
}

async function sendTelegramFileToChat(env, request, chatId, fileKey) {
  if (!FILE_KEY_PATTERN.test(fileKey)) return { sent: false, token: '' };
  const found = await findPublishedAttachment(env, fileKey);
  if (!found) return { sent: false, token: '' };
  const settings = await readTelegramSettings(env, found.sectionId);
  if (!settings?.bot_token_encrypted) return { sent: false, token: '' };
  const token = await decryptTelegramToken(env, settings.bot_token_encrypted);
  const fileResponse = await handleFileRead(new Request(new URL(`/api/files/${fileKey}?download=1`, request.url), { headers: { Origin: new URL(request.url).origin } }), env, fileKey);
  if (!fileResponse.ok) return { sent: false, token };
  const blob = await fileResponse.blob();
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', blob, String(found.attachment?.name || 'attachment'));
  form.append('caption', `تم إرسال الملف: ${escapeTelegramText(found.attachment?.name || 'مرفق')}`.slice(0, 1000));
  const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendDocument`, { method: 'POST', body: form });
  const result = await response.json().catch(() => null);
  return { sent: response.ok && Boolean(result?.ok), token };
}

async function handleTelegramWebhook(request, env) {
  let update;
  try { update = await request.json(); } catch { return json({ ok: true }, 200, request); }
  const message = update?.message;
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  const startMatch = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(.+))?$/i);
  if (message?.chat?.id && startMatch) {
    const payload = String(startMatch[1] || '').trim();
    if (payload.toLowerCase().startsWith('file_')) {
      const fileKey = decodeURIComponent(payload.slice(5)).trim();
      try {
        const delivery = await sendTelegramFileToChat(env, request, message.chat.id, fileKey);
        let token = delivery.token;
        if (!token) {
          const settings = await readTelegramSettings(env, 'materials');
          if (settings?.bot_token_encrypted) token = await decryptTelegramToken(env, settings.bot_token_encrypted);
        }
        if (token) {
          await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: message.chat.id, text: delivery.sent ? 'تم إرسال الملف كاملًا كمرفق داخل المحادثة.' : 'تعذر العثور على الملف أو انتهت صلاحيته.' }) });
        }
      } catch {}
      return json({ ok: true }, 200, request);
    }
    let token = '';
    try { const settings = await readTelegramSettings(env); if (settings?.bot_token_encrypted) token = await decryptTelegramToken(env, settings.bot_token_encrypted); } catch { token = ''; }
    if (!token && env.TELEGRAM_BOT_TOKEN) token = env.TELEGRAM_BOT_TOKEN;
    if (token) {
      const webAppUrl = env.WEB_APP_URL || 'https://y4zin.github.io/materials-hub/';
      try { await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: message.chat.id, text: 'Open Materials Hub', reply_markup: { inline_keyboard: [[{ text: 'Open App', web_app: { url: webAppUrl } }]] } }) }); } catch {}
    }
  }
  return json({ ok: true }, 200, request);
}
function escapeTelegramText(value) {
  return String(value ?? '').replace(/[\\\r\n]+/g, ' ').trim();
}

function telegramDate(value) {
  const date = new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return 'غير محدد';
  return new Intl.DateTimeFormat('ar-IQ', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function displayValue(value) {
  if (value === undefined || value === null || value === '') return 'غير محدد';
  if (value === 'individual') return 'فردي';
  if (value === 'group') return 'جماعي';
  if (value === 'published') return 'منشور';
  if (value === 'archived') return 'مؤرشف';
  if (value === 'deleted') return 'محذوف';
  if (value === 'draft') return 'مسودة';
  return escapeTelegramText(value);
}

function postLabel(post) {
  return escapeTelegramText(post?.title || post?.shareTitle || post?.subject || 'منشور بلا عنوان');
}

function postDetails(post) {
  return [
    `العنوان: ${displayValue(post?.title || post?.shareTitle)}`,
    `المادة: ${displayValue(post?.subject)}`,
    `النوع: ${displayValue(post?.category)}`,
    `التاريخ: ${telegramDate(post?.updatedAt || post?.createdAt)}`,
  ];
}

const CHANGE_FIELDS = [
  ['title', 'العنوان'], ['subject', 'المادة'], ['category', 'النوع'],
  ['description', 'الوصف'], ['instructions', 'التعليمات'], ['deadline', 'الموعد النهائي'],
  ['instructor', 'التدريسي'], ['participation', 'المشاركة'], ['requiredStudents', 'عدد الطلاب'],
  ['externalLink', 'الرابط'], ['notes', 'الملاحظة'], ['pinned', 'التثبيت'], ['status', 'الحالة'],
];

function changedFields(oldPost, newPost) {
  return CHANGE_FIELDS.filter(([field]) => String(oldPost?.[field] ?? '') !== String(newPost?.[field] ?? ''))
    .map(([field, label]) => `- ${label}: من «${displayValue(oldPost?.[field])}» إلى «${displayValue(newPost?.[field])}»`);
}

function detectSiteChanges(previous, next) {
  const changes = [];
  const oldPosts = new Map((previous.posts || []).map((post) => [post?.id, post]));
  for (const post of next.posts || []) {
    if (!post?.id) continue;
    const old = oldPosts.get(post.id);
    let text = '';
    if (!old && post.status === 'published') {
      text = ['تم نشر منشور', [`تم نشر «${postLabel(post)}»`, ...postDetails(post)].join('\n')].join('\n');
    } else if (old && old.status !== 'published' && post.status === 'published') {
      text = ['تم نشر منشور', [`تم نشر «${postLabel(post)}»`, ...postDetails(post)].join('\n')].join('\n');
    } else if (old && old.status !== post.status && post.status === 'archived') {
      text = ['تمت أرشفة منشور', [`تمت أرشفة «${postLabel(post)}»`, ...postDetails(post)].join('\n')].join('\n');
    } else if (old && old.status !== post.status && post.status !== 'deleted' && post.status !== 'draft' && old.status !== 'draft') {
      text = ['تم تحديث حالة منشور', [`تم تحديث «${postLabel(post)}»`, ...postDetails(post)].join('\n')].join('\n');
    } else if (old && old.status === post.status && old.status !== 'draft' && old.updatedAt !== post.updatedAt) {
      const fields = changedFields(old, post);
      if (fields.length) text = [post.status === 'archived' ? 'تم تعديل منشور مؤرشف' : 'تم تعديل منشور', [`تم تعديل «${postLabel(post)}»`, `التاريخ: ${telegramDate(post.updatedAt)}`, ...fields].join('\n')].join('\n');
    }
    if (text) changes.push({ text, postId: post.status === 'deleted' || post.status === 'draft' ? null : post.id, post: post.status === 'deleted' || post.status === 'draft' ? null : post });
  }
  if (JSON.stringify(previous.subjects || []) !== JSON.stringify(next.subjects || [])) changes.push({ text: 'تم تعديل دليل المواد والتدريسيين', postId: null });
  return changes;
}


async function sendTelegramChanges(env, changes, sectionId = 'materials') {
  if (!changes.length) return { sent: 0, configured: false };
  const settings = await readTelegramSettings(env, sectionId);
  if (!settings) return { sent: 0, configured: false };
  const token = await decryptTelegramToken(env, settings.bot_token_encrypted);
  let sent = 0;
  for (const change of changes) {
    const botFooter = 'للدخول إلى البوت: @MaterialsHubbot';
    const message = `${change.text}\n${botFooter}`.slice(0, 3900);
    const body = { chat_id: settings.chat_id, text: message };
    if (change.postId) {
      const fileButtons = (change.post?.attachments || []).filter((attachment) => FILE_KEY_PATTERN.test(attachment?.objectKey || '')).map((attachment) => ({
        text: `إرسال الملف: ${String(attachment.name || 'مرفق').slice(0, 28)}`,
        url: `https://t.me/MaterialsHubbot?start=file_${attachment.objectKey}`,
      }));
      body.reply_markup = {
        inline_keyboard: [[{
          text: 'عرض المنشور داخل البوت',
          url: `https://y4zin.github.io/materials-hub/?section=${encodeURIComponent(sectionId)}&post=${encodeURIComponent(change.postId)}`,
        }], ...fileButtons.map((button) => [button])],
      };
    }
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Telegram HTTP ${response.status}`);
    const result = await response.json().catch(() => null);
    if (!result?.ok) throw new Error('Telegram rejected the message');
    sent += 1;
  }
  return { sent, configured: true };
}

async function readState(env) {
  const row = await env.DB.prepare('SELECT state_json FROM site_state WHERE id = 1 LIMIT 1').first();
  if (!row) return EMPTY_STATE;
  try {
    const state = JSON.parse(row.state_json);
    return isValidState(state) ? state : EMPTY_STATE;
  } catch {
    return EMPTY_STATE;
  }
}

function isValidState(state) {
  return isObject(state)
    && Array.isArray(state.subjects)
    && Array.isArray(state.posts)
    && Array.isArray(state.notifications);
}

function normalizeSectionId(value) {
  const id = String(value || 'materials').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,39}$/.test(id) ? id : 'materials';
}

function sectionIdFromRequest(request) {
  return normalizeSectionId(new URL(request.url).searchParams.get('section'));
}

async function readSectionState(env, sectionId) {
  if (sectionId === 'materials') return readState(env);
  const row = await env.DB.prepare('SELECT state_json FROM site_sections WHERE id = ?1 LIMIT 1').bind(sectionId).first();
  if (!row) return EMPTY_STATE;
  try { const state = JSON.parse(row.state_json); return isValidState(state) ? state : EMPTY_STATE; } catch { return EMPTY_STATE; }
}

async function writeSectionState(env, sectionId, state) {
  const stateJson = JSON.stringify(state);
  const now = Math.floor(Date.now() / 1000);
  if (sectionId === 'materials') {
    await env.DB.prepare('INSERT INTO site_state (id, state_json, updated_at) VALUES (1, ?1, ?2) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at').bind(stateJson, now).run();
  } else {
    await env.DB.prepare('UPDATE site_sections SET state_json = ?1, updated_at = ?2 WHERE id = ?3').bind(stateJson, now, sectionId).run();
  }
}

async function handlePortalSections(request, env) {
  if (request.method === 'GET') {
    const rows = await env.DB.prepare('SELECT s.id, s.name, s.description, COALESCE(i.image_data, s.image_url) AS image_url, s.updated_at FROM site_sections s LEFT JOIN section_images i ON i.section_id = s.id ORDER BY s.updated_at ASC').all();
    return json({ sections: rows.results || [] }, 200, request);
  }
  if (!await validSession(request, env)) return errorResponse('سجّل الدخول بحساب المسؤول لإدارة الأقسام.', 401, request);
  let body;
  try { body = await readJson(request); } catch (error) { return errorResponse(error.message, error.status || 400, request); }
  const id = String(body.id || body.slug || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  const image = String(body.imageUrl || '').trim();
  const isExternalImage = /^https?:\/\//i.test(image);
  const isEmbeddedImage = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image);
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)
    || (request.method !== 'DELETE' && (!name || name.length > 120 || description.length > 500))) {
    return errorResponse('تحقق من معرف القسم واسمه ووصفه.', 400, request);
  }
  if (isExternalImage) {
    try { if (!['http:', 'https:'].includes(new URL(image).protocol)) throw new Error('bad image url'); }
    catch { return errorResponse('رابط الصورة غير صالح.', 400, request); }
  }
  if (image && !isExternalImage && !isEmbeddedImage) return errorResponse('أدخل رابط صورة http(s) صالحًا أو ارفع صورة من الجهاز.', 400, request);
  if (isExternalImage && image.length > 1000) return errorResponse('رابط الصورة طويل جدًا.', 400, request);
  if (isEmbeddedImage && image.length > 1200000) return errorResponse('حجم صورة القسم بعد الضغط كبير جدًا.', 413, request);
  const now = Math.floor(Date.now() / 1000);
  const imageUrl = isExternalImage ? image : '';
  if (request.method === 'POST') {
    if (id === 'materials') return errorResponse('معرف قسم هندسة المواد محجوز.', 400, request);
    try {
      await env.DB.prepare('INSERT INTO site_sections (id, name, description, image_url, state_json, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, name, description, imageUrl, JSON.stringify(EMPTY_STATE), now).run();
      if (isEmbeddedImage) await env.DB.prepare('INSERT INTO section_images (section_id, image_data, updated_at) VALUES (?1, ?2, ?3)').bind(id, image, now).run();
      // ينسخ القسم الجديد توكن البوت المحفوظ في قسم المواد، بينما تبقى القناة/المجموعة فارغة.
      try {
        const sourceTelegram = await env.DB.prepare('SELECT bot_token_encrypted FROM telegram_settings WHERE id = 1 LIMIT 1').first();
        if (sourceTelegram?.bot_token_encrypted) {
          await env.DB.prepare('INSERT INTO section_telegram_settings (section_id, bot_token_encrypted, chat_id, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(section_id) DO NOTHING').bind(id, sourceTelegram.bot_token_encrypted, '', now).run();
        }
      } catch { /* إذا لم يضبط المسؤول توكن المواد بعد، سيظهر الحقل عند إعداد القسم */ }
    } catch { return errorResponse('هذا القسم موجود مسبقًا أو بياناته غير صالحة.', 409, request); }
    return json({ ok: true, section: { id, name, description, image_url: image } }, 201, request);
  }
  if (request.method === 'PUT') {
    const updated = await env.DB.prepare('UPDATE site_sections SET name = ?1, description = ?2, image_url = ?3, updated_at = ?4 WHERE id = ?5').bind(name, description, imageUrl, now, id).run();
    if (!updated.meta?.changes) return errorResponse('القسم غير موجود.', 404, request);
    if (isEmbeddedImage) {
      await env.DB.prepare('INSERT INTO section_images (section_id, image_data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(section_id) DO UPDATE SET image_data = excluded.image_data, updated_at = excluded.updated_at').bind(id, image, now).run();
    } else {
      await env.DB.prepare('DELETE FROM section_images WHERE section_id = ?1').bind(id).run();
    }
    return json({ ok: true, section: { id, name, description, image_url: image } }, 200, request);
  }
  if (request.method === 'DELETE') {
    if (id === 'materials') return errorResponse('لا يمكن حذف قسم هندسة المواد.', 400, request);
    await env.DB.prepare('DELETE FROM section_images WHERE section_id = ?1').bind(id).run();
    const deleted = await env.DB.prepare('DELETE FROM site_sections WHERE id = ?1').bind(id).run();
    if (!deleted.meta?.changes) return errorResponse('القسم غير موجود.', 404, request);
    return json({ ok: true }, 200, request);
  }
  return errorResponse('المسار غير موجود.', 404, request);
}

function isBoundedString(value, maxLength) {
  return typeof value === 'string' && value.length <= maxLength;
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function scheduleTimeMinutes(value) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function isValidSchedule(schedule) {
  if (!isObject(schedule)
    || !hasOnlyKeys(schedule, ['collegeName', 'department', 'academicYear', 'semester', 'studyType', 'stage', 'section', 'days'])
    || !isBoundedString(schedule.collegeName, 80)
    || !isBoundedString(schedule.department, 80)
    || !isBoundedString(schedule.academicYear, 40)
    || !isBoundedString(schedule.semester, 40)
    || !isBoundedString(schedule.studyType, 40)
    || !isBoundedString(schedule.stage, 40)
    || !isBoundedString(schedule.section, 40)
    || !Array.isArray(schedule.days)
    || schedule.days.length !== 5) return false;

  return schedule.days.every((day) => {
    if (!isObject(day)
      || !hasOnlyKeys(day, ['id', 'label', 'lessons'])
      || !isBoundedString(day.id, 40)
      || !isBoundedString(day.label, 40)
      || !Array.isArray(day.lessons)
      || day.lessons.length > 20) return false;
    for (let index = 0; index < day.lessons.length; index += 1) {
      const lesson = day.lessons[index];
      const start = scheduleTimeMinutes(lesson?.start);
      const end = scheduleTimeMinutes(lesson?.end);
      if (!isObject(lesson)
        || !hasOnlyKeys(lesson, ['id', 'start', 'end', 'subject', 'instructor'])
        || !isBoundedString(lesson.id, 40)
        || start === null
        || end === null
        || start >= end
        || !isBoundedString(lesson.subject, 100)
        || !isBoundedString(lesson.instructor, 400)) return false;
      for (let otherIndex = 0; otherIndex < index; otherIndex += 1) {
        const other = day.lessons[otherIndex];
        const otherStart = scheduleTimeMinutes(other.start);
        const otherEnd = scheduleTimeMinutes(other.end);
        if (otherStart === null || otherEnd === null || start < otherEnd && otherStart < end) return false;
      }
    }
    return true;
  });
}

async function handleSchedule(request, env, sectionId = sectionIdFromRequest(request)) {
  if (request.method === 'GET') {
    const state = await readSectionState(env, sectionId);
    return json({ schedule: state.schedule ?? null }, 200, request);
  }
  if (!await validSession(request, env)) {
    return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  }
  const body = await readJson(request);
  if (!isValidSchedule(body.schedule)) {
    return errorResponse('بنية الجدول غير صالحة؛ تحقق من الأيام والدروس والحدود النصية والزمنية.', 400, request);
  }
  const state = await readSectionState(env, sectionId);
  const nextState = { ...state, schedule: body.schedule };
  const stateJson = JSON.stringify(nextState);
  if (new TextEncoder().encode(stateJson).byteLength > MAX_BODY_BYTES) {
    return errorResponse('حجم الحالة أكبر من حد قاعدة البيانات.', 413, request);
  }
  await writeSectionState(env, sectionId, nextState);
  return json({ ok: true, schedule: body.schedule }, 200, request);
}

function objectKeys(state) {
  const keys = new Set();
  for (const post of state.posts || []) {
    for (const attachment of post?.attachments || []) {
      if (typeof attachment?.objectKey === 'string' && FILE_KEY_PATTERN.test(attachment.objectKey)) {
        keys.add(attachment.objectKey);
      }
    }
  }
  return keys;
}

async function deleteStoredFile(env, key) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM site_file_chunks WHERE file_id = ?1').bind(key),
    env.DB.prepare('DELETE FROM site_files WHERE file_id = ?1').bind(key),
  ]);
}

async function deleteUnusedFiles(env, oldState, nextState) {
  const retained = objectKeys(nextState);
  const removed = [...objectKeys(oldState)].filter((key) => !retained.has(key));
  for (const key of removed) {
    try { await deleteStoredFile(env, key); } catch { /* state save remains successful */ }
  }
}

function publicState(state) {
  const posts = state.posts.filter((post) =>
    post && (post.status === 'published' || post.status === 'archived'),
  );
  const postIds = new Set(posts.map((post) => post.id));
  return {
    subjects: state.subjects,
    posts,
    notifications: state.notifications.filter((item) =>
      item && item.postId && postIds.has(item.postId),
    ),
  };
}

async function handleLogin(request, env) {
  const body = await readJson(request);
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const candidateHash = await sha256Hex(password);
  const row = username === 'MAE'
    ? await env.DB.prepare(
      'SELECT username, password_hash FROM admin_credentials WHERE id = 1 LIMIT 1',
    ).first()
    : null;
  if (!row || row.username !== 'MAE' || row.password_hash !== candidateHash) {
    return errorResponse('اسم المستخدم أو كلمة المرور غير صحيحة.', 401, request);
  }

  const token = newSessionToken();
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?1, ?2, ?3)',
  ).bind(tokenHash, now + SESSION_SECONDS, now).run();
  return json({ account: ACCOUNT, token, storage: 'cloudflare' }, 200, request);
}

async function handleResetContent(request, env, sectionId = sectionIdFromRequest(request)) {
  if (!await validSession(request, env)) return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  const previousState = await readSectionState(env, sectionId);
  const nextState = {
    subjects: previousState.subjects,
    posts: [],
    notifications: [],
    ...(Object.prototype.hasOwnProperty.call(previousState, 'schedule') ? { schedule: previousState.schedule } : {}),
  };
  await writeSectionState(env, sectionId, nextState);
  await deleteUnusedFiles(env, previousState, nextState);
  return json({ ok: true, state: nextState }, 200, request);
}

async function handleLogout(request, env) {
  const token = bearerToken(request);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1').bind(tokenHash).run();
  }
  return json({ ok: true }, 200, request);
}

async function handleChangePassword(request, env) {
  if (!await validSession(request, env)) {
    return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  }
  const body = await readJson(request);
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 5) {
    return errorResponse('يجب أن تتكون كلمة المرور من 5 أحرف على الأقل.', 400, request);
  }
  if (!currentPassword) return errorResponse('أدخل كلمة المرور الحالية.', 400, request);
  const credentials = await env.DB.prepare(
    'SELECT username, password_hash FROM admin_credentials WHERE id = 1 LIMIT 1',
  ).first();
  if (!credentials?.password_hash || await sha256Hex(currentPassword) !== credentials.password_hash) {
    return errorResponse('كلمة المرور الحالية غير صحيحة.', 403, request);
  }
  const passwordHash = await sha256Hex(newPassword);
  const now = Math.floor(Date.now() / 1000);
  const update = await env.DB.prepare(
    'UPDATE admin_credentials SET password_hash = ?1, updated_at = ?2 WHERE id = 1 AND username = ?3',
  ).bind(passwordHash, now, 'MAE').run();
  if (!update.meta?.changes) {
    return errorResponse('تعذر تحديث كلمة المرور.', 503, request);
  }
  await env.DB.prepare('DELETE FROM admin_sessions').run();
  return json({ ok: true }, 200, request);
}
function safeFileName(request) {
  const encoded = request.headers.get('X-File-Name') || 'attachment';
  let name = 'attachment';
  try { name = decodeURIComponent(encoded); } catch { name = encoded; }
  return name.replace(/[\\/\r\n\0]/g, '_').slice(0, 180) || 'attachment';
}

function safeContentType(value) {
  const type = String(value || '').split(';', 1)[0].trim();
  if (!/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(type)) {
    return 'application/octet-stream';
  }
  const normalized = type.toLowerCase();
  return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
}

async function handleFileUpload(request, env) {
  if (!await validSession(request, env)) return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength && Number(declaredLength) > MAX_FILE_BYTES) {
    return errorResponse('حجم الملف أكبر من الحد المسموح (10 ميغابايت).', 413, request);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > MAX_FILE_BYTES) {
    return errorResponse('الملف فارغ أو أكبر من الحد المسموح (10 ميغابايت).', 413, request);
  }
  const usage = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM site_files LIMIT 1').first();
  if (Number(usage?.total_bytes || 0) + bytes.byteLength > MAX_STORED_FILE_BYTES) {
    return errorResponse('وصل مخزن المرفقات إلى سقفه المجاني (400 ميغابايت). احذف ملفات قديمة قبل إضافة غيرها.', 413, request);
  }
  const key = crypto.randomUUID();
  const name = safeFileName(request);
  const contentType = safeContentType(request.headers.get('Content-Type'));
  const statements = [env.DB.prepare(
    'INSERT INTO site_files (file_id, file_name, content_type, size_bytes, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
  ).bind(key, name, contentType, bytes.byteLength, Math.floor(Date.now() / 1000))];
  for (let offset = 0, chunkIndex = 0; offset < bytes.byteLength; offset += FILE_CHUNK_BYTES, chunkIndex += 1) {
    const chunk = bytes.slice(offset, Math.min(offset + FILE_CHUNK_BYTES, bytes.byteLength));
    statements.push(env.DB.prepare(
      'INSERT INTO site_file_chunks (file_id, chunk_index, chunk_data) VALUES (?1, ?2, ?3)',
    ).bind(key, chunkIndex, chunk.buffer));
  }
  await env.DB.batch(statements);
  return json({ key, size: bytes.byteLength }, 201, request);
}

async function handleFileDelete(request, env, key) {
  if (!await validSession(request, env)) return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
  if (!FILE_KEY_PATTERN.test(key)) return errorResponse('معرّف الملف غير صالح.', 400, request);
  const state = await readState(env);
  if (objectKeys(state).has(key)) return errorResponse('لا يمكن حذف ملف ما زال مرتبطًا بمنشور.', 409, request);
  await deleteStoredFile(env, key);
  return json({ ok: true }, 200, request);
}

function blobBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return new Uint8Array();
}

async function handleFileRead(request, env, key) {
  if (!FILE_KEY_PATTERN.test(key)) return errorResponse('الملف غير موجود.', 404, request);
  const state = await readState(env);
  const admin = await validSession(request, env);
  const publishedAttachment = await findPublishedAttachment(env, key);
  const attached = Boolean(publishedAttachment) || (admin && state.posts.some((post) => Array.isArray(post.attachments) && post.attachments.some((attachment) => attachment?.objectKey === key)));
  if (!attached) return errorResponse('الملف غير موجود.', 404, request);
  const file = await env.DB.prepare(
    'SELECT file_name, content_type, size_bytes FROM site_files WHERE file_id = ?1 LIMIT 1',
  ).bind(key).first();
  if (!file) return errorResponse('الملف غير موجود.', 404, request);
  const result = await env.DB.prepare(
    'SELECT chunk_index, chunk_data FROM site_file_chunks WHERE file_id = ?1 ORDER BY chunk_index LIMIT 32',
  ).bind(key).all();
  const chunks = result.results || [];
  const size = Number(file.size_bytes);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    const data = blobBytes(chunk.chunk_data);
    if (!data.byteLength || offset + data.byteLength > size) return errorResponse('تعذر قراءة الملف المخزن.', 500, request);
    bytes.set(data, offset);
    offset += data.byteLength;
  }
  if (offset !== size) return errorResponse('الملف المخزن غير مكتمل.', 500, request);
  const headers = new Headers({
    'Content-Type': safeContentType(file.content_type),
    'Content-Length': String(size),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  const type = safeContentType(file.content_type);
  const forceDownload = new URL(request.url).searchParams.get('download') === '1';
  const safeInline = !forceDownload && /^(image\/(avif|bmp|gif|jpeg|jpg|png|webp)|video\/(mp4|webm|ogg)|application\/pdf)$/.test(type);
  const name = String(file.file_name || key).replace(/[\r\n\0]/g, '_').slice(0, 180);
  const encodedName = encodeURIComponent(name).replace(/'/g, '%27');
  headers.set('Content-Disposition', `${safeInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`);
  const isPublic = Boolean(publishedAttachment);
  headers.set('Cache-Control', isPublic ? 'public, max-age=3600' : 'private, no-store');
  headers.set('Access-Control-Expose-Headers', 'Content-Disposition');
  headers.set('Content-Security-Policy', "frame-ancestors 'self' https://y4zin.github.io http://localhost:3000 http://127.0.0.1:3000");
  corsHeaders(headers, request);
  return new Response(bytes, { status: 200, headers });
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') return emptyResponse(204, request);
  if (method === 'GET' && path === '/health') {
    await env.DB.prepare('SELECT 1 AS ok').first();
    return json({ status: 'ok' }, 200, request);
  }
  if (method === 'GET' && path === '/api/auth/me') {
    const authenticated = await validSession(request, env);
    return json({ account: authenticated ? ACCOUNT : null, storage: 'cloudflare' }, 200, request);
  }
  if (method === 'POST' && path === '/api/auth/login') return handleLogin(request, env);
  if (method === 'POST' && path === '/api/auth/logout') return handleLogout(request, env);
  if (method === 'POST' && path === '/api/admin/reset-content') return handleResetContent(request, env, sectionIdFromRequest(request));
  if (path === '/api/schedule' && (method === 'GET' || method === 'PUT')) return handleSchedule(request, env, sectionIdFromRequest(request));
  if (method === 'POST' && path === '/api/auth/change-password') {
    return handleChangePassword(request, env);
  }
  if (path === '/api/telegram/settings' && (method === 'GET' || method === 'PUT')) {
    return handleTelegramSettings(request, env, sectionIdFromRequest(request));
  }
  if (path === '/api/portal/sections' && (method === 'GET' || method === 'POST' || method === 'PUT' || method === 'DELETE')) {
    return handlePortalSections(request, env);
  }
  if (method === 'POST' && path === '/api/telegram/webhook') {
    return handleTelegramWebhook(request, env);
  }
  if (method === 'POST' && path === '/api/files') return handleFileUpload(request, env);
  if (path.startsWith('/api/files/')) {
    const key = path.slice('/api/files/'.length);
    if (method === 'GET') return handleFileRead(request, env, key);
    if (method === 'DELETE') return handleFileDelete(request, env, key);
  }
  if (method === 'GET' && path === '/api/state') {
    const admin = url.searchParams.get('scope') === 'admin';
    if (admin && !await validSession(request, env)) {
      return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
    }
    const state = await readSectionState(env, sectionIdFromRequest(request));
    return json(admin ? state : publicState(state), 200, request);
  }
  if (method === 'PUT' && path === '/api/state') {
    if (!await validSession(request, env)) {
      return errorResponse('جلسة غير صالحة أو منتهية.', 401, request);
    }
    const body = await readJson(request);
    const incomingState = isValidState(body?.state) ? body.state : (isValidState(body) ? body : null); if (!incomingState) {
      return errorResponse('يجب أن تحتوي الحالة على مصفوفات subjects وposts وnotifications.', 400, request);
    }
    const sectionId = sectionIdFromRequest(request);
    const previousState = await readSectionState(env, sectionId);
    const storedState = {
      subjects: incomingState.subjects,
      posts: incomingState.posts,
      notifications: incomingState.notifications,
      ...(Object.prototype.hasOwnProperty.call(previousState, 'schedule') ? { schedule: previousState.schedule } : {}),
    };
    const stateJson = JSON.stringify(storedState);
    if (new TextEncoder().encode(stateJson).byteLength > MAX_BODY_BYTES) {
      return errorResponse('حجم الحالة أكبر من حد قاعدة البيانات. احذف بعض المحتوى القديم أو قلّل حجمه.', 413, request);
    }
    const now = Math.floor(Date.now() / 1000);
    await writeSectionState(env, sectionId, storedState);
    // أرسل الإشعار فور تثبيت الحالة؛ تنظيف الملفات القديمة لا يجب أن يؤخر Telegram.
    const changes = detectSiteChanges(previousState, storedState);
    let telegram = { sent: 0, configured: false };
    if (changes.length) {
      try { telegram = await sendTelegramChanges(env, changes, sectionId); }
      catch { telegram = { sent: 0, configured: true, failed: true }; }
    }
    await deleteUnusedFiles(env, previousState, storedState);
    return json({ ok: true, telegram }, 200, request);
  }
  return errorResponse('المسار غير موجود.', 404, request);
}

export { normalizeTelegramChatId };

export default {
  async fetch(request, env) {
  const path = new URL(request.url).pathname;
    const origin = request.headers.get('Origin');
    if (path !== '/api/telegram/webhook' && origin && !ALLOWED_ORIGINS.has(origin)) {
      return errorResponse('الأصل غير مسموح.', 403, request);
    }
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        return errorResponse(error.message, error.status, request);
      }
      // لا نسجل الطلب أو جسمه أو بيانات الاعتماد؛ الاستجابة لا تكشف تفاصيل داخلية.
      return errorResponse('حدث خطأ داخلي.', 500, request);
    }
  },
};
