import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  StoreError,
  activateAccount,
  clearSessionCookie,
  deleteSession,
  ensureSchema,
  loginAccount,
  readCookie,
  readState,
  sessionAccount,
  sessionCookie,
  writeState,
} from './state-store.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number.parseInt(process.env.PORT || '3000', 10);
const bodyLimit = 20 * 1024 * 1024;

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function safePath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  if (pathname.endsWith('/')) return join(root, 'index.html');
  const relative = normalize(pathname).replace(/^([/\\])+/, '');
  const candidate = join(root, relative);
  return candidate.startsWith(root) ? candidate : join(root, 'index.html');
}

function sendJson(response, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  response.end(body);
}

function sendError(response, error) {
  const status = error instanceof StoreError ? error.status : 500;
  const message = error instanceof StoreError ? error.message : 'حدث خطأ غير متوقع في الخادم.';
  if (status >= 500) console.error(error);
  sendJson(response, status, { error: message, code: error.code || 'server_error' });
}

async function requestBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw new StoreError(413, 'حجم الطلب أكبر من الحد المسموح.', 'request_too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new StoreError(400, 'بيانات الطلب غير صالحة.', 'invalid_json');
  }
}

async function requireAccount(request) {
  const account = await sessionAccount(readCookie(request, 'materials_hub_session'));
  if (!account) throw new StoreError(401, 'يجب تسجيل دخول الممثل لتنفيذ هذا الإجراء.', 'unauthorized');
  return account;
}

async function handleApi(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/state') {
    const admin = url.searchParams.get('scope') === 'admin';
    if (admin) await requireAccount(request);
    return sendJson(response, 200, await readState({ admin }));
  }

  if (request.method === 'PUT' && url.pathname === '/api/state') {
    await requireAccount(request);
    await writeState(await requestBody(request));
    return sendJson(response, 200, { ok: true });
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    if (!process.env.DATABASE_URL) return sendJson(response, 200, { account: null, storage: 'local' });
    const account = await sessionAccount(readCookie(request, 'materials_hub_session'));
    return sendJson(response, 200, { account });
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/activate') {
    const result = await activateAccount(await requestBody(request));
    return sendJson(response, 201, { account: result.account }, { 'Set-Cookie': sessionCookie(result.token) });
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/login') {
    const result = await loginAccount(await requestBody(request));
    return sendJson(response, 200, { account: result.account }, { 'Set-Cookie': sessionCookie(result.token) });
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
    await deleteSession(readCookie(request, 'materials_hub_session'));
    return sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie });
  }

  return sendJson(response, 404, { error: 'المسار غير موجود.', code: 'not_found' });
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(request, response, url);

    let filePath = safePath(request.url || '/');
    try {
      if ((await stat(filePath)).isDirectory()) filePath = join(root, 'index.html');
    } catch {
      filePath = join(root, 'index.html');
    }
    const body = await readFile(filePath);
    const type = contentTypes[extname(filePath).toLowerCase()] || 'application/octet-stream';
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    response.end(body);
  } catch (error) {
    sendError(response, error);
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Materials Hub production server listening on 0.0.0.0:${port}`);
  if (!process.env.DATABASE_URL) console.warn('DATABASE_URL is not configured; the app will use local fallback until database is available.');
  else ensureSchema().catch((error) => console.error('Database schema preparation failed:', error));
});
