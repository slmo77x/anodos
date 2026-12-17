<p align="center"><img src="apps/mobile/assets/living-spectrum/focus.png" width="96" alt="ANODOS"></p>

# أنودوس | ANODOS

[English](README.md) · [تنزيل إصدار Android 4.0.1](https://github.com/slmo77x/anodos/releases/tag/v4.0.1) · [الخصوصية](docs/privacy.html)

يساعدك أنودوس على اختيار المسألة التالية في تدريبك على Codeforces. أدخل اسم حسابك العام لتراجع نشاطك وتعرف سبب ترشيح كل مسألة. بعد المزامنة الأولى يمكنك تصفح السجل المحفوظ ومتابعة التدريب دون اتصال.

<p align="center">
<img src="docs/screens/progress.png" width="30%" alt="تحليل الأداء">
<img src="docs/screens/coach.png" width="30%" alt="تقييم التدريب">
<img src="docs/screens/home.png" width="30%" alt="الرئيسية">
</p>

*لقطات من نسخة الويب للتطبيق تعرض بيانات حساب توضيحي.*

## التثبيت

نزّل ملف APK الموحّد وملف SHA256SUMS.txt من [الإصدارات](https://github.com/slmo77x/anodos/releases)، وقارن بصمة SHA-256 قبل التثبيت. يتطلب التطبيق Android 7.0 أو أحدث بمعمارية ARM64 أو ARMv7 أو x86_64. ثبّت التحديث فوق النسخة الحالية. إذا رفض الهاتف التحديث، تواصل مع الدعم قبل حذف التطبيق.

## التدريب والخصوصية

- ابحث عن المسائل حسب الموضوع والصعوبة، وحدد أهدافك وتابع استمراريتك وتطور أدائك.
- أوقف الجلسة مؤقتاً واستأنفها، ودوّن ملاحظاتك، وحدّث السجل للتحقق من الحلول، ثم قيّم الصعوبة.
- اختر العربية أو الإنجليزية والمظهر الفاتح أو الداكن، واستخدم أدوات Android والتذكيرات الاختيارية.

يتصل التطبيق مباشرةً بمنصة Codeforces ويرسل إليها اسم الحساب المطلوب. تبقى بيانات التدريب والتقييمات والتخصيص على جهازك. تحتاج إلى الإنترنت لتحديث السجل وفتح المسائل وإرسال الحلول. قد تتضمن النسخة الاحتياطية ملاحظات خاصة، فاحفظها في مكان آمن واحذف الملفات المصدّرة بصورة منفصلة عند مسح البيانات.

## كيف تُرتّب المسائل؟

يجمع [المحرك](packages/ml/src/engine.ts) بين الصعوبة وسجل الموضوعات والمحاولات السابقة وتقييمك للمسائل. يستخدم [التخصيص](packages/ml/src/adaptive.ts) آخر ألفي محاولة مؤهلة كحد أقصى. يقدّر نموذج CatBoost احتمال الوصول إلى حل مقبول خلال 24 ساعة من المحاولة الأولى. لا تدخل النتيجة في الحساب قبل انقضاء المهلة، ولا تُحسب المسائل التي لم تحاولها إخفاقات.

يبدأ تعديل التقدير الشخصي بعد 20 محاولة على الأقل وخمس مسائل اكتملت مهلة تقييمها ضمن شريحة صعوبة بعرض 200 نقطة. يحتفظ المحرك بالترتيب المحلي عند قلة السجل أو إعادة المحاولة أو تعذّر التنبؤ. تؤثر تقييماتك محلياً في الاختيارات اللاحقة دون إعادة تدريب النموذج العام. لا يثبت التنبؤ تحسناً تعليمياً سببياً.

## البناء من المصدر

استخدم Node.js 24 وCorepack مع pnpm 12.21.0 وJDK 17 وAndroid Studio. ثبّت SDK 37 وBuild Tools 37.0.0 وNDK 27.1.12297006 وCMake 3.22.1. اضبط ANDROID_HOME وJAVA_HOME وشغّل محاكياً أو صِل هاتفاً.

```sh
git clone https://github.com/slmo77x/anodos.git
cd anodos
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm verify:mobile
corepack pnpm --filter @anodos/mobile prebuild:android
corepack pnpm --filter @anodos/mobile android
```

تستخدم نسخة التطوير مفتاح Android المحلي ومعرّفاً منفصلاً. راجع [تفاصيل بناء Android](scripts/android-living-release/README.md) عند استخدام Windows. يعتمد التطبيق على TypeScript وExpo 58 وReact Native 0.88 وSQLite. لا يتطلب البناء المحلي تشغيل الخدمات الاختيارية المبنية باستخدام Hono وCloudflare Workers وD1.

## المطوّر والحقوق

طوّر [Suleiman Ammar Alothman](https://github.com/slmo77x) التطبيق ضمن مبادرة **KALLIPOLIS**. [الدعم الفني](mailto:kallipolis.support@gmail.com)

استُخدمت [بيانات دانيال فولوستنوف](https://huggingface.co/datasets/denkCF/UsersCodeforcesSubmissionsEnd2024) بترخيص [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). شملت المعالجة تنقية المحاولات وتجميعها واستخراج الخصائص التاريخية وتدريب النموذج وتقريب أوزانه. لا يتضمن التطبيق سجلات التدريب الخام. أنودوس مستقل عن Codeforces.

لم يُمنح ترخيص عام لشفرة المشروع. تواصل مع المطوّر لطلب إذن إعادة الاستخدام أو التوزيع. تبقى [تراخيص المكونات الخارجية](THIRD_PARTY_NOTICES.txt) سارية على مكوناتها.
