/**
 * betaR on a REAL Greenhouse form (job-boards.greenhouse.io), opened with Apply (you submit): what is filled
 * from the Profile, what goes to ChatGPT (required AND optional questions, never puzzles such as
 * "a string whose sha256 hash starts with…", and without "without using AI" in the wording), and
 * the cover letter in "Anything else?" when the form has no cover letter field.
 *
 * Nothing is sent to the company: Greenhouse's submit and file-upload calls are blocked, chatgpt.com is
 * unreachable (the questions are read from the ChatGPT queue), and Submit is never pressed.
 * Needs the internet.
 *
 *   node test/greenhouse.mjs [https://job-boards.greenhouse.io/<company>/jobs/<id>]
 *   RESUME_EDU='{"institution":"…","start_date":"April 2012","end_date":"April 2016"}' adds an education entry
 */
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFake } from './fake-romva.mjs';
import { startFakeChatGpt } from './fake-chatgpt.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || tmpdir();
const JOB = process.argv[2] || 'https://job-boards.greenhouse.io/stripe/jobs/8172510';
/** A company's own page (JFrog's join.jfrog.com) is found by its host. */
const JOB_HOST = new URL(JOB).hostname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FAIL_GPT = Boolean(process.env.FAIL_GPT);
/** FAKE_CHATGPT=plain|fenced: a stand-in chatgpt.com page; betaR's real chatgpt.js asks it and reads its reply. */
const FAKE_CHATGPT = process.env.FAKE_CHATGPT || '';
const fakeGpt = FAKE_CHATGPT ? await startFakeChatGpt(FAKE_CHATGPT) : null;

const fake = await startFake();
const BID = 'aaaaaaaa-1111-4aaa-8aaa-aaaaaaaaaaaa';
const RESUME_EDU = process.env.RESUME_EDU ? JSON.parse(process.env.RESUME_EDU) : null;
const resumeText = RESUME_EDU
  ? JSON.stringify({ roleTitles: ['Senior Software Engineer', 'Software Engineer'], companies: ['Airbnb', 'PayPal'], bullets: [['Led the payments platform.'], ['Built the risk service.']], summary: 'Engineer.', skills: ['Go', 'TypeScript'], education: RESUME_EDU })
  : undefined;
// The Profile's own education (Edit Profile → Education), as romva.space's GET /api/profiles/:id has it.
// PROFILE_EDU='[]' tries the built-in default (UC Berkeley, Bachelor's), or another Profile's education.
fake.profile.education = process.env.PROFILE_EDU
  ? JSON.parse(process.env.PROFILE_EDU)
  : [{ id: 'e1', university: 'University of Michigan', degree: 'Bachelor of Science', major: 'Computer Science', location: 'Ann Arbor, MI', startDate: '2012-04-01', endDate: '2016-04-01' }];
fake.bids.set(BID, { id: BID, number: 114, company: 'Greenhouse Test Co', role: 'Software Engineer', url: JOB, status: 'Draft', createdAt: new Date().toISOString(), resumeText });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-greenhouse-')),
  args: [
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1320,1000',
    fakeGpt ? `--host-resolver-rules=MAP chatgpt.com 127.0.0.1:${fakeGpt.port}, MAP *.chatgpt.com 127.0.0.1:${fakeGpt.port}, MAP gemini.google.com 127.0.0.1:${fakeGpt.port}` : '--host-resolver-rules=MAP chatgpt.com 127.0.0.1:9, MAP *.chatgpt.com 127.0.0.1:9',
    ...(fakeGpt ? ['--ignore-certificate-errors'] : []),
  ],
});

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

/** Greenhouse's calls that would send something to the company (submitting, uploading files) are blocked. */
const blocked = [];
async function guard(page) {
  // PAUSE_AT: the debugger is on from the start, so a page stuck in a loop can still be paused.
  if (process.env.PAUSE_AT && !page.__debug) {
    page.__debug = await page.createCDPSession();
    await page.__debug.send('Debugger.enable');
    page.__debug.on('Debugger.paused', (event) => {
      console.log('PAUSED in:\n' + event.callFrames.slice(0, 15).map((frame) => `  ${frame.functionName || '(anon)'} ${frame.url.split('/').pop()}:${frame.location.lineNumber + 1}`).join('\n'));
      page.__debug.send('Debugger.resume').catch(() => undefined);
    });
  }
  // A page's alert / confirm stops it (nothing else runs there): logged and closed.
  page.on('dialog', async (dialog) => {
    console.log(`    [page] ${dialog.type()} dialog: ${dialog.message().slice(0, 160)}`);
    await dialog.dismiss().catch(() => undefined);
  });
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = request.url();
    // Greenhouse: anything sent (POST/PUT) to Greenhouse or to file storage — the application, the uploads.
    // A company's own form (JFrog): anything it sends to its own site too. Only the stand-in servers here get sent to.
    const sends = request.method() !== 'GET' && (/greenhouse\.io|amazonaws|storage\.googleapis/.test(url) || !/^https?:\/\/(127\.0\.0\.1|localhost|www\.google\.com\/recaptcha|www\.recaptcha\.net)[:/]/.test(url));
    if (sends) {
      blocked.push(`${/upload|presign|s3|amazonaws/i.test(url) ? 'FileUpload ' : ''}${request.method()} ${url.slice(0, 80)}`);
      if (process.env.WATCH) console.log(`    [blocked ${new Date().toISOString().slice(14, 19)}] ${request.method()} ${url.slice(0, 90)}`);
      return request.abort();
    }
    return request.continue();
  });
}
browser.on('targetcreated', async (target) => {
  if (target.type() !== 'page') return;
  const page = await target.page().catch(() => null);
  if (page) await guard(page).catch(() => undefined);
});

try {
  const id = await browser.installExtension(extension);
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`), { timeout: 20_000 });
  const worker = await sw.worker();
  // QA_AI=gemini: Settings → "AI for form questions": Gemini (the stand-in Gemini page answers).
  await worker.evaluate((apiUrl, qaAi) => chrome.storage.local.set({ settings: { token: 'rmv_test', apiUrl, qaAi } }), fake.url, process.env.QA_AI || 'chatgpt');
  // A stand-in ChatGPT (FAIL_GPT=1: the real path, chatgpt.com unreachable → the ask fails): betaR's
  // ChatGPT window gets nothing injected, and the test answers in its place (below).
  if (!FAIL_GPT && !FAKE_CHATGPT) {
    await worker.evaluate(() => {
      const real = chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript = async (details) => {
        const tab = await chrome.tabs.get(details.target.tabId).catch(() => null);
        if (/chatgpt\.com/.test(tab?.url || tab?.pendingUrl || '')) return [{ result: true }];
        return real(details);
      };
    });
  }
  const dashboard = await browser.newPage();
  await dashboard.goto(`chrome-extension://${id}/dashboard.html`);
  await sleep(1500);

  const opened = await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), BID);
  check(opened?.ok === true, `Apply opened the Greenhouse job (${JSON.stringify(opened)})`);
  let job = null;
  for (let i = 0; i < 30 && !job; i++) {
    job = (await browser.pages()).find((p) => p.url().includes('greenhouse.io') || p.url().includes(JOB_HOST));
    if (!job) await sleep(500);
  }
  await job.setViewport({ width: 1280, height: 1000 });
  // UNFOCUSED=1: another window in front, as when 2-3 applications run side by side: the job page has no
  // focus, so the browser holds its focus / blur events back (react-select's menus stay open).
  if (process.env.UNFOCUSED) {
    // A window of its own (not a tab beside the job's, which would hide the job tab and slow its timers):
    // the job page stays visible, without the focus.
    // Opened the way betaR opens the next application's window (focused), so it takes the focus.
    await worker.evaluate(async (host) => {
      await chrome.windows.create({ url: 'about:blank', focused: true, type: 'normal', width: 700, height: 700 });
      const [tab] = await chrome.tabs.query({ url: ['*://*.greenhouse.io/*', `*://${host}/*`] });
      if (tab) await chrome.windows.update(tab.windowId, { focused: false });
    }, JOB_HOST);
    await sleep(800);
    console.log('    job page:', JSON.stringify(await job.evaluate(() => ({ focus: document.hasFocus(), visibility: document.visibilityState }))));
  }
  job.on('framenavigated', (frame) => { if (frame === job.mainFrame()) console.log('    [page] loaded again:', frame.url().slice(0, 90)); });
  // WATCH='GDPR|currently live': each change of those lists' shown value, second by second.
  if (process.env.WATCH) {
    const started = Date.now();
    const last = new Map();
    const timer = setInterval(async () => {
      const now = await job.evaluate((pattern) => [...document.querySelectorAll('.select__container')]
        .map((box) => [(box.querySelector('label')?.textContent || '').trim().slice(0, 40), (box.querySelector('.select__value-container')?.textContent || '').trim()])
        .filter(([label]) => new RegExp(pattern, 'i').test(label))
        .concat([['betaR status', String(document.querySelector('#betar-application-autofill')?.shadowRoot?.querySelector('#status')?.textContent || '').replace(/\s*·\s*\d+s$/, '').slice(0, 110)]]), process.env.WATCH).catch(() => []);
      for (const [label, shown] of now) {
        if (last.get(label) !== shown) console.log(`    [watch ${((Date.now() - started) / 1000).toFixed(0)}s ${new Date().toISOString().slice(14, 19)}] ${label} = ${shown}`);
        last.set(label, shown);
      }
    }, 1000);
    browser.on('disconnected', () => clearInterval(timer));
    process.on('exit', () => clearInterval(timer));
  }
  // PAUSE_AT=15000: the tab is paused then and its call stack printed (a page stuck in a loop).
  if (process.env.PAUSE_AT) {
    console.log('    debugger attached early:', Boolean(job.__debug));
    await sleep(Number(process.env.PAUSE_AT));
    await job.__debug?.send('Debugger.pause').catch((error) => console.log('pause:', error.message.slice(0, 60)));
    await sleep(3000);
  }
  // PROFILE_CPU=1: where the tab's time goes for 20 s while betaR works (a page that stops answering).
  if (process.env.PROFILE_CPU) {
    const cdp = await job.createCDPSession();
    await cdp.send('Profiler.enable');
    await sleep(Number(process.env.PROFILE_AFTER || 8000));
    await cdp.send('Profiler.start');
    await sleep(20000);
    const { profile } = await cdp.send('Profiler.stop');
    const byId = new Map(profile.nodes.map((node) => [node.id, node]));
    const self = new Map();
    profile.samples.forEach((sample, k) => {
      const frame = byId.get(sample).callFrame;
      const key = `${frame.functionName || '(anon)'} ${frame.url.split('/').pop()}:${frame.lineNumber + 1}`;
      self.set(key, (self.get(key) || 0) + (profile.timeDeltas[k] || 0));
    });
    console.log('CPU (self time, 20 s):\n' + [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([key, us]) => `  ${(us / 1000).toFixed(0)}ms ${key}`).join('\n'));
  }
  // Chrome's warnings on the page (the extensions page shows betaR's own as errors).
  const warnings = [];
  job.on('console', (message) => {
    if (/cannot be parsed|out of range/i.test(message.text())) {
      const where = message.stackTrace?.()?.[0] || message.location?.() || {};
      warnings.push(`${message.text()} @ ${String(where.url || '').split('/').slice(-2).join('/')}:${where.lineNumber ?? ''}`);
    }
  });

  /** The Autofill's summary() or report() in the job tab (the content scripts' world). */
  const inTab = (what) =>
    worker.evaluate(async (name, host) => {
      const [tab] = await chrome.tabs.query({ url: ['*://*.greenhouse.io/*', `*://${host}/*`] });
      if (!tab) return null;
      const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [name], func: (n) => window.JobStrikeApplicationAutofill?.[n]?.() ?? null });
      return result?.result ?? null;
    }, what, JOB_HOST);

  // Wait for the fill and the ChatGPT question.
  let tasks = [];
  let summary = null;
  for (let i = 0; i < 120; i++) {
    summary = await inTab('summary');
    tasks = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}));
    if (summary?.questions && (tasks.length || /required field.* filled|left/i.test(summary.status)) && !summary.filling) break;
    await sleep(1000);
  }
  await sleep(2000);
  if (process.env.UNFOCUSED) {
    const shim = await worker.evaluate(async (host) => {
      const [tab] = await chrome.tabs.query({ url: ['*://*.greenhouse.io/*', `*://${host}/*`] });
      const probe = () => ({ shim: Boolean(window.__betaRFocusShim), focus: document.hasFocus(), openMenus: document.querySelectorAll('.select__menu').length });
      const [main] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: probe });
      const [own] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: probe });
      return { page: main?.result, betaR: own?.result };
    }, JOB_HOST);
    console.log('    focus shim:', JSON.stringify(shim));
  }
  summary = await inTab('summary');
  const report = (await inTab('report')) || [];
  // DEBUG_SCAN=1: what betaR's scan reads on the page now (in the content scripts' world).
  if (process.env.DEBUG_SCAN) {
    const scanned = await worker.evaluate(async (host) => {
      const [tab] = await chrome.tabs.query({ url: ['*://*.greenhouse.io/*', `*://${host}/*`] });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const rows = (window.JobStrikeFormScan?.scan?.({ tag: false }) || []).map((q) => `${q.question} | ${q.element} | ${q.answerStyle} | now=${q.currentValue}`);
          // Greenhouse's "Location (City)": how it looks to betaR.
          const loc = document.getElementById('candidate-location');
          if (loc) {
            const rect = loc.getBoundingClientRect();
            rows.push(`[candidate-location] visible=${window.JobStrikeFormScan?.isVisible?.(loc)} rect=${Math.round(rect.width)}x${Math.round(rect.height)} tag=${loc.getAttribute('data-betar-q') || ''} disabled=${loc.disabled} hiddenAncestor=${Boolean(loc.closest('[hidden], [aria-hidden=true]'))}`);
          }
          return rows;
        },
      });
      return r?.result ?? [];
    }, JOB_HOST);
    console.log(`\nScan now:\n  ${scanned.join('\n  ')}`);
  }
  const asked = tasks.flatMap((task) => task.questions || []);
  console.log('\nStatus:', summary?.status);
  console.log('\nFields:');
  for (const row of report) console.log(`  ${row.required ? '*' : ' '} ${String(row.q).slice(0, 70).padEnd(70)} ${String(row.status || '').padEnd(8)} ${String(row.from || '').padEnd(8)} ${String(Array.isArray(row.v) ? row.v.join(', ') : row.v ?? '').slice(0, 50)}${row.key ? ` [${row.key}]` : ''}${row.why ? ` (${row.why})` : ''}`);
  const portfolio = report.find((row) => /portfolio|protfilio/i.test(row.q));
  if (portfolio) check(['github', 'website'].includes(portfolio.key), `the portfolio box gets the Profile's link, never the password (${portfolio.key || 'empty'})`);
  console.log('\nSent to ChatGPT:');
  for (const q of asked) console.log(`  ${q.required ? '*' : ' '} ${q.question}`);
  console.log('\nBlocked (would have sent to the company):', blocked.length ? blocked.join(', ') : 'nothing');

  // The stand-in ChatGPT answers every question; each answer must land in its box on the page.
  if (!FAIL_GPT && tasks.length) {
    const pending = tasks.find((task) => task.status === 'generating') || tasks[tasks.length - 1];
    // GPT_REPLY=<file>: ChatGPT's real reply (as the user saw it) instead of the stand-in's.
    const realReply = process.env.GPT_REPLY ? readFileSync(process.env.GPT_REPLY, 'utf8') : '';
    console.log('\nQuestions sent (id · element · options):');
    for (const q of pending.questions || []) console.log(`  ${q.id} · ${q.element} · ${String(q.question).slice(0, 50)}${q.options?.length ? ` · [${q.options.slice(0, 6).join(' | ')}]` : ''}`);
    // The stand-in chatgpt.com page's answers (test/fake-chatgpt.mjs answerFor).
    const fakeAnswer = (q) => (q.options?.length ? (q.options.length > 1 ? q.options[1] : q.options[0]) : /yes or no/i.test(q.answerStyle || '') ? 'Yes' : `Fake ChatGPT: ${String(q.question).slice(0, 30)}`);
    const answers = FAKE_CHATGPT ? (pending.questions || []).map((q) => ({ id: q.id, value: fakeAnswer(q) })) : realReply ? JSON.parse(realReply).answers.filter((a) => (pending.questions || []).some((q) => q.id === a.id)) : (pending.questions || []).map((q) => ({
      id: q.id,
      value: q.options?.length ? (q.options.find((o) => /^no$/i.test(o)) ?? q.options[0]) : /yes or no/i.test(q.answerStyle || '') ? 'No' : `Stand-in answer: ${String(q.question).slice(0, 40)}`,
      alternatives: [],
      confidence: 'high',
    }));
    if (!FAKE_CHATGPT) await dashboard.evaluate(
      (requestId, answer) => chrome.runtime.sendMessage({ type: 'chatgpt-answer', requestId, answer }),
      pending.requestId,
      realReply || '```json\n' + JSON.stringify({ applicationId: pending.applicationId, answers }) + '\n```',
    );
    let rows = [];
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      rows = (await inTab('report')) || [];
      if (answers.every((a) => rows.some((row) => row.from === 'chatgpt' && row.status === 'filled' && (pending.questions.find((q) => q.id === a.id)?.question || '').startsWith(String(row.q).replace(/…$/, '').slice(0, 30))))) break;
    }
    const states = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}).map((t) => `#${t.id} ${t.status}${t.error ? `: ${t.error}` : ''}`));
    console.log('\nChatGPT requests:', states.join(' · '));
    const got = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}).map((t) => (t.answers?.answers || []).slice(0, 4).map((a) => `${a.id}=${String(a.value).slice(0, 20)}`).join(', ')));
    console.log('ChatGPT answers (first 4):', got.join(' · '));
    console.log('Panel status:', (await inTab('summary'))?.status);
    if (FAKE_CHATGPT) {
      const gptPage = (await browser.pages()).find((p) => /chatgpt\.com|gemini\.google\.com/.test(p.url()));
      console.log('ChatGPT window:', gptPage ? `${gptPage.url()} — ${(await gptPage.evaluate(() => document.body.innerText.slice(0, 160)).catch((e) => e.message)).replace(/\s+/g, ' ')}` : 'closed');
      if (gptPage) console.log('  AI page:', JSON.stringify(await gptPage.evaluate(() => ({ editor: (document.getElementById('editor')?.innerText || '').length, userMessages: document.querySelectorAll('[data-message-author-role=user]').length, replies: document.querySelectorAll('model-response, [data-message-author-role=assistant]').length, asked: window.__asked || 0 })).catch((e) => e.message)));
    }
    console.log('\nAfter ChatGPT answered:');
    for (const row of rows.filter((r) => r.from === 'chatgpt' || (r.from === 'prepared' && !/^(I confirm|Yes)$|confirm/.test(String(r.v))) || r.from === 'prepared' || !r.status || r.status === 'empty' || r.status === 'needs')) console.log(`  ${row.required ? '*' : ' '} ${String(row.q).slice(0, 70).padEnd(70)} ${String(row.status || '').padEnd(8)} ${String(row.from || '').padEnd(8)} ${String(row.v ?? '').slice(0, 40)}`);
    const filledByGpt = rows.filter((row) => (row.from === 'chatgpt' || row.from === 'prepared') && row.status === 'filled' && (pending.questions || []).some((q) => String(q.question).startsWith(String(row.q).replace(/…$/, '').slice(0, 30)))).length;
    check(filledByGpt === answers.length, `every ChatGPT answer was filled in (${filledByGpt} of ${answers.length})`);
    // On the page itself (React keeps it): each text answer is in its box.
    const onPage = await job.evaluate(() => [...document.querySelectorAll('textarea, input[type="text"]')].map((el) => el.value).filter((v) => /^(Stand-in answer|Fake ChatGPT)/.test(v)).length);
    const textAnswers = answers.filter((a) => /^(Stand-in answer|Fake ChatGPT)/.test(a.value)).length;
    check(onPage === textAnswers, `the text answers are in the page's boxes (${onPage} of ${textAnswers})`);
    await sleep(50_000);
    // Asked again only for questions that appeared after the answers went in (a follow-up), never the same ones.
    const laterTasks = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}));
    const firstWords = new Set((pending.questions || []).map((q) => q.question));
    const repeated = laterTasks.filter((task) => task.id !== pending.id).flatMap((task) => task.questions || []).filter((q) => firstWords.has(q.question));
    const newOnes = laterTasks.filter((task) => task.id !== pending.id).flatMap((task) => (task.questions || []).map((q) => q.question));
    if (newOnes.length) console.log('  asked afterwards (new on the page):', newOnes.join(' | '));
    check(!repeated.length, `ChatGPT not asked the same questions again (${laterTasks.length} request(s) in all${repeated.length ? `; repeated: ${repeated.map((q) => q.question).join(' | ')}` : ''})`);
    const kept = await job.evaluate(() => [...document.querySelectorAll('textarea, input[type="text"]')].map((el) => el.value).filter((v) => /^(Stand-in answer|Fake ChatGPT)/.test(v)).length);
    check(kept === textAnswers, `the answers are still there 50 s later (${kept} of ${textAnswers})`);
  }
  await job.screenshot({ path: path.join(SHOTS, 'betar-greenhouse-filled.png'), fullPage: !process.env.NO_FULL_SHOT }).catch((error) => console.log('    (no screenshot:', error.message.slice(0, 60) + ')'));
  console.log('Screenshot:', path.join(SHOTS, 'betar-greenhouse-filled.png'));

  const value = (re) => report.find((row) => re.test(row.q));
  const NAME = /^name$|full name|first name|legal name/i;
  check(summary?.questions > 0, `the form's questions were read (${summary?.questions})`);
  check(/Jordan/.test(String(value(NAME)?.v || '')), `name from the Profile (${value(NAME)?.v})`);
  check(/@/.test(String(value(/e-?mail/i)?.v || '')), `email from the Profile (${value(/e-?mail/i)?.v})`);
  check(!asked.some((q) => /sha-?256|hash|not a bot|^question$/i.test(q.question)), 'no puzzle sent to ChatGPT');
  check(!asked.some((q) => /^x$|referred/i.test(q.question)), 'no X handle or referrer sent to ChatGPT');
  check(!asked.some((q) => /without (using )?ai/i.test(q.question)), 'no "without using AI" in what ChatGPT is sent');
  check(!asked.some((q) => /linkedin|github|website|portfolio|e-?mail|phone/i.test(q.question)), 'no links or contact details sent to ChatGPT');
  const optionalOnForm = report.filter((row) => !row.required && !['filled', 'skipped'].includes(row.status) && !/linkedin|github|website|portfolio|url|link|pronoun|referred|\bname\b/i.test(row.q) && !/^x$/i.test(row.q));
  if (optionalOnForm.length || asked.some((q) => !q.required)) check(asked.some((q) => !q.required) || !optionalOnForm.length, `optional questions sent to ChatGPT too (${asked.filter((q) => !q.required).length})`);
  const noAiEssay = report.find((row) => /convince us|wasn't generated by ai/i.test(row.q));
  if (noAiEssay) check(noAiEssay.status !== 'filled' || noAiEssay.from === 'chatgpt', `"convince us it wasn't generated by AI" is not a Yes/No (${noAiEssay.v || 'empty'} from ${noAiEssay.from || '-'})`);

  // FAIL_GPT=1: ChatGPT fails (its window closed): the page is not asked again and again.
  if (FAIL_GPT && tasks.length) {
    const before = tasks.length;
    await worker.evaluate(async () => {
      for (const tab of await chrome.tabs.query({ url: '*://*.chatgpt.com/*' })) await chrome.tabs.remove(tab.id).catch(() => undefined);
      for (const tab of await chrome.tabs.query({ url: '*://chatgpt.com/*' })) await chrome.tabs.remove(tab.id).catch(() => undefined);
      for (const win of await chrome.windows.getAll({ populate: true })) if (win.tabs?.some((t) => /chatgpt\.com|127\.0\.0\.1:9/.test(t.url || t.pendingUrl || ''))) await chrome.windows.remove(win.id).catch(() => undefined);
    });
    let status = '';
    for (let i = 0; i < 30; i++) {
      status = (await inTab('summary'))?.status || '';
      if (/ChatGPT:|window was closed|could not/i.test(status)) break;
      await sleep(1000);
    }
    console.log('\nAfter ChatGPT failed:', status);
    check(/window was closed|could not/i.test(status), 'the ChatGPT failure is shown');
    await sleep(70_000);
    const after = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}).length);
    check(after === before, `not asked again in the next 70 s (${before} → ${after} ChatGPT requests)`);
  }
  // The upload failed (blocked here): betaR gives the file again while Ashby shows the error, as altv does.
  const uploadTries = blocked.filter((op) => /FileUpload/i.test(op)).length;
  console.log(`
Upload attempts (all blocked here): ${uploadTries}`);
  if (process.env.EXPECT_UPLOAD_RETRY) {
    const seen = await job.evaluate(() => ({
      boxes: [...document.querySelectorAll('input[type=file]')].map((el) => {
        let n = el;
        for (let i = 0; i < 4 && n.parentElement; i++) n = n.parentElement;
        return { files: el.files?.length || 0, name: el.files?.[0]?.name || '', field: (n.innerText || '').replace(/\s+/g, ' ').slice(0, 160) };
      }),
      alerts: [...document.querySelectorAll('[role="alert"], [class*="toast" i], [class*="error" i]')].map((el) => (el.innerText || '').replace(/\s+/g, ' ').slice(0, 120)).filter(Boolean),
    }));
    console.log('Upload state:', JSON.stringify(seen, null, 1));
  }
  if (process.env.EXPECT_UPLOAD_RETRY) check(uploadTries >= 2, `the Resume is given again after "failed to upload" (${uploadTries} attempts)`);
  // Every question at the end (those revealed by an answer too), and what each radio group shows picked.
  const finalRows = (await inTab('report')) || [];
  console.log('\nAt the end:');
  for (const row of finalRows) console.log(`  ${row.required ? '*' : ' '} ${String(row.q).slice(0, 60).padEnd(60)} ${String(row.status || '').padEnd(8)} ${String(row.from || '').padEnd(8)} ${String(Array.isArray(row.v) ? row.v.join(', ') : row.v ?? '').slice(0, 40)}${row.why ? ` (${row.why})` : ''}`);
  const radios = await job.evaluate(() =>
    [...document.querySelectorAll('fieldset')]
      .map((set) => {
        const title = (set.querySelector('legend, label')?.innerText || '').trim().slice(0, 50);
        const picked = [...set.querySelectorAll('input[type=radio]')].find((r) => r.checked);
        if (!set.querySelector('input[type=radio]')) return '';
        return `${title} → ${picked ? (picked.closest('label')?.innerText || (picked.id && document.querySelector(`label[for="${CSS.escape(picked.id)}"]`)?.innerText) || picked.parentElement?.innerText || picked.value || 'checked').trim() : '(none picked)'}`;
      })
      .filter(Boolean),
  );
  console.log('\nRadio groups on the page:');
  for (const line of radios) console.log(`  ${line}`);
  // A field that shows an answer yet still says "This field is required" (the user, 2026-12-02: "Yes" over
  // that error on "Are you authorized to work in the USA?"; Muck Rack's GDPR Acknowledgement).
  const stillRequired = await job.evaluate(() =>
    [...document.querySelectorAll('.select__container, .field-wrapper, .input-wrapper, [class*="field" i]')]
      .filter((box) => /this field is required/i.test(box.querySelector('[class*="error" i], [role="alert"], [aria-live]')?.textContent || ''))
      .map((box) => ({ q: (box.querySelector('label')?.textContent || '').trim().slice(0, 60), shown: (box.querySelector('.select__single-value')?.textContent || box.querySelector('input:not([type=hidden]), textarea')?.value || '').trim().slice(0, 40) }))
      .filter((row) => row.shown),
  );
  check(!stillRequired.length, `no field shows an answer under "This field is required" (${stillRequired.map((row) => `${row.q} = ${row.shown}`).join(' · ') || 'none'})`);
  // What each Greenhouse list will send (its hidden input), against what it shows.
  const lists = await job.evaluate(() =>
    [...document.querySelectorAll('.select__container')].map((box) => ({
      q: (box.querySelector('label')?.textContent || '').trim().slice(0, 50),
      shown: (box.querySelector('.select__value-container')?.textContent || '').trim(),
      // The value the form holds (react-select's own value prop), not only what it draws.
      sent: (() => {
        const input = box.querySelector('input.select__input, input[role=combobox]');
        const key = input && Object.keys(input).find((name) => name.startsWith('__reactFiber'));
        for (let fiber = key ? input[key] : null, depth = 0; fiber && depth < 60; fiber = fiber.return, depth += 1) {
          const props = fiber.memoizedProps;
          if (props && 'value' in props && ('options' in props || 'onChange' in props) && typeof props.onChange === 'function' && !('type' in props)) {
            const value = props.value;
            if (value == null || value === '') return '(empty)';
            return Array.isArray(value) ? value.map((item) => item?.label ?? item).join(', ') : String(value?.label ?? value?.value ?? value);
          }
        }
        return '?';
      })(),
    })),
  );
  console.log('\nGreenhouse lists (shown → sent):');
  for (const row of lists) console.log(`  ${row.q.padEnd(50)} ${row.shown.padEnd(24)} → ${row.sent}`);
  // Shown and held must agree (the user, 2026-12-02: "Yes" shown, yet "This field is required"), and a row
  // betaR calls filled is never an empty list (betaR 2.6.6 pressed the list's × when opening it again).
  const empty = (text) => !text || /^select\.{0,3}$/i.test(text);
  // A phone's country list shows its dial code (+1) and holds the country: the same answer.
  const disagree = lists.filter((row) => row.sent !== '?' && !/^\+\d+$/.test(row.shown) && !empty(row.shown) && row.sent !== '(empty)' ? !row.sent.includes(row.shown) && !row.shown.includes(row.sent) : !empty(row.shown) !== (row.sent !== '(empty)' && row.sent !== '?'));
  check(!disagree.filter((row) => row.sent !== '?').length, `every Greenhouse list holds what it shows (${disagree.map((row) => `${row.q}: ${row.shown} → ${row.sent}`).join(' · ') || 'all agree'})`);
  const lostRows = lists.filter((row) => empty(row.shown) && report.some((item) => item.status === 'filled' && String(row.q).replace(/\*$/, '').trim().startsWith(String(item.q).slice(0, 30))));
  check(!lostRows.length, `no list betaR filled is empty at the end (${lostRows.map((row) => row.q).join(' · ') || 'none'})`);
  // select2 lists (JFrog): what their drawn boxes show; and number boxes (JFrog's phone).
  const drawn = await job.evaluate(() => ({
    select2: [...document.querySelectorAll('select.select2-hidden-accessible')].map((select) => `${select.name}: ${select.nextElementSibling?.querySelector('.select2-selection__rendered')?.textContent.trim() || '?'}`),
    numbers: [...document.querySelectorAll('input[type=number]')].map((input) => `${input.name}: ${input.value}`),
  }));
  if (drawn.select2.length || drawn.numbers.length) console.log('\nShown on the page:', JSON.stringify(drawn));
  if (drawn.select2.length) check(drawn.select2.every((line) => !/: (\?|please select)$/i.test(line)), `select2 lists show the choice (${drawn.select2.join(' · ')})`);
  if (drawn.numbers.some((line) => /^phone:/i.test(line))) check(drawn.numbers.some((line) => /^phone: \d{10}$/.test(line)), `a phone in a number box: its 10 digits (${drawn.numbers.join(' · ')})`);
  const noneRadio = radios.filter((line) => /\(none picked\)/.test(line) && !/referred/i.test(line));
  check(!noneRadio.length, `every radio group has a choice on the page (${noneRadio.length ? noneRadio.join(' | ') : 'all'})`);
  // The Profile's own education (fake-romva PROFILE_DETAIL: Michigan, April 2012 – April 2016), when the form asks.
  const eduRow = (re) => finalRows.find((row) => re.test(String(row.q)));
  const EDU = [
    [/^school$/i, /Michigan.*Ann Arbor/],
    [/^degree$/i, /Bachelor/],
    [/^discipline$/i, /Computer Science/],
    [/^start date month$/i, /^April$/],
    [/^start date year$/i, /^2012$/],
    [/^end date month$/i, /^April$/],
    [/^end date year$/i, /^2016$/],
  ];
  for (const [label, want] of EDU) {
    const row = eduRow(label);
    if (row) check(row.status === 'filled' && want.test(String(row.v)), `${row.q} from the Profile's education (${row.v ?? 'empty'} ${row.status || ''})`);
  }
  // On the page: Greenhouse keeps the years in their own boxes.
  const years = await job.evaluate(() =>
    [...document.querySelectorAll('input')]
      .filter((el) => /year/i.test(el.getAttribute('aria-label') || el.id || el.name || ''))
      .map((el) => `${el.id || el.name || el.getAttribute('aria-label')}=${el.value}`),
  );
  if (years.length) {
    console.log('Year boxes on the page:', years.join(' · '));
    check(years.every((y) => /=\d{4}$/.test(y)), 'every year box on the page holds a year');
  }
  const sent = await job.evaluate(() => /application (was )?(submitted|received)|thank you for (your )?appl/i.test(document.body.innerText)).catch(() => false);
  check(!sent, 'not submitted');
  // Only betaR's own (the job site's code may log the same warning itself: Ashby's assets/index-*.js does).
  const ours = warnings.filter((w) => /autofill\/|apply\/|lib\//.test(w));
  check(!ours.length, `no "value cannot be parsed" warnings from betaR (${ours.length} of ${warnings.length} on the page)`); 
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
  fakeGpt?.close();
}
console.log(failed ? '\nGREENHOUSE FAILED' : '\nGREENHOUSE PASSED');
process.exit(failed ? 1 : 0);
