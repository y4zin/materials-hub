import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { attachmentUrl, changeCloudPassword, cloudState, currentAccount, hasStoredCloudToken, loginCloud, logoutCloud, rememberedAccount, saveCloudState, resetCloudContent, saveTelegramSettings, telegramSettings, getCloudSchedule, saveCloudSchedule, portalSections, createPortalSection, updatePortalSection, deletePortalSection, type PortalSection } from './cloud';
import { DEFAULT_SCHEDULE, normalizeSchedule, SchedulePage, type WeeklySchedule } from './schedule';

type PostStatus = 'draft' | 'published' | 'archived' | 'deleted';
type Participation = 'individual' | 'group';
type PublishMode = 'default' | 'image' | 'link';
type MainSection = 'home' | 'archive' | 'updates' | 'schedule';
type AdminTab = 'posts' | 'subjects' | 'notifications';
type ViewFilter = 'current' | 'expired' | 'archived' | 'drafts' | 'deleted' | 'all';

type Subject = { id: string; name: string; instructor: string };
type Attachment = { name: string; size: number; type: string; dataUrl?: string; objectKey?: string; externalUrl?: string; kind?: 'video' | 'image' | 'file' | 'other' };
type ViewerFile = { file: Attachment; index: number };
type Post = {
  id: string; title: string; subject: string; instructor: string; category: string;
  description: string; instructions: string; deadline: string; participation: Participation;
  requiredStudents: number; notes: string; externalLink: string; attachments: Attachment[]; durationText?: string; durationDays?: number; durationHours?: number; durationMinutes?: number;
  publishMode?: PublishMode; shareTitle?: string;
  status: PostStatus; createdAt: string; updatedAt: string; pinned?: boolean;
};
type NotificationItem = { id: string; title: string; detail: string; status: 'saved' | 'pending'; createdAt: string; postId?: string };
type LocalAccount = { username: string; name: string };
type SharedState = { subjects: Subject[]; posts: Post[]; notifications: NotificationItem[] };
type EditorDraft = Omit<Post, 'id' | 'createdAt' | 'updatedAt' | 'status'>; async function downloadAttachment(file: Attachment) { const url = attachmentUrl(file); if (!url) return; const fileName = file.name || 'file'; if (url.startsWith('data:') || url.startsWith('blob:')) { const link = document.createElement('a'); link.href = url; link.download = fileName; document.body.appendChild(link); link.click(); link.remove(); return; } const downloadUrl = `${url}${url.includes('?') ? '&' : '?'}download=1`; try { const res = await fetch(downloadUrl); if (!res.ok) throw new Error('Download failed'); const blob = await res.blob(); const objectUrl = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = objectUrl; link.download = fileName; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(objectUrl), 1000); } catch { window.open(downloadUrl, '_blank', 'noopener,noreferrer'); } }

const STORAGE = { posts: 'materials-hub.posts', subjects: 'materials-hub.subjects', removedSubjects: 'materials-hub.removed-subjects', notifications: 'materials-hub.notifications' };
const ACTIVE_SECTION_ID = (() => { const params = new URLSearchParams(window.location.search); return params.get('section') || (params.has('post') ? 'materials' : ''); })();
function publicAsset(path: string) { return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`; }
function fallbackSectionImage(sectionId: string) {
  const images: Record<string, string> = { materials: 'materials.jpg', civil: 'civil.jpg', roads: 'roads.jpg', architecture: 'architecture.jpg' };
  return publicAsset(`portal/${images[sectionId] || 'architecture.jpg'}`);
}
const defaultSubjects: Subject[] = [
  { id: 'workshop', name: 'ورشة هندسية', instructor: 'م.م. علي صباح نوري' },
  { id: 'cad1', name: 'رسم هندسي بالحاسوب 1', instructor: 'أ.م. ابراهيم عبد الوهاب، أ.م. اسراء علي عبود، م.م. دعاء عايد، م.م. شيماء شهاب' },
  { id: 'physics', name: 'فيزياء المواد', instructor: 'م. احمد كمال محمود' },
  { id: 'mechanics', name: 'ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
  { id: 'democracy', name: 'الديمقراطية وحقوق الانسان', instructor: 'م.م. نور ضياء مشفي' },
  { id: 'arabic', name: 'عربي', instructor: 'م. كوثر سلمان جواد' },
  { id: 'math', name: 'رياضيات', instructor: 'م.د. احمد حافظ محمد' },
];
const statusLabels: Record<PostStatus, string> = { draft: 'مسودة', published: 'منشور', archived: 'مؤرشف', deleted: 'محذوف' };
const contentCategories = ['واجب', 'تقرير', 'إعلان', 'محاضرة', 'تنبيه', 'امتحان', 'سمنار', 'سمنرات', 'مشروع', 'عرض تقديمي', 'ملخص', 'مناقشة', 'قراءة', 'ملزمة', 'نشاط'];
const emptyDraft: EditorDraft = { title: '', subject: defaultSubjects[0].name, instructor: defaultSubjects[0].instructor, category: 'واجب', description: '', instructions: '', deadline: '', participation: 'individual', requiredStudents: 2, notes: '', externalLink: '', attachments: [], durationText: '', durationDays: 0, durationHours: 0, durationMinutes: 0, pinned: false, publishMode: 'default', shareTitle: '' };

function readStorage<T>(key: string, fallback: T): T { try { const raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; } }
function writeStorage(key: string, value: unknown) { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is optional */ } }
const AUTOSAVE_KEY = 'materials-hub.autosave-draft';
let autosaveDatabase: Promise<IDBDatabase | null> | null = null;
function openAutosaveDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!autosaveDatabase) autosaveDatabase = new Promise((resolve, reject) => {
    const request = indexedDB.open('materials-hub-local-drafts', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('drafts')) request.result.createObjectStore('drafts'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر فتح مساحة المسودات المحلية.'));
  });
  return autosaveDatabase;
}
function persistAutosaveDraft(draft: Partial<Post>) {
  const fallback = { ...draft, attachments: (draft.attachments || []).map(({ dataUrl: _dataUrl, ...attachment }) => attachment) };
  try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(fallback)); } catch { /* large file contents are stored in IndexedDB */ }
  void openAutosaveDatabase().then((db) => { if (db) db.transaction('drafts', 'readwrite').objectStore('drafts').put(draft, 'current'); }).catch(() => undefined);
}
async function loadAutosaveDraft(): Promise<Partial<Post> | null> {
  const fallback = readStorage<Partial<Post> | null>(AUTOSAVE_KEY, null);
  try {
    const db = await openAutosaveDatabase();
    if (!db) return fallback;
    return await new Promise((resolve) => {
      const request = db.transaction('drafts', 'readonly').objectStore('drafts').get('current');
      request.onsuccess = () => resolve((request.result as Partial<Post> | undefined) || fallback);
      request.onerror = () => resolve(fallback);
    });
  } catch { return fallback; }
}
function clearAutosaveDraft() {
  try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* optional storage */ }
  void openAutosaveDatabase().then((db) => { if (db) db.transaction('drafts', 'readwrite').objectStore('drafts').delete('current'); }).catch(() => undefined);
}
async function persistSharedState(state: SharedState, sectionId = ACTIVE_SECTION_ID || 'materials'): Promise<SharedState> { return await saveCloudState(state, sectionId) as SharedState; }
function hasLegacyContent(state: SharedState) {
  const hasCustomSubjects = state.subjects.length !== defaultSubjects.length || defaultSubjects.some((base) => {
    const subject = state.subjects.find((item) => item.id === base.id);
    return !subject || subject.name !== base.name || subject.instructor !== base.instructor;
  }) || state.subjects.some((subject) => !defaultSubjects.some((base) => base.id === subject.id));
  return state.posts.length > 0 || state.notifications.length > 0 || hasCustomSubjects;
}
function legacyMigration(remote: SharedState, legacy: SharedState): SharedState | null {
  if (remote.posts.length > 0 || !hasLegacyContent(legacy)) return null;
  const subjects = new Map(remote.subjects.map((subject) => [subject.id, subject]));
  const defaults = new Map(defaultSubjects.map((subject) => [subject.id, subject]));
  const localSubjects = new Map(legacy.subjects.map((subject) => [subject.id, subject]));
  for (const [id, subject] of subjects) {
    const base = defaults.get(id), local = localSubjects.get(id);
    if (base && !local && subject.name === base.name && subject.instructor === base.instructor) subjects.delete(id);
    else if (base && local && subject.name === base.name && subject.instructor === base.instructor
      && (local.name !== base.name || local.instructor !== base.instructor)) subjects.set(id, local);
  }
  for (const subject of legacy.subjects) if (!subjects.has(subject.id)) subjects.set(subject.id, subject);
  const notifications = new Map(remote.notifications.map((item) => [item.id, item]));
  for (const item of legacy.notifications) if (!notifications.has(item.id)) notifications.set(item.id, item);
  return { subjects: [...subjects.values()], posts: legacy.posts, notifications: [...notifications.values()] };
}
function cacheLocalState(state: SharedState) { writeStorage(STORAGE.subjects, state.subjects); writeStorage(STORAGE.posts, state.posts); writeStorage(STORAGE.notifications, state.notifications); }
function normalizeSubjects(): Subject[] { const removed = new Set(readStorage<string[]>(STORAGE.removedSubjects, [])); const saved = readStorage<unknown>(STORAGE.subjects, []); const converted = Array.isArray(saved) ? saved.map((item, index) => typeof item === 'string' ? { id: `custom-${index}`, name: item, instructor: '' } : item as Subject) : []; const extra = converted.filter((item) => !defaultSubjects.some((base) => base.name === item.name)); return [...defaultSubjects.filter((item) => !removed.has(item.id)), ...extra.filter((item) => !removed.has(item.id))]; }
function normalizeRemoteSubjects(value: unknown, useDefaults: boolean): Subject[] {
  const list = Array.isArray(value) ? value : [];
  const normalized = list.map((item, index) => {
    if (typeof item === 'string') return { id: `remote-${index}`, name: item.trim(), instructor: '' };
    if (!item || typeof item !== 'object') return null;
    const raw = item as Partial<Subject>;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) return null;
    return { id: typeof raw.id === 'string' && raw.id ? raw.id : `remote-${index}`, name, instructor: typeof raw.instructor === 'string' ? raw.instructor : '' };
  }).filter((item): item is Subject => Boolean(item));
  return useDefaults && normalized.length === 0 ? defaultSubjects : normalized;
}
function formatDate(value: string, time = false) { if (!value) return 'غير محدد'; const date = new Date(value); if (Number.isNaN(date.getTime())) return 'غير محدد'; return new Intl.DateTimeFormat('ar-IQ', { timeZone: 'Asia/Baghdad', year: 'numeric', month: 'long', day: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }).format(date); }
function remaining(value: string) { if (!value) return ''; const diff = new Date(value).getTime() - Date.now(); if (Number.isNaN(diff)) return ''; if (diff <= 0) return 'انتهى الموعد'; const d = Math.floor(diff / 86400000), h = Math.floor((diff % 86400000) / 3600000), m = Math.floor((diff % 3600000) / 60000), s = Math.floor((diff % 60000) / 1000); return `${d ? `${d} يوم و` : ''}${h} ساعة و${m} دقيقة و${s} ثانية`; }
function initials(name: string) { return name.trim().slice(0, 1) || 'م'; }
function durationToDeadline(days = 0, hours = 0, minutes = 0) { const total = (Math.max(0, Number(days) || 0) * 86400000) + (Math.max(0, Number(hours) || 0) * 3600000) + (Math.max(0, Number(minutes) || 0) * 60000); return total > 0 ? new Date(Date.now() + total).toISOString().slice(0, 16) : ''; }
function LogoMark() { return <span className="brand-mark" aria-hidden="true"><i /><i /><i /><b /></span>; }
function UiIcon({ name }: { name: 'stack' | 'book' | 'search' | 'archive' | 'box' | 'calendar' | 'upload' | 'file' | 'link' | 'bell' | 'chevronDown' | 'chevronUp' | 'expand' | 'compress' }) {
  const shapes = {
    stack: <><path d="M4 5h16v4H4zM4 11h16v3H4zM4 16h16v3H4z" /><path d="M7 7h.01M7 12.5h.01M7 17.5h.01" /></>,
    book: <><path d="M5 4.5h10a4 4 0 0 1 4 4v11H9a4 4 0 0 0-4 1z" /><path d="M5 4.5v15a4 4 0 0 1 4-4h10M9 8h6M9 11h6" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.5 15.5 4.2 4.2" /></>,
    archive: <><path d="M4 8h16v12H4zM3 4h18v4H3z" /><path d="M9 12h6" /></>,
    box: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" /><path d="m4.5 7.5 7.5 4 7.5-4M12 12v8.5" /></>,
    calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16M8 14h2M13 14h3" /></>,
    upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M5 14v5h14v-5" /></>,
    file: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v6h5M9 13h7M9 17h7" /></>,
    link: <><path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7" /><path d="M14 10.5a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 19.2l1.7-1.7" /></>,
    bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    chevronUp: <path d="m6 15 6-6 6 6" />,
    expand: <><path d="M9 4H4v5M15 4h5v5M20 15v5h-5M9 20H4v-5" /><path d="m4 4 5 5m11-5-5 5m5 11-5-5m-11 5 5-5" /></>,
    compress: <><path d="M9 4v5H4M20 4h-5v5M4 20h5v-5M20 20h-5v-5" /></>,
  };
  return <svg className="ui-icon" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}

function getStudentVisibleNotifications(notifications: NotificationItem[], posts: Post[]) {
  const publicPostIds = new Set(posts.filter((post) => post.status === 'published').map((post) => post.id));
  return notifications.filter((item) => Boolean(item.postId && publicPostIds.has(item.postId) && (item.title === 'تم نشر منشور' || item.title === 'تم تعديل منشور')));
}

function detectDeviceLabel() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'جهازك';
  const ua = navigator.userAgent || '';
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  const mobileByAgent = typeof uaData?.mobile === 'boolean' ? uaData.mobile : /iPhone|iPod|Mobile/i.test(ua) || (/Android/i.test(ua) && window.innerWidth < 900);
  const narrowViewport = window.matchMedia?.('(max-width: 680px)').matches ?? window.innerWidth <= 680;
  if (mobileByAgent || narrowViewport) return 'هاتف';
  if (/iPad|Tablet/i.test(ua) || (navigator.maxTouchPoints > 1 && window.innerWidth <= 1100) || window.innerWidth <= 1024) return 'جهاز لوحي';
  return 'كمبيوتر';
}

export default function App() {
  const [subjects, setSubjects] = useState<Subject[]>(normalizeSubjects);
  const [posts, setPosts] = useState<Post[]>(() => readStorage<Post[]>(STORAGE.posts, []));
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => readStorage<NotificationItem[]>(STORAGE.notifications, []));
  const [session, setSession] = useState<LocalAccount | null>(null);
  const [authOpen, setAuthOpen] = useState(false), [passwordOpen, setPasswordOpen] = useState(false), [telegramOpen, setTelegramOpen] = useState(false);
  const [cloudIssue, setCloudIssue] = useState('');
  const legacyStateRef = useRef<SharedState | null>(null); const latestStateRef = useRef<SharedState>({ subjects, posts, notifications }); const stateSyncVersionRef = useRef(0); const stateSyncingRef = useRef(false);
  if (!legacyStateRef.current) legacyStateRef.current = { subjects: normalizeSubjects(), posts: readStorage<Post[]>(STORAGE.posts, []), notifications: readStorage<NotificationItem[]>(STORAGE.notifications, []) };
  const [editorOpen, setEditorOpen] = useState(false), [editingPost, setEditingPost] = useState<Partial<Post> | null>(null), [selectedPost, setSelectedPost] = useState<Post | null>(null), [autosaveDraft, setAutosaveDraft] = useState<Partial<Post> | null>(null); useEffect(() => { let active = true; if (!session) { setAutosaveDraft(null); return () => { active = false; }; } void loadAutosaveDraft().then((draft) => { if (active) setAutosaveDraft(draft); }); return () => { active = false; }; }, [session]);
  const deepLinkHandled = useRef(false);
  const [search, setSearch] = useState(''), [category, setCategory] = useState('الكل'), [viewFilter, setViewFilter] = useState<ViewFilter>('current'), [sort, setSort] = useState<'newest' | 'deadline'>('newest');
  const [savedPostIds, setSavedPostIds] = useState<string[]>(() => readStorage<string[]>('materials-hub.student-saved-posts', []));
  const [savedOnly, setSavedOnly] = useState(false);
  const [wideMode, setWideMode] = useState(() => readStorage<boolean>('materials-hub.wide-layout', false));
  const [deviceLabel, setDeviceLabel] = useState(detectDeviceLabel);
  useEffect(() => { const updateDevice = () => setDeviceLabel(detectDeviceLabel()); window.addEventListener('resize', updateDevice); window.addEventListener('orientationchange', updateDevice); return () => { window.removeEventListener('resize', updateDevice); window.removeEventListener('orientationchange', updateDevice); }; }, []);
  const [adminTab, setAdminTab] = useState<AdminTab>('posts'), [mainSection, setMainSection] = useState<MainSection>('home'), [toast, setToast] = useState(''), [tick, setTick] = useState(Date.now());
  const [savingPost, setSavingPost] = useState(false);
  const [schedule, setSchedule] = useState<WeeklySchedule>(DEFAULT_SCHEDULE);
  const [sectionInfo, setSectionInfo] = useState<PortalSection | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState('');
  useEffect(() => { if (!ACTIVE_SECTION_ID) return; void portalSections().then((items) => setSectionInfo(items.find((item) => item.id === ACTIVE_SECTION_ID) || null)).catch(() => undefined); }, []);
  useEffect(() => {
    if (!ACTIVE_SECTION_ID || mainSection !== 'schedule') return;
    let active = true;
    setScheduleLoading(true);
    setScheduleError('');
    void getCloudSchedule(ACTIVE_SECTION_ID).then((remote) => { if (active && remote) setSchedule(normalizeSchedule(remote)); })
      .catch((error) => { if (active) setScheduleError(error instanceof Error ? error.message : 'تعذر تحميل الجدول المشترك.'); })
      .finally(() => { if (active) setScheduleLoading(false); });
    return () => { active = false; };
  }, [mainSection]);
  useEffect(() => {
    const refreshSchedule = () => {
      if (!ACTIVE_SECTION_ID || mainSection !== 'schedule' || document.visibilityState === 'hidden') return;
      void getCloudSchedule(ACTIVE_SECTION_ID).then((remote) => { if (remote) setSchedule(normalizeSchedule(remote)); }).catch(() => undefined);
    };
    window.addEventListener('focus', refreshSchedule);
    document.addEventListener('visibilitychange', refreshSchedule);
    return () => { window.removeEventListener('focus', refreshSchedule); document.removeEventListener('visibilitychange', refreshSchedule); };
  }, [mainSection]);
  useEffect(() => {
    if (!ACTIVE_SECTION_ID) return;
    let active = true;
    void (async () => {
      try {
        const hasToken = hasStoredCloudToken();
        const [authResult, stateResult] = await Promise.allSettled([
          currentAccount(),
          cloudState(hasToken, ACTIVE_SECTION_ID),
        ]);
        if (!active) return;
        if (authResult.status === 'rejected') throw authResult.reason;
        const auth = authResult.value;
        if (auth.account) setSession(auth.account);
        else setSession(null);
        let remote: SharedState;
        if (auth.account && !hasToken) remote = await cloudState(true, ACTIVE_SECTION_ID) as SharedState;
        else if (!auth.account && hasToken) remote = await cloudState(false, ACTIVE_SECTION_ID) as SharedState;
        else if (stateResult.status === 'fulfilled') remote = stateResult.value as SharedState;
        else throw stateResult.reason;
        let migrationIssue = '';
        if (auth.account) {
          const alreadyMigrated = localStorage.getItem('materials-hub.migrated') === '1'; const migrated = alreadyMigrated ? null : legacyMigration(remote, legacyStateRef.current!);
          if (migrated) {
            try { remote = await persistSharedState(migrated); }
            catch (error) { remote = migrated; migrationIssue = `تعذر نقل الملفات المحلية إلى المخزن المشترك: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`; }
          }
          const synced = { ...remote, subjects: normalizeRemoteSubjects(remote.subjects, ACTIVE_SECTION_ID === 'materials') };
          if (!migrationIssue) { try { localStorage.setItem('materials-hub.migrated', '1'); } catch {} } legacyStateRef.current = synced; latestStateRef.current = synced;
          cacheLocalState(synced);
        }
        if (!active) return;
        setSubjects(normalizeRemoteSubjects(remote.subjects, ACTIVE_SECTION_ID === 'materials'));
        setPosts(remote.posts); setNotifications(remote.notifications); setCloudIssue(migrationIssue);
      } catch (error) {
        if (!active) return;
        setSession(rememberedAccount());
        setCloudIssue(error instanceof Error ? `تعذر الاتصال مؤقتًا؛ بقيت جلسة الممثل محفوظة على هذا الجهاز. ${error.message}` : 'تعذر تحميل البيانات المشتركة مؤقتًا؛ بقيت جلسة الممثل محفوظة.');
      }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => { const refreshOnFocus = () => { if (!ACTIVE_SECTION_ID || document.visibilityState === 'hidden' || editorOpen || stateSyncingRef.current) return; const requestVersion = stateSyncVersionRef.current; void cloudState(Boolean(session), ACTIVE_SECTION_ID).then((rawRemote) => { if (requestVersion !== stateSyncVersionRef.current || stateSyncingRef.current) return; const remote = rawRemote as SharedState; const synced: SharedState = { ...remote, subjects: ACTIVE_SECTION_ID === 'materials' && !remote.subjects.length ? defaultSubjects : remote.subjects }; legacyStateRef.current = synced; latestStateRef.current = synced; cacheLocalState(synced); setSubjects(synced.subjects); setPosts(synced.posts); setNotifications(synced.notifications); }).catch(() => {}); }; window.addEventListener('focus', refreshOnFocus); document.addEventListener('visibilitychange', refreshOnFocus); return () => { window.removeEventListener('focus', refreshOnFocus); document.removeEventListener('visibilitychange', refreshOnFocus); }; }, [editorOpen, session]); useEffect(() => { const timer = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { if (deepLinkHandled.current || !posts.length) return; const postId = new URLSearchParams(window.location.search).get('post'); if (!postId) { deepLinkHandled.current = true; return; } const linkedPost = posts.find((post) => post.id === postId); if (linkedPost && linkedPost.status !== 'deleted' && linkedPost.status !== 'draft') setSelectedPost(linkedPost); deepLinkHandled.current = true; }, [posts]);
  useEffect(() => { document.body.classList.toggle('modal-open', Boolean(selectedPost || editorOpen || authOpen || telegramOpen)); return () => document.body.classList.remove('modal-open'); }, [selectedPost, editorOpen, authOpen, telegramOpen]);
  const categories = useMemo(() => ['الكل', ...Array.from(new Set(posts.map((post) => post.category).filter(Boolean)))], [posts]);
  const visiblePosts = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('ar'); const now = Date.now();
    return posts.filter((post) => {
      const expired = Boolean(post.deadline && new Date(post.deadline).getTime() <= now);
      const effectiveFilter = mainSection === 'archive' ? 'archived' : viewFilter; const statusOk = session ? (effectiveFilter === 'all' ? post.status !== 'deleted' : effectiveFilter === 'archived' ? post.status === 'archived' : effectiveFilter === 'drafts' ? post.status === 'draft' : effectiveFilter === 'deleted' ? post.status === 'deleted' : effectiveFilter === 'expired' ? expired && post.status === 'published' : post.status === 'published' && !expired) : effectiveFilter === 'archived' ? post.status === 'archived' : post.status === 'published' && (effectiveFilter === 'all' || effectiveFilter === (expired ? 'expired' : 'current'));
      return statusOk && (!savedOnly || savedPostIds.includes(post.id)) && (category === 'الكل' || post.category === category) && (!q || [post.title, post.subject, post.instructor, post.description].some((value) => value.toLocaleLowerCase('ar').includes(q)));
    }).sort((a, b) => { if (a.pinned !== b.pinned) return a.pinned ? -1 : 1; return sort === 'newest' ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() : (new Date(a.deadline || '2999').getTime() - new Date(b.deadline || '2999').getTime()); });
  }, [posts, session, viewFilter, mainSection, category, search, sort, tick, savedOnly, savedPostIds]);
  const publishedCount = posts.filter((post) => post.status === 'published').length;
  const studentUpdateCount = useMemo(() => getStudentVisibleNotifications(notifications, posts).length, [notifications, posts]);
  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3500); }
  async function saveSchedule(next: WeeklySchedule) {
    try {
      const result = await saveCloudSchedule(next, ACTIVE_SECTION_ID || 'materials');
      setSchedule(normalizeSchedule(result.schedule));
      setScheduleError('');
      notify('حُفظ الجدول الدراسي لجميع المستخدمين.');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'تعذر حفظ الجدول للجميع.');
      throw error;
    }
  }
  function toggleWideLayout() { setWideMode((current) => { const next = !current; writeStorage('materials-hub.wide-layout', next); return next; }); }
  function toggleSavedPost(id: string) { const next = savedPostIds.includes(id) ? savedPostIds.filter((saved) => saved !== id) : [...savedPostIds, id]; setSavedPostIds(next); writeStorage('materials-hub.student-saved-posts', next); notify(next.includes(id) ? 'أُضيف المنشور إلى محفوظاتك على هذا الجهاز.' : 'أُزيل المنشور من محفوظاتك.'); }
  async function sharePost(post: Post) { const title = post.title || post.shareTitle || 'منشور هندسة المواد'; const text = `${post.category || 'محتوى'} · ${post.subject || 'هندسة المواد'}\n${title}${post.description ? `\n${post.description}` : ''}`; const url = window.location.href; try { const browserNavigator = navigator as Navigator & { share?: (data: { title: string; text: string; url: string }) => Promise<void> }; if (browserNavigator.share) { await browserNavigator.share({ title, text, url }); return; } await navigator.clipboard.writeText(`${text}\n${url}`); notify('نُسخت تفاصيل المنشور ورابط الموقع للمشاركة.'); } catch (error) { if (error instanceof Error && error.name === 'AbortError') return; notify('تعذرت المشاركة من هذا المتصفح.'); } }
  function syncSharedState(state: SharedState, success: string, previousState: SharedState = latestStateRef.current) { const syncVersion = ++stateSyncVersionRef.current; stateSyncingRef.current = true; latestStateRef.current = state; void persistSharedState(state).then((saved) => { if (syncVersion !== stateSyncVersionRef.current) return; setSubjects(saved.subjects); setPosts(saved.posts); setNotifications(saved.notifications); legacyStateRef.current = saved; latestStateRef.current = saved; cacheLocalState(saved); setCloudIssue(''); notify(success); }).catch((error) => { if (syncVersion !== stateSyncVersionRef.current) return; setSubjects(previousState.subjects); setPosts(previousState.posts); setNotifications(previousState.notifications); latestStateRef.current = previousState; const detail = error instanceof Error ? error.message : 'تعذر حفظ التغيير المشترك.'; setCloudIssue(`لم يُحفظ التغيير في قاعدة البيانات المشتركة: ${detail} تم الاحتفاظ بنسخة على هذا الجهاز فقط.`); notify('تعذر تأكيد الحفظ السحابي؛ بقيت نسخة محلية على هذا الجهاز.'); }).finally(() => { if (syncVersion === stateSyncVersionRef.current) stateSyncingRef.current = false; }); }
  async function savePost(draft: EditorDraft, status: PostStatus) {
    if (savingPost) return;
    const base = latestStateRef.current;
    const chosenTitle = draft.publishMode === 'default' ? draft.title.trim() : (draft.shareTitle?.trim() || (draft.publishMode === 'image' ? 'مرفقات' : 'رابط مرفق'));
    const safeDraft = { ...draft, title: chosenTitle, shareTitle: draft.shareTitle?.trim() || chosenTitle, description: draft.description.slice(0, 4000) };
    const now = new Date().toISOString();
    const post: Post = { ...safeDraft, id: editingPost?.id || crypto.randomUUID(), status, createdAt: editingPost?.createdAt || now, updatedAt: now };
    const nextPosts = editingPost?.id ? base.posts.map((item) => item.id === post.id ? post : item) : [post, ...base.posts];
    const action = editingPost ? (status === 'published' ? 'تم تعديل منشور' : 'تم تعديل مسودة') : (status === 'published' ? 'تم نشر منشور' : 'حُفظت مسودة');
    const nextNotifications = [{ id: crypto.randomUUID(), title: action, detail: `${post.subject} · ${post.title}`, status: 'saved' as const, createdAt: now, postId: post.id }, ...base.notifications];
    const nextState: SharedState = { subjects: base.subjects, posts: nextPosts, notifications: nextNotifications };
    setSavingPost(true);
    try {
      // persistSharedState يرفع الملفات أولًا ثم يحفظ المنشور بمفاتيحها السحابية.
      const saved = await persistSharedState(nextState);
      clearAutosaveDraft();
      setAutosaveDraft(null);
      setSubjects(saved.subjects); setPosts(saved.posts); setNotifications(saved.notifications);
      legacyStateRef.current = saved; latestStateRef.current = saved; cacheLocalState(saved);
      setEditorOpen(false); setEditingPost(null); setCloudIssue('');
      notify(status === 'published' ? (editingPost ? 'تم رفع المرفقات وتعديل المنشور وحفظه للجميع.' : 'تم رفع المرفقات ونشر المنشور للجميع.') : 'تم رفع المرفقات وحفظ المسودة للجميع.');
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'تعذر رفع المرفقات وحفظ المنشور.';
      setCloudIssue(`لم يُنشر المحتوى لأن رفع المرفقات لم يكتمل: ${detail}`);
      notify('لم يكتمل رفع الملفات؛ بقيت نافذة النشر مفتوحة ولم يتم نشر المنشور.');
      throw error;
    } finally { setSavingPost(false); }
  }
  function changeStatus(post: Post, status: PostStatus) { const base = latestStateRef.current; const now = new Date().toISOString(); const nextPosts = post.status === 'deleted' && status === 'deleted' ? base.posts.filter((item) => item.id !== post.id) : base.posts.map((item) => item.id === post.id ? { ...item, status, updatedAt: now } : item); const action = status === 'archived' ? 'تمت أرشفة منشور' : status === 'deleted' ? 'تم حذف منشور' : 'تمت استعادة منشور'; const nextNotifications = [{ id: crypto.randomUUID(), title: action, detail: `${post.subject} · ${post.title}`, status: 'saved' as const, createdAt: now, postId: post.id }, ...base.notifications]; const nextState: SharedState = { subjects: base.subjects, posts: nextPosts, notifications: nextNotifications }; setPosts(nextPosts); setNotifications(nextNotifications); syncSharedState(nextState, status === 'archived' ? 'انتقل المنشور إلى الأرشيف العام.' : status === 'deleted' ? 'نُقل المنشور إلى المحذوفات.' : 'تمت استعادة المنشور وحفظه.'); }
  function updateSubject(id: string, name: string, instructor: string) { if (!name.trim()) return notify('اكتب اسم المادة.'); const nextSubjects = subjects.map((item) => item.id === id ? { ...item, name: name.trim(), instructor: instructor.trim() } : item); setSubjects(nextSubjects); syncSharedState({ subjects: nextSubjects, posts, notifications }, 'تم تعديل المادة والتدريسي وحفظ التغيير للجميع.'); }
  function deleteSubject(id: string) { const subject = subjects.find((item) => item.id === id); if (!subject) return; if (!window.confirm(`حذف مادة ${subject.name}؟`)) return; const nextSubjects = subjects.filter((item) => item.id !== id); setSubjects(nextSubjects); const removed = readStorage<string[]>(STORAGE.removedSubjects, []); writeStorage(STORAGE.removedSubjects, Array.from(new Set([...removed, id]))); syncSharedState({ subjects: nextSubjects, posts, notifications }, 'حُذفت المادة من دليل الدفعة المشترك.'); }
  function addSubject(name: string, instructor: string) { if (!name.trim()) return notify('اكتب اسم المادة.'); if (subjects.some((item) => item.name === name.trim())) return notify('المادة موجودة مسبقًا.'); const nextSubjects = [...subjects, { id: crypto.randomUUID(), name: name.trim(), instructor: instructor.trim() }]; setSubjects(nextSubjects); syncSharedState({ subjects: nextSubjects, posts, notifications }, 'أضيفت المادة إلى الدليل المشترك.'); }
  function backup() { const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), subjects, posts, notifications }, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `engineering-materials-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url); notify('تم تنزيل النسخة الاحتياطية.'); }
  async function loginRepresentative(payload: { username: string; password: string }) {
    const result = await loginCloud(payload);
    setSession(result.account);
    setAuthOpen(false);
    try {
      let remote = await cloudState(true, ACTIVE_SECTION_ID || 'materials') as SharedState;
      let migrationIssue = '';
      const alreadyMigrated = localStorage.getItem('materials-hub.migrated') === '1'; const migrated = alreadyMigrated ? null : legacyMigration(remote, legacyStateRef.current!);
      if (migrated) {
        try { remote = await persistSharedState(migrated); }
        catch (error) { remote = migrated; migrationIssue = `تعذر نقل الملفات المحلية إلى المخزن المشترك: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`; }
      }
      const synced = { ...remote, subjects: normalizeRemoteSubjects(remote.subjects, ACTIVE_SECTION_ID === 'materials') };
      if (!migrationIssue) { try { localStorage.setItem('materials-hub.migrated', '1'); } catch {} } legacyStateRef.current = synced; latestStateRef.current = synced;
      cacheLocalState(synced);
      setSubjects(synced.subjects); setPosts(synced.posts); setNotifications(synced.notifications);
      setCloudIssue(migrationIssue);
      notify(migrationIssue ? 'تم الدخول؛ راجع تنبيه المزامنة لإكمال نقل الملفات.' : 'تم الدخول والاحتفاظ بالجلسة على هذا الجهاز.');
    } catch (error) {
      setCloudIssue(`تم تسجيل الدخول وحفظ الجلسة، لكن تعذر تحميل البيانات المشتركة مؤقتًا: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`);
      notify('تم الدخول؛ بقيت الجلسة محفوظة. أعد تحميل البيانات لاحقًا دون تسجيل الدخول مجددًا.');
    }
  }
  async function logoutRepresentative() { try { await logoutCloud(); } catch { /* remove local token even if the network is down */ } setSession(null); setPasswordOpen(false); notify('تم تسجيل الخروج.'); }
  async function updateRepresentativePassword(currentPassword: string, newPassword: string) { await changeCloudPassword(currentPassword, newPassword); await logoutCloud().catch(() => undefined); setSession(null); setPasswordOpen(false); notify('تغيرت كلمة المرور. سجّل الدخول مجددًا بالكلمة الجديدة.'); }
  function retryCloudSync() { if (!session) return notify('سجّل الدخول كممثل لإعادة محاولة حفظ المحتوى.'); syncSharedState({ subjects, posts, notifications }, 'اكتملت إعادة المزامنة مع قاعدة البيانات المشتركة.'); }
  async function resetContent() { if (!window.confirm('سيحذف هذا كل المنشورات والمسودات والأرشيف وسجل التحديثات والمرفقات. سيبقى حساب الممثل ودليل المواد وإعدادات Telegram. هل تريد المتابعة؟')) return; try { const result = await resetCloudContent(ACTIVE_SECTION_ID || 'materials'); const next = result.state as SharedState; setSubjects(next.subjects); setPosts([]); setNotifications([]); legacyStateRef.current = next; cacheLocalState(next); notify('تم تصفير محتوى الموقع. بقي الحساب وإعدادات Telegram محفوظين.'); } catch (error) { notify(error instanceof Error ? error.message : 'تعذر تصفير محتوى الموقع.'); } }
  if (!ACTIVE_SECTION_ID) return <SectionPortal />;
  return <div className={`app-shell ${wideMode ? 'wide-layout' : ''}`}>
    <header className="topbar"><a className="brand" href="#content"><LogoMark /><span className="brand-copy"><strong>{sectionInfo?.name || 'هندسة المواد'}</strong><small>UNIVERSITY SECTION</small></span></a><nav className="corner-nav" aria-label="أقسام الموقع"><button className={mainSection === 'home' ? 'active' : ''} onClick={() => setMainSection('home')}>الرئيسية</button><button className={mainSection === 'schedule' ? 'active' : ''} onClick={() => setMainSection('schedule')}>الجدول الدراسي</button><button className={mainSection === 'updates' ? 'active' : ''} onClick={() => setMainSection('updates')}>التحديثات <b>{session ? notifications.length : studentUpdateCount}</b></button><button className={mainSection === 'archive' ? 'active' : ''} onClick={() => setMainSection('archive')}>الأرشيف <b>{posts.filter((post) => post.status === 'archived').length}</b></button><button type="button" className={`layout-toggle ${wideMode ? 'active' : ''}`} onClick={toggleWideLayout} aria-pressed={wideMode} aria-label={`تبديل العرض المتكيف؛ الجهاز المكتشف: ${deviceLabel}`} title={`الجهاز المكتشف: ${deviceLabel} · التصميم يتأقلم تلقائيًا مع حجم الشاشة`}><UiIcon name={wideMode ? 'compress' : 'expand'} />{wideMode ? 'عرض عادي' : 'توسيع العرض'}</button>{ACTIVE_SECTION_ID && <button type="button" className="portal-return-button" onClick={() => { window.location.href = window.location.pathname; }}>↩ العودة للأقسام</button>}</nav><div className="topbar-meta"><span className="study-tag"><i />المرحلة الأولى</span>{session ? <><button className="user-chip" onClick={() => void logoutRepresentative()}><span className="avatar">{initials(session.name)}</span><span><b>{session.name}</b><small>تسجيل الخروج</small></span></button><button className="password-button" onClick={() => setPasswordOpen(true)}>تغيير كلمة المرور</button><button className="password-button" onClick={() => setTelegramOpen(true)}>إعدادات البوت</button></> : <button className="login-button" onClick={() => setAuthOpen(true)}><span>↗</span> دخول الممثل</button>}</div></header>
    <main id="content" className="content-section compact-home">
      {cloudIssue && <div className="cloud-warning" role="alert"><b>تنبيه المزامنة</b><span>{cloudIssue}</span>{session && <button onClick={retryCloudSync}>إعادة المزامنة</button>}</div>}
      {mainSection === 'schedule' && <SchedulePage schedule={schedule} sectionName={sectionInfo?.name || ''} isAdmin={Boolean(session)} loading={scheduleLoading} loadError={scheduleError} onSave={saveSchedule} />}
      {mainSection === 'updates' && <StudentUpdates notifications={notifications} posts={posts} onOpen={(post) => setSelectedPost(post)} isAdmin={Boolean(session)} fullPage />}
      {mainSection === 'archive' && <><div className="section-heading"><div><div className="eyebrow dark"><span />محفوظ للرجوع إليه</div><h1 className="site-title">أرشيف هندسة المواد</h1></div><div className="today-stamp"><span>منشورات مؤرشفة</span><b>{posts.filter((post) => post.status === 'archived').length}</b></div></div><PostFeed posts={visiblePosts} session={session} viewFilter={viewFilter} setViewFilter={setViewFilter} category={category} setCategory={setCategory} categories={categories} sort={sort} setSort={setSort} search={search} setSearch={setSearch} savedPostIds={savedPostIds} onToggleSaved={toggleSavedPost} onShare={sharePost} savedOnly={savedOnly} setSavedOnly={setSavedOnly} onOpen={setSelectedPost} onEdit={(post) => { setEditingPost(post); setEditorOpen(true); }} onArchive={(post) => changeStatus(post, 'archived')} onDelete={(post) => changeStatus(post, 'deleted')} onRestore={(post) => changeStatus(post, 'published')} archiveOnly /></>}
      {mainSection === 'home' && <><div className="section-heading"><div><div className="eyebrow dark"><span />المحتوى المنشور</div><h1 className="site-title">منشورات ومتطلبات {sectionInfo?.name || 'هندسة المواد'}</h1></div><div className="today-stamp"><span>المحتوى المتاح للطلاب</span><b>{publishedCount} منشورًا</b></div></div><section className="overview-strip"><article className="overview-card overview-primary"><span className="overview-icon"><UiIcon name="stack" /></span><div><small>المحتوى المنشور</small><strong>{publishedCount}</strong><em>متطلبات فعالة للطلاب</em></div></article><article className="overview-card"><span className="overview-icon"><UiIcon name="book" /></span><div><small>دليل المواد</small><strong>{subjects.length}</strong><em>مواد وتدريسيون</em></div></article><article className="overview-card"><span className="overview-icon"><UiIcon name="bell" /></span><div><small>تحديثات الدفعة</small><strong>{session ? notifications.length : studentUpdateCount}</strong><em>عمليات مسجلة</em></div></article><article className="overview-card"><span className="overview-icon"><UiIcon name="archive" /></span><div><small>الأرشيف</small><strong>{posts.filter((post) => post.status === 'archived').length}</strong><em>منشورات محفوظة</em></div></article></section>
      {session && <AdminPanel tab={adminTab} setTab={setAdminTab} posts={posts} subjects={subjects} notifications={notifications} onCreate={() => { setEditingPost(null); setEditorOpen(true); }} onBackup={backup} onReset={resetContent} />}{session && autosaveDraft && <div className="autosave-bar"><span>توجد مسودة غير محفوظة{autosaveDraft.title ? `: ${autosaveDraft.title}` : ''}</span><div className="autosave-actions"><button type="button" onClick={() => { setEditingPost(autosaveDraft); setEditorOpen(true); }}>متابعة المسودة</button><button type="button" onClick={() => { const draftToSave: EditorDraft = { ...emptyDraft, ...autosaveDraft, title: autosaveDraft.title || 'مسودة بدون عنوان', subject: autosaveDraft.subject || subjects[0]?.name || '', category: autosaveDraft.category || emptyDraft.category, instructor: autosaveDraft.instructor || subjects[0]?.instructor || '', attachments: autosaveDraft.attachments || [] }; void savePost(draftToSave, 'draft'); }}>حفظ كمسودة</button><button type="button" onClick={() => { clearAutosaveDraft(); setAutosaveDraft(null); }}>تجاهل</button></div></div>}
      {(!session || adminTab === 'posts') && <PostFeed posts={visiblePosts} session={session} viewFilter={viewFilter} setViewFilter={setViewFilter} category={category} setCategory={setCategory} categories={categories} sort={sort} setSort={setSort} search={search} setSearch={setSearch} savedPostIds={savedPostIds} onToggleSaved={toggleSavedPost} onShare={sharePost} savedOnly={savedOnly} setSavedOnly={setSavedOnly} onOpen={setSelectedPost} onEdit={(post) => { setEditingPost(post); setEditorOpen(true); }} onArchive={(post) => changeStatus(post, 'archived')} onDelete={(post) => changeStatus(post, 'deleted')} onRestore={(post) => changeStatus(post, 'published')} />}
      {!session && <SubjectDirectory subjects={subjects} />}
      {session && adminTab === 'subjects' && <SubjectsPanel subjects={subjects} onAdd={addSubject} onUpdate={updateSubject} onDelete={deleteSubject} />}{session && adminTab === 'notifications' && <NotificationsPanel notifications={notifications} />}
      </>}
    </main><footer><div className="brand footer-brand"><LogoMark /><span className="brand-copy"><strong>{sectionInfo?.name || 'هندسة المواد'}</strong><small>الجامعة المستنصرية</small></span></div><div className="footer-credit"><span>لأي تعديلات أو إصلاحات أو ملاحظات، تواصل معي عبر Telegram:</span><a href="https://t.me/bonbontzx" target="_blank" rel="noreferrer">@bonbontzx</a></div><span>جميع الحقوق محفوظة</span><span className="footer-year">2026</span></footer>
    {authOpen && <AuthModal onClose={() => setAuthOpen(false)} onLogin={loginRepresentative} />}{passwordOpen && <PasswordModal onClose={() => setPasswordOpen(false)} onSave={updateRepresentativePassword} />} {telegramOpen && <TelegramSettingsModal sectionId={ACTIVE_SECTION_ID || 'materials'} onClose={() => setTelegramOpen(false)} onSaved={() => notify('تم حفظ إعدادات Telegram بأمان لهذا القسم.')} />}{editorOpen && <EditorModal initial={editingPost || undefined} subjects={subjects} onClose={(draft) => { if (draft) setAutosaveDraft(draft); setEditorOpen(false); setEditingPost(null); }} onSave={savePost} />}{selectedPost && <PostDetail post={selectedPost} onClose={() => setSelectedPost(null)} />}{toast && <div className="toast" role="status"><button onClick={() => setToast('')}>×</button>{toast}</div>}
  </div>;
}

function SectionPortal() {
  const [sections, setSections] = useState<PortalSection[]>(() => readStorage<PortalSection[]>('materials-hub.portal-sections', []).map((section) => section.image_url?.startsWith('data:image/') ? { ...section, image_url: '' } : section));
  const [loading, setLoading] = useState(() => !readStorage<PortalSection[]>('materials-hub.portal-sections', []).length);
  const [admin, setAdmin] = useState(false);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [passwordChangeOpen, setPasswordChangeOpen] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ id: '', name: '', description: '', imageUrl: '' });
  const [saving, setSaving] = useState(false);
  const [imageProcessing, setImageProcessing] = useState(false);

  async function load() {
    try {
      const latest = await portalSections();
      setSections(latest);
      writeStorage('materials-hub.portal-sections', latest.map((section) => ({ ...section, image_url: section.image_url?.startsWith('data:image/') ? '' : section.image_url })));
      setError('');
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر تحميل الأقسام.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const modalOpen = adminLoginOpen || passwordChangeOpen;
    document.body.classList.toggle('modal-open', modalOpen);
    return () => document.body.classList.remove('modal-open');
  }, [adminLoginOpen, passwordChangeOpen]);
  function enterSection(id: string) { window.location.href = `${window.location.pathname}?section=${encodeURIComponent(id)}`; }
  function resetEditor() { setEditingId(null); setForm({ id: '', name: '', description: '', imageUrl: '' }); }
  async function unlock() {
    setError('');
    if (!password) { setError('أدخل كلمة مرور المسؤول.'); return; }
    setAuthenticating(true);
    try {
      await loginCloud({ username: 'MAE', password });
      setAdmin(true); setAdminLoginOpen(false); setPassword('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر التحقق من المسؤول.'); }
    finally { setAuthenticating(false); }
  }
  async function leaveAdmin() {
    await logoutCloud().catch(() => undefined);
    setAdmin(false); setPasswordChangeOpen(false); resetEditor();
  }
  function editSection(section: PortalSection) {
    setError(''); setEditingId(section.id);
    setForm({ id: section.id, name: section.name, description: section.description || '', imageUrl: section.image_url || '' });
    document.querySelector('.portal-admin-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  async function saveSection(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(form.id)) { setError('اكتب معرفًا إنجليزيًا من 2 إلى 40 رمزًا مثل civil أو computer-science.'); return; }
    if (!form.name.trim()) { setError('اكتب اسم القسم.'); return; }
    const imageUrl = form.imageUrl.trim();
    if (imageUrl && !imageUrl.startsWith('data:image/')) {
      try { const parsed = new URL(imageUrl); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); }
      catch { setError('رابط الصورة اختياري، وإذا أُدخل فيجب أن يبدأ بـ http أو https.'); return; }
    }
    if (imageUrl.length > 1200000) { setError('حجم الصورة بعد الضغط كبير جدًا؛ اختر صورة أصغر.'); return; }
    setSaving(true);
    try {
      const payload = { ...form, name: form.name.trim(), description: form.description.trim(), imageUrl };
      if (editingId) await updatePortalSection(payload); else await createPortalSection(payload);
      resetEditor(); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر حفظ القسم.'); }
    finally { setSaving(false); }
  }
  function prepareSectionImage(file: File | undefined) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError('اختر صورة بصيغة JPG أو PNG أو WebP.'); return; }
    if (file.size > 8 * 1024 * 1024) { setError('حجم الصورة الأصلي يجب ألا يتجاوز 8 ميغابايت.'); return; }
    setImageProcessing(true); setError('');
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const render = (maxWidth: number, maxHeight: number, quality: number) => {
          const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext('2d');
          if (!context) return '';
          context.fillStyle = '#eef2f5'; context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', quality);
        };
        let data = render(1200, 720, .78);
        if (data.length > 1100000) data = render(900, 540, .62);
        if (data.length > 1100000) data = render(720, 440, .5);
        if (!data || data.length > 1200000) { setImageProcessing(false); setError('تعذر ضغط الصورة إلى الحجم المسموح؛ جرّب صورة أصغر.'); return; }
        setForm((current) => ({ ...current, imageUrl: data }));
        setImageProcessing(false);
      };
      image.onerror = () => { setImageProcessing(false); setError('تعذر قراءة الصورة.'); };
      image.src = String(reader.result);
    };
    reader.onerror = () => { setImageProcessing(false); setError('تعذر قراءة الصورة.'); };
    reader.readAsDataURL(file);
  }
  async function removeSection(id: string) {
    if (!window.confirm('حذف هذا القسم وجميع بياناته وقناة Telegram الخاصة به؟')) return;
    try { await deletePortalSection(id); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر حذف القسم.'); }
  }
  async function saveAdminPassword(currentPassword: string, newPassword: string) {
    await changeCloudPassword(currentPassword, newPassword);
    await logoutCloud().catch(() => undefined);
    setPasswordChangeOpen(false); setAdmin(false); resetEditor();
  }

  return <div className="portal-shell">
    <header className="portal-topbar">
      <div className="portal-brand"><b>MAE</b><i></i><span>الجامعة المستنصرية<br/><strong>كلية الهندسة</strong></span></div>
      <button className="portal-admin-button" onClick={() => admin ? void leaveAdmin() : (setError(''), setPassword(''), setAdminLoginOpen(true))}>{admin ? 'إنهاء وضع المسؤول' : 'دخول المسؤول'} <span>◈</span></button>
    </header>
    <div className="portal-hero"><picture><source srcSet={publicAsset('portal/campus.webp')} type="image/webp" /><img className="portal-hero-image" src={publicAsset('portal/campus.jpg')} alt="حرم كلية الهندسة في الجامعة المستنصرية" fetchPriority="high" decoding="async" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} /></picture></div>
    <main className="portal-content">
      {error && !adminLoginOpen && !admin && <div className="inline-warning" role="alert">{error}</div>}
      {loading ? <div className="portal-empty">جارٍ تحميل الأقسام...</div> : <div className="section-card-grid">{sections.map((section) => {
        const fallback = fallbackSectionImage(section.id);
        return <article className="section-card" key={section.id} onClick={() => enterSection(section.id)}>
          <div className={`section-card-image section-${section.id}`}><img src={section.image_url || fallback} alt={`صورة ${section.name}`} loading="lazy" decoding="async" onError={(event) => { const image = event.currentTarget; if (image.dataset.fallbackApplied) { image.style.display = 'none'; return; } image.dataset.fallbackApplied = 'true'; image.src = fallback; }} /></div>
          <div className="section-card-body"><small>قسم جامعي</small><h2>{section.name}</h2><p>{section.description || 'مساحة مستقلة لمحتوى هذا القسم.'}</p><button onClick={(event) => { event.stopPropagation(); enterSection(section.id); }}>دخول القسم <b>←</b></button>
            {admin && <div className="portal-card-actions"><button type="button" onClick={(event) => { event.stopPropagation(); editSection(section); }}>تعديل بيانات القسم</button>{section.id !== 'materials' && <button type="button" className="portal-delete" onClick={(event) => { event.stopPropagation(); void removeSection(section.id); }}>حذف القسم</button>}</div>}
          </div>
        </article>;
      })}</div>}
      {admin && <section className="portal-admin-panel">
        <div className="eyebrow dark"><span />إدارة البوابة</div>
        <h2>{editingId ? `تعديل ${form.name || 'القسم'}` : 'إضافة قسم جديد'}</h2>
        <p>تحكم باسم القسم ووصفه وصورته. الصورة اختيارية: ارفع ملفًا، أو أضف رابطًا مباشرًا، أو اتركها فارغة للصورة الافتراضية.</p>
        <form onSubmit={(event) => void saveSection(event)}>
          <div className="portal-form-grid">
            <label>المعرف البرمجي<input value={form.id} disabled={Boolean(editingId)} onChange={(event) => setForm({ ...form, id: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="civil" /></label>
            <label>اسم القسم<input value={form.name} maxLength={120} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="هندسة مدني" required /></label>
            <label className="wide">وصف قصير<input value={form.description} maxLength={500} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="وصف مختصر للقسم (اختياري)" /></label>
            <label className="wide">رابط الصورة (اختياري)<input type="url" dir="ltr" inputMode="url" value={form.imageUrl.startsWith('http') ? form.imageUrl : ''} onChange={(event) => setForm({ ...form, imageUrl: event.target.value.trim() })} placeholder="https://example.com/department.jpg" /></label>
            <label className="wide portal-image-upload"><span>رفع صورة من الجهاز <small>JPG أو PNG أو WebP · حتى 8 ميغابايت، وتُضغط تلقائيًا</small></span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { prepareSectionImage(event.target.files?.[0]); event.target.value = ''; }} /><b>{imageProcessing ? 'جارٍ تجهيز الصورة...' : 'اضغط لاختيار صورة أو ارفعها من هاتفك'}</b></label>
            {form.imageUrl && <div className="portal-image-preview wide"><img src={form.imageUrl} alt="معاينة صورة القسم" onError={(event) => { event.currentTarget.alt = 'تعذر عرض هذه الصورة؛ تحقق من الرابط أو اختر ملفًا محليًا.'; }} /><button type="button" onClick={() => setForm({ ...form, imageUrl: '' })}>إزالة الصورة والعودة للافتراضية</button></div>}
          </div>
          {error && <div className="inline-warning">{error}</div>}
          <div className="portal-form-actions"><button className="primary-button" disabled={saving || imageProcessing}>{saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ تعديلات القسم' : 'إنشاء القسم'}</button>{editingId && <button type="button" className="backup-button" onClick={resetEditor}>إلغاء التعديل</button>}</div>
        </form>
        <div className="portal-security-actions"><button type="button" className="backup-button" onClick={() => setPasswordChangeOpen(true)}>تغيير كلمة مرور المسؤول</button><button type="button" className="backup-button" onClick={() => void leaveAdmin()}>إنهاء وضع المسؤول</button></div>
      </section>}
      {adminLoginOpen && <div className="portal-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAdminLoginOpen(false); }}><section className="portal-confirm-modal" role="dialog" aria-modal="true"><button className="portal-confirm-close" onClick={() => setAdminLoginOpen(false)}>×</button><div className="portal-shield">◈</div><h2>تأكيد دخول المسؤول</h2><p>الدخول بحساب مسؤول الموقع (MAE). تُتحقق كلمة المرور على الخادم.</p><input autoFocus type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void unlock(); }} placeholder="كلمة مرور المسؤول" />{error && <div className="inline-warning">{error}</div>}<div className="portal-confirm-actions"><button type="button" onClick={() => setAdminLoginOpen(false)}>إلغاء</button><button type="button" className="primary-button" disabled={authenticating} onClick={() => void unlock()}>{authenticating ? 'جارٍ التحقق...' : 'تأكيد الدخول'}</button></div></section></div>}
    </main>
    <footer><span>بوابة الأقسام الجامعية</span><span>جميع الحقوق محفوظة · 2026</span></footer>
    {passwordChangeOpen && <PasswordModal onClose={() => setPasswordChangeOpen(false)} onSave={saveAdminPassword} />}
  </div>;
}

function PostFeed({ posts, session, viewFilter, setViewFilter, category, setCategory, categories, sort, setSort, search, setSearch, savedPostIds, onToggleSaved, onShare, savedOnly, setSavedOnly, onOpen, onEdit, onArchive, onDelete, onRestore, archiveOnly = false }: { posts: Post[]; session: LocalAccount | null; viewFilter: ViewFilter; setViewFilter: (value: ViewFilter) => void; category: string; setCategory: (value: string) => void; categories: string[]; sort: 'newest' | 'deadline'; setSort: (value: 'newest' | 'deadline') => void; search: string; setSearch: (value: string) => void; savedPostIds: string[]; onToggleSaved: (id: string) => void; onShare: (post: Post) => void; savedOnly: boolean; setSavedOnly: (value: boolean) => void; onOpen: (post: Post) => void; onEdit: (post: Post) => void; onArchive: (post: Post) => void; onDelete: (post: Post) => void; onRestore: (post: Post) => void; archiveOnly?: boolean }) {
  return <><div className="feed-controls improved-controls"><div className="filter-tabs">{!archiveOnly && <><button className={viewFilter === 'current' && !savedOnly ? 'selected' : ''} onClick={() => { setSavedOnly(false); setViewFilter('current'); }}>الحالية</button><button className={viewFilter === 'expired' && !savedOnly ? 'selected' : ''} onClick={() => { setSavedOnly(false); setViewFilter('expired'); }}>المنتهية</button><button className={viewFilter === 'all' && !savedOnly ? 'selected' : ''} onClick={() => { setSavedOnly(false); setViewFilter('all'); }}>الكل</button></>}<button className={`bookmark-filter ${savedOnly ? 'selected' : ''}`} onClick={() => { const next = !savedOnly; setSavedOnly(next); if (next) setViewFilter('all'); }}>☆ محفوظاتي <b>{savedPostIds.length}</b></button>{session && !archiveOnly && <><button className={viewFilter === 'drafts' && !savedOnly ? 'selected' : ''} onClick={() => { setSavedOnly(false); setViewFilter('drafts'); }}>المسودات</button><button className={viewFilter === 'deleted' && !savedOnly ? 'selected' : ''} onClick={() => { setSavedOnly(false); setViewFilter('deleted'); }}>المحذوفات</button></>}</div><div className="control-row"><select className="styled-select" value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</select><select className="styled-select" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'deadline')}><option value="newest">الأحدث أولًا</option><option value="deadline">الأقرب موعدًا</option></select><label className="search-field"><span><UiIcon name="search" /></span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث في المنشورات والمواد..." /></label></div></div><div className="posts-list">{posts.length ? posts.map((post, index) => <PostCard key={post.id} post={post} index={index + 1} isAdmin={Boolean(session)} isSaved={savedPostIds.includes(post.id)} onToggleSaved={() => onToggleSaved(post.id)} onShare={() => onShare(post)} onOpen={() => onOpen(post)} onEdit={() => onEdit(post)} onArchive={() => onArchive(post)} onDelete={() => onDelete(post)} onRestore={() => onRestore(post)} />) : <div className="empty-state"><span className="empty-symbol"><UiIcon name="box" /></span><b>{savedOnly ? 'لا توجد منشورات محفوظة بعد' : archiveOnly ? 'لا يوجد أرشيف بعد' : viewFilter === 'drafts' ? 'لا توجد مسودات محفوظة' : 'لا توجد منشورات في هذا القسم'}</b><span>{savedOnly ? 'اضغط نجمة الحفظ على أي منشور للرجوع إليه لاحقًا.' : archiveOnly ? 'ستبقى المنشورات المؤرشفة متاحة للطلاب.' : 'سيظهر المحتوى هنا فور نشره من لوحة الممثل.'}</span></div>}</div></>;
}

function PostCard({ post, index, isAdmin, isSaved, onOpen, onEdit, onArchive, onDelete, onRestore, onToggleSaved, onShare }: { post: Post; index: number; isAdmin: boolean; isSaved: boolean; onOpen: () => void; onEdit: () => void; onArchive: () => void; onDelete: () => void; onRestore: () => void; onToggleSaved: () => void; onShare: () => void }) {
  const left = remaining(post.deadline);
  const deleted = post.status === 'deleted';
  function permanentlyDelete() {
    if (window.confirm('سيُحذف هذا المنشور نهائيًا ولا يمكن استعادته. هل تريد المتابعة؟')) onDelete();
  }
  return <article className={`post-card collapsed-card ${deleted ? 'deleted-post-card' : ''}`} onClick={deleted ? undefined : onOpen}>
    <div className="post-index"><i />{String(index).padStart(2, '0')}</div>
    <div className="post-main"><div className="post-kicker"><span className="category-tag">{post.category || 'عام'}</span><span className="subject-name prominent-subject">{post.subject}</span>{post.pinned && <span className="status-pill status-sent">مثبت</span>}{isAdmin && <span className={`status-pill status-${post.status}`}>{statusLabels[post.status]}</span>}</div><h3>{post.title || 'بدون عنوان'}</h3><p className="post-description one-line">{post.description || 'اضغط لعرض تفاصيل المنشور والتعليمات والموعد.'}</p><div className="post-meta"><span className="instructor-line">{post.instructor || 'التدريسي غير محدد'}</span>{post.deadline && <span className="deadline-label"><UiIcon name="calendar" /> {formatDate(post.deadline)}</span>}<span className="participation">{post.participation === 'group' ? `جماعي · ${post.requiredStudents} طلاب` : 'فردي'}</span></div>{post.deadline && <div className={`countdown-bar ${left === 'انتهى الموعد' ? 'expired' : ''}`}><span>{left}</span><i style={{ width: left === 'انتهى الموعد' ? '100%' : '35%' }} /></div>}</div>
    <div className="post-actions">{!deleted && <><button onClick={(e) => { e.stopPropagation(); onOpen(); }}>عرض التفاصيل <span>←</span></button><button className={`bookmark-button ${isSaved ? 'is-saved' : ''}`} aria-label={isSaved ? 'إزالة من المحفوظات' : 'حفظ المنشور'} title={isSaved ? 'إزالة من المحفوظات' : 'حفظ المنشور'} onClick={(e) => { e.stopPropagation(); onToggleSaved(); }}>{isSaved ? '★' : '☆'} <span>{isSaved ? 'محفوظ' : 'حفظ'}</span></button><button className="share-post-button" onClick={(e) => { e.stopPropagation(); onShare(); }}>↗ مشاركة</button></>}{isAdmin && <>{!deleted && <button onClick={(e) => { e.stopPropagation(); onEdit(); }}>تعديل</button>}<button className="danger-text" onClick={(e) => { e.stopPropagation(); post.status === 'archived' || deleted ? onRestore() : onArchive(); }}>{post.status === 'archived' || deleted ? 'استعادة' : 'أرشفة'}</button>{post.status !== 'draft' && <button className="danger-text" onClick={(e) => { e.stopPropagation(); deleted ? permanentlyDelete() : onDelete(); }}>{deleted ? 'حذف نهائي' : 'حذف'}</button>}{post.status === 'draft' && <span className="draft-preserved">مسودة محفوظة</span>}</>}</div>
  </article>;
}

function SubjectDirectory({ subjects }: { subjects: Subject[] }) { return <section className="student-directory"><div className="student-section-heading"><div><div className="eyebrow dark"><span />دليل الدفعة</div><h2>المواد والتدريسيون</h2></div><span>المواد الافتراضية</span></div><div className="student-subject-grid">{subjects.map((subject) => <article className="student-subject-card" key={subject.id}><span className="subject-card-number">{String(subjects.indexOf(subject) + 1).padStart(2, '0')}</span><div><b>{subject.name}</b><small>{subject.instructor || 'لم يحدد التدريسي بعد'}</small></div></article>)}</div></section>; }
function StudentUpdates({ notifications, posts, onOpen, isAdmin = false, fullPage = false }: { notifications: NotificationItem[]; posts: Post[]; onOpen: (post: Post) => void; isAdmin?: boolean; fullPage?: boolean }) {
  const visibleNotifications = isAdmin ? notifications : getStudentVisibleNotifications(notifications, posts);
  return <section className={`student-updates ${fullPage ? 'updates-page' : ''}`}><div className="student-section-heading"><div><div className="eyebrow dark"><span />تحديثات الطلاب</div><h2>آخر ما تغيّر في الموقع</h2></div><span>اضغط على التحديث لفتح المنشور كاملًا</span></div>{visibleNotifications.length ? <div className="update-list">{visibleNotifications.slice(0, 5).map((item) => { const linkedPost = item.postId ? posts.find((post) => post.id === item.postId) : undefined; const deleted = linkedPost?.status === 'deleted'; const canOpen = Boolean(linkedPost && !deleted); return <article className={`update-row ${canOpen ? 'clickable-update' : ''}`} key={item.id} onClick={() => { if (canOpen && linkedPost) onOpen(linkedPost); }}><span className="update-dot" /><div><b>{item.title}</b><p>{item.detail}</p><small>{formatDate(item.createdAt, true)}</small>{canOpen && <em>عرض المنشور الكامل ←</em>}{deleted && <em>هذا المنشور محذوف</em>}</div></article>; })}</div> : <div className="updates-empty"><b>لا توجد تحديثات بعد</b><span>ستظهر هنا التحديثات فور نشر أول متطلب من لوحة الممثل.</span></div>}</section>;
}
function AdminPanel({ tab, setTab, posts, subjects, notifications, onCreate, onBackup, onReset }: { tab: AdminTab; setTab: (tab: AdminTab) => void; posts: Post[]; subjects: Subject[]; notifications: NotificationItem[]; onCreate: () => void; onBackup: () => void; onReset: () => void }) { return <div className="admin-panel"><div className="admin-nav"><button className={tab === 'posts' ? 'active' : ''} onClick={() => setTab('posts')}>المتطلبات <span className="nav-count">{posts.length}</span></button><button className={tab === 'subjects' ? 'active' : ''} onClick={() => setTab('subjects')}>المواد <span className="nav-count">{subjects.length}</span></button><button className={tab === 'notifications' ? 'active' : ''} onClick={() => setTab('notifications')}>سجل التحديثات <span className="nav-count">{notifications.length}</span></button></div><div className="admin-toolbar"><div className="subtle-note"><b>لوحة الممثل</b> · أضف وعدّل المحتوى من هنا، بينما يرى الطلاب المنشورات العامة والأرشيف.</div><div className="filter-tabs"><button onClick={onBackup}>نسخة احتياطية</button><button className="danger-text" onClick={onReset}>تصفير المحتوى</button><button className="selected create-button" onClick={onCreate}>متطلب جديد <b>＋</b></button></div></div></div>; }
function SubjectsPanel({ subjects, onAdd, onUpdate, onDelete }: { subjects: Subject[]; onAdd: (name: string, instructor: string) => void; onUpdate: (id: string, name: string, instructor: string) => void; onDelete: (id: string) => void }) { const [name, setName] = useState(''), [instructor, setInstructor] = useState(''), [editing, setEditing] = useState<string | null>(null), [editName, setEditName] = useState(''), [editInstructor, setEditInstructor] = useState(''); return <div className="admin-panel panel-card"><div className="panel-title"><div><div className="eyebrow dark"><span />دليل المواد والتدريسيين</div><h3>المواد الافتراضية للدفعة</h3></div><span className="panel-count">{subjects.length} مواد</span></div><p className="panel-hint">رتّب الدليل وعدّل اسم المادة أو التدريسي، ويمكن حذف المادة غير المطلوبة.</p><div className="subject-add"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم المادة" /><input value={instructor} onChange={(e) => setInstructor(e.target.value)} placeholder="اسم الأستاذ / التدريسي" /><button className="primary-button" onClick={() => { onAdd(name, instructor); setName(''); setInstructor(''); }}>إضافة مادة</button></div><div className="subject-list">{subjects.map((subject) => editing === subject.id ? <div className="subject-row subject-edit-row" key={subject.id}><input value={editName} onChange={(e) => setEditName(e.target.value)} /><input value={editInstructor} onChange={(e) => setEditInstructor(e.target.value)} /><button className="text-button" onClick={() => { onUpdate(subject.id, editName, editInstructor); setEditing(null); }}>حفظ</button><button className="text-button danger-text" onClick={() => setEditing(null)}>إلغاء</button></div> : <div className="subject-row" key={subject.id}><span className="subject-dot" /><span><b>{subject.name}</b><small>{subject.instructor || 'لم يحدد التدريسي بعد'}</small></span><span className="subject-state on">مفعلة</span><button className="text-button" onClick={() => { setEditing(subject.id); setEditName(subject.name); setEditInstructor(subject.instructor); }}>تعديل</button><button className="text-button danger-text" onClick={() => onDelete(subject.id)}>حذف</button></div>)}</div></div>; }
function NotificationsPanel({ notifications }: { notifications: NotificationItem[] }) { return <div className="admin-panel panel-card"><div className="panel-title"><div><div className="eyebrow dark"><span />سجل التغييرات</div><h3>آخر العمليات</h3></div><span className="panel-count">{notifications.length}</span></div><div className="notification-list">{notifications.length ? notifications.map((item) => <div className="notification-row" key={item.id}><span className="delivery-dot sent" /><div className="notification-main"><b>{item.title}</b><p>{item.detail}</p><small>{formatDate(item.createdAt, true)}</small></div></div>) : <div className="empty-state compact"><b>لا توجد عمليات بعد</b></div>}</div></div>; }

function AuthModal({ onClose, onLogin }: { onClose: () => void; onLogin: (payload: { username: string; password: string }) => Promise<void> }) {
  const [username, setUsername] = useState('MAE'), [password, setPassword] = useState(''), [error, setError] = useState(''), [submitting, setSubmitting] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    if (!username.trim()) return setError('اكتب اسم المستخدم.');
    if (password.length < 5) return setError('كلمة المرور يجب ألا تقل عن 5 أحرف.');
    setSubmitting(true);
    try { await onLogin({ username: username.trim(), password }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر إكمال العملية.'); }
    finally { setSubmitting(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="auth-modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose}>×</button><div className="eyebrow dark"><span />دخول الممثل</div><h2>لوحة إدارة المحتوى</h2><p>الدخول بكلمة مرور فقط، دون تسجيل بريد أو رابط تأكيد. استخدم بيانات الدخول التي استلمتها من مسؤول الموقع.</p><form onSubmit={submit}><label>اسم المستخدم<input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label><label>كلمة المرور<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>{error && <div className="inline-warning">{error}</div>}<button className="primary-button auth-submit" disabled={submitting}>{submitting ? 'جارٍ التحقق...' : 'دخول'} <b>↗</b></button></form></section></div>;
}
function TelegramSettingsModal({ sectionId = 'materials', onClose, onSaved }: { sectionId?: string; onClose: () => void; onSaved: () => void }) {
  const [chatId, setChatId] = useState('');
  const [botToken, setBotToken] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [masked, setMasked] = useState('');
  const [configured, setConfigured] = useState(false);
  const [tokenChangeOpen, setTokenChangeOpen] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => { void telegramSettings(sectionId).then((settings) => { setChatId(settings.chatId); setMasked(settings.botTokenMasked); setConfigured(settings.configured); }).catch((reason) => setError(reason instanceof Error ? reason.message : 'تعذر تحميل إعدادات البوت.')); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!chatId.trim() || (!configured && !botToken.trim())) { setError('أدخل رابط أو يوزر المجموعة أو القناة والتوكن.'); return; }
    if (tokenChangeOpen && !botToken.trim()) { setError('أدخل توكنًا جديدًا لتغييره.'); return; }
    if (tokenChangeOpen && currentPassword.length < 5) { setError('أدخل كلمة مرور الممثل لتغيير توكن البوت.'); return; }
    setSubmitting(true);
    try { const result = await saveTelegramSettings({ botToken: botToken.trim(), chatId: chatId.trim(), sectionId, currentPassword: tokenChangeOpen ? currentPassword : '' }); setMasked(result.settings.botTokenMasked); setConfigured(true); setBotToken(''); setCurrentPassword(''); setTokenChangeOpen(false); onSaved(); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'تعذر حفظ الإعدادات.'); }
    finally { setSubmitting(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="auth-modal telegram-settings-modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose}>×</button><div className="eyebrow dark"><span />إشعارات الموقع</div><h2>إعدادات Telegram</h2><p>{configured ? 'يمكنك تغيير يوزر القناة أو القروب وحفظه مباشرة. توكن البوت ثابت ولا يتغير إلا بكلمة مرور الممثل.' : 'أدخل التوكن ويوزر القناة أو القروب مرة واحدة ليبدأ الموقع بإرسال الإشعارات.'}</p><form onSubmit={submit}><label>رابط أو يوزر المجموعة/القناة<input value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="@channel أو https://t.me/channel أو 5727485420" required /></label>{configured && !tokenChangeOpen && <div className="telegram-saved-box"><b>توكن البوت محفوظ وثابت</b><span>{masked}</span><button type="button" className="backup-button" onClick={() => { setTokenChangeOpen(true); setError(''); }}>تغيير التوكن</button></div>}{(!configured || tokenChangeOpen) && <><label>توكن البوت<input type="password" autoComplete="new-password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="123456789:AA..." required={!configured} /></label>{tokenChangeOpen && <label>كلمة مرور الممثل لتغيير التوكن<input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="أدخل كلمة المرور الحالية" required /></label>}</>}{error && <div className="inline-warning">{error}</div>}<div className="security-hint">للقنوات والمجموعات الخاصة يمكنك إدخال الرقم مثل 5727485420 وسيحوّله الموقع تلقائيًا إلى -1005727485420. يجب أن يكون البوت مشرفًا. تغيير التوكن محمي بكلمة مرور الممثل.</div><div className="telegram-form-actions"><button className="primary-button auth-submit" disabled={submitting}>{submitting ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'} <b>↗</b></button>{tokenChangeOpen && <button type="button" className="backup-button" onClick={() => { setTokenChangeOpen(false); setBotToken(''); setCurrentPassword(''); setError(''); }}>إلغاء تغيير التوكن</button>}</div></form></section></div>;
}
function PasswordModal({ onClose, onSave }: { onClose: () => void; onSave: (currentPassword: string, newPassword: string) => Promise<void> }) {
  const [currentPassword, setCurrentPassword] = useState(''), [newPassword, setNewPassword] = useState(''), [confirmPassword, setConfirmPassword] = useState(''), [error, setError] = useState(''), [submitting, setSubmitting] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setError(''); if (!currentPassword) return setError('أدخل كلمة المرور الحالية.'); if (newPassword.length < 5) return setError('كلمة المرور الجديدة يجب ألا تقل عن 5 أحرف.'); if (newPassword !== confirmPassword) return setError('تأكيد كلمة المرور الجديدة غير مطابق.'); setSubmitting(true); try { await onSave(currentPassword, newPassword); } catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر تغيير كلمة المرور.'); } finally { setSubmitting(false); } }
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="auth-modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose}>×</button><div className="eyebrow dark"><span />أمان الحساب</div><h2>تغيير كلمة المرور</h2><p>أدخل كلمة المرور الحالية، ثم كلمة مرور جديدة وتأكيدها. الحد الأدنى 5 أحرف.</p><form onSubmit={submit}><label>كلمة المرور الحالية<input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required /></label><label>كلمة المرور الجديدة<input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={5} /></label><label>تأكيد كلمة المرور الجديدة<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={5} /></label>{error && <div className="inline-warning">{error}</div>}<button className="primary-button auth-submit" disabled={submitting}>{submitting ? 'جارٍ التغيير...' : 'حفظ كلمة المرور'}</button></form></section></div>;
}
function SubjectPicker({ subjects, value, onChange }: { subjects: Subject[]; value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = subjects.find((subject) => subject.name === value);
  return <div className="subject-picker">
    <button type="button" className="subject-picker-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <span className="subject-picker-icon"><UiIcon name="book" /></span><span className="subject-picker-copy"><b>{value || 'اختر المادة'}</b><small>{selected?.instructor || 'المادة الدراسية'}</small></span><span className="subject-picker-chevron"><UiIcon name={open ? 'chevronUp' : 'chevronDown'} /></span>
    </button>
    {open && <div className="subject-picker-menu" role="listbox" aria-label="اختر المادة">{subjects.map((subject, index) => <button type="button" role="option" aria-selected={value === subject.name} className={`subject-picker-option ${value === subject.name ? 'selected' : ''}`} key={subject.id} onClick={() => { onChange(subject.name); setOpen(false); }}><span className="subject-picker-number">{String(index + 1).padStart(2, '0')}</span><span className="subject-picker-copy"><b>{subject.name}</b><small>{subject.instructor || 'لم يحدد التدريسي بعد'}</small></span>{value === subject.name && <span className="subject-picker-check">✓</span>}</button>)}</div>}
  </div>;
}

function EditorModal({ initial, subjects, onClose, onSave }: { initial?: Partial<Post>; subjects: Subject[]; onClose: (draft: Partial<Post> | null) => void; onSave: (draft: EditorDraft, status: PostStatus) => Promise<void> | void }) { const current = initial || { ...emptyDraft, subject: subjects[0]?.name || '', instructor: subjects[0]?.instructor || '' }; const [draft, setDraft] = useState<EditorDraft>({ ...emptyDraft, ...current, title: current.title || '', description: current.description || '', instructions: current.instructions || '', attachments: current.attachments || [], publishMode: current.publishMode || 'default', shareTitle: current.shareTitle || '' }); const [dirty, setDirty] = useState(false); const [submitting, setSubmitting] = useState(false); const [attachmentLinkUrl, setAttachmentLinkUrl] = useState(''); const [attachmentLinkName, setAttachmentLinkName] = useState(''); const [attachmentLinkKind, setAttachmentLinkKind] = useState<NonNullable<Attachment['kind']>>('other'); const [attachmentError, setAttachmentError] = useState(''); const persistAutosave = (nextDraft: EditorDraft) => persistAutosaveDraft({ ...nextDraft, ...(initial?.id ? { id: initial.id } : {}), ...(initial?.createdAt ? { createdAt: initial.createdAt } : {}), ...(initial?.status ? { status: initial.status } : {}) }); const handleClose = () => { if (!dirty) { onClose(null); return; } const payload: Partial<Post> = { ...draft, ...(initial?.id ? { id: initial.id } : {}), ...(initial?.createdAt ? { createdAt: initial.createdAt } : {}), ...(initial?.status ? { status: initial.status } : {}) }; persistAutosaveDraft(payload); onClose(payload); }; useEffect(() => { if (dirty) persistAutosave(draft); }, [draft, dirty]); useEffect(() => { const saveNow = () => { if (dirty) persistAutosave(draft); }; window.addEventListener('beforeunload', saveNow); window.addEventListener('pagehide', saveNow); return () => { window.removeEventListener('beforeunload', saveNow); window.removeEventListener('pagehide', saveNow); }; }, [draft, dirty]); const update = <K extends keyof EditorDraft>(key: K, value: EditorDraft[K]) => { if (Object.is(draft[key], value)) return; setDirty(true); setDraft((d) => ({ ...d, [key]: value })); }; function addAttachmentLink() { const url = attachmentLinkUrl.trim(); if (!url) return; const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`; let parsed: URL; try { parsed = new URL(normalized); } catch { setAttachmentError('أدخل رابطًا صالحًا يبدأ بـ http أو https.'); return; } if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') { setAttachmentError('نوع الرابط غير مدعوم؛ استخدم http أو https.'); return; } const added: Attachment = { name: attachmentLinkName.trim() || parsed.hostname || normalized, size: 0, type: 'text/uri-list', externalUrl: normalized, kind: attachmentLinkKind }; setAttachmentError(''); setDirty(true); setDraft((d) => ({ ...d, attachments: [...d.attachments, added] })); setAttachmentLinkUrl(''); setAttachmentLinkName(''); } function addFiles(files: FileList | null) { if (!files) return; const selected = Array.from(files); const accepted = selected.filter((file) => file.size <= 10 * 1024 * 1024); if (accepted.length) setDirty(true); setAttachmentError(selected.length !== accepted.length ? 'تم تجاهل الملفات الأكبر من 10 ميغابايت؛ هذا الحد المسموح لكل ملف.' : ''); accepted.forEach((file) => { const reader = new FileReader(); reader.onload = () => { const added: Attachment = { name: file.name, size: file.size, type: file.type || 'application/octet-stream', dataUrl: typeof reader.result === 'string' ? reader.result : undefined }; setDraft((d) => ({ ...d, attachments: [...d.attachments, added] })); }; reader.readAsDataURL(file); }); } async function submit(e: FormEvent, status: PostStatus) { e.preventDefault(); if (submitting || draft.publishMode === 'default' && !draft.title.trim()) return; const calculated = !draft.deadline ? durationToDeadline(draft.durationDays, draft.durationHours, draft.durationMinutes) : ''; setSubmitting(true); try { await onSave({ ...draft, title: draft.title.trim(), shareTitle: draft.shareTitle?.trim() || '', description: draft.description.slice(0, 4000), deadline: calculated || draft.deadline }, status); } catch { /* تبقى النافذة مفتوحة ليعيد المسؤول المحاولة */ } finally { setSubmitting(false); } } return <div className="modal-backdrop editor-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}><section className="editor-modal" role="dialog" aria-modal="true"><div className="editor-heading"><div><div className="eyebrow dark"><span />{initial?.status ? `الحالة الحالية: ${statusLabels[initial.status]}` : 'مسودة محفوظة محليًا قبل النشر'}</div><h2>{initial ? 'تعديل المحتوى' : 'إنشاء متطلب'}</h2></div><button className="modal-close" onClick={handleClose}>×</button></div><div className="publish-mode-picker"><button type="button" className={draft.publishMode === 'image' ? 'active' : ''} onClick={() => update('publishMode', 'image')}>مرفقات <small>رفع فيديو، صورة، ملف أو رابط</small></button><button type="button" className={draft.publishMode === 'link' ? 'active' : ''} onClick={() => update('publishMode', 'link')}>² رابط <small>رابط مع عنوان اختياري</small></button><button type="button" className={draft.publishMode === 'default' ? 'active' : ''} onClick={() => update('publishMode', 'default')}>³ متطلب طبيعي <small>كل الحقول الدراسية</small></button></div><form className="editor-form" onSubmit={(e) => submit(e, 'draft')}><div className="form-grid">{draft.publishMode !== 'default' && <label className="wide">العنوان <span className="field-hint">اختياري لهذا النوع</span><input value={draft.shareTitle} onChange={(e) => update('shareTitle', e.target.value)} placeholder="عنوان اختياري" /></label>}{draft.publishMode === 'default' && <><label>العنوان<input value={draft.title} onChange={(e) => update('title', e.target.value)} required /></label><div className="subject-picker-field"><span className="field-label">المادة</span><SubjectPicker subjects={subjects} value={draft.subject} onChange={(value) => { const subject = subjects.find((item) => item.name === value); update('subject', value); update('instructor', subject?.instructor || ''); }} /></div><label>نوع المحتوى<select value={contentCategories.includes(draft.category) ? draft.category : '__custom-category__'} onChange={(e) => update('category', e.target.value === '__custom-category__' ? (contentCategories.includes(draft.category) ? '' : draft.category) : e.target.value)}>{contentCategories.map((item) => <option key={item} value={item}>{item}</option>)}<option value="__custom-category__">نوع آخر (اكتب بنفسك)</option></select></label>{!contentCategories.includes(draft.category) && <label>نوع آخر<input value={draft.category} onChange={(e) => update('category', e.target.value)} placeholder="مثال: نشاط طلابي" /></label>}<div className="category-quick-options wide" role="group" aria-label="اختيارات سريعة لنوع المحتوى">{contentCategories.slice(0, 8).map((item) => <button key={item} type="button" className={draft.category === item ? 'selected' : ''} onClick={() => update('category', item)}>{item}</button>)}</div><label>الموعد النهائي<input type="datetime-local" value={draft.deadline} onChange={(e) => update('deadline', e.target.value)} /></label><div className="duration-fields wide"><span className="field-label">أو حدد مدة العداد التنازلي</span><div><label>الأيام<input type="number" min="0" max="3650" value={draft.durationDays ?? 0} onChange={(e) => update('durationDays', Math.max(0, Number(e.target.value) || 0))} /></label><label>الساعات<input type="number" min="0" max="23" value={draft.durationHours ?? 0} onChange={(e) => update('durationHours', Math.min(23, Math.max(0, Number(e.target.value) || 0)))} /></label><label>الدقائق<input type="number" min="0" max="59" value={draft.durationMinutes ?? 0} onChange={(e) => update('durationMinutes', Math.min(59, Math.max(0, Number(e.target.value) || 0)))} /></label></div><small>سيبدأ العد من لحظة النشر إذا لم تحدد موعدًا نهائيًا.</small></div><label className="wide">التدريسي / الأستاذ<input value={draft.instructor} onChange={(e) => update('instructor', e.target.value)} /></label></>}{draft.publishMode === 'link' && <label className="wide">الرابط<input type="url" dir="ltr" inputMode="url" value={draft.externalLink} onChange={(e) => update('externalLink', e.target.value)} placeholder="https://..." required /></label>}{draft.publishMode === 'image' && <label className="upload-box multi-upload wide"><span className="upload-icon"><UiIcon name="upload" /></span><span><b>اختيار مرفقات</b><small>صور، فيديو، صوت أو أي ملف · حتى 10 ميغابايت لكل ملف</small></span><input type="file" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} /></label>}{draft.publishMode === 'default' && <label className="upload-box multi-upload wide"><span className="upload-icon"><UiIcon name="upload" /></span><span><b>إرفاق ملفات متعددة</b><small>صور، فيديو، صوت أو أي ملف · حتى 10 ميغابايت لكل ملف</small></span><input type="file" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} /></label>}{(draft.publishMode === 'image' || draft.publishMode === 'default') && <div className="attachment-link-row wide"><select aria-label="نوع الرابط" value={attachmentLinkKind} onChange={(e) => setAttachmentLinkKind(e.target.value as NonNullable<Attachment['kind']>)}><option value="other">رابط عام</option><option value="video">رابط فيديو</option><option value="image">رابط صورة</option><option value="file">رابط ملف</option></select><input type="url" value={attachmentLinkUrl} onChange={(e) => setAttachmentLinkUrl(e.target.value)} placeholder="https://... رابط المرفق" /><input type="text" value={attachmentLinkName} onChange={(e) => setAttachmentLinkName(e.target.value)} placeholder="اسم المرفق (اختياري)" /><button type="button" className="backup-button" onClick={addAttachmentLink}>إضافة رابط</button></div>}<label className="wide">الوصف <span className="field-hint">حد أقصى 4000 حرف · {draft.description.length}/4000</span><textarea maxLength={4000} value={draft.description} onChange={(e) => update('description', e.target.value)} /></label>{draft.publishMode === 'default' && <><label className="wide">التفاصيل والتعليمات<textarea value={draft.instructions} onChange={(e) => update('instructions', e.target.value)} /></label><label>نوع المشاركة<select value={draft.participation} onChange={(e) => update('participation', e.target.value as Participation)}><option value="individual">فردي — كل طالب يعمل وحده</option><option value="group">جماعي — فريق من عدة طلاب</option></select></label>{draft.participation === 'group' && <label>عدد الطلاب<input type="number" min="2" value={draft.requiredStudents} onChange={(e) => update('requiredStudents', Number(e.target.value) || 2)} /></label>}<label>ملاحظة إضافية<textarea value={draft.notes} onChange={(e) => update('notes', e.target.value)} /></label></>}<label className="check-line wide"><input type="checkbox" checked={Boolean(draft.pinned)} onChange={(e) => update('pinned', e.target.checked)} /> تثبيت هذا المنشور في الأعلى</label></div>{attachmentError && <div className="inline-warning wide">{attachmentError}</div>}{draft.attachments.length > 0 && <div className="attachment-stack wide">{draft.attachments.map((file, index) => <div className="attachment-chip" key={`${file.name}-${index}`}><span><UiIcon name="file" /></span><b>{file.name}</b><small>{file.size ? `${Math.ceil(file.size / 1024)} KB` : 'جاهز'}</small><button type="button" onClick={() => update('attachments', draft.attachments.filter((_, i) => i !== index))}>×</button></div>)}</div>}<div className="editor-bottom"><span className="security-hint">كل حفظ غير منشور يبقى مسودة محفوظة ولا يُحذف.</span><div className="publish-choice"><button className="backup-button" type="submit" disabled={submitting}>{submitting ? 'جارٍ رفع الملفات...' : 'حفظ كمسودة'}</button><button className="primary-button" type="button" disabled={submitting} onClick={(e) => void submit(e, 'published')}>{submitting ? 'جارٍ رفع الملفات...' : 'نشر للطلاب'} <b>↗</b></button></div></div></form></section></div>; }
type PdfJsPage = { getViewport: (opts: { scale: number }) => { width: number; height: number }; render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => { promise: Promise<void> } };
type PdfJsDoc = { numPages: number; getPage: (n: number) => Promise<PdfJsPage> };
type PdfJsLib = { GlobalWorkerOptions: { workerSrc: string }; getDocument: (src: { data: ArrayBuffer }) => { promise: Promise<PdfJsDoc> } };
function loadPdfJs(): Promise<PdfJsLib> { const win = window as unknown as { pdfjsLib?: PdfJsLib }; if (win.pdfjsLib) { win.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; return Promise.resolve(win.pdfjsLib); } return new Promise((resolve, reject) => { const existing = document.querySelector('script[data-pdfjs="3.11.174"]') as HTMLScriptElement | null; const onReady = () => { const lib = win.pdfjsLib; if (!lib) { reject(new Error('PDF.js failed to load')); return; } lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; resolve(lib); }; if (existing) { existing.addEventListener('load', onReady, { once: true }); existing.addEventListener('error', () => reject(new Error('PDF.js script error')), { once: true }); return; } const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'; s.async = true; s.dataset.pdfjs = '3.11.174'; s.onload = onReady; s.onerror = () => reject(new Error('PDF.js script error')); document.head.appendChild(s); }); }
function PdfReader({ url, page }: { url: string; page: number }) { const containerRef = useRef<HTMLDivElement | null>(null); const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]); const [numPages, setNumPages] = useState(0); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); useEffect(() => { let cancelled = false; let pdfDoc: PdfJsDoc | null = null; setLoading(true); setError(''); setNumPages(0); canvasRefs.current = []; (async () => { try { const [pdfjs, res] = await Promise.all([loadPdfJs(), fetch(url)]); if (!res.ok) throw new Error(`HTTP ${res.status}`); const buffer = await res.arrayBuffer(); if (cancelled) return; pdfDoc = await pdfjs.getDocument({ data: buffer }).promise; if (cancelled) return; setNumPages(pdfDoc.numPages); setLoading(false); await new Promise((r) => setTimeout(r, 0)); for (let i = 1; i <= pdfDoc.numPages; i++) { if (cancelled) return; const pdfPage = await pdfDoc.getPage(i); if (cancelled) return; const canvas = canvasRefs.current[i - 1]; if (!canvas) continue; const baseViewport = pdfPage.getViewport({ scale: 1 }); const containerWidth = Math.max(240, (containerRef.current?.clientWidth || 800) - 24); const scale = containerWidth / baseViewport.width; const viewport = pdfPage.getViewport({ scale }); canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height); const ctx = canvas.getContext('2d'); if (ctx) await pdfPage.render({ canvasContext: ctx, viewport }).promise; } } catch (err) { if (!cancelled) { setError(err instanceof Error ? err.message : 'Failed to load PDF'); setLoading(false); } } })(); return () => { cancelled = true; }; }, [url]); useEffect(() => { if (!numPages) return; const idx = Math.max(0, Math.min(numPages - 1, page - 1)); const target = canvasRefs.current[idx]; if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [page, numPages]); return <div ref={containerRef} style={{ width: '100%', height: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '12px', boxSizing: 'border-box' }}>{loading && <div style={{ padding: '24px', textAlign: 'center' }}>Loading PDF...</div>}{error && <div style={{ padding: '24px', textAlign: 'center', color: '#ef4444' }}>{error}</div>}{Array.from({ length: numPages }, (_, i) => <canvas key={i + 1} ref={(el) => { canvasRefs.current[i] = el; }} style={{ maxWidth: '100%', display: 'block', background: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.2)' }} />)}</div>; }
  
function AttachmentViewer({ file, page, onClose, onPage }: { file: Attachment; page: number; onClose: () => void; onPage: (page: number) => void }) {
  const type = file.type || ''; const isPdf = type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'); const isAudio = type.startsWith('audio/'); const url = attachmentUrl(file);
  return <div className="modal-backdrop viewer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="viewer-modal" role="dialog" aria-modal="true"><div className="viewer-head"><b>{file.name}</b><div><button type="button" className="download-file" onClick={() => void downloadAttachment(file)}>تنزيل</button><button className="modal-close" onClick={onClose}>×</button></div></div><div className="viewer-body">{type.startsWith('image/') && url && <img className="full-image" src={url} alt={file.name} decoding="async" />} {type.startsWith('video/') && url && <video className="full-video" src={url} controls autoPlay />} {isAudio && url && <audio className="full-audio" src={url} controls autoPlay />} {isPdf && url && <PdfReader url={url} page={page} />} {!type.startsWith('image/') && !type.startsWith('video/') && !isAudio && !isPdf && url && <div className="file-fallback" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px', textAlign: 'center' }}><p>{file.name}</p><button type="button" className="download-file" onClick={() => void downloadAttachment(file)}>تنزيل الملف</button></div>}</div>{isPdf && <div className="viewer-foot"><label>آخر صفحة وصلت إليها <input type="number" min="1" value={page} onChange={(e) => onPage(Math.max(1, Number(e.target.value) || 1))} /></label><span>سيُحفظ هذا الموضع لهذا الملف على هذا الجهاز.</span></div>}</section></div>;
}
function PostDetail({ post, onClose }: { post: Post; onClose: () => void }) { const left = remaining(post.deadline); const attachments = Array.isArray(post.attachments) ? post.attachments : []; const [viewer, setViewer] = useState<ViewerFile | null>(null); const [pages, setPages] = useState<Record<string, number>>(() => readStorage<Record<string, number>>('materials-hub.reader-pages', {})); function openFile(file: Attachment, index: number) { setViewer({ file, index }); } function setPage(name: string, page: number) { const next = { ...pages, [name]: page }; setPages(next); writeStorage('materials-hub.reader-pages', next); } return <div className="modal-backdrop detail-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="auth-modal post-detail-modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose}>×</button><div className="eyebrow dark"><span />تفاصيل المنشور</div><span className="category-tag detail-category">{post.category}</span><h2>{post.title || post.shareTitle || 'منشور'}</h2><div className="detail-subject">{post.subject}<small>{post.instructor || 'التدريسي غير محدد'}</small></div><p>{post.description || 'لا يوجد نص مختصر.'}</p><div className="detail-grid"><span>المشاركة<strong>{post.participation === 'group' ? `جماعي · ${post.requiredStudents} طلاب` : 'فردي · كل طالب بشكل مستقل'}</strong></span><span>الموعد<strong>{formatDate(post.deadline, true)}</strong></span></div>{left && <div className={`countdown-bar large ${left === 'انتهى الموعد' ? 'expired' : ''}`}><b>{left}</b><i /></div>}{post.instructions && <div className="instructions"><b>التفاصيل والتعليمات</b><p>{post.instructions}</p></div>}{post.notes && <div className="subtle-note"><b>ملاحظة</b> · {post.notes}</div>}{attachments.length > 0 && <div className="attachment-stack detail-files">{attachments.map((file, index) => { const type = file.type || ''; return <div className="attachment-preview" key={`${file.name || 'file'}-${index}`}>{file.externalUrl ? <a className="attachment-open file-open" href={file.externalUrl} target="_blank" rel="noreferrer" aria-label={file.name || 'فتح الرابط'}><UiIcon name="link" /></a> : type.startsWith('image/') && attachmentUrl(file) ? <button className="attachment-open image-open" onClick={() => openFile(file, index)} aria-label="معاينة الصورة"><img src={attachmentUrl(file)} alt={file.name || 'مرفق صورة'} loading="eager" decoding="async" fetchPriority="high" /><span>عرض</span></button> : type.startsWith('video/') && attachmentUrl(file) ? <button className="attachment-open image-open" onClick={() => openFile(file, index)} aria-label="معاينة الفيديو"><video src={attachmentUrl(file)} muted /></button> : <button className="attachment-open file-open" onClick={() => openFile(file, index)} aria-label="معاينة الملف"><UiIcon name="file" /></button>}<div><b>{file.name || 'ملف'}</b><small>{file.externalUrl ? (file.kind === 'video' ? 'رابط فيديو خارجي' : file.kind === 'image' ? 'رابط صورة خارجي' : file.kind === 'file' ? 'رابط ملف خارجي' : 'رابط خارجي') : file.size ? `${Math.ceil(file.size / 1024)} KB` : 'ملف'}</small></div>{file.externalUrl ? <a className="download-file" href={file.externalUrl} target="_blank" rel="noreferrer">فتح الرابط ↗</a> : attachmentUrl(file) && <><button type="button" className="download-file" onClick={() => void downloadAttachment(file)}>تنزيل</button>{file.objectKey && <a className="download-file telegram-file-button" href={`https://t.me/MaterialsHubbot?start=file_${encodeURIComponent(file.objectKey)}`} target="_blank" rel="noreferrer">إرسال إلى البوت</a>}</>}</div>; })}</div>}{post.externalLink && <a className="external-link" href={post.externalLink} target="_blank" rel="noreferrer">فتح الرابط الخارجي ↗</a>}</section>{viewer && <AttachmentViewer file={viewer.file} page={pages[viewer.file.name] || 1} onClose={() => setViewer(null)} onPage={(page) => setPage(viewer.file.name, page)} />}</div>; }
