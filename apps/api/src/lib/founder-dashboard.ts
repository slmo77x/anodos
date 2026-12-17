import type { DownloadStats } from './download-stats.js';

const css = `
:root{color-scheme:dark;font:16px/1.5 system-ui,sans-serif;background:#0b0a19;color:#f4f1ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 25% 0%,#231b48,transparent 38rem)}
main{max-width:68rem;margin:auto;padding:clamp(1rem,5vw,3rem);min-height:100vh}
header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1.6rem}
.brand{display:flex;align-items:center;gap:1rem}.brand img{width:3.7rem;height:3.7rem;border-radius:1rem}
h1,h2,p,dd{margin:0}h1{font-size:clamp(1.55rem,4vw,2.45rem);line-height:1.12}h2{font-size:1.12rem}p,dt,footer{color:#cac2e5}
a{color:#d7bbff}a:focus-visible,summary:focus-visible{outline:2px solid #d7bbff;outline-offset:4px}
nav a,.signin a{border:1px solid #574278;border-radius:.6rem;padding:.55rem .9rem;text-decoration:none;display:inline-block}
.overview{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.8rem;margin-block:1rem}
.metric,section{padding:clamp(.85rem,3vw,1.2rem);border-radius:.85rem;border:1px solid #392d57;background:#19152e}
.metric:first-child{background:#262042;border-color:#5b477f}dd{font-size:clamp(1.55rem,4vw,2.3rem);font-variant-numeric:tabular-nums;font-weight:750}
section{margin-block:1rem}.chart{display:block;width:100%;height:auto;margin-top:1rem;overflow:visible}
.chart .grid{stroke:#483963}.chart .area{fill:url(#shade)}.chart .line{fill:none;stroke:#c39bff;stroke-width:2}
.scale{display:flex;direction:ltr;justify-content:space-between;color:#cac2e5;font-size:.8rem}
details{margin-top:1rem}summary{cursor:pointer;color:#d7bbff}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:start;padding:.6rem .3rem;border-bottom:1px solid #392d57}td:last-child,th:last-child{text-align:end}
footer{padding-block:.55rem;font-size:.88rem}.signin{padding-top:12vh;max-width:40rem}.signin p{margin-block:.7rem}
@media(max-width:640px){.overview{grid-template-columns:repeat(2,minmax(0,1fr))}.brand img{width:3rem;height:3rem}}
`;

const strings = {
  en: {
    title: 'Download activity', total: 'Total requests', today: 'Today', last7: 'Last 7 days', last30: 'Last 30 days',
    chart: 'Daily download requests', other: 'العربية', versions: 'Requests by release', empty: 'No download requests recorded yet.',
    date: 'Date (UTC)', release: 'Release', count: 'Requests', data: 'View chart data', update: 'Last updated',
  },
  ar: {
    title: 'نشاط التحميل', total: 'إجمالي الطلبات', today: 'اليوم', last7: 'آخر 7 أيام', last30: 'آخر 30 يومًا',
    chart: 'طلبات التحميل اليومية', other: 'English', versions: 'الطلبات لكل إصدار', empty: 'لم تُسجّل طلبات تحميل بعد.',
    date: 'التاريخ (UTC)', release: 'الإصدار', count: 'الطلبات', data: 'عرض بيانات الرسم', update: 'آخر تحديث',
  },
};

function page(locale: 'en' | 'ar', title: string, body: string, signIn = false) {
  return `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ANODOS — ${title}</title><style>${css}</style></head><body><main${signIn ? ' class="signin"' : ''}>${body}</main></body></html>`;
}

function escape(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

export function founderSignIn() {
  return page('en', 'Founder dashboard', '<h1>ANODOS — Founder dashboard</h1><p>Founder sign-in required.</p><p lang="ar">هذه اللوحة خاصة بالمؤسس.</p><a href="/founder?sign-in=1">Sign in · تسجيل الدخول</a>', true);
}

export function founderDashboard(stats: DownloadStats, locale: 'en' | 'ar') {
  const t = strings[locale];
  const format = new Intl.NumberFormat(locale);
  const metric = (label: string, value: number) => `<div class="metric"><dt>${label}</dt><dd>${format.format(value)}</dd></div>`;
  const table = (label: string, rows: { label: string; count: number }[]) => `<table><thead><tr><th scope="col">${label}</th><th scope="col">${t.count}</th></tr></thead><tbody>
    ${rows.map(row => `<tr><td><bdi>${escape(row.label)}</bdi></td><td>${format.format(row.count)}</td></tr>`).join('')}</tbody></table>`;
  const peak = Math.max(1, ...stats.series.map(row => row.count));
  const points = stats.series.map((row, index) => `${20 + 740 * index / 29},${170 - 150 * row.count / peak}`).join(' ');
  const chart = `<svg class="chart" viewBox="0 0 780 183" role="img" aria-label="${t.chart}">
    <defs><linearGradient id="shade" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
    <stop stop-color="#9f6eed" stop-opacity=".43"/><stop offset="1" stop-color="#9f6eed" stop-opacity=".05"/></linearGradient></defs>
    <path class="grid" d="M20 20H760 M20 95H760 M20 170H760"/>
    <polygon class="area" points="20,170 ${points} 760,170"/><polyline class="line" points="${points}"/>
  </svg><div class="scale"><span>${stats.series[0]!.day}</span><span>${stats.series.at(-1)!.day}</span></div>`;
  return page(locale, t.title, `<header><div class="brand"><img src="/product/owl.png" alt="" width="59" height="59"><div><h1>${t.title}</h1><p>ANODOS · Living Spectrum</p></div></div>
    <nav><a href="?lang=${locale === 'en' ? 'ar' : 'en'}">${t.other}</a></nav></header>
    <dl class="overview">${metric(t.total, stats.total)}${metric(t.today, stats.today)}${metric(t.last7, stats.last7)}${metric(t.last30, stats.last30)}</dl>
    <section><h2>${t.chart}</h2>${chart}<details><summary>${t.data}</summary>${table(t.date, stats.series.map(row => ({ label: row.day, count: row.count })))}</details></section>
    <section><h2>${t.versions}</h2>${stats.versions.length ? table(t.release, stats.versions.map(row => ({ label: row.version, count: row.count }))) : `<p>${t.empty}</p>`}</section>
    <footer>${t.update} · <time dir="ltr" datetime="${stats.updatedAt}">${stats.updatedAt.slice(0, 16).replace('T', ' ')} UTC</time></footer>`);
}
