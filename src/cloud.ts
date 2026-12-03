import { supabase, configured } from './supabase';

type CloudState = { subjects: unknown[]; posts: unknown[]; notifications: unknown[] };
type Account = { email: string; name: string; password?: string };

const stateDefaults: CloudState = { subjects: [], posts: [], notifications: [] };

function requireSupabase() {
  if (!supabase) throw new Error('لم يتم إعداد Supabase بعد. أضف VITE_SUPABASE_URL وVITE_SUPABASE_ANON_KEY إلى GitHub Secrets.');
  return supabase;
}

export async function cloudState(admin = false): Promise<CloudState> {
  const client = requireSupabase();
  const { data, error } = await client.from('materials_hub_state').select('subjects, posts, notifications').eq('id', 1).maybeSingle();
  if (error) throw error;
  const state = data || stateDefaults;
  if (admin) return state;
  const posts = Array.isArray(state.posts) ? state.posts.filter((post: any) => post?.status === 'published' || post?.status === 'archived') : [];
  const ids = new Set(posts.map((post: any) => post.id));
  return { subjects: Array.isArray(state.subjects) ? state.subjects : [], posts, notifications: Array.isArray(state.notifications) ? state.notifications.filter((item: any) => item?.postId && ids.has(item.postId)) : [] };
}

export async function saveCloudState(state: CloudState) {
  const client = requireSupabase();
  const { error } = await client.from('materials_hub_state').upsert({ id: 1, subjects: state.subjects, posts: state.posts, notifications: state.notifications }, { onConflict: 'id' });
  if (error) throw error;
}

export async function currentAccount(): Promise<{ account: Account | null; storage: string }> {
  if (!configured) return { account: null, storage: 'local' };
  const client = requireSupabase();
  const { data } = await client.auth.getUser();
  return { account: data.user ? { email: data.user.email || '', name: String(data.user.user_metadata?.name || 'ممثل الدفعة') } : null, storage: 'supabase' };
}

export async function activateCloud(payload: { email: string; password: string; name: string }, _code?: string) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signUp({ email: payload.email, password: payload.password, options: { data: { name: payload.name || 'ممثل الدفعة' } } });
  if (error) throw error;
  if (!data.user) throw new Error('تعذر إنشاء الحساب. تحقق من إعدادات Email Auth في Supabase.');
  if (!data.session) throw new Error('تم إنشاء الحساب. افتح رسالة البريد لتأكيد الحساب ثم سجّل الدخول.');
  return { account: { email: data.user.email || payload.email, name: payload.name || 'ممثل الدفعة' } };
}

export async function loginCloud(payload: { email: string; password: string }) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signInWithPassword(payload);
  if (error) throw error;
  return { account: { email: data.user.email || payload.email, name: String(data.user.user_metadata?.name || 'ممثل الدفعة') } };
}

export async function logoutCloud() { if (supabase) await supabase.auth.signOut(); }

export { configured };
