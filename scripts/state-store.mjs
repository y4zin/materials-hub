import mysql from 'mysql2/promise';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

export const defaultSubjects = [
  { id: 'workshop', name: 'ورشة هندسية', instructor: 'م.م. علي صباح نوري' },
  { id: 'cad1', name: 'رسم هندسي بالحاسوب 1', instructor: 'أ.م. ابراهيم عبد الوهاب، أ.م. اسراء علي عبود، م.م. دعاء عايد، م.م. شيماء شهاب' },
  { id: 'physics', name: 'فيزياء المواد', instructor: 'م. احمد كمال محمود' },
  { id: 'mechanics', name: 'ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
  { id: 'democracy', name: 'الديمقراطية وحقوق الانسان', instructor: 'م.م. نور ضياء مشفي' },
  { id: 'arabic', name: 'عربي', instructor: 'م. كوثر سلمان جواد' },
  { id: 'math', name: 'رياضيات', instructor: 'م.د. احمد حافظ محمد' },
];

export class StoreError extends Error {
  constructor(status, message, code = 'store_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let pool;
let schemaPromise;

function database() {
  if (!process.env.DATABASE_URL) {
    throw new StoreError(503, 'التخزين المشترك غير مهيأ في بيئة الموقع.', 'database_unconfigured');
  }
  if (!pool) {
    pool = mysql.createPool({
      uri: process.env.DATABASE_URL,
      waitForConnections: true,
      connectionLimit: 5,
      maxIdle: 2,
      idleTimeout: 240000,
      enableKeepAlive: true,
    });
  }
  return pool;
}

function defaultState() {
  return { subjects: defaultSubjects, posts: [], notifications: [] };
}

export async function ensureSchema() {
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    const db = database();
    await db.query(`CREATE TABLE IF NOT EXISTS materials_hub_state (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      subjects_json LONGTEXT NOT NULL,
      posts_json LONGTEXT NOT NULL,
      notifications_json LONGTEXT NOT NULL,
      updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    )`);
    await db.query(`CREATE TABLE IF NOT EXISTS materials_hub_accounts (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(320) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      password_salt CHAR(32) NOT NULL,
      password_hash CHAR(128) NOT NULL,
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    )`);
    await db.query(`CREATE TABLE IF NOT EXISTS materials_hub_sessions (
      token_hash CHAR(64) NOT NULL PRIMARY KEY,
      account_id BIGINT UNSIGNED NOT NULL,
      expires_at TIMESTAMP(3) NOT NULL,
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX sessions_account_idx (account_id),
      INDEX sessions_expiry_idx (expires_at),
      CONSTRAINT sessions_account_fk FOREIGN KEY (account_id) REFERENCES materials_hub_accounts(id) ON DELETE CASCADE
    )`);
    const state = defaultState();
    await db.query(
      'INSERT IGNORE INTO materials_hub_state (id, subjects_json, posts_json, notifications_json) VALUES (1, ?, ?, ?)',
      [JSON.stringify(state.subjects), JSON.stringify(state.posts), JSON.stringify(state.notifications)],
    );
  })().catch((error) => {
    schemaPromise = undefined;
    throw error;
  });
  return schemaPromise;
}

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizeState(row) {
  return {
    subjects: Array.isArray(parseJson(row.subjects_json, [])) ? parseJson(row.subjects_json, []) : [],
    posts: Array.isArray(parseJson(row.posts_json, [])) ? parseJson(row.posts_json, []) : [],
    notifications: Array.isArray(parseJson(row.notifications_json, [])) ? parseJson(row.notifications_json, []) : [],
  };
}

export async function readState({ admin = false } = {}) {
  await ensureSchema();
  const db = database();
  const [rows] = await db.query('SELECT subjects_json, posts_json, notifications_json FROM materials_hub_state WHERE id = 1 LIMIT 1');
  const state = rows[0] ? normalizeState(rows[0]) : defaultState();
  if (admin) return state;
  const visiblePosts = state.posts.filter((post) => post && (post.status === 'published' || post.status === 'archived'));
  const visibleIds = new Set(visiblePosts.map((post) => post.id));
  return {
    subjects: state.subjects,
    posts: visiblePosts,
    notifications: state.notifications.filter((item) => item && item.postId && visibleIds.has(item.postId)),
  };
}

export async function writeState(state) {
  await ensureSchema();
  const safe = {
    subjects: Array.isArray(state?.subjects) ? state.subjects : [],
    posts: Array.isArray(state?.posts) ? state.posts : [],
    notifications: Array.isArray(state?.notifications) ? state.notifications : [],
  };
  const encoded = [JSON.stringify(safe.subjects), JSON.stringify(safe.posts), JSON.stringify(safe.notifications)];
  if (encoded.some((value) => value.length > 15_000_000)) {
    throw new StoreError(413, 'حجم البيانات أو المرفقات أكبر من الحد الآمن للتخزين.', 'state_too_large');
  }
  const db = database();
  await db.query(
    'UPDATE materials_hub_state SET subjects_json = ?, posts_json = ?, notifications_json = ? WHERE id = 1',
    encoded,
  );
}

function passwordHash(password, salt) {
  return scrypt(password, Buffer.from(salt, 'hex'), 64).then((hash) => hash.toString('hex'));
}

async function checkPassword(password, salt, expected) {
  const actual = Buffer.from(await passwordHash(password, salt), 'hex');
  const target = Buffer.from(expected, 'hex');
  return actual.length === target.length && timingSafeEqual(actual, target);
}

function accountView(row) {
  return { email: row.email, name: row.name };
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function activateAccount({ email, password, name, code }) {
  await ensureSchema();
  const expected = process.env.REPRESENTATIVE_ACTIVATION_CODE;
  if (!expected) throw new StoreError(503, 'لم يضبط مالك الموقع رمز تفعيل الممثل بعد.', 'activation_unconfigured');
  const supplied = String(code || '');
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    throw new StoreError(401, 'رمز التفعيل غير صحيح.', 'invalid_activation_code');
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail.includes('@') || String(password || '').length < 10) {
    throw new StoreError(400, 'تحقق من البريد وكلمة المرور، وكلمة المرور لا تقل عن 10 أحرف.', 'invalid_account');
  }
  const db = database();
  const [existing] = await db.query('SELECT id FROM materials_hub_accounts WHERE email = ? LIMIT 1', [normalizedEmail]);
  if (existing.length) throw new StoreError(409, 'يوجد حساب ممثل بهذا البريد بالفعل.', 'account_exists');
  const salt = randomBytes(16).toString('hex');
  const hash = await passwordHash(password, salt);
  const displayName = String(name || '').trim().slice(0, 160) || 'ممثل الدفعة';
  const [result] = await db.query(
    'INSERT INTO materials_hub_accounts (email, name, password_salt, password_hash) VALUES (?, ?, ?, ?)',
    [normalizedEmail, displayName, salt, hash],
  );
  return createSession({ id: result.insertId, email: normalizedEmail, name: displayName });
}

export async function loginAccount({ email, password }) {
  await ensureSchema();
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const db = database();
  const [rows] = await db.query('SELECT id, email, name, password_salt, password_hash FROM materials_hub_accounts WHERE email = ? LIMIT 1', [normalizedEmail]);
  const row = rows[0];
  if (!row || !(await checkPassword(String(password || ''), row.password_salt, row.password_hash))) {
    throw new StoreError(401, 'بيانات الدخول غير صحيحة.', 'invalid_login');
  }
  return createSession(row);
}

async function createSession(account) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);
  const db = database();
  await db.query('INSERT INTO materials_hub_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)', [hashToken(token), account.id, expires]);
  return { token, account: accountView(account) };
}

export async function sessionAccount(token) {
  if (!token) return null;
  await ensureSchema();
  const db = database();
  await db.query('DELETE FROM materials_hub_sessions WHERE expires_at <= CURRENT_TIMESTAMP(3)');
  const [rows] = await db.query(
    `SELECT a.id, a.email, a.name
     FROM materials_hub_sessions s
     JOIN materials_hub_accounts a ON a.id = s.account_id
     WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP(3)
     LIMIT 1`,
    [hashToken(token)],
  );
  return rows[0] ? accountView(rows[0]) : null;
}

export async function deleteSession(token) {
  if (!token || !process.env.DATABASE_URL) return;
  await ensureSchema();
  await database().query('DELETE FROM materials_hub_sessions WHERE token_hash = ?', [hashToken(token)]);
}

export function sessionCookie(token) {
  return `materials_hub_session=${encodeURIComponent(token)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=None; Secure`;
}

export const clearSessionCookie = 'materials_hub_session=; Path=/; Max-Age=0; HttpOnly; SameSite=None; Secure';

export function readCookie(request, name) {
  const header = request.headers.cookie || '';
  const pair = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : '';
}
