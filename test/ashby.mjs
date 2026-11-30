/**
 * betaR on a REAL Ashby form (jobs.ashbyhq.com), opened with Apply (you submit): what is filled
 * from the Profile, what goes to ChatGPT (required AND optional questions, never puzzles such as
 * "a string whose sha256 hash starts with…", and without "without using AI" in the wording), and
 * the cover letter in "Anything else?" when the form has no cover letter field.
 *
 * Nothing is sent to the company: Ashby's submit and file-upload calls are blocked, chatgpt.com is
 * unreachable (the questions are read from the ChatGPT queue), and Submit is never pressed.
 * Needs the internet.
 *
 *   node test/ashby.mjs [https://jobs.ashbyhq.com/<company>/<job id>/application]
 */
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFake } from './fake-romva.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || tmpdir();
const JOB = process.argv[2] || 'https://jobs.ashbyhq.com/walrus/e6c66391-6ac7-4251-b893-4a9fc6d63f5c/application';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FAIL_GPT = Boolean(process.env.FAIL_GPT);

const fake = await startFake();
const BID = 'aaaaaaaa-1111-4aaa-8aaa-aaaaaaaaaaaa';
fake.bids.set(BID, { id: BID, number: 114, company: 'Ashby Test Co', role: 'Software Engineer', url: JOB, status: 'Draft', createdAt: new Date().toISOString() });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-ashby-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,1000', '--host-resolver-rules=MAP chatgpt.com 127.0.0.1:9, MAP *.chatgpt.com 127.0.0.1:9'],
});

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

/** Ashby's calls that would send something to the company (submitting, uploading files) are blocked. */
const blocked = [];
async function guard(page) {
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = request.url();
    const op = url.match(/[?&]op=(\w+)/)?.[1] || '';
    const sends = op ? /Submit|Upload|CreateFile|Presign/i.test(op) : /amazonaws|storage\.googleapis/.test(url) && request.method() !== 'GET';
    if (sends) {
      blocked.push(op || url.slice(0, 80));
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
  await worker.evaluate((apiUrl) => chrome.storage.local.set({ settings: { token: 'rmv_test', apiUrl } }), fake.url);
  // A stand-in ChatGPT (FAIL_GPT=1: the real path, chatgpt.com unreachable → the ask fails): betaR's
  // ChatGPT window gets nothing injected, and the test answers in its place (below).
  if (!FAIL_GPT) {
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
  check(opened?.ok === true, `Apply opened the Ashby job (${JSON.stringify(opened)})`);
  let job = null;
  for (let i = 0; i < 30 && !job; i++) {
    job = (await browser.pages()).find((p) => p.url().includes('ashbyhq.com'));
    if (!job) await sleep(500);
  }
  await job.setViewport({ width: 1280, height: 1000 });

  /** The Autofill's summary() or report() in the job tab (the content scripts' world). */
  const inTab = (what) =>
    worker.evaluate(async (name) => {
      const [tab] = await chrome.tabs.query({ url: '*://*.ashbyhq.com/*' });
      if (!tab) return null;
      const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [name], func: (n) => window.JobStrikeApplicationAutofill?.[n]?.() ?? null });
      return result?.result ?? null;
    }, what);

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
  summary = await inTab('summary');
  const report = (await inTab('report')) || [];
  const asked = tasks.flatMap((task) => task.questions || []);
  console.log('\nStatus:', summary?.status);
  console.log('\nFields:');
  for (const row of report) console.log(`  ${row.required ? '*' : ' '} ${String(row.q).slice(0, 70).padEnd(70)} ${String(row.status || '').padEnd(8)} ${String(row.from || '').padEnd(8)} ${String(Array.isArray(row.v) ? row.v.join(', ') : row.v ?? '').slice(0, 50)}${row.key ? ` [${row.key}]` : ''}`);
  const portfolio = report.find((row) => /portfolio|protfilio/i.test(row.q));
  if (portfolio) check(['github', 'website'].includes(portfolio.key), `the portfolio box gets the Profile's link, never the password (${portfolio.key || 'empty'})`);
  console.log('\nSent to ChatGPT:');
  for (const q of asked) console.log(`  ${q.required ? '*' : ' '} ${q.question}`);
  console.log('\nBlocked (would have sent to the company):', blocked.length ? blocked.join(', ') : 'nothing');

  // The stand-in ChatGPT answers every question; each answer must land in its box on the page.
  if (!FAIL_GPT && tasks.length) {
    const pending = tasks.find((task) => task.status === 'generating') || tasks[tasks.length - 1];
    const answers = (pending.questions || []).map((q) => ({
      id: q.id,
      value: q.options?.length ? (q.options.find((o) => /^no$/i.test(o)) ?? q.options[0]) : /yes or no/i.test(q.answerStyle || '') ? 'No' : `Stand-in answer: ${String(q.question).slice(0, 40)}`,
      alternatives: [],
      confidence: 'high',
    }));
    await dashboard.evaluate(
      (requestId, answer) => chrome.runtime.sendMessage({ type: 'chatgpt-answer', requestId, answer }),
      pending.requestId,
      '```json\n' + JSON.stringify({ applicationId: pending.applicationId, answers }) + '\n```',
    );
    let rows = [];
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      rows = (await inTab('report')) || [];
      if (answers.every((a) => rows.some((row) => row.from === 'chatgpt' && row.status === 'filled' && (pending.questions.find((q) => q.id === a.id)?.question || '').startsWith(String(row.q).replace(/…$/, '').slice(0, 30))))) break;
    }
    console.log('\nAfter ChatGPT answered:');
    for (const row of rows.filter((r) => r.from === 'chatgpt' || !r.status || r.status === 'empty' || r.status === 'needs')) console.log(`  ${row.required ? '*' : ' '} ${String(row.q).slice(0, 70).padEnd(70)} ${String(row.status || '').padEnd(8)} ${String(row.from || '').padEnd(8)} ${String(row.v ?? '').slice(0, 40)}`);
    const filledByGpt = rows.filter((row) => row.from === 'chatgpt' && row.status === 'filled').length;
    check(filledByGpt === answers.length, `every ChatGPT answer was filled in (${filledByGpt} of ${answers.length})`);
    // On the page itself (React keeps it): each text answer is in its box.
    const onPage = await job.evaluate(() => [...document.querySelectorAll('textarea, input[type="text"]')].map((el) => el.value).filter((v) => /^Stand-in answer/.test(v)).length);
    const textAnswers = answers.filter((a) => /^Stand-in answer/.test(a.value)).length;
    check(onPage === textAnswers, `the text answers are in the page's boxes (${onPage} of ${textAnswers})`);
    await sleep(50_000);
    // Asked again only for questions that appeared after the answers went in (a follow-up), never the same ones.
    const laterTasks = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('answerTasks')).answerTasks?.tasks || {}));
    const firstWords = new Set((pending.questions || []).map((q) => q.question));
    const repeated = laterTasks.filter((task) => task.id !== pending.id).flatMap((task) => task.questions || []).filter((q) => firstWords.has(q.question));
    const newOnes = laterTasks.filter((task) => task.id !== pending.id).flatMap((task) => (task.questions || []).map((q) => q.question));
    if (newOnes.length) console.log('  asked afterwards (new on the page):', newOnes.join(' | '));
    check(!repeated.length, `ChatGPT not asked the same questions again (${laterTasks.length} request(s) in all${repeated.length ? `; repeated: ${repeated.map((q) => q.question).join(' | ')}` : ''})`);
    const kept = await job.evaluate(() => [...document.querySelectorAll('textarea, input[type="text"]')].map((el) => el.value).filter((v) => /^Stand-in answer/.test(v)).length);
    check(kept === textAnswers, `the answers are still there 50 s later (${kept} of ${textAnswers})`);
  }
  await job.screenshot({ path: path.join(SHOTS, 'betar-ashby-filled.png'), fullPage: true });
  console.log('Screenshot:', path.join(SHOTS, 'betar-ashby-filled.png'));

  const value = (re) => report.find((row) => re.test(row.q));
  const NAME = /^name$|full name|first name|legal name/i;
  check(summary?.questions > 0, `the form's questions were read (${summary?.questions})`);
  check(/Jordan/.test(String(value(NAME)?.v || '')), `name from the Profile (${value(NAME)?.v})`);
  check(/@/.test(String(value(/e-?mail/i)?.v || '')), `email from the Profile (${value(/e-?mail/i)?.v})`);
  check(!asked.some((q) => /sha-?256|hash|not a bot|^question$/i.test(q.question)), 'no puzzle sent to ChatGPT');
  check(!asked.some((q) => /^x$|referred/i.test(q.question)), 'no X handle or referrer sent to ChatGPT');
  check(!asked.some((q) => /without (using )?ai/i.test(q.question)), 'no "without using AI" in what ChatGPT is sent');
  check(!asked.some((q) => /linkedin|github|website|portfolio|e-?mail|phone/i.test(q.question)), 'no links or contact details sent to ChatGPT');
  const optionalOnForm = report.filter((row) => !row.required && row.status !== 'filled' && !/linkedin|github|website|portfolio|url|link|pronoun|referred|\bname\b/i.test(row.q) && !/^x$/i.test(row.q));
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
  const sent = await job.evaluate(() => /application (was )?(submitted|received)|thank you for (your )?appl/i.test(document.body.innerText)).catch(() => false);
  check(!sent, 'not submitted');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
}
console.log(failed ? '\nASHBY FAILED' : '\nASHBY PASSED');
process.exit(failed ? 1 : 0);
