import { minimumAndroid, releaseVersion, repositoryUrl } from './release.js';

const css = `
:root{color-scheme:dark;background:#0b0a19;color:#f4f1ff;font:16px/1.55 system-ui,sans-serif;--muted:#cbc5e5;--line:#363052;--accent:#bd9bff}
*{box-sizing:border-box}body{margin:0}a{color:inherit}img{display:block;max-width:100%}
a:focus-visible{outline:2px solid #d8c5ff;outline-offset:5px}a:hover{color:#e2ccff}
.shell{width:min(100% - 3rem,72rem);margin-inline:auto}
header,footer{background:#111023;border-block-end:1px solid var(--line)}
.bar{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:4.4rem;padding-block:.6rem}
.brand,nav{display:flex;align-items:center;gap:.8rem}.brand{text-decoration:none;white-space:nowrap}.brand strong{letter-spacing:.045em}.brand span{color:#ccabff}
nav a{text-decoration:none;color:var(--muted);white-space:nowrap}.mark{border-radius:.7rem}
.hero{position:relative;overflow:hidden;border-block-end:1px solid var(--line);isolation:isolate}
.hero::before,.hero::after{content:'';position:absolute;z-index:-1;pointer-events:none}
.hero::before{inset:0;background:radial-gradient(ellipse at 74% 20%,#192a64 0%,transparent 43%),radial-gradient(ellipse at 88% 95%,#351363 0%,transparent 46%),#0d0c21}
.hero::after{width:110%;height:64%;left:30%;bottom:-28%;border-radius:50%;transform:rotate(-24deg);border-top:1px solid #9672eb88;box-shadow:0 -9px 50px #704ce655,inset 0 14px 45px #4f2cb566}
.hero-grid,.feature-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.9fr);align-items:center;gap:clamp(2rem,6vw,6rem);padding-block:clamp(2.8rem,7vw,5.8rem)}
h1,h2,h3,p,figure{margin:0}h1{font-size:clamp(3.15rem,8vw,6.7rem);line-height:.98;font-weight:850;letter-spacing:-.045em}
h2{font-size:clamp(1.7rem,4vw,2.55rem);line-height:1.18}
.motto{color:var(--accent);font-size:clamp(.88rem,2vw,1.28rem);font-weight:800;letter-spacing:.12em;margin-block:1.2rem .85rem}
.lead{max-width:32rem;color:#ddd6f3;font-size:clamp(1.02rem,2.2vw,1.22rem)}
.download{display:inline-flex;align-items:center;gap:.65rem;margin-block:1.65rem .75rem;padding:.83rem 1.2rem;border-radius:.72rem;color:#160e25;background:linear-gradient(120deg,#caaaef,#aa83fa);font-weight:800;text-decoration:none;min-height:3.25rem}
.download:hover{color:#160e25;background:#d9c1ff}.download[aria-disabled]{background:#32294b;color:#e2d5f6}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem .6rem;color:var(--muted);font-size:.9rem}
.meta span+span::before{content:'·';margin-inline-end:.6rem}
.phones{display:flex;align-items:center;justify-content:center;gap:.85rem;min-width:0;direction:ltr;padding:1.2rem .5rem}
.phone{width:45%;min-width:0;aspect-ratio:9 / 19.5;background:#080812;border:1px solid #b09bda;border-radius:clamp(.8rem,2.7vw,1.9rem);padding:.28rem;box-shadow:0 14px 28px #07061599}
.phone img{width:100%;height:100%;object-fit:cover;object-position:top;border-radius:inherit}
.hero .phone:first-child{transform:translate(10%,7%) rotate(-5deg);z-index:1}
.hero .phone:last-child{transform:translate(-10%,-6%) rotate(5deg)}
.features{background:linear-gradient(125deg,#16132a,#131126);border-block-end:1px solid var(--line)}
.feature-grid{grid-template-columns:minmax(0,.88fr) minmax(0,1fr);padding-block:clamp(2.6rem,6vw,4.6rem)}
.features ul{list-style:none;padding:0;margin-block:1rem 0}
.features li{display:grid;grid-template-columns:.8fr 1.4fr;gap:.45rem 1rem;padding:.66rem 0;border-block-end:1px solid #332d4c}
.features li:last-child{border:0}.features p,.install li,footer span,.policy p{color:var(--muted)}.features h3{font-size:1rem}
.install{display:flex;align-items:baseline;gap:1.2rem 3rem;padding-block:2rem;border-block-end:1px solid var(--line)}
.install h2{flex:none;font-size:1.5rem}.install ol{margin:0;padding-inline-start:1.25rem;display:flex;gap:1.75rem;flex-wrap:wrap}
.install li::marker{color:var(--accent);font-weight:800}
footer{border:0}.footer-brand{display:grid;gap:.15rem;font-size:.9rem;padding-block:.5rem}
.policy{max-width:47rem;padding-block:clamp(2rem,6vw,4rem)}.policy h1{font-size:clamp(2.4rem,6vw,4rem);line-height:1.06}
.policy h2{font-size:1.3rem;margin-block:1.75rem .5rem}.policy p{margin-block:.5rem}
@media(max-width:720px){.shell{width:min(100% - 2rem,38rem)}.hero-grid,.feature-grid{grid-template-columns:minmax(0,1fr);gap:1.4rem}
.hero-grid{padding-block:2.6rem 2rem}.hero .phones{width:min(100%,24rem);justify-self:center}
.feature-grid>div:last-child{grid-row:1}.features .phones{width:min(100%,24rem);justify-self:center}
.install{flex-direction:column}.install ol{display:block}.install li+li{margin-top:.4rem}}
@media(max-width:440px){.brand span{display:none}.bar{gap:.5rem}nav{gap:.65rem;font-size:.88rem}
.features li{grid-template-columns:1fr;gap:.15rem}.footer-brand{font-size:.8rem}}
`;

const text = {
  en: {
    description: 'Your training companion for competitive programming. Build a practice routine, understand your contests and get a focused recommendation for what to solve next.',
    download: 'Download for Android', pending: 'Download coming soon', privacy: 'Privacy policy', other: 'العربية',
    android: 'Android 7.0 or later', features: 'Make every solve count',
    items: [
      ['Smart Coach', 'Find problems matched to your level, goals and topics to practice.'],
      ['Contest analysis', 'Review your results, spot patterns and return to problems worth upsolving.'],
      ['57 achievements', 'Earn crests as you reach practice milestones.'],
      ['Consistency', 'See your streaks, goals and training activity at a glance.'],
      ['Widgets', 'Keep your streak, calendar or weekly progress on your home screen.'],
      ['Local and private', 'Your training history and recommendations stay on your device.'],
    ],
    images: ['ANODOS progress and training overview', 'Smart Coach problem recommendations', 'Contest analysis screen', 'Achievements and crests screen'],
    install: 'Install on Android',
    steps: ['Download the APK.', 'Open it from your downloads.', 'Allow installation from your browser or file manager if Android asks.'],
    independent: 'An independent app for Codeforces users.',
    policy: [
      ['On your device', 'The Android release has no installation registration, analytics SDK or usage telemetry. Personal settings, training history and coach inputs are stored on your device. Backups are exported when you choose to create one. Community Learning data collection and upload are disabled.'],
      ['Codeforces', 'When ANODOS refreshes public Codeforces data, such as submissions for the handle you entered or upcoming contests, it sends the required queries directly to Codeforces. Previously loaded data and on-device training can be used offline.'],
      ['The download website', 'The main download link counts requests in daily totals by app version. Repeat requests count again. The counter stores no IP addresses, cookies, fingerprints or identifiers. Cloudflare delivers the site and GitHub delivers the APK. Those services apply their own privacy policies.'],
    ],
  },
  ar: {
    description: 'رفيقك في التدريب على البرمجة التنافسية. ابنِ روتينًا للتدريب، وافهم أداءك في المسابقات، واعثر على المسألة المناسبة لخطوتك التالية.',
    download: 'تحميل التطبيق للأندرويد', pending: 'التحميل متاح قريبًا', privacy: 'سياسة الخصوصية', other: 'English',
    android: 'أندرويد 7.0 أو أحدث', features: 'اجعل كل حلّ خطوة للأمام',
    items: [
      ['المدرّب الذكي', 'اعثر على مسائل تناسب مستواك وأهدافك والمواضيع التي تريد التدرب عليها.'],
      ['تحليل المسابقات', 'راجع نتائجك واكتشف الأنماط وعد إلى المسائل الجديرة بالحل بعد المسابقة.'],
      ['57 وسامًا', 'احصل على أوسمة عند تحقيق أهدافك التدريبية.'],
      ['الاستمرارية', 'تابع سلاسل التدريب وأهدافك ونشاطك من مكان واحد.'],
      ['أدوات الشاشة الرئيسية', 'اعرض سلسلة التدريب أو التقويم أو تقدّمك الأسبوعي على الشاشة الرئيسية.'],
      ['العمل المحلي والخصوصية', 'يبقى سجلّ التدريب والتوصيات على جهازك.'],
    ],
    images: ['ملخّص التقدّم والتدريب في ANODOS', 'توصيات المسائل من المدرّب الذكي', 'شاشة تحليل المسابقات', 'شاشة الإنجازات والأوسمة'],
    install: 'التثبيت على أندرويد',
    steps: ['حمّل ملف APK.', 'افتح الملف من التنزيلات.', 'اسمح بالتثبيت من المتصفح أو مدير الملفات إذا طلب أندرويد ذلك.'],
    independent: 'تطبيق مستقل لمستخدمي Codeforces.',
    policy: [
      ['على جهازك', 'لا يسجّل إصدار أندرويد عمليات التثبيت، ولا يضم أدوات تحليلات أو قياسًا لاستخدام التطبيق. تُحفظ الإعدادات الشخصية وسجل التدريب ومدخلات المدرّب على جهازك. يمكنك تصدير النسخ الاحتياطية عند اختيارك. جمع بيانات التعلّم المجتمعي وإرسالها معطلان.'],
      ['Codeforces', 'عندما يحدّث ANODOS بيانات Codeforces العامة، مثل محاولات الحساب الذي أدخلته أو مواعيد المسابقات، يرسل الاستعلامات اللازمة مباشرةً إلى Codeforces. يمكنك استخدام البيانات المحمّلة والتدريب المحلي دون اتصال.'],
      ['موقع التحميل', 'يحصي رابط التحميل الرئيسي الطلبات في مجاميع يومية لكل إصدار. يُحتسب كل طلب متكرر من جديد. لا يخزّن العداد عناوين IP أو ملفات تعريف الارتباط أو بصمات الأجهزة أو المعرّفات. يقدّم Cloudflare الموقع ويقدّم GitHub ملف APK. لكلٍ منهما سياسة خصوصية خاصة به.'],
    ],
  },
};

type Locale = keyof typeof text;
const files = ['home', 'coach', 'contests', 'achievements'];
const arrow = '<span aria-hidden="true">↓</span>';

function page(locale: Locale, section: '/' | '/privacy', content: string) {
  const t = text[locale];
  const home = '/?lang=' + locale;
  const other = locale === 'en' ? 'ar' : 'en';
  const title = section === '/' ? 'ANODOS — Living Spectrum' : 'ANODOS — ' + t.privacy;
  return `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${t.description}"><title>${title}</title>
<link rel="icon" href="/product/owl.png"><style>${css}</style></head>
<body><header><div class="shell bar"><a class="brand" href="${home}">
<img class="mark" src="/product/owl.png" width="42" height="42" alt=""><strong>ANODOS</strong><span lang="en" dir="ltr">— Living Spectrum</span></a>
<nav><a href="${repositoryUrl}">GitHub</a><a href="${section}?lang=${other}" lang="${other}" hreflang="${other}">${t.other}</a></nav></div></header>
${content}
<footer><div class="shell bar"><div class="footer-brand"><strong>ANODOS · Living Spectrum</strong><span>${t.independent}</span></div>
<nav><a href="/privacy?lang=${locale}">${t.privacy}</a><a href="${repositoryUrl}">GitHub</a></nav></div></footer></body></html>`;
}

export function downloadPage(locale: Locale, bytes: number | null) {
  const t = text[locale];
  const size = bytes ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1_000_000) : '';
  const photo = (index: number) => `<figure class="phone"><img src="/product/${files[index]}.webp" width="540" height="1170" ${index > 1 ? 'loading="lazy"' : ''} alt="${t.images[index]}"></figure>`;
  return page(locale, '/', `<main><section class="hero"><div class="shell hero-grid"><div>
    <h1>ANODOS</h1><p class="motto"><bdi lang="en" dir="ltr">THINK · SOLVE · ASCEND.</bdi></p><p class="lead">${t.description}</p>
    ${bytes ? `<a class="download" href="/download">${arrow}${t.download}</a>` : `<p class="download" aria-disabled="true">${t.pending}</p>`}
    <p class="meta"><span><bdi>v${releaseVersion}</bdi></span><span>${t.android}</span>${size ? `<span>${size} ${locale === 'ar' ? 'ميغابايت' : 'MB'}</span>` : ''}</p>
  </div><div class="phones">${photo(0)}${photo(1)}</div></div></section>
  <section class="features"><div class="shell feature-grid"><div class="phones">${photo(2)}${photo(3)}</div>
  <div><h2>${t.features}</h2><ul>${t.items.map(([title, detail]) => `<li><h3>${title}</h3><p>${detail}</p></li>`).join('')}</ul></div>
  </div></section><section class="shell install"><h2>${t.install}</h2><ol>${t.steps.map(step => `<li>${step}</li>`).join('')}</ol></section></main>`);
}

export function privacyPage(locale: Locale) {
  const t = text[locale];
  return page(locale, '/privacy', `<main class="shell policy"><h1>${t.privacy}</h1>
  ${t.policy.map(([title, detail]) => `<section><h2>${title}</h2><p>${detail}</p></section>`).join('')}
  <p><a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a> · <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub</a></p></main>`);
}
