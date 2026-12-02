/**
 * Survey of REAL application forms: which questions each job site asks, and how betaR answers
 * each one today: a rule or the Profile (with its key), the shared Q&A, left empty on purpose
 * (a rule's "leave"), a puzzle, or nothing yet (ChatGPT, or empty).
 *
 * For each job link it opens the job in Chrome, reaches the form (presses the post's Apply,
 * follows a form shown in a frame), puts betaR's own scanner and rules in the page
 * (autofill/*.js, without the Autofill window), opens each styled list to read its choices
 * (as the Autofill does) and writes one JSON line. Nothing is typed, picked, uploaded or sent:
 * no Submit is pressed, and uploads / submissions are blocked anyway. A closed Greenhouse,
 * Ashby or Lever job is replaced by an open job at the same company (their public job boards).
 *
 *   node test/survey/survey.mjs <links.json> <out.jsonl> [--concurrency 4] [--limit N] [--only greenhouse,lever]
 *
 * Read the result with test/survey/report.mjs. Needs the internet and Chrome.
 */
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileFor } from '../../apply/answers.js';
import { effectiveAnswers, normalizeDoc } from '../../apply/defaults-doc.js';
import { siteForUrl } from '../../apply/site-forms.js';
import { liveFormFor } from './platforms.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '../..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};

const [, , linksFile, outFile] = process.argv;
if (!linksFile || !outFile) {
  console.error('usage: node test/survey/survey.mjs <links.json> <out.jsonl> [--concurrency 4] [--limit N] [--only a,b]');
  process.exit(2);
}
const CONCURRENCY = Number(arg('concurrency', 4));
const LIMIT = Number(arg('limit', 0));
const ONLY = new Set(String(arg('only', '')).split(',').filter(Boolean));
// Links already in the output are skipped (the survey can be run again to go on).
const done = new Set(
  existsSync(outFile)
    ? readFileSync(outFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line).link;
          } catch {
            return '';
          }
        })
    : [],
);
let links = JSON.parse(readFileSync(linksFile, 'utf8')).filter((link) => !done.has(link.url) && (!ONLY.size || ONLY.has(link.platform)));
if (LIMIT) links = links.slice(0, LIMIT);

/** The applicant: like the user's Profile (Bay Area, US citizen), with stand-in details. */
const APPLICANT = {
  firstName: 'Jordan',
  lastName: 'Tester',
  fullName: 'Jordan Tester',
  email: 'jordan.tester@example.com',
  phone: '4155550123',
  address: '100 Example Ave',
  city: 'Millbrae',
  state: 'California',
  zipCode: '94030',
  country: 'United States',
  location: 'Millbrae, California',
  linkedin: 'https://www.linkedin.com/in/jordan-tester',
  github: 'https://github.com/jordantester',
  website: 'https://jordantester.dev',
  profileCompany: 'Airbnb',
  profileTitle: 'Senior Software Engineer',
  dateOfBirth: '1990-05-17',
  noticePeriod: '2 weeks',
};
const DOC = normalizeDoc({});
const profileForUrl = (url) => profileFor(APPLICANT, effectiveAnswers(DOC, siteForUrl(url)), 'survey');
const JOB = { title: 'Senior Software Engineer', company: 'Acme', description: '' };

/** betaR's page scripts (the manifest's content scripts without the Autofill window), and page-probe. */
const FILES = [
  'autofill/job-url.js',
  'autofill/application-autofill-kit.js',
  'autofill/application-autofill-scan.js',
  'autofill/application-autofill-fill.js',
  'lib/salary.js',
  ...(existsSync(path.join(extension, 'lib/tech-question.js')) ? ['lib/tech-question.js'] : []),
  'autofill/betar-rules.js',
  'autofill/application-autofill-profile.js',
  'autofill/application-autofill-extra.js',
  'autofill/application-autofill-confirm.js',
  'autofill/page-probe.js',
];
const CODE = [
  // page-probe reads its version from the manifest.
  "window.chrome = window.chrome || {}; if (!window.chrome.runtime || !window.chrome.runtime.getManifest) { try { window.chrome.runtime = Object.assign(window.chrome.runtime || {}, { getManifest: () => ({ version: 'survey' }) }); } catch (e) {} }",
  ...FILES.map((file) => readFileSync(path.join(extension, file), 'utf8')),
  'true',
].join('\n;\n');

/** In the page: scan, read the styled lists' choices, and betaR's answer to each question. */
async function pageSurvey(profile, job) {
  const S = window.JobStrikeFormScan;
  const P = window.JobStrikeProfileAnswers;
  const R = window.BetarRules;
  const T = window.BetarTech;
  const probe = window.__betaRProbe;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let st = null;
  try {
    st = probe?.state?.() ?? null;
  } catch {
    st = null;
  }
  let questions = [];
  try {
    questions = S.scan();
  } catch (error) {
    return { error: `scan: ${error.message}`, state: st, questions: [] };
  }
  const textOf = (node) => String(node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim();
  const shown = (node) => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    const s = getComputedStyle(node);
    return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden';
  };
  // Styled lists show their choices only when opened (the Autofill's loadMenuChoices).
  let opened = 0;
  for (const q of questions) {
    if (opened >= 40) break;
    if (q.element !== 'dropdown' || String(q.answerStyle || '').startsWith('search') || (q.options || []).length) continue;
    const nodes = [...document.querySelectorAll(`[data-betar-q="${CSS.escape(q.id)}"]`)];
    const input = nodes.find((n) => n.classList?.contains('select__input') || n.getAttribute('role') === 'combobox');
    if (!input || input.tagName === 'SELECT') continue;
    opened += 1;
    try {
      let labels = [];
      if (window.JobStrikeFormFill?.isAnt?.(input)) {
        labels = await window.JobStrikeFormFill.antChoices(input);
      } else {
        const shell = input.closest('.select');
        const control = shell?.querySelector('.select__control') || input;
        input.focus?.();
        control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window, button: 0 }));
        if (input.getAttribute('aria-expanded') !== 'true') {
          const toggle = shell?.querySelector('button[aria-label="Toggle flyout"], .select__indicators button');
          if (toggle) window.JobStrikeFormFill.press(toggle);
        }
        if (input.getAttribute('aria-expanded') !== 'true') input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown', altKey: true }));
        const started = Date.now();
        for (;;) {
          const listId = input.getAttribute('aria-controls');
          const owned = listId ? document.getElementById(listId) : null;
          const list = owned || [...document.querySelectorAll("[role='listbox']")].find((n) => shown(n) && !n.closest('.iti'));
          labels = list ? [...new Set([...list.querySelectorAll("[role='option']")].map(textOf).filter(Boolean))] : [];
          q.listFrom = owned ? 'own' : list ? 'any' : '';
          if (labels.length || Date.now() - started > 1500) break;
          await wait(80);
        }
        // The Autofill's closeOpenMenu: Escape, and the control pressed again if it is still open.
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (input.getAttribute('aria-expanded') === 'true') {
          const again = input.closest('.select')?.querySelector('.select__control');
          if (again) window.JobStrikeFormFill.press(again);
        }
        input.blur();
        await wait(120);
      }
      if (labels.length >= 2) {
        q.options = labels.slice(0, 80);
        q.choiceCount = labels.length;
        if (S.isYesNoList?.(labels)) q.answerStyle = 'Yes or No';
        else q.answerStyle = 'one option label';
      }
    } catch {
      // a list that would not open: its choices stay unknown
    }
    await wait(60);
  }
  const out = [];
  for (const q of questions) {
    let found = null;
    let leave = false;
    let error = '';
    try {
      const rule = R?.answer?.(q, profile, { questions, job });
      if (rule?.leave) leave = true;
      found = P.answerFromProfile(q, profile, job, { questions });
    } catch (e) {
      error = String(e?.message || e).slice(0, 120);
    }
    const value = found ? (Array.isArray(found.value) ? found.value.join(' | ') : String(found.value ?? '')) : '';
    out.push({
      q: String(q.question || '').slice(0, 400),
      el: q.element,
      style: q.answerStyle,
      kind: q.kind || '',
      eeo: q.eeo || '',
      req: Boolean(q.required),
      section: String(q.section || '').slice(0, 80),
      options: (q.options || []).slice(0, 40).map((o) => String(o).slice(0, 80)),
      choices: q.choiceCount || (q.options || []).length,
      help: String(q.help || '').slice(0, 160),
      ph: String(q.placeholder || '').slice(0, 80),
      value: value.slice(0, 160),
      key: found?.key || '',
      leave,
      puzzle: Boolean(R?.isPuzzle?.(q)),
      tech: Boolean(T?.isTech?.(q)),
      listFrom: q.listFrom || '',
      // The scanned question itself (its plain values), to run the rules on it again later, offline.
      raw: Object.fromEntries(Object.entries(q).filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x !== 'object')))),
      prefilled: String(q.currentValue || '').slice(0, 80),
      error,
    });
  }
  return {
    state: st && { form: st.form, fields: st.fields, closed: st.closed, password: st.password, signIn: st.signIn, captcha: st.captcha, apply: st.apply, atsFrame: st.atsFrame, account: Boolean(st.account), emailFirst: st.emailFirst, sent: st.sent },
    title: document.title.slice(0, 120),
    questions: out,
  };
}

async function inject(frame) {
  try {
    await frame.evaluate(CODE);
    return true;
  } catch {
    return false;
  }
}

/** Every frame of the page surveyed; the one with the most questions wins. */
async function surveyPage(page, profile) {
  let best = null;
  for (const frame of page.frames()) {
    if (frame.isDetached?.()) continue;
    const url = frame.url();
    if (!/^https?:/.test(url)) continue;
    if (/recaptcha|hcaptcha|google\.com\/maps|youtube|doubleclick|googletagmanager|facebook|linkedin\.com\/(px|li)|intercom|hubspot|drift|zendesk|cookie/i.test(url)) continue;
    if (!(await inject(frame))) continue;
    let result = null;
    try {
      result = await Promise.race([frame.evaluate(pageSurvey, profile, JOB), sleep(60_000).then(() => null)]);
    } catch (error) {
      result = { error: String(error?.message || error).slice(0, 200), questions: [] };
    }
    if (!result) continue;
    result.frameUrl = url;
    const n = (r) => (r?.questions || []).filter((q) => q.el !== 'file').length;
    if (!best || n(result) > n(best) || (n(result) === n(best) && frame === page.mainFrame())) best = result;
  }
  return best || { questions: [], error: 'no frame could be read' };
}

/** Waits until the page has been quiet for a moment (max `ms`). */
async function settle(page, ms = 12_000) {
  await page.waitForNetworkIdle({ idleTime: 1200, timeout: ms }).catch(() => undefined);
  await sleep(1500);
}

const formSize = (result) => (result?.questions || []).filter((q) => q.el !== 'file' && q.kind !== 'agreement').length;

async function visit(browser, url) {
  const page = await browser.newPage();
  const started = Date.now();
  const steps = [];
  const popups = [];
  const onTarget = async (target) => {
    if (target.opener?.() === page.target() && target.type() === 'page') {
      const p = await target.page().catch(() => null);
      if (p) popups.push(p);
    }
  };
  browser.on('targetcreated', onTarget);
  try {
    await page.setUserAgent(UA);
    await page.setBypassCSP(true);
    await page.setViewport({ width: 1280, height: 1000 });
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const type = request.resourceType();
      if (type === 'image' || type === 'media' || type === 'font') return request.abort().catch(() => undefined);
      // Never anything that sends an application or a file (nothing is filled anyway).
      if (request.method() !== 'GET' && /upload|presign|s3\.amazonaws|storage\.googleapis|submit|ApiSubmit|\/apply\b(?!.*graphql)/i.test(request.url()) && !/non-user-graphql\?op=Api(JobPosting|Organization)/i.test(request.url())) {
        return request.abort().catch(() => undefined);
      }
      return request.continue().catch(() => undefined);
    });
    const profile = profileForUrl(url);
    let target = page;
    await target.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await settle(target);
    let result = await surveyPage(target, profile);
    steps.push(`open ${formSize(result)}`);
    for (let round = 0; round < 3 && formSize(result) < 3; round++) {
      const st = result.state || {};
      if (st.sent || st.closed) break;
      if (st.atsFrame) {
        steps.push('frame');
        await target.goto(st.atsFrame, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await settle(target);
      } else if (st.apply && !st.password && !st.account) {
        steps.push(`apply:${String(st.apply).slice(0, 30)}`);
        const before = popups.length;
        const pressed = await target.evaluate(() => window.__betaRProbe?.pressApply?.() ?? false).catch(() => false);
        if (!pressed) break;
        await sleep(2500);
        if (popups.length > before) target = popups[popups.length - 1];
        await settle(target);
      } else {
        break;
      }
      result = await surveyPage(target, profile);
      steps.push(`→ ${formSize(result)}`);
    }
    return { url: target.url(), steps, ms: Date.now() - started, ...result };
  } catch (error) {
    return { url, steps, ms: Date.now() - started, error: String(error?.message || error).slice(0, 200), questions: [] };
  } finally {
    browser.off('targetcreated', onTarget);
    for (const p of popups) await p.close().catch(() => undefined);
    await page.close().catch(() => undefined);
  }
}

const statusOf = (result) => {
  const st = result.state || {};
  if (formSize(result) >= 3) return 'form';
  if (st.closed) return 'closed';
  if (st.sent) return 'closed';
  if (st.password || st.account || st.emailFirst || st.signIn) return 'account';
  if (st.captcha) return 'captcha';
  if (result.error) return 'error';
  return 'no-form';
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-survey-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,1000', '--disable-features=Translate', '--lang=en-US'],
  protocolTimeout: 180_000,
});

let index = 0;
let finished = 0;
async function worker() {
  for (;;) {
    const link = links[index++];
    if (!link) return;
    let result = await visit(browser, link.url);
    let status = statusOf(result);
    let live = '';
    if (status !== 'form' && ['greenhouse', 'ashby', 'lever'].includes(link.platform)) {
      live = (await liveFormFor(link.url, link.platform)) || '';
      if (live) {
        const again = await visit(browser, live);
        if (statusOf(again) === 'form' || !result.questions?.length) {
          result = again;
          status = statusOf(again);
        }
      }
    }
    const line = { link: link.url, platform: link.platform, company: link.company, live: live && result.url !== link.url ? live : '', status, ...result };
    appendFileSync(outFile, `${JSON.stringify(line)}\n`);
    finished += 1;
    console.log(`[${finished}/${links.length}] ${link.platform.padEnd(16)} ${status.padEnd(8)} ${String(formSize(result)).padStart(3)} q  ${Math.round(result.ms / 1000)}s  ${(result.steps || []).join(' ')}  ${link.url.slice(0, 80)}`);
  }
}
try {
  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, worker));
} finally {
  await browser.close().catch(() => undefined);
}
console.log(`\nSurveyed ${finished} job links → ${outFile}`);
