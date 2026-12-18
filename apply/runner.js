/**
 * betaR — Apply: the job tabs being filled, and auto apply.
 *
 * Two kinds of tab, looked at every few seconds while there are any:
 *
 * - **assist**: opened by romva.space's Apply button (or the romva hub app's
 *   Apply). Each page of the form is filled by the Autofill (JobMach's:
 *   Profile, Resume and cover letter, ChatGPT for the rest); you check it and
 *   submit.
 * - **auto**: auto apply's. The Ready applications on romva.space (Drafts of
 *   the last 14 days with a job link, Resume and cover letter) one after
 *   another, in a window of their own: each job opens, its form is filled page
 *   by page and submitted by itself. On the way: a job post's Apply button
 *   (Workday: "Apply Manually"), a form shown in a frame from the job site
 *   (opened itself), and a sign-in or new account (Workday, iCIMS…) with the
 *   Profile's email and the job-site password (kept on romva.space).
 *   One that needs a person — no password set, an emailed code or link, a
 *   captcha, a required question nobody could answer, a form the site would
 *   not take, no Submit button, LinkedIn / Indeed's own Easy Apply — is left
 *   open for you under "Needs you", and the next one starts.
 *   Each job site has its own switch on romva.space (Edit Profile → Job sites): Auto-submit; Dry run
 *   (filled page by page, then left for you at the final Submit, with a report
 *   of what went in each field); Off (left for you, not filled).
 *
 * When the site says the application was sent, it becomes Applied on
 * romva.space (from Draft only) and the tab closes.
 *
 * Kept across worker restarts: the tabs in storage.session ("applyJobs"), auto
 * apply's state, settings and the Needs you list in storage.local.
 */

import { api, note, sleep, within } from './romva.js';
import { bidFor, dataFor, dropData, markApplied, markExpired, numberFor, onApplied, tokenProfile, uploadPack } from './bridge.js';
import { answersFor } from './answers.js';
import * as defaults from './defaults.js';
import { siteForUrl, siteName } from './site-forms.js';
import { sharedAnswers, studyBatches, studyFields } from './study.js';
import { pinOf, setPin } from './pins.js';

const TICK_MS = 2500;
/** A page is left alone this long after it loads (the site draws its form). */
const SETTLE_MS = 3000;
/** No form, and no Apply button to press, for this long: nothing to fill here. */
const NO_FORM_AFTER_MS = 30_000;
/** After Submit / Next, the site has this long to show the next page. */
const SUBMIT_WAIT_MS = 15_000;
/** A Cloudflare check that has not passed by itself in this long is left for you (auto apply). */
const CLOUDFLARE_WAIT_MS = 90_000;
/** At most this many Submit / Next presses on one application (a form of many pages). */
const MAX_PRESSES = 15;
/** A page the Autofill could not finish is filled again at most this many times. */
const MAX_KICKS = 3;
/** Needs you entries are remembered this long. */
const KEEP_DAYS = 14;

const NOT_A_FORM = /chatgpt\.com|chat\.openai\.com|romva\.space|claude\.ai|chat\.deepseek\.com|gemini\.google\.com|grok\.com|chromewebstore\.google\.com/i;

export const AUTO_DEFAULTS = { submit: true, limit: 25, pauseSec: 20, maxMinutes: 12 };

/** The Autofill's files, as in the manifest (put in a tab that was open before betaR loaded). */
const AUTOFILL_FILES = [
  'autofill/focus-shim.js',
  'autofill/job-url.js',
  'autofill/application-autofill-kit.js',
  'autofill/application-autofill-scan.js',
  'autofill/application-autofill-fill.js',
  'lib/salary.js',
  'lib/tech-question.js',
  'autofill/betar-rules.js',
  'autofill/application-autofill-profile.js',
  'autofill/application-autofill-extra.js',
  'autofill/application-autofill-confirm.js',
  'autofill/betar-prompt.js',
  'autofill/altv-fill.js',
  'autofill/application-autofill.js',
];

// ---------------------------------------------------------------------------- state
/** tabId → job (see newJob). */
const jobs = new Map();

const loaded = (async () => {
  const { applyJobs = {} } = await chrome.storage.session.get('applyJobs').catch(() => ({}));
  for (const job of Object.values(applyJobs)) jobs.set(job.tabId, job);
})();

async function saveJobs() {
  await chrome.storage.session.set({ applyJobs: Object.fromEntries(jobs) }).catch(() => undefined);
}

export async function autoSettings() {
  const { autoApplySettings } = await chrome.storage.local.get('autoApplySettings');
  const s = { ...AUTO_DEFAULTS, ...(autoApplySettings ?? {}) };
  return {
    submit: s.submit !== false,
    limit: Math.min(500, Math.max(1, Number(s.limit) || AUTO_DEFAULTS.limit)),
    pauseSec: Math.min(600, Math.max(0, Number(s.pauseSec) || 0)),
    maxMinutes: Math.min(60, Math.max(2, Number(s.maxMinutes) || AUTO_DEFAULTS.maxMinutes)),
  };
}

export async function saveAutoSettings(patch) {
  const current = await autoSettings();
  await chrome.storage.local.set({ autoApplySettings: { ...current, ...(patch ?? {}) } });
  return autoSettings();
}

async function readAuto() {
  const { autoApply } = await chrome.storage.local.get('autoApply');
  return { running: false, count: 0, tried: [], note: '', nextAt: 0, windowId: null, ...(autoApply ?? {}) };
}

async function writeAuto(changes) {
  const auto = { ...(await readAuto()), ...changes };
  await chrome.storage.local.set({ autoApply: auto });
  return auto;
}

/** One more of this run that was not sent (left for you, closed, could not load): the Apply log's "failed". */
async function autoFailed() {
  const auto = await readAuto();
  if (auto.running) await writeAuto({ failed: (auto.failed ?? 0) + 1 });
}

async function readNeeds() {
  const { needsYou = {} } = await chrome.storage.local.get('needsYou');
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60_000;
  return Object.fromEntries(Object.entries(needsYou).filter(([, item]) => item?.at >= cutoff));
}

async function writeNeeds(list) {
  await chrome.storage.local.set({ needsYou: list });
  // The badge: how many applications wait for you.
  const count = Object.keys(list).length;
  await chrome.action.setBadgeText({ text: count ? String(count) : '' }).catch(() => undefined);
  await chrome.action.setBadgeBackgroundColor({ color: '#d97706' }).catch(() => undefined);
}

function newJob(info, n, tabId, mode) {
  const now = Date.now();
  return {
    bidId: info.bidId,
    n,
    number: info.number ?? null,
    company: info.company ?? '',
    role: info.role ?? '',
    jobUrl: info.jobUrl ?? '',
    mode, // 'auto' | 'assist'
    tabId,
    startedAt: now,
    pageAt: now,
    lastUrl: '',
    kickedFingerprint: '',
    kickAt: 0,
    kicks: 0,
    presses: 0,
    pressedFingerprint: '',
    pressedAt: 0,
    samePage: 0,
    applyPresses: 0,
    applyAt: 0,
    injectAt: 0,
    cloudflareAt: 0,
    step: 'Opening the job',
  };
}

const label = (job) => `${job.company} — ${job.role}`;

function setStep(job, step) {
  job.step = step;
}

// ---------------------------------------------------------------------------- in the page
async function exec(tabId, func, args = [], ms = 8000) {
  const [out] = await within(chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args }), ms);
  return out?.result;
}

async function injectAutofill(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['autofill/focus-shim-page.js', 'autofill/application-autofill-page.js'], world: 'MAIN' }).catch(() => undefined);
  await chrome.scripting.executeScript({ target: { tabId }, files: AUTOFILL_FILES });
}

/** The probe (autofill/page-probe.js), put in when missing or from an older betaR. */
async function ensureProbe(tabId) {
  const version = await exec(tabId, () => window.__betaRProbe?.version ?? null, [], 3000);
  if (version !== chrome.runtime.getManifest().version) {
    await within(chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['autofill/page-probe.js'] }), 5000);
  }
}

/** What is on the tab now: the probe's state and the Autofill's summary (null: navigating, or not a page). */
async function lookAt(tabId) {
  try {
    await ensureProbe(tabId);
    const result = await exec(
      tabId,
      () => ({ probe: window.__betaRProbe?.state?.() ?? null, autofill: window.JobStrikeApplicationAutofill?.summary?.() ?? null }),
      [],
      8000,
    );
    return result?.probe ? result : null;
  } catch {
    return null;
  }
}

/** Presses Autofill on the tab (the Autofill is put in first when it is not there). */
async function runAutofill(tabId) {
  const started = await exec(tabId, () => {
    const autofill = window.JobStrikeApplicationAutofill;
    if (!autofill?.run) return false;
    void autofill.run();
    return true;
  }).catch(() => false);
  if (started) return true;
  await injectAutofill(tabId).catch(() => undefined);
  await sleep(400);
  return exec(tabId, () => {
    const autofill = window.JobStrikeApplicationAutofill;
    if (!autofill?.run) return false;
    void autofill.run();
    return true;
  }).catch(() => false);
}

async function press(tabId, kind) {
  return exec(tabId, (k) => (k === 'apply' ? window.__betaRProbe?.pressApply?.() : window.__betaRProbe?.press?.(k)) ?? false, [kind]).catch(() => false);
}

/** A note in the tab's Autofill window. */
async function notice(tabId, text) {
  await exec(tabId, (t) => window.JobStrikeApplicationAutofill?.notice?.(t), [text], 4000).catch(() => undefined);
}

/** What went in each field of the page now (a dry run's report): { url, at, fields }. */
async function pageReport(tabId, url) {
  const fields = await exec(tabId, () => window.JobStrikeApplicationAutofill?.report?.() ?? [], [], 5000).catch(() => []);
  return { url: String(url || ''), at: Date.now(), fields: (Array.isArray(fields) ? fields : []).slice(0, 60) };
}

/** Adds this page's report to the job's (the last few pages). */
async function keepReport(job, url) {
  const page = await pageReport(job.tabId, url);
  if (!page.fields.length) return;
  job.report = [...(job.report ?? []).filter((item) => item.url !== page.url || item.fields.length !== page.fields.length), page].slice(-6);
}

/** The title of the form step a page shows (Workday's "My Information", a page's heading), or ''. */
function stepTitleOnPage() {
  const shown = (el) => el && el.offsetParent !== null && String(el.innerText || el.textContent || '').trim();
  const clip = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const active = document.querySelector('[data-automation-id="progressBarActiveStep"], [aria-current="step"], .step.active, .active-step');
  if (shown(active)) return clip(active.innerText.replace(/^current step \d+ of \d+\s*/i, ''));
  const form = document.querySelector('form') || document.body;
  for (const el of form.querySelectorAll('h1, h2, h3, legend')) {
    const words = clip(el.innerText);
    if (shown(el) && words.length >= 3 && words.length <= 80 && !/apply|application form|job description/i.test(words)) return words;
  }
  return '';
}

/**
 * Study: a filled page's questions go to romva.space, once per page, for every site (betaR 2.8.0:
 * whatever the site's Study switch says; the user 2026-12-12 "save all questions … every platform") (betaR 2.6.0, the user 2026-12-01: "save the step and questions … all case
 * of question if you know"): every question with the step it is on (1, 2, 3… in the order this
 * application met its pages, and the step's title), the answer betaR gave and where it came from.
 * And ChatGPT's answers that are the same for every job become the Profile's own answers on romva.space
 * (Edit Profile → Questions, "From forms"), so the next form anywhere fills them without asking ChatGPT.
 * Never holds the job up.
 */
async function studyPage(job, siteId, fingerprint) {
  if (!fingerprint || (job.studied ?? []).includes(fingerprint)) return;
  job.studied = [...(job.studied ?? []), fingerprint].slice(-20);
  const owner = await tokenProfile().catch(() => null);
  if (!owner?.id) return;
  const raw = await exec(job.tabId, () => window.JobStrikeApplicationAutofill?.fields?.() ?? [], [], 5000).catch(() => []);
  const step = Math.min(job.studied.length, 50);
  const stepTitle = await exec(job.tabId, stepTitleOnPage, [], 3000).catch(() => '');
  const share = sharedAnswers(raw, { company: job.company });
  if (share.length) {
    // betaR 3.0.0: the Profile's own answers on romva.space ("From forms"), only where it has none.
    void defaults
      .saveAnswers(owner.id, { site: siteId, job: label(job), origin: 'forms', items: share })
      .then((result) => {
        if (result?.saved) void note(`Kept ${result.saved} ChatGPT answer(s) on the Profile's Questions (romva.space), for every site — ${label(job)}`);
      })
      .catch(() => undefined);
  }
  const fields = studyFields(raw, { step, stepTitle });
  if (!fields.length) return;
  void (async () => {
    let learned = 0;
    for (const batch of studyBatches(fields)) learned += (await defaults.addLearned(owner.id, { site: siteId, job: label(job), fields: batch }))?.learned || 0;
    if (learned) void note(`Study: ${learned} question(s) from ${siteName(siteId)} kept (step ${step}${stepTitle ? `, ${stepTitle}` : ''}) — ${label(job)}`);
  })().catch(() => undefined);
}

/** A site's switch, set on romva.space → Edit Profile → Job sites ('on', 'dry', 'off'). */
async function siteSwitch(siteId) {
  const owner = await tokenProfile().catch(() => null);
  if (!owner?.id) return 'on';
  return defaults.autoSubmitFor(owner.id, siteId).catch(() => 'dry');
}

// ---------------------------------------------------------------------------- ends of a job
async function dropJob(job) {
  if (jobs.get(job.tabId) === job) jobs.delete(job.tabId);
  await saveJobs();
  dropData(job.bidId);
}

/** Sent: Applied on romva.space (the Autofill may have done it already: `already`), the tab closed. */
async function finishSent(job, { already = false } = {}) {
  if (job.done) return; // the page's confirmation and the Autofill's own "Applied" can both report it
  job.done = true;
  await dropJob(job);
  let result = { ok: true, text: '' };
  if (!already) {
    result = await markApplied(job.bidId);
    await note(`Sent — ${label(job)}. ${result.text}`, result.ok ? 'ok' : 'warn');
  }
  await notice(job.tabId, `Sent. ${result.text}${result.ok ? ' This tab closes in a moment.' : ' This tab stays open.'}`);
  if (result.ok) setTimeout(() => chrome.tabs.remove(job.tabId).catch(() => undefined), 2500);
  else await parkNeeds(job, result.text);
  if (job.mode === 'auto') {
    const auto = await readAuto();
    await writeAuto(result.ok ? { count: (auto.count ?? 0) + 1 } : { failed: (auto.failed ?? 0) + 1 });
    await scheduleNext();
  }
}

/**
 * The job is closed (Ashby's "Application submission is unavailable", "no longer accepting
 * applications"…): Expired on romva.space (the user, 2026-11-30), in auto apply and with Apply alike.
 */
async function finishClosed(job, words) {
  if (job.done) return;
  job.done = true;
  await dropJob(job);
  const result = await markExpired(job.bidId);
  await note(`Closed — ${label(job)}: the page says “${words}”. ${result.text}`, result.ok ? 'warn' : 'error');
  await notice(job.tabId, `This job is closed (“${words}”). ${result.text}${result.ok ? ' This tab closes in a moment.' : ' This tab stays open.'}`);
  // Nothing to do on a closed job's page: the tab closes, as a sent one does (Apply and auto apply alike).
  if (result.ok) setTimeout(() => chrome.tabs.remove(job.tabId).catch(() => undefined), 2500);
  else await parkNeeds(job, result.text);
  if (job.mode === 'auto') {
    await autoFailed();
    await scheduleNext();
  }
}

/** Closed by you (or the site): no longer filled; nothing changes on romva.space. */
async function tabClosed(job) {
  if (job.done) return;
  job.done = true;
  await dropJob(job);
  await note(`Tab closed — ${label(job)}`);
  if (job.mode === 'auto') {
    await autoFailed();
    await scheduleNext();
  }
}

async function parkNeeds(job, reason, extra = {}) {
  const list = await readNeeds();
  list[job.bidId] = {
    bidId: job.bidId,
    n: job.n,
    number: job.number,
    company: job.company,
    role: job.role,
    jobUrl: job.jobUrl,
    tabId: job.tabId,
    reason,
    mode: job.mode,
    at: Date.now(),
    ...(extra.report ? { report: extra.report } : {}),
  };
  await writeNeeds(list);
}

/**
 * romva.space's Telegram alert: "need you auto-apply: #412 Acme · <reason> · Dec 1 15:05 EST". Never waited for
 * (an older server without it answers 404, ignored). `why`: 'dry-run' / 'submit-off', sent only when the
 * Profile switched those on.
 */
function tellTelegram(job, reason, why) {
  void api('/api/telegram/need-you', { method: 'POST', body: { bidId: job.bidId, reason, ...(why ? { why } : {}) } }).catch(() => undefined);
}

/**
 * Left open for you, with why (and what went in each field so far); auto apply goes on with the next one.
 * `extra`: { report } what went in, { why } 'dry-run' / 'submit-off', { quiet } no Telegram alert.
 */
async function needsYou(job, reason, extra = {}) {
  if (job.done) return;
  job.done = true;
  await dropJob(job);
  const siteId = siteForUrl(job.lastUrl || job.jobUrl);
  const report = extra.report ?? (job.report?.length ? { site: siteId, siteName: siteName(siteId), pages: job.report } : null);
  await parkNeeds(job, reason, { ...extra, report });
  await notice(job.tabId, `betaR left this application for you: ${reason}. Finish it here (press Alt+B on the form to fill it again).`);
  await note(`Needs you — ${label(job)}: ${reason}`, 'warn');
  // Telegram, to the Profile's person (when connected): auto apply's only — at Apply you are at the tab.
  if (job.mode === 'auto' && !extra.quiet) tellTelegram(job, reason, extra.why);
  if (job.mode === 'auto') {
    await autoFailed();
    await scheduleNext();
  }
}

// ---------------------------------------------------------------------------- job-site accounts
/** Big sites with their own one-click apply, which block accounts that apply by bot. */
const BIG_BOARDS = {
  'linkedin.com': 'LinkedIn',
  'indeed.com': 'Indeed',
  'dice.com': 'Dice',
  'ziprecruiter.com': 'ZipRecruiter',
  'glassdoor.com': 'Glassdoor',
  'monster.com': 'Monster',
  'careerbuilder.com': 'CareerBuilder',
  'simplyhired.com': 'SimplyHired',
  'wellfound.com': 'Wellfound',
  'angel.co': 'Wellfound',
};

/** Talent platforms: one profile, tests and interviews, not a form per job. */
const TALENT_SITES = {
  'turing.com': 'Turing',
  'toptal.com': 'Toptal',
  'arc.dev': 'Arc',
  'andela.com': 'Andela',
  'crossover.com': 'Crossover',
  'usebraintrust.com': 'Braintrust',
  'gun.io': 'Gun.io',
  'x-team.com': 'X-Team',
  'lemon.io': 'Lemon.io',
  'upwork.com': 'Upwork',
  'fiverr.com': 'Fiverr',
  'contra.com': 'Contra',
};

function siteOf(url, list) {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
  const hit = Object.keys(list).find((domain) => host === domain || host.endsWith(`.${domain}`));
  return hit ? list[hit] : '';
}

/** The big job site a page is on (LinkedIn, Indeed…), or ''. */
export const bigBoard = (url) => siteOf(url, BIG_BOARDS);
/** The talent platform a page is on (Toptal, Turing…), or ''. */
export const talentPlatform = (url) => siteOf(url, TALENT_SITES);

/** The sign-in for job-site accounts: the Profile's email and the job-site password (romva.space → Edit Profile → Job sites). */
async function credentialsFor(job) {
  const data = await dataFor(job.bidId).catch(() => null);
  const owner = await tokenProfile().catch(() => null);
  const shared = owner?.id ? await defaults.answersForSite(owner.id, siteForUrl(job.lastUrl || job.jobUrl)).catch(() => null) : null;
  const password = shared ? shared.account.password : (await answersFor(owner?.id || '_default')).account.password;
  const email = String(shared?.personal?.email || data?.applicant?.email || '');
  return { email, password };
}

/**
 * A sign-in or new-account page. With a job-site password set: "Continue as guest" when
 * offered, else the email and password typed and Create Account / Sign In pressed — an
 * account that exists already is signed in to instead. Without one: left for you.
 * On a tab opened with romva.space's Apply button, the boxes are filled and you press it.
 */
async function accountStep(job, probe) {
  const account = probe.account;
  const site = (() => {
    try {
      return new URL(probe.url).hostname.replace(/^www\./, '');
    } catch {
      return 'this site';
    }
  })();
  if (account.guest && job.mode === 'auto' && (job.guestPresses ?? 0) < 2) {
    if (Date.now() - (job.accountAt ?? 0) < 8000) return;
    job.guestPresses = (job.guestPresses ?? 0) + 1;
    job.accountAt = Date.now();
    setStep(job, `Pressed “${account.guest}”`);
    await exec(job.tabId, () => window.__betaRProbe?.pressAccount?.(true)).catch(() => false);
    return;
  }
  const creds = await credentialsFor(job);
  if (!creds.password || !creds.email) {
    const why = !creds.email ? 'the Profile has no email' : 'set the job-site password on the dashboard (Defaults → Common answers) to let betaR do it';
    if (job.mode === 'auto') await needsYou(job, `${site} wants a sign-in or a new account (${why})`);
    else setStep(job, 'Sign in or create an account here');
    return;
  }
  if (job.mode !== 'auto') {
    if (!account.filled && Date.now() - (job.accountAt ?? 0) > 15_000) {
      job.accountAt = Date.now();
      await exec(job.tabId, (e, p) => window.__betaRProbe?.fillAccount?.(e, p), [creds.email, creds.password]).catch(() => null);
    }
    setStep(job, account.kind === 'signup' ? 'Account form filled: press Create Account' : 'Sign-in filled: press Sign In');
    return;
  }
  if (!account.button) {
    await needsYou(job, `no ${account.kind === 'signup' ? 'Create Account' : 'Sign In'} button found on ${site}`);
    return;
  }
  // The site said the password is wrong: never tried again (a site may lock the account).
  const refused = /incorrect|invalid|wrong|not (match|recogni[sz]ed|found|valid)|doesn'?t match|does not match|try again|locked|too many/i;
  if (account.kind === 'signin' && (job.accountPresses ?? 0) >= 1 && probe.errors.some((e) => refused.test(e))) {
    await needsYou(job, `could not sign in on ${site}: “${probe.errors.find((e) => refused.test(e))}”`);
    return;
  }
  // Pressed a moment ago: the site is still answering.
  if (Date.now() - (job.accountAt ?? 0) < 12_000) {
    setStep(job, 'Waiting for the site');
    return;
  }
  if (account.kind === 'signup' && account.exists && account.canSwitch && !job.switchedToSignIn) {
    job.switchedToSignIn = true;
    job.accountAt = Date.now();
    setStep(job, 'The account exists: signing in');
    await exec(job.tabId, () => window.__betaRProbe?.switchToSignIn?.()).catch(() => false);
    return;
  }
  job.accountPresses = (job.accountPresses ?? 0) + 1;
  if (job.accountPresses > 3) {
    await needsYou(job, `could not ${account.kind === 'signup' ? 'create the account' : 'sign in'} on ${site}${probe.errors[0] ? `: “${probe.errors[0]}”` : ''}`);
    return;
  }
  job.accountAt = Date.now();
  await exec(job.tabId, (e, p) => window.__betaRProbe?.fillAccount?.(e, p), [creds.email, creds.password]).catch(() => null);
  await sleep(600);
  await exec(job.tabId, () => window.__betaRProbe?.pressAccount?.(false)).catch(() => false);
  setStep(job, account.kind === 'signup' ? `Creating an account on ${site}` : `Signing in on ${site}`);
  if (job.accountPresses === 1) await note(`${account.kind === 'signup' ? 'Creating an account' : 'Signing in'} on ${site} — ${label(job)}`);
}

/** An email-first sign-in (iCIMS…): the Profile's email, then Next; the password page that follows is accountStep's. */
async function emailFirstStep(job, probe) {
  const creds = await credentialsFor(job);
  let site = 'this site';
  try {
    site = new URL(probe.url).hostname.replace(/^www\./, '');
  } catch {
    // kept
  }
  if (!creds.password || !creds.email) {
    if (job.mode === 'auto') await needsYou(job, `${site} wants a sign-in (set the job-site password on the dashboard, Defaults → Common answers, to let betaR do it)`);
    else setStep(job, 'Sign in here');
    return;
  }
  if (Date.now() - (job.accountAt ?? 0) < 10_000) return;
  job.emailPresses = (job.emailPresses ?? 0) + 1;
  if (job.emailPresses > 2) {
    await needsYou(job, `the sign-in on ${site} did not go on after the email${probe.errors[0] ? `: “${probe.errors[0]}”` : ''}`);
    return;
  }
  job.accountAt = Date.now();
  setStep(job, `Signing in on ${site} (email first)`);
  await exec(job.tabId, (e) => window.__betaRProbe?.fillEmailNext?.(e), [creds.email]).catch(() => false);
}

// ---------------------------------------------------------------------------- emailed codes
/**
 * The site emailed a code or a link. romva.space reads the Profile's Outlook
 * (Edit Profile → Email there) and hands it over: `GET /api/mail/code` waits
 * up to 20 s for it and is asked again until 3 minutes have gone by. The ask
 * runs beside the loop, so other tabs are not held up while it waits.
 *
 *   code → typed in (one box or one per character), then Verify / Submit pressed;
 *   link → opened in a background tab, closed after 15 s, the form reloaded.
 *
 * Kept in memory only (by bidId): a restarted service worker simply asks again.
 */
const codeAsks = new Map();
const CODE_WAIT_MS = 3 * 60_000;
/** Codes the site sent a little before the page asked are the right ones too. */
const CODE_LOOKBACK_MS = 3 * 60_000;

async function emailedCodeStep(job, probe) {
  let ask = codeAsks.get(job.bidId);
  if (!ask) {
    ask = { since: Date.now() - CODE_LOOKBACK_MS, until: Date.now() + CODE_WAIT_MS, pending: null, answer: null, error: null, typed: 0, typedAt: 0 };
    codeAsks.set(job.bidId, ask);
    await note(`Waiting for the emailed code (Outlook) — ${label(job)}`);
  }

  // A link opened a moment ago: close it, then the form again.
  if (ask.linkTab) {
    if (Date.now() - ask.linkAt < 15_000) {
      setStep(job, 'Opened the emailed link');
      return;
    }
    await chrome.tabs.remove(ask.linkTab).catch(() => undefined);
    codeAsks.delete(job.bidId);
    job.pageAt = Date.now();
    setStep(job, 'Emailed link opened: back to the form');
    await chrome.tabs.reload(job.tabId).catch(() => undefined);
    return;
  }

  // Typed a moment ago: the site is checking it.
  if (ask.typedAt && Date.now() - ask.typedAt < 20_000) {
    setStep(job, 'Code typed in: waiting for the site');
    return;
  }
  // Typed, and the page still asks: a wrong or old code. One more try with a newer one, then you.
  if (ask.typedAt && ask.typed >= 2) {
    codeAsks.delete(job.bidId);
    await needsYou(job, 'the emailed code was typed in twice and the site still asks for it');
    return;
  }

  if (ask.error) {
    codeAsks.delete(job.bidId);
    const why = `the site emailed a code or a link, and romva.space could not get it: ${ask.error.message}`;
    if (job.mode === 'auto') await needsYou(job, why);
    else setStep(job, `The site emailed a code or a link: finish it here (${ask.error.message})`);
    return;
  }

  if (ask.answer) {
    const answer = ask.answer;
    ask.answer = null;
    if (answer.code) {
      const result = await exec(job.tabId, (c) => window.__betaRProbe?.fillCode?.(c), [answer.code]).catch(() => null);
      if (!result?.filled) {
        codeAsks.delete(job.bidId);
        await needsYou(job, `the emailed code is ${answer.code}, but betaR found no box to type it in`);
        return;
      }
      ask.typed += 1;
      ask.typedAt = Date.now();
      ask.since = Date.now() - 30_000; // a second try wants a newer code
      ask.until = Date.now() + CODE_WAIT_MS;
      setStep(job, `Typed the emailed code${result.pressed ? ' and pressed the button' : ''}`);
      await note(`Typed the emailed code from ${answer.from || 'Outlook'} — ${label(job)}`);
      return;
    }
    if (answer.link) {
      const tab = await chrome.tabs.get(job.tabId).catch(() => null);
      const opened = await chrome.tabs.create({ url: answer.link, active: false, ...(tab ? { windowId: tab.windowId } : {}) }).catch(() => null);
      if (!opened) {
        codeAsks.delete(job.bidId);
        await needsYou(job, `open the emailed link yourself: ${answer.link}`);
        return;
      }
      ask.linkTab = opened.id;
      ask.linkAt = Date.now();
      setStep(job, 'Opened the emailed link');
      await note(`Opened the emailed link from ${answer.from || 'Outlook'} — ${label(job)}`);
      return;
    }
  }

  if (Date.now() > ask.until) {
    codeAsks.delete(job.bidId);
    const why = 'the site emailed a code or a link, and none came to Outlook in 3 minutes';
    if (job.mode === 'auto') await needsYou(job, why);
    else setStep(job, 'The site emailed a code or a link: finish it here');
    return;
  }

  if (!ask.pending) {
    const since = new Date(ask.since).toISOString();
    ask.pending = api(`/api/mail/code?since=${encodeURIComponent(since)}&wait=20`)
      .then((answer) => {
        if (answer?.code || answer?.link) ask.answer = answer;
      })
      .catch((error) => {
        ask.error = error;
      })
      .finally(() => {
        ask.pending = null;
      });
  }
  setStep(job, 'Waiting for the emailed code (Outlook)');
  void probe;
}

/** A Cloudflare check on the page: wait (it usually passes by itself, or after one click by a person); too long → Needs you. */
async function waitForCloudflare(job) {
  job.cloudflareAt ||= Date.now();
  const waited = Date.now() - job.cloudflareAt;
  if (job.mode === 'auto' && waited > CLOUDFLARE_WAIT_MS) {
    await needsYou(job, `a Cloudflare check did not pass in ${Math.round(CLOUDFLARE_WAIT_MS / 1000)} s (click its box, then press Alt+B)`);
    return;
  }
  setStep(job, `Cloudflare check: waiting for it to pass (${Math.round(waited / 1000)} s) — if it shows a box, click it; betaR goes on by itself`);
}

// ---------------------------------------------------------------------------- one look at a tab
async function tickJob(job) {
  const tab = await chrome.tabs.get(job.tabId).catch(() => null);
  if (!tab) {
    await tabClosed(job);
    return;
  }
  if (!/^https?:/i.test(tab.url || '') || NOT_A_FORM.test(tab.url || '')) return; // loading, or not a job page
  const settings = await autoSettings();
  if (job.mode === 'auto' && Date.now() - job.startedAt > settings.maxMinutes * 60_000) {
    await needsYou(job, `it took longer than ${settings.maxMinutes} minutes`);
    return;
  }

  const look = await lookAt(job.tabId);
  if (!look || jobs.get(job.tabId) !== job) return;
  const { probe, autofill } = look;
  if (probe.url !== job.lastUrl) {
    job.lastUrl = probe.url;
    job.pageAt = Date.now();
    job.applyPresses = 0;
    job.applySame = 0;
    job.applyLabel = '';
  }

  if (probe.sent) {
    await finishSent(job);
    return;
  }
  // Cloudflare's "Just a moment…" page before the site: it usually passes by itself. Wait for it;
  // once it has passed, this job goes on by itself to its next step (fill, Next, Submit).
  if (probe.cloudflare === 'page') {
    await waitForCloudflare(job);
    return;
  }
  if (job.cloudflareAt && !probe.cloudflare) {
    // Passed: the page behind it gets its settle time, then the usual steps.
    job.cloudflareAt = 0;
    job.pageAt = Date.now();
    setStep(job, 'Cloudflare check passed: going on');
    return;
  }
  // The job is closed (no form; the page says so): Expired on romva.space, then the next job.
  if (probe.closed && !probe.form && Date.now() - job.pageAt > 4000) {
    // "… please try again later" can be the site's passing error, not a closed job: the page is loaded
    // once more, and only a page that still says so is Expired.
    if (!job.closedReloaded) {
      job.closedReloaded = true;
      job.pageAt = Date.now();
      setStep(job, 'The page says the job is closed: loading it again to make sure');
      await chrome.tabs.reload(job.tabId).catch(() => undefined);
      return;
    }
    if (Date.now() - job.pageAt > 8000) await finishClosed(job, probe.closed);
    return;
  }
  // LinkedIn, Indeed…: their own "Easy Apply" is never done by auto apply (they block accounts that apply by bot).
  const board = bigBoard(probe.url);
  if (board && job.mode === 'auto') {
    await needsYou(job, `${board}: apply there yourself (${board} blocks accounts that apply by bot)`);
    return;
  }
  const talent = talentPlatform(probe.url);
  if (talent && job.mode === 'auto') {
    await needsYou(job, `${talent} is a talent platform (one profile, tests and interviews, not a form per job): apply there yourself`);
    return;
  }
  // The job site's switch (romva.space → Edit Profile → Job sites): Off is left for you (once there is something to fill).
  const siteId = siteForUrl(probe.url);
  const siteMode = job.mode === 'auto' ? await siteSwitch(siteId) : 'on';
  if (siteMode === 'off' && (probe.form || probe.account || probe.emailFirst || autofill?.hasQuestions)) {
    await needsYou(job, `${siteName(siteId)} is Off on romva.space (Edit Profile → Job sites): apply there yourself`);
    return;
  }
  // The site emailed a code or a link (Greenhouse's security code, a new account's check): romva.space reads the Profile's Outlook.
  if (probe.code || (probe.verify && !probe.form) || codeAsks.get(job.bidId)?.linkTab) {
    await emailedCodeStep(job, probe);
    return;
  }
  // Kept for 2 minutes after a code was typed: when the site asks again, that counts as the second try.
  const lastAsk = codeAsks.get(job.bidId);
  if (lastAsk && !(lastAsk.typedAt && Date.now() - lastAsk.typedAt < 120_000)) codeAsks.delete(job.bidId);
  // A sign-in or new-account page (Workday, iCIMS…), not an application form with a password box in it.
  if (probe.account && !probe.form) {
    await accountStep(job, probe);
    return;
  }
  if (probe.emailFirst) {
    await emailFirstStep(job, probe);
    return;
  }
  // The company page shows the application in a frame from the job site: open the form itself.
  if (probe.atsFrame && !job.frameOpened) {
    job.frameOpened = true;
    job.pageAt = Date.now();
    setStep(job, 'Opening the form from its frame');
    await chrome.tabs.update(job.tabId, { url: probe.atsFrame }).catch(() => undefined);
    return;
  }
  if (!autofill) {
    // The Autofill is not on this page yet (it was open before betaR loaded): put it in.
    if (probe.ready && Date.now() - job.injectAt > 15_000) {
      job.injectAt = Date.now();
      await injectAutofill(job.tabId).catch(() => undefined);
    }
    return;
  }
  if (probe.captcha) {
    if (job.mode === 'auto') await needsYou(job, 'a captcha wants a person');
    else setStep(job, 'A captcha: solve it on the page');
    return;
  }
  if (autofill.running || autofill.filling || autofill.waiting) {
    setStep(job, autofill.waiting ? 'Waiting for ChatGPT' : 'Filling the form');
    return;
  }
  if (Date.now() - job.pageAt < SETTLE_MS) return;

  // A later page with nothing to fill (Review and submit): straight to its Submit / Next button.
  const reviewPage = !autofill.hasQuestions && !probe.form && job.presses > 0 && Boolean(probe.submit);
  // A page that looks like a form where Autofill read no question, twice (none of its boxes is a question
  // betaR reads): it goes on as a filled page. Before 3.3.0 one empty read counted as filled.
  const readNothing = !autofill.hasQuestions && autofill.questions === 0 && job.kickedFingerprint === autofill.fingerprint && job.kicks >= 2;
  if (!autofill.filledPage && !reviewPage && !readNothing) {
    if (autofill.hasQuestions || probe.form) {
      // The last fill here read no question (the job post, a security check, a pop-up still opening) and the
      // form's questions are on the page now (JobDiva's Quick Apply, same address; the user 2026-12-18):
      // filled at once, not after 45 s, and not counted as a failed try.
      const cameLater = job.kickedFingerprint === autofill.fingerprint && autofill.questions === 0 && autofill.hasQuestions && (job.lateKicks ?? 0) < 3;
      if (cameLater) job.lateKicks = (job.lateKicks ?? 0) + 1;
      else if (job.kickedFingerprint === autofill.fingerprint && Date.now() - job.kickAt < 45_000) return;
      job.kicks = job.kickedFingerprint === autofill.fingerprint && !cameLater ? job.kicks + 1 : 1;
      if (job.kicks > MAX_KICKS) {
        if (job.mode === 'auto') await needsYou(job, `Autofill could not finish this page (${autofill.status || 'no reason given'})`);
        return;
      }
      job.kickedFingerprint = autofill.fingerprint;
      job.kickAt = Date.now();
      setStep(job, 'Filling the form');
      await runAutofill(job.tabId);
      return;
    }
    // No form on this page: a job post's Apply button, if it has one. A new button after it (JobDiva:
    // "Apply Now", then "Quick Apply (No Account)" in its pop-up) is pressed soon; the same one twice at most.
    const sameButton = probe.apply === job.applyLabel;
    if (probe.apply && job.applyPresses < 4 && (!sameButton || (job.applySame ?? 0) < 2) && Date.now() - job.applyAt > (sameButton ? 8000 : 2500)) {
      job.applyPresses += 1;
      job.applySame = sameButton ? (job.applySame ?? 0) + 1 : 1;
      job.applyLabel = probe.apply;
      job.applyAt = Date.now();
      setStep(job, `Pressed “${probe.apply}”`);
      await press(job.tabId, 'apply');
      return;
    }
    if (Date.now() - job.pageAt > NO_FORM_AFTER_MS) {
      if (job.mode === 'auto') await needsYou(job, probe.signIn ? 'no application form here (sign in first?)' : 'no application form on this page');
      else setStep(job, 'No application form on this page yet');
    }
    return;
  }

  // This page is filled.
  await studyPage(job, siteId, autofill.fingerprint);
  if (job.mode !== 'auto') {
    setStep(job, autofill.gptFailed ? `Filled, but ChatGPT could not answer (${autofill.gptFailed}): type those answers, then submit` : 'Filled: check the form and submit it');
    return;
  }
  if (autofill.gptFailed && autofill.requiredLeft > 0) {
    await keepReport(job, probe.url);
    await needsYou(job, `ChatGPT could not answer (${autofill.gptFailed}); ${autofill.requiredLeft} required question(s) left: ${autofill.requiredLeftNames.join('; ')}`);
    return;
  }
  if (autofill.requiredLeft > 0) {
    await keepReport(job, probe.url);
    await needsYou(job, `${autofill.requiredLeft} required question(s) left: ${autofill.requiredLeftNames.join('; ')}`);
    return;
  }
  if (!settings.submit) {
    await needsYou(job, 'filled — check it and submit it (Submit by itself is off)', { why: 'submit-off' });
    return;
  }
  if (job.pressedFingerprint === autofill.fingerprint) {
    // Pressed here before and still the same page.
    if (Date.now() - job.pressedAt < SUBMIT_WAIT_MS) {
      setStep(job, 'Waiting for the site');
      return;
    }
    job.samePage += 1;
    if (probe.errors.length || probe.invalid || job.samePage >= 2) {
      await needsYou(job, `the site did not take the form${probe.errors[0] ? `: “${probe.errors[0]}”` : probe.invalid ? ` (${probe.invalid} field(s) marked wrong)` : ''}`);
      return;
    }
  } else {
    job.samePage = 0;
  }
  if (!probe.submit) {
    await needsYou(job, 'no Submit or Next button found on this page');
    return;
  }
  if (job.presses >= MAX_PRESSES) {
    await needsYou(job, `still not sent after ${MAX_PRESSES} pages`);
    return;
  }
  // A Cloudflare box in the form (Turnstile): the page is filled; Submit / Next waits until it has passed.
  if (probe.cloudflare === 'box') {
    await waitForCloudflare(job);
    return;
  }
  // What went in this page's fields (the dry run's report, and a Needs you entry's).
  await keepReport(job, probe.url);
  if (probe.submit.kind === 'submit' && siteMode === 'dry') {
    await needsYou(job, `Dry run on ${siteName(siteId)}: filled, not submitted — check it and press “${probe.submit.label}” yourself`, {
      report: { site: siteId, siteName: siteName(siteId), pages: job.report ?? [], dry: true },
      why: 'dry-run',
    });
    return;
  }
  job.presses += 1;
  job.pressedFingerprint = autofill.fingerprint;
  job.pressedAt = Date.now();
  setStep(job, probe.submit.kind === 'submit' ? `Submitted (“${probe.submit.label}”)` : `Next page (“${probe.submit.label}”)`);
  const pressed = await press(job.tabId, probe.submit.kind);
  if (!pressed) await needsYou(job, `could not press “${probe.submit.label}”`);
  else if (probe.submit.kind === 'submit') await note(`Submitted — ${label(job)}`);
}

// ---------------------------------------------------------------------------- the loop
let pumping = false;

/** Looks at every job tab every few seconds while there are any; starts auto apply's next job when it is time. */
export async function pump() {
  await loaded;
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      await Promise.all([...jobs.values()].map((job) => tickJob(job).catch((error) => console.warn('betaR apply:', error))));
      await saveJobs();
      await maybeNext();
      if (!jobs.size) break;
      await sleep(TICK_MS);
    }
  } finally {
    pumping = false;
  }
}

const autoJob = () => [...jobs.values()].find((job) => job.mode === 'auto') ?? null;

async function scheduleNext() {
  const { pauseSec } = await autoSettings();
  await writeAuto({ nextAt: Date.now() + pauseSec * 1000 });
  setTimeout(() => void pump(), pauseSec * 1000 + 100);
}

async function maybeNext() {
  const auto = await readAuto();
  if (!auto.running || autoJob() || Date.now() < (auto.nextAt ?? 0)) return;
  await nextJob(auto);
}

/** A tab in auto apply's own window (made when missing), in front within it. */
async function openInAutoWindow(url) {
  const auto = await readAuto();
  if (auto.windowId) {
    try {
      await chrome.windows.get(auto.windowId);
      return await chrome.tabs.create({ windowId: auto.windowId, url, active: true });
    } catch {
      // The window was closed.
    }
  }
  const win = await chrome.windows.create({ url, focused: true, type: 'normal', width: 1320, height: 920 });
  await writeAuto({ windowId: win.id });
  return win.tabs[0];
}

async function nextJob(auto) {
  const settings = await autoSettings();
  if ((auto.count ?? 0) >= settings.limit) {
    await stopAuto(`Applied to ${auto.count} applications: this run's limit.`);
    return;
  }
  const needs = await readNeeds();
  const skip = [...new Set([...(auto.tried ?? []), ...Object.keys(needs)])].slice(-150);
  let ready;
  try {
    ready = (await api(`/api/auto-make/apply/next?limit=10&skip=${skip.join(',')}`))?.jobs ?? [];
  } catch (error) {
    await writeAuto({ note: `romva.space: ${error.message} Trying again in a minute.`, nextAt: Date.now() + 60_000 });
    if (error.status === 401) await stopAuto(error.message);
    return;
  }
  const open = new Set([...jobs.values()].map((job) => job.bidId));
  const pick = ready.find((job) => !skip.includes(job.bidId) && !open.has(job.bidId));
  if (!pick) {
    if (auto.note !== 'waiting') await note('Auto apply: no Ready applications left. betaR looks again every 2 minutes.');
    await writeAuto({ note: 'waiting', nextAt: Date.now() + 120_000 });
    return;
  }
  await writeAuto({ tried: [...(auto.tried ?? []), pick.bidId].slice(-500), note: '' });
  // The newest shared answers (and each site's switch) before each job.
  const owner = await tokenProfile().catch(() => null);
  if (owner?.id) await within(defaults.load(owner.id, { force: true }), 10_000).catch(() => undefined);
  let data;
  try {
    data = await dataFor(pick.bidId, { fresh: true });
  } catch (error) {
    await note(`Auto apply could not load ${pick.company} — ${pick.role} (${error.message})`, 'error');
    await autoFailed();
    await scheduleNext();
    return;
  }
  if (!data.jobUrl) {
    await note(`Auto apply skipped ${pick.company} — ${pick.role}: it has no job link.`, 'warn');
    await autoFailed();
    await scheduleNext();
    return;
  }
  const n = await numberFor(pick.bidId);
  const tab = await openInAutoWindow(data.jobUrl);
  await setPin(tab.id, n);
  jobs.set(tab.id, newJob({ ...pick, ...data }, n, tab.id, 'auto'));
  await saveJobs();
  await note(`Auto apply: ${data.company} — ${data.role}`);
}

export async function startAuto() {
  await loaded;
  const auto = await readAuto();
  if (auto.running) return { ok: true, already: true };
  await writeAuto({ running: true, startedAt: Date.now(), count: 0, failed: 0, tried: [], note: '', nextAt: 0 });
  const { submit, limit } = await autoSettings();
  await note(
    `Auto apply started: up to ${limit} applications, ${submit ? 'submitted by itself on the sites set to Auto-submit (romva.space → Edit Profile → Job sites; Dry run: filled, left for you)' : 'each left for you to submit'}.`,
    'ok',
  );
  void pump();
  return { ok: true };
}

export async function stopAuto(reason = 'Stopped.') {
  await loaded;
  const auto = await readAuto();
  await writeAuto({ running: false, nextAt: 0, note: '' });
  const job = autoJob();
  // No Telegram for this one: auto apply was just stopped (by you, or its window closed).
  if (job) await needsYou(job, 'auto apply was stopped while it was on this one', { quiet: true });
  if (auto.running) await note(`Auto apply stopped: ${reason} (${auto.count ?? 0} sent, ${auto.failed ?? 0} failed in this run)`, 'warn');
  return { ok: true };
}

// ---------------------------------------------------------------------------- one application, by hand
/** romva.space's Apply button (or the romva hub app's): the job opens, and each page is filled for you to submit. */
export async function applyOne(bidId, fromTab) {
  await loaded;
  const open = [...jobs.values()].find((job) => job.bidId === bidId) ?? Object.values(await readNeeds()).find((job) => job.bidId === bidId);
  if (open && (await chrome.tabs.get(open.tabId).catch(() => null))) {
    const tab = await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    return { ok: true, alreadyOpen: true };
  }
  let data;
  try {
    data = await dataFor(bidId, { fresh: true });
  } catch (error) {
    return { ok: false, error: error.message };
  }
  if (!data.jobUrl) return { ok: false, error: 'This application has no job link.' };
  const n = await numberFor(bidId);
  const tab = await chrome.tabs.create({
    url: data.jobUrl,
    active: true,
    ...(fromTab?.id ? { openerTabId: fromTab.id, windowId: fromTab.windowId } : {}),
  });
  await setPin(tab.id, n);
  const needs = await readNeeds();
  if (needs[bidId]) {
    delete needs[bidId];
    await writeNeeds(needs);
  }
  jobs.set(tab.id, newJob({ bidId, ...data }, n, tab.id, 'assist'));
  await saveJobs();
  await note(`Opened ${data.company} — ${data.role}`);
  void pump();
  return { ok: true };
}

/** Alt+B (or the popup's Fill this tab): fill the form on this tab now. */
export async function fillTab(tab) {
  await loaded;
  if (!tab?.id || !/^https?:/i.test(tab.url || '') || NOT_A_FORM.test(tab.url)) return;
  const job = jobs.get(tab.id);
  if (job) {
    job.kickedFingerprint = '';
    job.kicks = 0;
    job.kickAt = Date.now();
    await saveJobs();
    await runAutofill(tab.id);
    return;
  }
  // One left for you in this tab (you signed in, or answered what was left): filled page by page again, for you to submit.
  const needs = await readNeeds();
  const parked = Object.values(needs).find((item) => item.tabId === tab.id);
  if (parked?.n) {
    delete needs[parked.bidId];
    await writeNeeds(needs);
    await setPin(tab.id, parked.n);
    const again = newJob(parked, parked.n, tab.id, 'assist');
    again.kickAt = Date.now();
    jobs.set(tab.id, again);
    await saveJobs();
    await note(`Filling ${label(parked)} again`);
    void pump();
  }
  // Otherwise the Autofill finds the job itself (the tab's pin, the page's link, else its job picker).
  await runAutofill(tab.id);
}

// ---------------------------------------------------------------------------- altv's keys
/**
 * The application this tab is for: its auto-apply / Apply job, one left for you there, the tab's pin,
 * else the one the Autofill on the page matched. null: none known (press Alt+B first).
 */
async function bidForTab(tabId) {
  const job = jobs.get(tabId);
  if (job?.bidId) return job.bidId;
  const parked = Object.values(await readNeeds()).find((item) => item.tabId === tabId);
  if (parked?.bidId) return parked.bidId;
  const pinned = await pinOf(tabId).catch(() => null);
  const n = pinned || (await exec(tabId, () => window.JobStrikeApplicationAutofill?.summary?.()?.applicationId ?? null, [], 3000).catch(() => null));
  return n ? bidFor(n).catch(() => null) : null;
}

const NO_JOB_HERE = 'betaR does not know this tab’s application yet: press Alt+B (or pick the job in the Autofill window) first.';

/** A notice on the tab even when the Autofill is not there yet. */
async function tellTab(tabId, text) {
  const shown = await exec(tabId, (t) => Boolean(window.JobStrikeApplicationAutofill?.notice?.(t)), [text], 4000).catch(() => false);
  if (!shown) {
    await injectAutofill(tabId).catch(() => undefined);
    await sleep(300);
    await notice(tabId, text);
  }
}

/**
 * Runs in the page's own world (altv's pressUploadButton): presses the "My Computer" / "Upload" button
 * marked for `kind` and, when the site asks for a file (input.click(), showPicker(), showOpenFilePicker()),
 * hands it `file` instead of opening the file picker. A drop area that opens nothing gets the file
 * dropped on it. True once the site took it.
 */
function pressUploadButton(kind, file) {
  return new Promise((resolve) => {
    const button = document.querySelector(`[data-betar-upload="${kind}"]`);
    if (!button) return resolve(false);
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    const picked = new File([bytes], file.name, { type: file.type || 'application/pdf' });
    const proto = HTMLInputElement.prototype;
    const original = { click: proto.click, showPicker: proto.showPicker, open: window.showOpenFilePicker };
    let done = false;
    const restore = () => {
      proto.click = original.click;
      if (original.showPicker) proto.showPicker = original.showPicker;
      if (original.open) window.showOpenFilePicker = original.open;
      else delete window.showOpenFilePicker;
    };
    const finish = (ok) => {
      if (done) return;
      done = true;
      restore();
      button.removeAttribute('data-betar-upload');
      resolve(ok);
    };
    const give = (input) => {
      const transfer = new DataTransfer();
      transfer.items.add(picked);
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      finish(true);
    };
    proto.click = function click() {
      if (this.type === 'file' && !done) return give(this);
      return original.click.call(this);
    };
    if (original.showPicker) {
      proto.showPicker = function showPicker() {
        if (this.type === 'file' && !done) return give(this);
        return original.showPicker.call(this);
      };
    }
    window.showOpenFilePicker = async () => {
      setTimeout(() => finish(true), 0);
      return [{ kind: 'file', name: picked.name, getFile: async () => picked }];
    };
    const before = new Set(document.querySelectorAll('input[type=file]'));
    const wordsBefore = button.innerText;
    button.click();
    setTimeout(() => {
      if (done) return;
      const shown = [...document.querySelectorAll('input[type=file]')].find((input) => !before.has(input) && !input.disabled);
      if (shown) return give(shown);
      const transfer = new DataTransfer();
      transfer.items.add(picked);
      for (const type of ['dragenter', 'dragover', 'drop']) button.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer }));
      setTimeout(() => {
        if (done) return;
        const stem = file.name.replace(/\.[a-z0-9]+$/i, '').toLowerCase().slice(0, 12);
        finish((document.body.innerText || '').toLowerCase().includes(stem) || !button.isConnected || button.innerText !== wordsBefore);
      }, 1500);
    }, 1500);
  });
}

/**
 * Alt+U (altv's Alt+R): this application's Resume, cover letter and photo put in the page's upload
 * boxes now — boxes that have a file already too, and a page with a password box. A box that wants
 * the Resume or cover letter as text gets it pasted; a "My Computer" / "Upload" button or a drop area
 * is pressed and handed the file.
 */
export async function uploadNow(tab) {
  await loaded;
  if (!tab?.id || !/^https?:/i.test(tab.url || '') || NOT_A_FORM.test(tab.url)) return;
  const bidId = await bidForTab(tab.id);
  if (!bidId) return tellTab(tab.id, NO_JOB_HERE);
  let files;
  try {
    files = await uploadPack(bidId);
  } catch (error) {
    return tellTab(tab.id, `betaR could not load this application from romva.space (${error.message}).`);
  }
  if (!files.resume && !files.coverLetter && !files.resumeText) return tellTab(tab.id, `romva.space has no Resume or cover letter for ${files.company || 'this application'} yet.`);
  const frames = ((await chrome.webNavigation.getAllFrames({ tabId: tab.id }).catch(() => null)) ?? []).filter((f) => /^https?:/i.test(f.url));
  const results = [];
  for (const frame of frames.length ? frames : [{ frameId: 0 }]) {
    try {
      await within(chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame.frameId] }, files: ['autofill/upload-now.js'] }), 5000);
      const [out] = await within(chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame.frameId] }, func: (f) => window.__betaRUpload?.uploadFiles?.(f) ?? null, args: [files] }), 8000);
      if (out?.result) results.push({ frameId: frame.frameId, r: out.result });
    } catch {
      // a frame that would not take it (gone, or not a page)
    }
  }
  const done = { resume: false, coverLetter: false, photo: false };
  const pasted = new Set();
  for (const x of results) {
    for (const kind of Object.keys(done)) done[kind] ||= Boolean(x.r[kind]);
    for (const kind of x.r.pasted ?? []) pasted.add(kind);
  }
  for (const kind of ['resume', 'coverLetter', 'photo']) {
    if (done[kind] || !files[kind]) continue;
    for (const x of results) {
      if (!x.r.buttons?.includes(kind)) continue;
      const [out] = await within(chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [x.frameId] }, world: 'MAIN', func: pressUploadButton, args: [kind, files[kind]] }), 8000).catch(() => [null]);
      if (out?.result) {
        done[kind] = true;
        break;
      }
    }
  }
  const name = (kind) => ({ resume: 'Resume', coverLetter: 'cover letter', photo: 'photo' })[kind];
  const attachedKinds = Object.keys(done).filter((kind) => done[kind] && !pasted.has(kind)).map(name);
  const pastedKinds = [...pasted].map(name);
  const missed = [files.resume && !done.resume && 'Resume', files.coverLetter && !done.coverLetter && 'cover letter'].filter(Boolean);
  const text = attachedKinds.length || pastedKinds.length
    ? [attachedKinds.length ? `Attached the ${attachedKinds.join(' and ')}.` : '', pastedKinds.length ? `Pasted the ${pastedKinds.join(' and ')} as text.` : '', missed.length ? `No place for the ${missed.join(' or ')} on this page.` : '']
        .filter(Boolean)
        .join(' ')
    : 'No place to upload the Resume on this page (no file box and no "My Computer" / "Upload" button). Go to the step where it goes, or attach it yourself.';
  await tellTab(tab.id, `Alt+U: ${text}`);
  await note(`Alt+U — ${files.company}: ${text}`, attachedKinds.length || pastedKinds.length ? 'ok' : 'warn');
}

/** Alt+Q (altv's Alt+A): the question you are in, answered now (a rule or the Profile at once, else ChatGPT), replacing what is there. */
export async function answerFocused(tab) {
  await loaded;
  if (!tab?.id || !/^https?:/i.test(tab.url || '') || NOT_A_FORM.test(tab.url)) return;
  let ran = await exec(tab.id, () => (window.JobStrikeApplicationAutofill?.answerFocused ? (void window.JobStrikeApplicationAutofill.answerFocused(), true) : false), [], 4000).catch(() => false);
  if (!ran) {
    await injectAutofill(tab.id).catch(() => undefined);
    await sleep(400);
    ran = await exec(tab.id, () => (window.JobStrikeApplicationAutofill?.answerFocused ? (void window.JobStrikeApplicationAutofill.answerFocused(), true) : false), [], 4000).catch(() => false);
  }
  if (!ran) await note('Alt+Q: the Autofill could not start on this page.', 'warn');
}

/**
 * Alt+X (altv's Alt+S): stops filling this tab at once (what is in the form stays; auto apply leaves it
 * for you and goes on); on a tab that is stopped, finished or not filled, fills it again (as Alt+B).
 */
export async function stopTab(tab) {
  await loaded;
  if (!tab?.id || !/^https?:/i.test(tab.url || '') || NOT_A_FORM.test(tab.url)) return;
  const now = await exec(tab.id, () => window.JobStrikeApplicationAutofill?.toggleStop?.() ?? null, [], 4000).catch(() => null);
  const job = jobs.get(tab.id);
  if (now === 'stopped') {
    if (job && !job.done) await needsYou(job, 'you stopped it (Alt+X)', { quiet: true });
    return;
  }
  if (now === 'started') return;
  await fillTab(tab);
}

export async function forgetNeeds(bidId) {
  const needs = await readNeeds();
  if (bidId) delete needs[bidId];
  else for (const key of Object.keys(needs)) delete needs[key];
  await writeNeeds(needs);
}

// ---------------------------------------------------------------------------- events
/** The Autofill marked it Applied itself (it saw the confirmation page): the job is done. */
onApplied((bidId) => {
  void loaded.then(async () => {
    const job = [...jobs.values()].find((j) => j.bidId === bidId);
    if (job) await finishSent(job, { already: true });
  });
});

/** Every page a job tab loads is a new page of the form: looked at again. */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'complete' && !info.url) return;
  void loaded.then(() => {
    const job = jobs.get(tabId);
    if (!job) return;
    job.pageAt = Date.now();
    void pump();
  });
});

/** A job page that opens the application in a new tab ("Apply" on the company's site): the job moves there. */
chrome.webNavigation?.onCreatedNavigationTarget.addListener((details) => {
  void loaded.then(async () => {
    const job = jobs.get(details.sourceTabId);
    if (!job) return;
    jobs.delete(details.sourceTabId);
    job.tabId = details.tabId;
    job.pageAt = Date.now();
    job.lastUrl = '';
    jobs.set(details.tabId, job);
    await setPin(details.tabId, job.n);
    await saveJobs();
    if (job.mode === 'auto') setTimeout(() => chrome.tabs.remove(details.sourceTabId).catch(() => undefined), 1500);
    void pump();
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void loaded.then(async () => {
    const job = jobs.get(tabId);
    if (job) await tabClosed(job);
  });
});

/** Closing auto apply's window stops auto apply. */
export async function onWindowRemoved(windowId) {
  const auto = await readAuto();
  if (auto.windowId !== windowId) return;
  await writeAuto({ windowId: null });
  if (auto.running) await stopAuto('its window was closed');
}

/** The badge after a restart. */
void readNeeds().then(writeNeeds);
