/**
 * "Resumes at once": betaR's real Resume maker (maker.js + ai-ask.js) in Chrome, given tasks by a
 * stand-in romva.space (/api/maker/*) and answering them on the stand-in Gemini page
 * (fake-chatgpt.mjs, gemini.google.com mapped to it). Checks that as many tasks run side by side as
 * the server's `parallel` says, never more, each in its own window, and that every one is handed in.
 *
 *   node test/maker-parallel.mjs          parallel 1, then 2, then 3
 *   HEADFUL=1 node test/maker-parallel.mjs
 *   EXTENSION=../altv node test/maker-parallel.mjs   (Romva Apply's maker is the same)
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeChatGpt } from './fake-chatgpt.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = process.env.EXTENSION ? path.resolve(process.env.EXTENSION) : path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

/** romva.space's make engine, as far as the browser sees it: tasks handed out up to `parallel` at once. */
function startFakeMaker() {
  const run = { parallel: 1, queue: [], given: new Map(), answered: [], most: 0, asks: [] };
  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      if (url.pathname === '/api/maker/next') {
        const busy = url.searchParams.has('busy') ? url.searchParams.get('busy').split(',').filter(Boolean) : null;
        run.asks.push(busy);
        const held = [...run.given.values()];
        const lost = busy ? held.find((task) => !busy.includes(task.id)) : held[0];
        if (lost) return json(res, 200, { task: lost, parallel: run.parallel });
        if (held.length >= run.parallel || !run.queue.length) return json(res, 200, { task: null, parallel: run.parallel });
        const task = run.queue.shift();
        run.given.set(task.id, task);
        run.most = Math.max(run.most, run.given.size);
        return json(res, 200, { task, parallel: run.parallel });
      }
      const answered = url.pathname.match(/^\/api\/maker\/tasks\/([^/]+)\/(answer|failed)$/);
      if (answered) {
        const task = run.given.get(answered[1]);
        run.given.delete(answered[1]);
        if (task) run.answered.push({ id: task.id, how: answered[2], at: Date.now(), body: JSON.parse(body || '{}') });
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/auth/me') return json(res, 200, { id: 'u1', role: 'user', token: { profile: { id: 'p1', name: 'Test' } } });
      return json(res, 200, {});
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ run, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

const fake = await startFakeMaker();
const gemini = await startFakeChatGpt('fenced');
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-parallel-')),
  args: ['--no-first-run', '--no-default-browser-check', `--host-resolver-rules=MAP gemini.google.com 127.0.0.1:${gemini.port}`, '--ignore-certificate-errors'],
});

try {
  const id = await browser.installExtension(extension);
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`), { timeout: 20_000 });
  const worker = await swTarget.worker();
  await worker.evaluate((apiUrl) => chrome.storage.local.set({ settings: { token: 'rmv_test', apiUrl } }), fake.url);
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${id}/popup.html`);
  // Left over (a restart, a lost answer, an old sign-in tab): AI tabs with no chat running. The user,
  // 2026-12-02: "only 3 ChatGPT tabs working every time" — closed when the next chat starts.
  const leftovers = [];
  for (let i = 0; i < 4; i += 1) {
    const tab = await browser.newPage();
    await tab.goto(`https://gemini.google.com/app?left=${i}`).catch(() => undefined);
    leftovers.push(tab);
  }
  await page.bringToFront();

  let number = 0;
  for (const parallel of [1, 2, 3]) {
    fake.run.parallel = parallel;
    fake.run.most = 0;
    fake.run.answered = [];
    const count = parallel + 2;
    for (let i = 0; i < count; i += 1) {
      number += 1;
      fake.run.queue.push({
        id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
        bidId: `b${number}`,
        step: 'resume',
        site: 'gemini',
        message: `Write the Resume for application ${number}.\nLine two of the prompt.\nReply with JSON only.`,
        options: { webSearch: false, temporary: true, choice: {} },
        attempt: 1,
        label: 'Resume',
        company: `Company ${number}`,
        role: 'Engineer',
        number,
      });
    }
    const started = Date.now();
    // "Run" (the website's or the dashboard's): asks at once, without waiting for the 30-second alarm.
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'maker-run' }));
    if (parallel === 1) {
      for (let i = 0; i < 40 && leftovers.some((tab) => !tab.isClosed()); i += 1) await sleep(250);
      const open = (await browser.pages()).filter((p) => /left=/.test(p.url())).length;
      check(open === 0, `the ${leftovers.length} AI tabs with no chat running were closed when a chat started (${open} left)`);
    }
    let windows = 0;
    while (fake.run.answered.length < count && Date.now() - started < 180_000) {
      await sleep(500);
      windows = Math.max(windows, (await browser.pages()).filter((p) => p.url().includes('gemini.google.com')).length);
      // Done ones hand back at once; the next comes with the next ask (after each answer).
    }
    const took = Math.round((Date.now() - started) / 1000);
    check(fake.run.answered.length === count, `parallel ${parallel}: ${fake.run.answered.length} of ${count} handed in (${took} s)`);
    check(fake.run.answered.every((a) => a.how === 'answer' && /answers|applicationId/.test(a.body.answer || '')), `parallel ${parallel}: every one answered, none failed (${fake.run.answered.map((a) => a.how).join(', ')})`);
    check(fake.run.most === parallel, `parallel ${parallel}: at most ${fake.run.most} ran at once`);
    check(windows <= parallel && windows >= Math.min(parallel, 2), `parallel ${parallel}: ${windows} AI tab(s) open at once`);
    // The answer reaches romva.space before betaR closes the tab and notes it: a moment for that.
    let state = {};
    for (let i = 0; i < 20; i += 1) {
      state = await worker.evaluate(async () => (await chrome.storage.session.get('maker')).maker);
      if (!Object.keys(state.tasks ?? {}).length) break;
      await sleep(250);
    }
    check(Object.keys(state.tasks ?? {}).length === 0 && !state.taskId, `parallel ${parallel}: nothing left running in betaR's state`);
    check(Object.keys(state.windows ?? {}).length <= parallel, `parallel ${parallel}: ${Object.keys(state.windows ?? {}).length} window(s) used`);
  }
  const lists = fake.run.asks.filter(Boolean);
  check(lists.length === fake.run.asks.length, 'every ask carried the busy list');
  // The Resume log's numbers: every handed-in one counted once, though several ended together.
  const { makerCounts } = await worker.evaluate(() => chrome.storage.local.get('makerCounts'));
  check(makerCounts?.ok === number && makerCounts?.failed === 0, `Resume log numbers: ${makerCounts?.ok} done, ${makerCounts?.failed} failed (of ${number})`);
  if (process.env.SHOT) {
    const dash = await browser.newPage();
    await dash.setViewport({ width: 1400, height: 950 });
    await dash.goto(`chrome-extension://${id}/dashboard.html`);
    await sleep(1500);
    await dash.screenshot({ path: process.env.SHOT });
  }
} finally {
  await browser.close();
  fake.close();
  gemini.close();
}
console.log(failed ? '\nMAKER PARALLEL FAILED' : '\nMAKER PARALLEL PASSED');
process.exit(failed ? 1 : 0);
