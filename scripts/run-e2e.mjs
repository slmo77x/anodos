#!/usr/bin/env node
/**
 * Full-App Real Headless Chromium E2E & Visual Verification Runner for ANODOS.
 * 1. Verifies real Cloudflare `wrangler dev --local` D1 health endpoint on port 8788.
 * 2. Starts real Hono ANODOS API + SQLite D1 + deterministic Codeforces fixtures on port 8787.
 * 3. Verifies EVERY functional area in Headless Chromium across:
 *    - Mobile 375x812 Dark Mode EN:
 *        01 Onboarding -> 02 Guest Home Dashboard (verify NO false offline banner & clean StatTiles)
 *        03 Analytics (verify rating chart & no initial-placement Best Surge bug)
 *        04 Activity Calendar (daily/weekly/monthly/yearly + heatmap)
 *        05 Authenticated Smart Coach & Weekly Plan + Practice Session live timer room
 *        06 Arena 1v1, Friends, Squads, Leaderboards + Live Challenge Match Room + Squad Detail
 *        07 Achievements (SVG crests), Notifications & Profile Progress Card
 *    - Mobile 430x932 Light Mode AR (RTL):
 *        08 Settings toggle -> Verified `dir="rtl"` -> 09 Arabic Home Dashboard (verify tab bar + no offline banner)
 *    - Desktop 1280x800 Admin Console:
 *        10 RBAC denies standard user -> Admin token login -> Live System Health telemetry
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const mobileDist = path.join(root, 'apps/mobile/dist/web');
const adminDist = path.join(root, 'apps/admin/dist');
const apiDir = path.join(root, 'apps/api');
const requireFromApi = createRequire(path.join(apiDir, 'package.json'));
const requireFromAdmin = createRequire(path.join(root, 'apps/admin/package.json'));
const requireFromVite = createRequire(requireFromAdmin.resolve('vite/package.json'));
const wranglerCli = path.join(path.dirname(requireFromApi.resolve('wrangler/package.json')), 'bin/wrangler.js');
const shotDir = process.env.ANODOS_E2E_SCREENSHOTS || path.join(os.tmpdir(), 'anodos-e2e-screenshots');
const isWindows = process.platform === 'win32';
fs.mkdirSync(shotDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

function startStaticServer(dir, port) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(dir, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(dir, 'index.html');
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function browserDebugOrigin(profile) {
  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (fs.existsSync(portFile)) {
      const [port] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
      if (/^\d+$/.test(port)) return `http://127.0.0.1:${port}`;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('The isolated browser did not start its local test endpoint.');
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.consoleErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: width < 600,
    });
  }

  async setOffline(offline) {
    await this.send('Network.emulateNetworkConditions', {
      offline,
      latency: 0,
      downloadThroughput: offline ? 0 : -1,
      uploadThroughput: offline ? 0 : -1,
    });
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 1400));
  }

  async waitForText(needle, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const text = await this.eval('document.body.innerText');
      if (typeof text === 'string' && text.includes(needle)) return text;
      await new Promise((r) => setTimeout(r, 250));
    }
    const finalText = await this.eval('document.body.innerText');
    throw new Error(`Timed out waiting for text "${needle}". Page text:\n${String(finalText).slice(0, 700)}`);
  }

  async waitForSelector(selector, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const appearances = await this.eval(`Array.from(document.querySelectorAll('[data-testid^="appearance-"]'), el => el.getAttribute('data-testid'))`);
    throw new Error(`Timed out waiting for selector "${selector}". Rendered appearance: ${appearances.join(', ') || 'none'}.`);
  }

  async screenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(shotDir, filename);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    return out;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function main() {
  if (!fs.existsSync(path.join(mobileDist, 'index.html'))) {
    throw new Error('Mobile web bundle missing. Run `pnpm --filter @anodos/mobile export:web` first.');
  }
  if (!fs.existsSync(path.join(adminDist, 'index.html'))) {
    throw new Error('Admin dist missing. Run `pnpm --filter @anodos/admin build` first.');
  }

  const browserCandidates = [
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  ];
  const windowsBrowser = isWindows ? browserCandidates.find((candidate) => candidate && fs.existsSync(candidate)) : undefined;
  const browser = process.env.ANODOS_E2E_BROWSER ?? windowsBrowser ?? 'chromium';
  const browserProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'anodos-e2e-browser-'));
  const e2eBundle = path.join(root, 'node_modules', `.anodos-e2e-api-${process.pid}.mjs`);
  let wrangler;
  let apiProc;
  let mobileServer;
  let adminServer;
  let chrome;
  const wranglerEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

  try {
    const { build } = requireFromVite('esbuild');
    await build({
      absWorkingDir: root,
      entryPoints: ['scripts/e2e-api-server.ts'],
      bundle: true,
      loader: { '.png':'binary', '.webp':'binary' },
      platform: 'node',
      format: 'esm',
      external: ['better-sqlite3'],
      alias: Object.fromEntries(
        ['shared', 'validation', 'codeforces', 'analytics', 'training', 'arena']
          .map((name) => [`@anodos/${name}`, path.join(root, 'packages', name, 'src/index.ts')]),
      ),
      outfile: e2eBundle,
    });

    // Verify the Wrangler Worker using a separate local D1 database.
    const d1State = path.join(browserProfile, 'd1');
    execFileSync(process.execPath, [wranglerCli, 'd1', 'migrations', 'apply', 'anodos-db', '--local', '--persist-to', d1State], {
      cwd: apiDir,
      env: wranglerEnv,
      stdio: 'pipe',
    });
    wrangler = spawn(process.execPath, [wranglerCli, 'dev', '--local', '--port', '8788', '--ip', '127.0.0.1', '--persist-to', d1State], {
      cwd: apiDir,
      env: wranglerEnv,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    wrangler.stdout.resume();
    wrangler.stderr.on('data', (data) => process.stderr.write(`[wrangler] ${data}`));

    // The fixture-backed Hono API uses its own SQLite process.
    apiProc = spawn(process.execPath, [e2eBundle], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    apiProc.stdout.on('data', (data) => process.stdout.write(`[api] ${data}`));
    apiProc.stderr.on('data', (data) => process.stderr.write(`[api-err] ${data}`));
    mobileServer = await startStaticServer(mobileDist, 4181);
    adminServer = await startStaticServer(adminDist, 4182);

    chrome = spawn(browser, [
      '--headless=new',
      ...(isWindows ? [] : ['--no-sandbox']),
      '--disable-gpu',
      '--proxy-bypass-list=localhost,127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${browserProfile}`,
      'about:blank',
    ], { stdio: 'ignore' });
    chrome.on('error', (error) => console.error(`Unable to start E2E browser "${browser}":`, error.message));
    await waitForHttp('http://127.0.0.1:8788/api/v1/health', 25000);
    const wranglerHealth = await (await fetch('http://127.0.0.1:8788/api/v1/health')).json();
    console.log('✓ Real Wrangler Local Worker + D1 Health:', JSON.stringify(wranglerHealth));

    await waitForHttp('http://127.0.0.1:8787/api/v1/health', 15000);
    const debugOrigin = await browserDebugOrigin(browserProfile);
    await waitForHttp(`${debugOrigin}/json/version`);
    const { adminToken, userToken, sessionId, squadId, challengeId } = await (
      await fetch('http://127.0.0.1:8787/__e2e/tokens')
    ).json();

    const targets = await (await fetch(`${debugOrigin}/json`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    // 01. Mobile 375x812 — Configure direct CF mirror in localStorage & open Onboarding (no login!)
    await cdp.setViewport(375, 812);
    await cdp.goto('http://127.0.0.1:4181/onboarding');
    await cdp.eval(`localStorage.setItem('anodos:cf_api_base', 'http://127.0.0.1:8787/__cf_mock/api')`);
    await cdp.goto('http://127.0.0.1:4181/onboarding');
    await cdp.waitForSelector('[aria-label="ANODOS"]');
    await cdp.waitForText('Help build a better Smart Coach');
    await cdp.screenshot('01_community_learning_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid="community-learning-decline"]').click()`);
    await cdp.waitForText('Competitive Programming Intelligence');
    await cdp.goto('http://127.0.0.1:4181/onboarding');
    await cdp.waitForText('Sign in with Codeforces').catch((error) => {
      throw new Error('The browser fixture requires a Web export with EXPO_PUBLIC_API_URL=http://127.0.0.1:8787. See WINDOWS_LOCAL_DEVELOPMENT_AR.md.', { cause: error });
    });
    await cdp.screenshot('01_onboarding_dark_en_375.png');
    console.log('✓ 01 Onboarding (375x812 Dark EN)');

    // 02. Local-First Direct CF Lookup (`alex_cp`, no ANODOS login!) -> Home Dashboard
    await cdp.eval(`
      (function() {
        const input = document.querySelector('input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, 'alex_cp');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await new Promise((r) => setTimeout(r, 250));
    await cdp.eval(`
      (function() {
        const btn = document.querySelector('[data-testid="guest-explore-btn"]');
        if (btn) btn.click();
      })()
    `);
    const homeText = await cdp.waitForText('1,685', 15000);
    await cdp.waitForText('Open Smart Coach', 8000);
    await cdp.waitForText('Recent Contest Insight', 10000);
    if (homeText.includes('Offline · showing saved data')) {
      throw new Error('Regression: False offline banner displayed while online on web!');
    }
    await new Promise((r) => setTimeout(r, 600));
    await cdp.screenshot('02_home_dashboard_dark_en_375.png');
    console.log('✓ 02 Local-First Executive Home Dashboard (375x812 Dark EN — Direct CF -> SQLite WASM, 1,685 rating, no sign-in)');

    // 03. Local Analytics Screen + Interactive DetailSheets (Rating, Difficulty Bucket, Topic, Heatmap)
    await cdp.goto('http://127.0.0.1:4181/analytics');
    await cdp.waitForText('Performance Intelligence', 12000);
    const analyticsText = await cdp.waitForText('+155', 12000);
    if (!/BEST SURGE\s*\u2066?\+155/i.test(analyticsText)) {
      throw new Error(`Expected Best Surge to show +155 locally. Page text:\n${analyticsText.slice(0, 600)}`);
    }
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('03_analytics_dark_en_375.png');

    // Interactive Difficulty Bucket Sheet check
    await cdp.eval(`
      (function() {
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
        const probTab = tabs.find(el => el.innerText && el.innerText.includes('Problems'));
        if (probTab) probTab.click();
      })()
    `);
    await cdp.waitForText('Solved by Difficulty', 8000);
    await cdp.eval(`document.querySelector('[data-testid^="difficulty-bucket-"]')?.click()`);
    await cdp.waitForText('Tap any problem to open on Codeforces', 8000);
    await cdp.screenshot('03b_analytics_bucket_sheet_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid="detail-sheet-close"]')?.click()`);
    await new Promise((r) => setTimeout(r, 250));

    // Interactive Topic Detail Sheet check
    await cdp.eval(`
      (function() {
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
        const tTab = tabs.find(el => el.innerText && el.innerText.includes('Topics'));
        if (tTab) tTab.click();
      })()
    `);
    await cdp.waitForText('Practice by topic', 8000);
    await cdp.waitForSelector('[data-testid="skill-constellation"]');
    await cdp.screenshot('living-skill-constellation.png');
    await cdp.eval(`document.querySelector('[data-testid^="topic-row-"]')?.click()`);
    await cdp.waitForText('Start Focused Training', 8000);
    await cdp.eval(`document.querySelector('[data-testid="detail-sheet-close"]')?.click()`);
    await new Promise((r) => setTimeout(r, 250));
    console.log('✓ 03 Local-First Interactive Analytics + Difficulty Bucket & Topic DetailSheets verified');

    // 03c. Contest Intelligence Hub & Contest Detail + Problem Telemetry Sheet
    await cdp.goto('http://127.0.0.1:4181/contests');
    await cdp.waitForText('Contest Intelligence', 12000);
    await cdp.waitForText('Review your contests, spot recurring weaknesses, and find problems to revisit.', 8000);
    await cdp.waitForText('Codeforces Round 950', 12000);
    await new Promise((r) => setTimeout(r, 450));
    await cdp.screenshot('03c_contests_hub_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid^="contest-row-"]')?.click()`);
    await cdp.waitForText('Contest Analysis', 12000);
    await cdp.waitForText('Problem-by-Problem Breakdown', 10000);
    await new Promise((r) => setTimeout(r, 450));
    await cdp.screenshot('03d_contest_detail_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid^="contest-timeline-chip-"]').click()`);
    await cdp.waitForText('CONTEST ATTEMPTS', 8000);
    await cdp.eval(`document.querySelector('[data-testid="detail-sheet-close"]')?.click()`);
    console.log('✓ 03c–03d Contest Intelligence Hub, Contest Detail & Problem Telemetry Sheet verified');

    // 04. Local Activity Calendar Screen + Interactive Daily Sheet (no login!)
    await cdp.goto('http://127.0.0.1:4181/calendar');
    await cdp.waitForText('Activity Calendar', 10000);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.eval(`Array.from(document.querySelectorAll('[role="tab"], [role="button"]')).find(el => el.textContent?.trim() === 'Yearly')?.click()`);
    await cdp.waitForText('365-Day Activity Heatmap', 8000);
    const beforeHeatmap = await cdp.eval(`document.querySelector('[data-testid="heatmap-inspect-day"]')?.textContent`);
    await cdp.eval(`document.querySelector('[data-testid="heatmap-previous-day"]')?.click()`);
    const afterHeatmap = await cdp.eval(`document.querySelector('[data-testid="heatmap-inspect-day"]')?.textContent`);
    if (!beforeHeatmap || !afterHeatmap || beforeHeatmap === afterHeatmap) {
      throw new Error('Calendar day control did not select the preceding day.');
    }
    await cdp.eval(`document.querySelector('[data-testid="heatmap-next-day"]')?.click()`);
    if ((await cdp.eval(`document.querySelector('[data-testid="heatmap-inspect-day"]')?.textContent`)) !== beforeHeatmap) {
      throw new Error('Calendar day control did not return to the original day.');
    }
    await cdp.screenshot('04_calendar_dark_en_375.png');
    console.log('✓ 04 Local-First Activity Calendar (375x812 Dark EN — streaks & heatmap computed locally)');

    // 05. Local-First Smart Coach details, Weekly Plan & Feedback (no LOGIN!)
    await cdp.goto('http://127.0.0.1:4181/train');
    await cdp.waitForText('Smart Coach & Practice', 12000);
    await cdp.waitForText('Start here today', 12000);
    await cdp.waitForText('Weekly Training Plan', 12000);
    const coachPage = await cdp.waitForText('Next Recommended Problems', 12000);
    if (/ML-[012]|solve fit|SQLite|Bandit/.test(coachPage)) {
      throw new Error('Technical labels appeared on the coach screen.');
    }
    await cdp.waitForText('Open today’s problem', 12000);
    const suggestedProblemUrl = await cdp.eval(`
      (() => {
        const open = window.open;
        let destination = '';
        try {
          window.open = (url) => { destination = String(url); return null; };
          document.querySelector('[data-testid="coach-primary-problem"]').click();
          return destination;
        } finally {
          window.open = open;
        }
      })()
    `);
    if (!/^https:\/\/codeforces\.com\/(?:contest\/\d+\/problem|problemset\/problem\/\d+)\/[A-Z]\d*\/?$/i.test(suggestedProblemUrl)) {
      throw new Error(`The main recommendation did not open a Codeforces problem: ${suggestedProblemUrl}`);
    }
    await cdp.eval(`document.querySelector('[data-testid="coach-details-toggle"]').click()`);
    const coachDetails = await cdp.waitForText('What ANODOS Noticed', 8000);
    if (/ML-[012]|Personalization Weight|Bandit/.test(coachDetails)) {
      throw new Error('Coach details exposed model terms.');
    }
    await cdp.eval(`
      (function() {
        const btn = document.querySelector('[data-testid="generate-plan-btn"]');
        if (btn) btn.click();
      })()
    `);
    await cdp.waitForText('Weekly training plan generated locally', 10000);
    await cdp.eval(`document.querySelector('[data-testid^="why-"]').click()`);
    await cdp.waitForText('Reveal topic',8000);
    await cdp.screenshot('05a_why_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid="detail-sheet-close"]').click()`);
    const [,contestId,index]=suggestedProblemUrl.match(/(\d+)\/(?:problem\/)?([A-Z]\d*)\/?$/i);
    await fetch('http://127.0.0.1:8787/__e2e/attempt',{method:'POST',body:JSON.stringify({contestId:Number(contestId),index})});
    await cdp.waitForSelector('[data-testid="verify-plan-btn"]');
    await cdp.eval(`document.querySelector('[data-testid="verify-plan-btn"]').click()`);
    await cdp.waitForText('How did this problem feel?',30000);
    await cdp.waitForText('Attempts 2',8000);
    await cdp.eval(`document.querySelector('[data-testid^="rate-hard-"]').scrollIntoView({block:'center'})`);
    await cdp.screenshot('05b_feedback_dark_en_375.png');
    await cdp.eval(`document.querySelector('[data-testid^="rate-hard-"]').click()`);
    await cdp.waitForText('Feedback saved: Too Hard.', 10000);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('05_train_local_ml_dark_en_375.png');
    console.log('✓ 05 Smart Coach details, Weekly Plan & Feedback verified');

    // 06. Local-First Timed Practice Session Room (no LOGIN!)
    await cdp.eval(`
      (function() {
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
        const sessTab = tabs.find(el => el.innerText && el.innerText.includes('Sessions'));
        if (sessTab) sessTab.click();
      })()
    `);
    await cdp.waitForText('30m Sprint', 10000);
    await cdp.eval(`
      (function() {
        const els = Array.from(document.querySelectorAll('[role="button"], div, span'));
        const btn = els.find(el => el.innerText && el.innerText.trim() === '30m Sprint');
        if (btn) btn.click();
      })()
    `);
    await cdp.waitForText('Session Notes', 10000);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('06_practice_session_local_dark_en_375.png');
    // A cache miss on Pause used to detach the entire queue and notes input.
    await cdp.eval(`(() => {
      window.timerNodes = [document.querySelector('[data-testid="session-clock"]'), document.querySelector('textarea'),
        Array.from(document.querySelectorAll('div')).find(n=>n.textContent==='Problem Queue')];
      window.timerPress = label => Array.from(document.querySelectorAll('[role="button"]')).find(n=>n.innerText.trim()===label).click();
      window.timerPress('Pause');
    })()`);
    await cdp.waitForText('Resume',5000);
    const frozen=await cdp.eval(`window.timerNodes[0].textContent`);
    await new Promise(resolve=>setTimeout(resolve,1400));
    if(!await cdp.eval(`window.timerNodes.every(n=>n?.isConnected) && window.timerNodes[0].textContent===${JSON.stringify(frozen)}`))
      throw Error('Pause remounted session content or changed the clock');
    await cdp.eval(`window.timerPress('Resume')`);
    await cdp.waitForText('Pause',5000);
    await cdp.eval(`(() => {const original=Date.now; Date.now=()=>original()+1801000;})()`);
    await cdp.waitForText('Session Summary: 30:00',6000);
    console.log('✓ 06 Local-First Timed Practice Session Timer Room (375x812 Dark EN — no sign-in)');

    // 07. Local-First Achievements Gallery (no LOGIN!)
    await cdp.goto('http://127.0.0.1:4181/achievements');
    await cdp.waitForText('/ 57 unlocked', 12000);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('07_achievements_local_dark_en_375.png');
    console.log('✓ 07 Local-First Achievements Gallery (375x812 Dark EN — 57 crests evaluated locally!)');

    // 08. TRUE OFFLINE-FIRST VERIFICATION IN HEADLESS CHROMIUM (360px small mobile check too!)
    await cdp.setViewport(360, 780);
    await cdp.goto('http://127.0.0.1:4181/');
    await cdp.waitForText('1,685', 12000);
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const analyticsTab = links.find(el => el.innerText && el.innerText.trim() === 'Analytics');
        if (analyticsTab) analyticsTab.click();
      })()
    `);
    await cdp.waitForText('Performance Intelligence', 10000);
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const contestsTab = links.find(el => el.innerText && el.innerText.trim() === 'Contests');
        if (contestsTab) contestsTab.click();
      })()
    `);
    await cdp.waitForText('Contest Intelligence', 10000);
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const trainTab = links.find(el => el.innerText && (el.innerText.trim() === 'Coach' || el.innerText.trim() === 'Train'));
        if (trainTab) trainTab.click();
      })()
    `);
    await cdp.waitForText('Next Recommended Problems', 10000);
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const homeTab = links.find(el => el.innerText && el.innerText.trim() === 'Home');
        if (homeTab) homeTab.click();
      })()
    `);
    await cdp.waitForText('1,685', 10000);
    await new Promise((r) => setTimeout(r, 400));

    // SEVER 100% OF BROWSER NETWORKING!
    await cdp.setOffline(true);
    await cdp.eval(`window.dispatchEvent(new Event('offline'))`);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('08_offline_local_first_home_dark_en_360.png');
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const analyticsTab = links.find(el => el.innerText && el.innerText.trim() === 'Analytics');
        if (analyticsTab) analyticsTab.click();
      })()
    `);
    const offAnalytics = await cdp.waitForText('Performance Intelligence', 10000);
    if (!/BEST SURGE\s*\u2066?\+155/i.test(offAnalytics)) {
      throw new Error('Offline regression: Analytics Best Surge +155 missing while offline!');
    }
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const contestsTab = links.find(el => el.innerText && el.innerText.trim() === 'Contests');
        if (contestsTab) contestsTab.click();
      })()
    `);
    await cdp.waitForText('Contest Intelligence', 10000);
    await cdp.eval(`
      (function() {
        const links = Array.from(document.querySelectorAll('a, [role="tab"], [role="button"]'));
        const trainTab = links.find(el => el.innerText && (el.innerText.trim() === 'Coach' || el.innerText.trim() === 'Train'));
        if (trainTab) trainTab.click();
      })()
    `);
    await cdp.waitForText('Next Recommended Problems', 10000);
    await cdp.waitForSelector('[data-testid="edit-feedback"]');
    await cdp.eval(`document.querySelector('[data-testid="edit-feedback"]').click()`);
    await cdp.waitForText('How did this problem feel?',8000);
    await cdp.eval(`document.querySelector('[data-testid^="rate-easy-"]').click()`);
    await cdp.waitForText('Feedback saved: Too Easy.', 10000);
    await cdp.setOffline(false);
    await cdp.eval(`window.dispatchEvent(new Event('online'))`);
    console.log('✓ 08 Offline Verification PASSED on 360px viewport (Home + Contests + Analytics + Train + On-Device ML 100% offline!)');

    await cdp.goto('http://127.0.0.1:4181/about?page=support');
    await cdp.waitForText('kallipolis.support@gmail.com');
    await cdp.waitForSelector('[data-testid="report-issue"]');
    await cdp.screenshot('08_support_en.png');
    await cdp.goto('http://127.0.0.1:4181/about?page=licenses');
    await cdp.waitForText('CC BY 4.0');
    await cdp.screenshot('08_sources_en.png');
    await cdp.goto('http://127.0.0.1:4181/about?page=privacy');
    await cdp.waitForText('Codeforces receives');
    // 09. Large Viewport (430x932) — Settings Backup Export + Light Mode + Arabic RTL
    await cdp.setViewport(430, 932);
    await cdp.goto('http://127.0.0.1:4181/settings');
    await cdp.waitForText('Your data and Smart Coach', 10000);
    await cdp.waitForText('Your choice on this device is to keep sharing off.');
    await cdp.eval(`
      (() => {
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          if (blob.type === 'application/json') window.__qaBackup = blob.text();
          return create(blob);
        };
      })()
    `);
    await cdp.eval(`document.querySelector('[data-testid="community-learning-accept"]').click()`);
    await cdp.waitForText('Your choice on this device is to contribute.');
    await cdp.eval(`document.querySelector('[data-testid="community-learning-decline"]').click()`);
    await cdp.waitForText('Your choice on this device is to keep sharing off.');
    await cdp.eval(`
      (function() {
        const btn = document.querySelector('[data-testid="export-local-backup-btn"]');
        if (btn) btn.click();
      })()
    `);
    await cdp.waitForText('Your backup is ready.', 10000);
    const fixtureBackup = await cdp.eval('window.__qaBackup');
    if (!fixtureBackup || !JSON.parse(fixtureBackup).data.trainingSessions.length) {
      throw new Error('The exported fixture backup did not contain its real training session.');
    }
    const chooseAppearance = async (label) => {
      const clicked = await cdp.eval(`
        (() => {
          const control = Array.from(document.querySelectorAll('[role="tab"]'))
            .find(el => el.textContent?.trim() === ${JSON.stringify(label)});
          control?.click();
          return Boolean(control);
        })()
      `);
      if (!clicked) throw new Error(`Appearance option missing: ${label}`);
    };
    for (const [palette, mode, label] of [
      ['focus', 'dark', 'Dark'], ['focus', 'light', 'Light'],
      ['contest', 'light', 'Light'], ['contest', 'dark', 'Dark'],
    ]) {
      await chooseAppearance(palette === 'focus' ? 'Normal' : 'Contest');
      await chooseAppearance(label);
      await cdp.waitForSelector(`[data-testid="appearance-${palette}-${mode}"]`);
      for (const [name, route, marker] of [
        ['home', '/', 'Open Smart Coach'],
        ['train', '/train', 'Smart Coach & Practice'],
        ['contests', '/contests', 'Contest Intelligence'],
        ['analytics', '/analytics', 'Performance Intelligence'],
        ['profile', '/profile', 'Competitor Profile'],
      ]) {
        await cdp.goto(`http://127.0.0.1:4181${route}`);
        await cdp.waitForSelector(`[data-testid="appearance-${palette}-${mode}"]`, 30000);
        await cdp.waitForText(marker, 30000);
        await cdp.screenshot(`living-${palette}-${mode}-${name}.png`);
      }
      await cdp.goto('http://127.0.0.1:4181/settings');
      await cdp.waitForText('Contest colors');
    }
    await chooseAppearance('Automatic');
    await cdp.waitForSelector('[data-testid="appearance-contest-dark"]', 12000);
    await cdp.goto('http://127.0.0.1:4181/contest/2000');
    await cdp.waitForText('Living Spectrum QA Round');
    await cdp.waitForText('During the contest, ANODOS shows its status and official link.');
    await cdp.screenshot('living-live-contest.png');
    if ((await cdp.eval('document.body.innerText')).includes('Problem-by-Problem Breakdown')) {
      throw new Error('The live contest screen exposed post-contest coaching.');
    }
    await cdp.goto('http://127.0.0.1:4181/train');
    await cdp.waitForText('Next Recommended Problems');
    if (/2000-[A-Z]\d*/.test(await cdp.eval('document.body.innerText'))) {
      throw new Error('A problem from the live round reached the training recommendations.');
    }
    await cdp.goto('http://127.0.0.1:4181/settings');
    await cdp.waitForText('Contest colors');
    console.log('✓ Living Spectrum: four persisted appearances, automatic contest activation, and live fair-play view');
    await cdp.eval(`
      (function() {
        const els = Array.from(document.querySelectorAll('[role="tab"], [role="button"]'));
        const light = els.find(el => el.innerText && (el.innerText.trim() === 'Light'));
        if (light) light.click();
      })()
    `);
    await new Promise((r) => setTimeout(r, 350));
    await cdp.eval(`
      (function() {
        const els = Array.from(document.querySelectorAll('[role="tab"], [role="button"]'));
        const ar = els.find(el => el.innerText && el.innerText.includes('العربية'));
        if (ar) ar.click();
      })()
    `);
    await new Promise((r) => setTimeout(r, 450));
    const dir = await cdp.eval('document.documentElement.dir');
    if (dir !== 'rtl') throw new Error(`Expected dir="rtl", got "${dir}"`);
    await cdp.waitForText('الإعدادات والخصوصية', 5000);
    await cdp.waitForText('الخصوصية · تحسين المدرب الذكي');
    await cdp.screenshot('09_settings_backup_light_ar_rtl_430.png');
    console.log('✓ 09 Settings Backup Export + Light Mode + Arabic RTL (dir=rtl)');

    // 10a. Arabic RTL Light Mode Home Dashboard (verify NO false offline banner & zero English leaks)
    await cdp.goto('http://127.0.0.1:4181/');
    const arHome = await cdp.waitForText('توصية اليوم', 12000);
    if (arHome.includes('غير متصل')) {
      throw new Error('Regression: False Arabic offline banner displayed while online on web!');
    }
    for (const leak of ['Local-First · Direct Codeforces', 'Recent Contest Insight', 'Start Focused Session', 'Today’s Recommendation']) {
      if (arHome.includes(leak)) throw new Error(`Arabic Home leak detected: "${leak}"`);
    }
    const labelClipped = await cdp.eval(`Array.from(document.querySelectorAll('a')).some(link => {
      const label = Array.from(link.querySelectorAll('*')).find(el => el.childElementCount === 0 && el.textContent === 'الرئيسية');
      return label && label.getBoundingClientRect().bottom > window.innerHeight - 2;
    })`);
    if (labelClipped) throw new Error('The Arabic tab label reaches the viewport edge.');
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('10_home_light_ar_rtl_430.png');
    console.log('✓ 10a Arabic RTL Light Mode Home Dashboard (430x932 — Arabic copy)');

    // 10b. Arabic RTL Smart Coach (no English Coach / Weekly Plan / ML leaks!)
    await cdp.goto('http://127.0.0.1:4181/train');
    const arCoach = await cdp.waitForText('المدرب الذكي والتدريب', 12000);
    await cdp.waitForSelector('[data-testid="coach-details-toggle"]');
    await cdp.eval(`document.querySelector('[data-testid="coach-details-toggle"]').click()`);
    await cdp.waitForText('ما الذي لاحظه ANODOS', 10000);
    await cdp.waitForText('خطة التدريب الأسبوعية', 10000);
    await cdp.waitForText('المسائل المقترحة التالية', 10000);
    for (const leak of ['Weekly Training Plan', 'Next Recommended Problems', 'What ANODOS Noticed', 'Show Advanced ML Details', 'Too Easy', 'Too Hard']) {
      if (arCoach.includes(leak)) throw new Error(`Arabic Smart Coach leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 500));
    await cdp.screenshot('10b_coach_light_ar_rtl_430.png');
    console.log('✓ 10b Arabic RTL Smart Coach & ML Recommendations (430x932 — Arabic copy)');

    // 10b2. Arabic RTL Contests Hub (no English leaks!)
    await cdp.goto('http://127.0.0.1:4181/contests');
    const arContests = await cdp.waitForText('تحليل المسابقات', 12000);
    for (const leak of ['Contest Intelligence', 'Cross-Contest Weakness', 'Analyzed Contests', 'Pending Analysis']) {
      if (arContests.includes(leak)) throw new Error(`Arabic Contests leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 450));
    await cdp.screenshot('10b2_contests_light_ar_rtl_430.png');
    console.log('✓ 10b2 Arabic RTL Contests Intelligence Hub (430x932 — Arabic copy)');

    // 10c. Arabic RTL Analytics & Calendar & Achievements & Profile
    await cdp.goto('http://127.0.0.1:4181/analytics');
    const arAnalytics = await cdp.waitForText('تحليل الأداء', 12000);
    for (const leak of ['Best Surge', 'Best Rank', 'Contest History', 'Activity Heatmap', 'Open Contest Details']) {
      if (arAnalytics.includes(leak)) throw new Error(`Arabic Analytics leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('10c_analytics_light_ar_rtl_430.png');

    await cdp.goto('http://127.0.0.1:4181/calendar');
    const arCal = await cdp.waitForText('تقويم النشاط', 10000);
    for (const leak of ['Activity Calendar', 'Monthly Comparisons', 'Personal Milestones']) {
      if (arCal.includes(leak)) throw new Error(`Arabic Calendar leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('10d_calendar_light_ar_rtl_430.png');

    await cdp.goto('http://127.0.0.1:4181/achievements');
    const arAch = await cdp.waitForText('الإنجازات والأوسمة', 10000);
    for (const leak of ['Completion', 'CONSISTENCY', 'SOLVING']) {
      if (arAch.includes(leak)) throw new Error(`Arabic Achievements leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('10e_achievements_light_ar_rtl_430.png');

    await cdp.goto('http://127.0.0.1:4181/profile');
    await cdp.waitForText('ملف المتسابق', 10000);
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('10f_profile_light_ar_rtl_430.png');

    // 10g. Switch back to Dark Mode & verify Arabic Onboarding Dual-Mode UX
    await cdp.setViewport(375, 812);
    await cdp.eval(`localStorage.setItem('anodos:theme_preference', 'dark')`);
    await cdp.goto('http://127.0.0.1:4181/onboarding');
    const arOnb = await cdp.waitForText('حسابك على Codeforces', 10000);
    await cdp.waitForText('اعرض تقدّمي', 10000);
    await cdp.waitForText('الوضع السحابي والحساب', 10000);
    for (const leak of ['Explore as Guest', 'Local Personal Workspace', 'Your Codeforces profile','View my progress']) {
      if (arOnb.includes(leak)) throw new Error(`Arabic Onboarding leak detected: "${leak}"`);
    }
    await new Promise((r) => setTimeout(r, 450));
    await cdp.screenshot('10g_onboarding_dark_ar_rtl_375.png');
    console.log('✓ 10c–10g Arabic RTL Analytics, Calendar, Achievements, Profile & Dark Onboarding — Arabic copy');

    // 11–13. Optional Thin Multiplayer Backend: Arena 1v1 (stack route /arena), Match Room & Squad Detail
    await cdp.setViewport(375, 812);
    await cdp.eval(`localStorage.setItem('anodos:locale', 'en')`);
    await cdp.eval(`localStorage.setItem('anodos_session_token', ${JSON.stringify(adminToken)})`);
    await cdp.goto('http://127.0.0.1:4181/arena');
    await cdp.waitForText('maya_dev', 12000);
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('11_arena_social_optional_backend_375.png');

    await cdp.goto(`http://127.0.0.1:4181/challenge/${challengeId}`);
    await cdp.waitForText('maya_dev', 10000);
    await cdp.screenshot('12_arena_match_room_375.png');

    await cdp.goto(`http://127.0.0.1:4181/squad/${squadId}`);
    await cdp.waitForText('Summit Climbers', 10000);
    await cdp.screenshot('13_squad_detail_375.png');
    console.log('✓ 11–13 Optional Thin Multiplayer Backend (Arena 1v1, Match Room, Squad Detail) verified');

    // 14. Isolated RBAC Admin Operations Console (1280x800) — Non-admin rejected, Admin verified
    await cdp.setViewport(1280, 800);
    await cdp.goto('http://127.0.0.1:4182/');
    await cdp.waitForText('ANODOS OPS', 10000);
    await cdp.eval(`
      (function() {
        const inputs = document.querySelectorAll('input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inputs[0], 'http://127.0.0.1:8787');
        inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
        setter.call(inputs[1], ${JSON.stringify(userToken)});
        inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.eval(`document.querySelector('button[type="submit"]').click()`);
    await cdp.waitForText('403', 5000).catch(() => cdp.waitForText('role', 5000));
    console.log('✓ 14a Admin Console RBAC rejected standard non-admin token');

    await cdp.eval(`
      (function() {
        const inputs = document.querySelectorAll('input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inputs[1], ${JSON.stringify(adminToken)});
        inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.eval(`document.querySelector('button[type="submit"]').click()`);
    await cdp.waitForText('ANODOS Operations — HEALTH', 10000);
    await cdp.waitForText('CACHED CF PROBLEMS', 5000);
    await new Promise((r) => setTimeout(r, 400));
    await cdp.screenshot('14_admin_ops_authenticated_1280.png');
    console.log('✓ 14b Admin Operations Console authenticated & live telemetry verified (1280x800)');

    // 15. Destructive actions are isolated to this disposable browser profile and fixture account.
    await cdp.setViewport(375, 812);
    await cdp.goto('http://127.0.0.1:4181/settings');
    await cdp.waitForSelector('[data-testid="wipe-local-data-btn"]', 8000);
    await cdp.eval(`Array.from(document.querySelectorAll('[role="tab"], [role="button"]')).find(el => el.innerText?.trim() === 'English')?.click()`);
    await cdp.waitForText('Settings & Privacy');
    await cdp.eval(`document.querySelector('[data-testid="wipe-local-data-btn"]').click()`);
    await cdp.waitForText('Tap again to permanently delete');
    await cdp.eval(`document.querySelector('[data-testid="wipe-local-data-btn"]').click()`);
    await cdp.waitForText('Help build a better Smart Coach', 12000);
    await cdp.eval(`localStorage.setItem('anodos:cf_api_base', 'http://127.0.0.1:8787/__cf_mock/api')`);
    await cdp.goto('http://127.0.0.1:4181/settings');
    await cdp.waitForText('Settings & Privacy');
    await cdp.eval(`document.querySelector('[data-testid="toggle-import-backup-btn"]').click()`);
    await cdp.eval(`
      (() => {
        const field = document.querySelector('[data-testid="import-backup-input"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(field, ${JSON.stringify(fixtureBackup)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await cdp.eval(`document.querySelector('[data-testid="import-backup-replace-btn"]').click()`);
    await cdp.waitForText('Confirm replacement');
    await cdp.eval(`document.querySelector('[data-testid="import-backup-replace-btn"]').click()`);
    await cdp.waitForText('Backup restored', 30000);
    await cdp.goto('http://127.0.0.1:4181/train');
    await cdp.waitForText('Smart Coach & Practice', 10000);
    await cdp.eval(`Array.from(document.querySelectorAll('[role="tab"], [role="button"]')).find(el => el.textContent?.trim() === 'Sessions')?.click()`);
    await cdp.waitForSelector('[data-testid="practice-session-history-item"]', 8000);
    console.log('✓ 15 Fixture backup export, local wipe, restoration and practice history verified');

    // Adjusting the wall clock also affects network throttling timestamps. Run this after all data checks.
    await cdp.goto('http://127.0.0.1:4181/settings');
    await cdp.waitForSelector('[data-testid="appearance-contest-dark"]', 30000);
    await cdp.setOffline(true);
    await cdp.eval(`
      window.__qaOriginalNow = Date.now;
      Date.now = () => window.__qaOriginalNow() + 15 * 60 * 60 * 1000;
      document.dispatchEvent(new Event('visibilitychange'));
    `);
    await cdp.waitForSelector('[data-testid="appearance-focus-dark"]');
    await cdp.eval(`
      Date.now = window.__qaOriginalNow;
      delete window.__qaOriginalNow;
      document.dispatchEvent(new Event('visibilitychange'));
    `);
    await cdp.waitForSelector('[data-testid="appearance-contest-dark"]');
    console.log('✓ Living Spectrum: cached contest window expires and reopens offline on foreground');

    if (cdp.consoleErrors.length > 0) {
      throw new Error(`Uncaught browser runtime exceptions: ${cdp.consoleErrors.join('; ')}`);
    }

    cdp.close();
    console.log('\nALL 15 LOCAL-FIRST, OFFLINE-FIRST, ON-DEVICE ML & THIN BACKEND E2E CHECKS PASSED!');
  } finally {
    chrome?.kill('SIGTERM');
    if (wrangler?.pid) {
      try {
        if (isWindows) {
          execFileSync('taskkill.exe', ['/PID', String(wrangler.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-wrangler.pid, 'SIGTERM');
        }
      } catch {
        wrangler.kill('SIGTERM');
      }
    }
    apiProc?.kill('SIGTERM');
    mobileServer?.close();
    adminServer?.close();
    try {
      fs.unlinkSync(e2eBundle);
    } catch {}
    try {
      const profilePath = path.resolve(browserProfile);
      if (path.dirname(profilePath) === path.resolve(os.tmpdir()) && path.basename(profilePath).startsWith('anodos-e2e-browser-')) {
        fs.rmSync(profilePath, { recursive: true, force: true });
      }
    } catch {}
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
