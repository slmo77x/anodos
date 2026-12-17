import { Hono, type MiddlewareHandler } from 'hono';
import mark from '../../../mobile/assets/living-spectrum/focus.png';
import home from '../../../../docs/release-media/home.webp';
import coach from '../../../../docs/release-media/coach.webp';
import achievements from '../../../../docs/release-media/achievements.webp';
import contests from '../../../../docs/release-media/contests.webp';
import type { Env } from '../env.js';
import { founderDashboard, founderSignIn } from '../lib/founder-dashboard.js';
import { readDownloadStats, recordDownload } from '../lib/download-stats.js';
import { apkUrl, releaseVersion, verifiedReleaseBytes } from '../lib/release.js';
import { downloadPage, privacyPage } from '../lib/release-site.js';

type Bindings = { Bindings: Env };
const uncached = { 'Cache-Control': 'no-store' };
const imageCache = { 'Cache-Control': 'public, max-age=86400' };
const locale = (lang: string | undefined) => lang === 'ar' ? 'ar' : 'en';

const secure: MiddlewareHandler<Bindings> = async (c, next) => {
  c.header('Cache-Control', uncached['Cache-Control']);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  if ((c.env?.APP_ENV === 'production' || c.env?.APP_ENV === 'staging') && !c.req.url.startsWith('https://')) {
    return c.body(null, 400);
  }
  await next();
};

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

const founderAuth: MiddlewareHandler<Bindings> = async (c, next) => {
  c.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const secret = c.env.FOUNDER_ANALYTICS_KEY ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return c.body(null, 404);
  const binding = c.env.FOUNDER_RATE_LIMIT;
  if (!binding && (c.env.APP_ENV === 'production' || c.env.APP_ENV === 'staging')) return c.body(null, 503);
  // This edge rate limit applies only to founder authentication.
  const address = c.req.header('cf-connecting-ip') ?? 'unknown';
  if (binding && !(await binding.limit({ key: 'founder:' + address })).success) {
    c.header('Retry-After', '60');
    return c.body(null, 429);
  }

  const authorization = c.req.header('authorization') ?? '';
  if (authorization.length < 128 && authorization.startsWith('Basic ')) {
    let credential = '';
    try { credential = atob(authorization.slice(6)); } catch { /* Malformed input. */ }
    const [actual, expected] = await Promise.all([digest(credential), digest('founder:' + secret)]);
    const difference = actual.reduce((result, byte, index) => result | (byte ^ expected[index]!), 0);
    if (difference === 0) return next();
  }
  if (c.req.path !== '/founder' || c.req.query('sign-in') === '1') {
    c.header('WWW-Authenticate', 'Basic realm="ANODOS Founder Analytics", charset="UTF-8"');
  }
  if (c.req.path === '/founder') return c.html(founderSignIn(), 401);
  return c.body(null, 401);
};

export function createReleaseRoutes() {
  const routes = new Hono<Bindings>();
  routes.onError((_error, c) => c.body(null, 503));
  routes.get('/', secure, c => c.html(downloadPage(locale(c.req.query('lang')), verifiedReleaseBytes(c.env?.DOWNLOAD_RELEASE_BYTES))));
  routes.get('/privacy', secure, c => c.html(privacyPage(locale(c.req.query('lang')))));
  routes.get('/privacy/installations', secure, c => c.redirect('/privacy?lang=' + locale(c.req.query('lang')), 302));
  routes.get('/product/owl.png', secure, c => c.body(mark, 200, { ...imageCache, 'Content-Type': 'image/png' }));
  const images = { 'home.webp': home, 'coach.webp': coach, 'achievements.webp': achievements, 'contests.webp': contests };
  for (const [file, data] of Object.entries(images)) {
    routes.get('/product/' + file, secure, c => c.body(data, 200, { ...imageCache, 'Content-Type': 'image/webp' }));
  }

  const download: MiddlewareHandler<Bindings> = async c => {
    if (!verifiedReleaseBytes(c.env?.DOWNLOAD_RELEASE_BYTES)) return c.body(null, 503);
    if (c.req.method === 'GET') {
      try {
        await recordDownload(c.env.DB, releaseVersion, new Date());
      } catch { /* D1 outages must leave the approved APK reachable. */ }
    }
    return c.redirect(apkUrl, 302);
  };
  routes.on(['GET', 'HEAD'], '/download', secure, download);
  routes.all('/download', secure, c => c.body(null, 405, { Allow: 'GET, HEAD' }));

  routes.all('/api/v1/installations/*', secure, c => c.body(null, 410));
  routes.get('/api/v1/admin/installations/*', secure, c => c.body(null, 410));
  routes.get('/founder/export.csv', secure, c => c.body(null, 410));
  routes.get('/founder', secure, founderAuth, async c => c.html(founderDashboard(
    await readDownloadStats(c.env.DB), locale(c.req.query('lang')),
  )));
  routes.get('/api/v1/admin/downloads/stats', secure, founderAuth, async c => c.json(await readDownloadStats(c.env.DB)));
  return routes;
}
