# هندسة المواد — Materials Hub

موقع عربي RTL لطلاب قسم هندسة المواد وممثل الدفعة. الواجهة تُبنى وتُنشر عبر GitHub Pages، بينما تحفظ المنشورات والمواد والتحديثات في Supabase حتى تظهر التغييرات لجميع الزوار.

## إعداد Supabase

1. افتح Supabase SQL Editor.
2. انسخ محتوى [`supabase/schema.sql`](supabase/schema.sql) والصقه ثم اضغط Run.
3. من Authentication فعّل Email provider.
4. أنشئ حساب ممثل الدفعة من زر «دخول الممثل» في الموقع بعد النشر.

استخدم فقط **Publishable key / anon public** في بناء الواجهة. لا تستخدم `sb_secret...` أو `service_role` في GitHub Pages أو المتصفح.

## إعداد GitHub Pages

المستودع: <https://github.com/y4zin/materials-hub>

أضف في **Settings → Secrets and variables → Actions → New repository secret**:

- `SUPABASE_URL` = رابط المشروع، مثل `https://gqqfygpouycpoixnooxk.supabase.co`
- `SUPABASE_ANON_KEY` = المفتاح الموجود في قسم **Publishable keys** ويبدأ عادةً بـ `sb_publishable...`

بعد حفظ المفتاحين، شغّل workflow باسم **Deploy to GitHub Pages** من تبويب Actions أو ادفع commit جديدًا. رابط الموقع سيكون:

<https://y4zin.github.io/materials-hub/>

## التشغيل المحلي

```bash
npm ci
npm run dev
```

لإنشاء نسخة الإنتاج محليًا:

```bash
npm run build
npm run start
```

المسار `src/cloud.ts` يستخدم Supabase مباشرة من المتصفح، مع fallback محلي عند عدم توفر متغيرات البيئة. صلاحية القراءة العامة محكومة بسياسة SQL، بينما الكتابة تتطلب مستخدمًا مسجلًا في Supabase Auth.
