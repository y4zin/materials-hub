# هندسة المواد — Materials Hub

موقع عربي RTL لطلاب قسم هندسة المواد وممثل الدفعة. تُبنى الواجهة عبر GitHub Pages، وتُخزّن الحالة المشتركة والملفات في قاعدة D1 مستقلة عبر Cloudflare Worker. دخول الممثل باسم مستخدم وكلمة مرور فقط، بلا تسجيل بريد أو روابط تأكيد. لا تُستخدم موارد Supabase في مسار التطبيق الحالي.

## التخزين المشترك

توجد ملفات العامل ومخطط قاعدة البيانات في [`workers/materials-hub-api`](workers/materials-hub-api). يتيح العامل القراءة العامة للمواد والمنشورات المنشورة والأرشيف فقط، ويحمي إدارة المسودات والمواد والتحديثات ورفع الملفات بجلسة ممثل.

تُخزّن المرفقات في جداول D1 منفصلة، مقسمة إلى أجزاء BLOB حجم كل منها 512 KiB، بدل وضعها داخل صف الحالة. هذا يتجنب حد Cloudflare D1 البالغ 2 MB لكل صف، وتُفرض حدود تطبيقية قدرها 10 MiB لكل ملف و400 MiB إجمالًا للمرفقات. لا يتطلب هذا التصميم تفعيل R2 أو خدمة مدفوعة إضافية. راجع [حدود Cloudflare D1](https://developers.cloudflare.com/d1/platform/limits/) و[تسعير Cloudflare D1](https://developers.cloudflare.com/d1/platform/pricing/)؛ حدود الحصة المجانية تخص الحساب ويمكن أن تتغير.

عند إنشاء بيئة جديدة، أنشئ قاعدة D1، وطبّق `workers/materials-hub-api/schema.sql`، واربطها باسم `DB` في ملف Wrangler. لقاعدة المشروع الموجودة، شُغّلت migration `workers/materials-hub-api/migrations/0002_file_storage.sql` لإنشاء جداول الملفات دون حذف الحالة الحالية. معرّف قاعدة D1 الفعلية موجود في `workers/materials-hub-api/wrangler.jsonc`.

يحتاج العامل سجل اعتماد واحدًا باسم المستخدم `MAE`، مع hash من نوع SHA-256 hex لكلمة مرور لا تقل عن 5 أحرف. لا تضع كلمة المرور أو hash في Git أو إعدادات Wrangler؛ تعليمات إدارة الاعتماد في README المجلد الفرعي.

تتوفر إعدادات Telegram من زر **إعدادات البوت** بعد دخول الممثل. تبقى الإعدادات ثابتة بعد حفظها ولا تتغير عند تغيير كلمة المرور؛ لا تُفتح للتعديل إلا عبر زر **تغيير إعدادات البوت**. يقبل الحقل يوزرًا (`@name`) أو رابطًا عامًا (`https://t.me/name`) أو معرفًا رقميًا (`-100...`) للقنوات والمجموعات الخاصة. رابط الدعوة الخاص (`t.me/+...`) لا يكشف المعرّف الرقمي، لذلك يجب استخدام `-100...`. يُشفّر العامل توكن البوت قبل حفظه في D1 باستخدام سر Wrangler باسم `TELEGRAM_SETTINGS_KEY` (لا تضع هذا السر أو توكن البوت في Git).

## النشر

العامل المستقل هو `materials-hub-api` على `https://materials-hub-api.goelmiller12.workers.dev`. تحقق من `GET /health` قبل بناء الواجهة. ملف GitHub Actions يبني الواجهة مستخدمًا هذا العنوان تلقائيًا، ويمكن تغيير متغير Actions `VITE_API_BASE` من **Settings → Secrets and variables → Actions → Variables** إذا تغيّر عنوان العامل. العنوان عام وليس سرًا؛ لا تضع كلمة المرور أو مفتاح Cloudflare في بناء الواجهة.

رابط الموقع الأساسي يبقى <https://y4zin.github.io/materials-hub/>. نشر الواجهة لا يغيّر مشروع Supabase القديم أو حسابًا آخر؛ اتصال الموقع يتم فقط بالعامل وقاعدة D1 المخصصين لهذا التطبيق.

## التشغيل المحلي

```bash
npm ci
npm run dev
```

أنشئ `.env.local` من `.env.example` وضع `VITE_API_BASE` على عنوان Worker المنشور أو خادم Wrangler المحلي (`http://localhost:8787`). يسمح العامل محليًا بأصل `http://localhost:3000`.

```bash
npm run test:worker
npm run build
npm run preview
```

إذا كان جهاز الممثل يحتوي بيانات قديمة ولم تحتوِ D1 على منشورات بعد، يستورد أول دخول ناجح المنشورات والمسودات والإشعارات المحلية ويدمج المواد التي لا توجد في السحابة. إذا وُجدت منشورات سحابية، تبقى هي المرجع ولا يستبدلها الجهاز. عند فشل الاتصال أو الحفظ، تعرض الواجهة تحذيرًا واضحًا وتحتفظ بنسخة محلية غير مؤكدة؛ يمكن للممثل إعادة محاولة المزامنة.


### تفعيل Worker من GitHub بدون Termux

أُضيف workflow باسم `Deploy Cloudflare Worker`. من صفحة المستودع افتح **Settings → Secrets and variables → Actions → New repository secret** وأضف مرة واحدة: `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID` و`TELEGRAM_SETTINGS_KEY`. بعدها شغّل workflow يدويًا من **Actions → Deploy Cloudflare Worker → Run workflow**. سيطبق migration ويضبط السر وينشر العامل تلقائيًا.
