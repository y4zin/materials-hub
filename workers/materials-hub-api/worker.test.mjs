import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { normalizeTelegramChatId } from './index.js';

const password = 'a'.repeat(64);
const encoder = new TextEncoder();
async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function makeEnv() {
  const fileObjects = new Map();
  const fileChunks = new Map();
  const sections = new Map();
  const sectionImages = new Map();
  const db = {
    state: {
      subjects: [{ id: 's1', name: 'فيزياء المواد', instructor: 'أستاذ' }],
      posts: [
        { id: 'p1', title: 'منشور عام', status: 'published' },
        { id: 'p2', title: 'مسودة سرية', status: 'draft' },
        { id: 'p3', title: 'أرشيف', status: 'archived' },
      ],
      notifications: [
        { id: 'n1', title: 'تحديث عام', postId: 'p1' },
        { id: 'n2', title: 'تحديث مسودة', postId: 'p2' },
      ],
    },
    passwordHash: null,
    username: 'MAE',
    sessions: new Map(),
    fileObjects,
    fileChunks,
    sections,
    sectionImages,
    prepare(sql) {
      const db = this;
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes('SELECT 1 AS ok')) return { ok: 1 };
          if (sql.includes('SELECT state_json FROM site_state')) return { state_json: JSON.stringify(db.state) };
          if (sql.includes('SELECT username, password_hash FROM admin_credentials')) return { username: db.username, password_hash: db.passwordHash };
          if (sql.includes('SELECT token_hash FROM admin_sessions')) return db.sessions.has(params[0]) && db.sessions.get(params[0]).expires_at > params[1] ? { token_hash: params[0] } : null;
          if (sql.includes('SUM(size_bytes) FROM site_files')) return { total_bytes: [...db.fileObjects.values()].reduce((sum, file) => sum + file.size_bytes, 0) };
          if (sql.includes('SELECT file_name, content_type, size_bytes FROM site_files')) return db.fileObjects.get(params[0]) || null;
          return null;
        },
        async all() {
          if (sql.includes('FROM site_sections s LEFT JOIN section_images')) {
            return { results: [...db.sections.values()].map((section) => ({ ...section, image_url: db.sectionImages.get(section.id)?.image_data ?? section.image_url })) };
          }
          if (sql.includes('SELECT chunk_index, chunk_data FROM site_file_chunks')) {
            return { results: [...db.fileChunks.entries()]
              .filter(([compound]) => compound.startsWith(`${params[0]}:`))
              .map(([compound, chunk_data]) => ({ chunk_index: Number(compound.split(':')[1]), chunk_data }))
              .sort((a, b) => a.chunk_index - b.chunk_index) };
          }
          return { results: [] };
        },
        async run() {
          if (sql.startsWith('INSERT INTO admin_sessions')) {
            db.sessions.set(params[0], { expires_at: params[1], created_at: params[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM admin_sessions WHERE')) {
            const deleted = db.sessions.delete(params[0]);
            return { meta: { changes: deleted ? 1 : 0 } };
          }
          if (sql === 'DELETE FROM admin_sessions') {
            const changes = db.sessions.size; db.sessions.clear(); return { meta: { changes } };
          }
          if (sql.startsWith('UPDATE admin_credentials')) {
            if (params[2] !== db.username) return { meta: { changes: 0 } };
            db.passwordHash = params[0]; return { meta: { changes: 1 } };
          }
          if (sql.startsWith('INSERT INTO site_sections')) {
            if (db.sections.has(params[0])) throw new Error('duplicate section');
            db.sections.set(params[0], { id: params[0], name: params[1], description: params[2], image_url: params[3], state_json: params[4], updated_at: params[5] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('UPDATE site_sections')) {
            const section = db.sections.get(params[4]);
            if (!section) return { meta: { changes: 0 } };
            Object.assign(section, { name: params[0], description: params[1], image_url: params[2], updated_at: params[3] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('INSERT INTO section_images')) {
            db.sectionImages.set(params[0], { image_data: params[1], updated_at: params[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM section_images')) {
            const deleted = db.sectionImages.delete(params[0]);
            return { meta: { changes: deleted ? 1 : 0 } };
          }
          if (sql.startsWith('DELETE FROM site_sections')) {
            const deleted = db.sections.delete(params[0]);
            return { meta: { changes: deleted ? 1 : 0 } };
          }
          if (sql.startsWith('INSERT INTO site_state')) {
            db.state = JSON.parse(params[0]); return { meta: { changes: 1 } };
          }
          if (sql.startsWith('INSERT INTO site_files')) {
            db.fileObjects.set(params[0], { file_name: params[1], content_type: params[2], size_bytes: params[3], created_at: params[4] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('INSERT INTO site_file_chunks')) {
            db.fileChunks.set(`${params[0]}:${params[1]}`, Array.from(new Uint8Array(params[2])));
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM site_file_chunks')) {
            for (const key of db.fileChunks.keys()) if (key.startsWith(`${params[0]}:`)) db.fileChunks.delete(key);
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM site_files')) {
            const deleted = db.fileObjects.delete(params[0]);
            return { meta: { changes: deleted ? 1 : 0 } };
          }
          throw new Error(`Unmocked SQL: ${sql}`);
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return { DB: db };
}

function req(path, { method = 'GET', body, token, origin = 'https://y4zin.github.io' } = {}) {
  const headers = new Headers({ Origin: origin });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return new Request(`https://worker.example${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function rawReq(path, { method = 'GET', body, token, origin = 'https://y4zin.github.io', contentType, fileName } = {}) {
  const headers = new Headers({ Origin: origin });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (contentType) headers.set('Content-Type', contentType);
  if (fileName) headers.set('X-File-Name', encodeURIComponent(fileName));
  return new Request(`https://worker.example${path}`, { method, headers, ...(body !== undefined ? { body } : {}) });
}

async function json(response) { return response.json(); }
async function login(env) {
  const response = await worker.fetch(req('/api/auth/login', { method: 'POST', body: { username: 'MAE', password } }), env);
  return (await json(response)).token;
}

function sampleSchedule() {
  return {
    collegeName: 'كلية الهندسة', department: 'هندسة مدنية',
    academicYear: '2026-2027', semester: 'الأول', studyType: 'صباحي', stage: 'الأولى', section: 'أ',
    days: Array.from({ length: 5 }, (_, index) => ({
      id: `day-${index + 1}`,
      label: `اليوم ${index + 1}`,
      lessons: index === 0 ? [{ id: 'lesson-1', start: '08:17', end: '09:42', subject: 'رياضيات', instructor: 'د. علي' }] : [],
    })),
  };
}


test('Telegram chat IDs normalize for public and private chats', () => {
  assert.equal(normalizeTelegramChatId('@MaterialsHub'), '@MaterialsHub');
  assert.equal(normalizeTelegramChatId('https://t.me/c/5727485420/19'), '-1005727485420');
  assert.equal(normalizeTelegramChatId('5727485420'), '-1005727485420');
  assert.equal(normalizeTelegramChatId('-1005727485420'), '-1005727485420');
});

test('health and public reads work; drafts stay private', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const health = await worker.fetch(req('/health'), env);
  assert.equal(health.status, 200);
  assert.deepEqual(await json(health), { status: 'ok' });
  const response = await worker.fetch(req('/api/state'), env);
  const state = await json(response);
  assert.equal(response.status, 200);
  assert.deepEqual(state.posts.map((post) => post.id), ['p1', 'p3']);
  assert.deepEqual(state.notifications.map((item) => item.id), ['n1']);
});

test('admin reads and writes require a password-created session', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  assert.equal((await worker.fetch(req('/api/state?scope=admin'), env)).status, 401);
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', body: env.DB.state }), env)).status, 401);
  const invalid = await worker.fetch(req('/api/auth/login', { method: 'POST', body: { username: 'MAE', password: 'wrong'.repeat(10) } }), env);
  assert.equal(invalid.status, 401);
  const token = await login(env);
  assert.match(token, /^[a-f0-9]{64}$/);
  const admin = await worker.fetch(req('/api/state?scope=admin', { token }), env);
  assert.equal((await json(admin)).posts.length, 3);
  const next = { subjects: [], posts: [{ id: 'p4', status: 'draft' }], notifications: [] };
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', body: next, token }), env)).status, 200);
  const publicRead = await worker.fetch(req('/api/state'), env);
  assert.deepEqual((await json(publicRead)).posts, []);
});

test('password change invalidates old sessions; CORS rejects unknown origins', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const token = await login(env);
  const wrongCurrent = await worker.fetch(req('/api/auth/change-password', { method: 'POST', body: { currentPassword: 'incorrect-current', newPassword: 'NewPass1' }, token }), env);
  assert.equal(wrongCurrent.status, 403);
  const tooShort = await worker.fetch(req('/api/auth/change-password', { method: 'POST', body: { currentPassword: password, newPassword: 'ABCD' }, token }), env);
  assert.equal(tooShort.status, 400);
  const changed = 'TOTME';
  const response = await worker.fetch(req('/api/auth/change-password', { method: 'POST', body: { currentPassword: password, newPassword: changed }, token }), env);
  assert.equal(response.status, 200);
  assert.equal((await json(await worker.fetch(req('/api/auth/me', { token }), env))).account, null);
  const newLogin = await worker.fetch(req('/api/auth/login', { method: 'POST', body: { username: 'MAE', password: changed } }), env);
  assert.equal(newLogin.status, 200);
  assert.equal((await json(newLogin)).account.username, 'MAE');
  const blocked = await worker.fetch(req('/api/state', { origin: 'https://attacker.example' }), env);
  assert.equal(blocked.status, 403);
});

test('portal section management is session-protected and image fields are optional/editable', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const denied = await worker.fetch(req('/api/portal/sections', { method: 'POST', body: { id: 'civil', name: 'هندسة مدني', password: 'TOT' } }), env);
  assert.equal(denied.status, 401);
  const token = await login(env);
  const created = await worker.fetch(req('/api/portal/sections', { method: 'POST', token, body: { id: 'civil', name: 'هندسة مدني', description: '', imageUrl: '' } }), env);
  assert.equal(created.status, 201);
  assert.equal((await json(created)).section.image_url, '');
  const uploaded = 'data:image/jpeg;base64,AA==';
  const updated = await worker.fetch(req('/api/portal/sections', { method: 'PUT', token, body: { id: 'civil', name: 'هندسة مدني', description: 'قسم الهندسة المدنية', imageUrl: uploaded } }), env);
  assert.equal(updated.status, 200);
  const listed = await worker.fetch(req('/api/portal/sections'), env);
  assert.equal((await json(listed)).sections[0].image_url, uploaded);
  const cleared = await worker.fetch(req('/api/portal/sections', { method: 'PUT', token, body: { id: 'civil', name: 'هندسة مدني', description: '', imageUrl: '' } }), env);
  assert.equal(cleared.status, 200);
  assert.equal(env.DB.sectionImages.has('civil'), false);
  const deleteDenied = await worker.fetch(req('/api/portal/sections', { method: 'DELETE', body: { id: 'civil' } }), env);
  assert.equal(deleteDenied.status, 401);
  const deleted = await worker.fetch(req('/api/portal/sections', { method: 'DELETE', token, body: { id: 'civil' } }), env);
  assert.equal(deleted.status, 200);
  const protectedSection = await worker.fetch(req('/api/portal/sections', { method: 'DELETE', token, body: { id: 'materials' } }), env);
  assert.equal(protectedSection.status, 400);
});

test('files are chunked in D1, and draft attachments stay private', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const token = await login(env);
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const denied = await worker.fetch(rawReq('/api/files', { method: 'POST', body: bytes, contentType: 'image/jpg', fileName: 'photo.jpg' }), env);
  assert.equal(denied.status, 401);
  const upload = await worker.fetch(rawReq('/api/files', { method: 'POST', token, body: bytes, contentType: 'image/jpg', fileName: 'photo.jpg' }), env);
  assert.equal(upload.status, 201);
  const { key } = await json(upload);
  assert.match(key, /^[a-f0-9-]{36}$/i);
  assert.equal(env.DB.fileObjects.has(key), true);
  assert.equal((await worker.fetch(rawReq(`/api/files/${key}`), env)).status, 404);

  const state = {
    subjects: [],
    posts: [
      { id: 'public', status: 'published', attachments: [{ objectKey: key, name: 'photo.jpg', type: 'image/jpg' }] },
      { id: 'draft', status: 'draft', attachments: [] },
    ],
    notifications: [],
  };
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', token, body: state }), env)).status, 200);
  const publicFile = await worker.fetch(rawReq(`/api/files/${key}`), env);
  assert.equal(publicFile.status, 200);
  assert.equal(publicFile.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(publicFile.headers.get('Content-Disposition').startsWith('inline;'), true);
  assert.deepEqual(new Uint8Array(await publicFile.arrayBuffer()), bytes);

  const otherBytes = new Uint8Array([9, 8, 7]);
  const draftUpload = await worker.fetch(rawReq('/api/files', { method: 'POST', token, body: otherBytes, contentType: 'application/pdf', fileName: 'secret.pdf' }), env);
  const { key: draftKey } = await json(draftUpload);
  state.posts[1].attachments = [{ objectKey: draftKey, name: 'secret.pdf', type: 'application/pdf' }];
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', token, body: state }), env)).status, 200);
  assert.equal((await worker.fetch(rawReq(`/api/files/${draftKey}`), env)).status, 404);
  const adminFile = await worker.fetch(rawReq(`/api/files/${draftKey}`, { token }), env);
  assert.equal(adminFile.status, 200);
  assert.equal(adminFile.headers.get('Cache-Control'), 'private, no-store');

  state.posts = [state.posts[1]];
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', token, body: state }), env)).status, 200);
  assert.equal(env.DB.fileObjects.has(key), false);
  state.posts = [];
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', token, body: state }), env)).status, 200);
  assert.equal(env.DB.fileObjects.size, 0);
  assert.equal(env.DB.fileChunks.size, 0);
});

test('schedule GET is public, starts empty, and returns a saved schedule', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const empty = await worker.fetch(req('/api/schedule'), env);
  assert.equal(empty.status, 200);
  assert.deepEqual(await json(empty), { schedule: null });

  const schedule = sampleSchedule();
  assert.equal((await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule } }), env)).status, 401);
  const token = await login(env);
  const saved = await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule }, token }), env);
  assert.equal(saved.status, 200);
  assert.deepEqual((await json(await worker.fetch(req('/api/schedule'), env))).schedule, schedule);
  const stateAfterSave = await json(await worker.fetch(req('/api/state?scope=admin', { token }), env));
  assert.deepEqual(stateAfterSave.subjects, [{ id: 's1', name: 'فيزياء المواد', instructor: 'أستاذ' }]);
  assert.equal(stateAfterSave.posts.length, 3);
  assert.equal(stateAfterSave.notifications.length, 2);
});

test('schedule PUT rejects overlapping lessons and excessive text lengths', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const token = await login(env);
  const overlapping = sampleSchedule();
  overlapping.days[0].lessons.push({ id: 'lesson-2', start: '09:41', end: '10:00', subject: 'فيزياء', instructor: 'د. سارة' });
  const overlapResponse = await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule: overlapping }, token }), env);
  assert.equal(overlapResponse.status, 400);

  const tooLong = sampleSchedule();
  tooLong.days[0].lessons[0].subject = 'م'.repeat(101);
  const lengthResponse = await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule: tooLong }, token }), env);
  assert.equal(lengthResponse.status, 400);

  const instructorTooLong = sampleSchedule();
  instructorTooLong.days[0].lessons[0].instructor = 'م'.repeat(401);
  assert.equal((await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule: instructorTooLong }, token }), env)).status, 400);

  const unexpectedField = sampleSchedule();
  unexpectedField.extraText = 'م'.repeat(5000);
  assert.equal((await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule: unexpectedField }, token }), env)).status, 400);

  const invalidTime = sampleSchedule();
  invalidTime.days[0].lessons[0].start = '08:1';
  assert.equal((await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule: invalidTime }, token }), env)).status, 400);
});

test('legacy state saves and reset-content preserve the schedule', async () => {
  const env = makeEnv(); env.DB.passwordHash = await hash(password);
  const token = await login(env);
  const schedule = sampleSchedule();
  assert.equal((await worker.fetch(req('/api/schedule', { method: 'PUT', body: { schedule }, token }), env)).status, 200);

  const oldClientState = { subjects: [], posts: [{ id: 'new', status: 'draft' }], notifications: [] };
  assert.equal((await worker.fetch(req('/api/state', { method: 'PUT', body: oldClientState, token }), env)).status, 200);
  assert.deepEqual((await json(await worker.fetch(req('/api/schedule'), env))).schedule, schedule);

  const reset = await worker.fetch(req('/api/admin/reset-content', { method: 'POST', token }), env);
  assert.equal(reset.status, 200);
  const state = await json(await worker.fetch(req('/api/state?scope=admin', { token }), env));
  assert.deepEqual(state.schedule, schedule);
  assert.deepEqual(state.posts, []);
  assert.deepEqual(state.notifications, []);
});
