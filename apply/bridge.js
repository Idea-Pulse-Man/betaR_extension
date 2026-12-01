/**
 * betaR — the Autofill's /api/* served from romva.space.
 *
 * JobMach's Autofill (autofill/*.js, in each job page) asks its "backend" for
 * the page's application, the Profile, the Resume and cover letter files, and
 * ChatGPT's answers, with `backendFetch` messages. JobMach answered them from its
 * own database (auto-bid/lib/local-api.js); betaR answers the same routes, with
 * the same shapes, from romva.space with the Romva token:
 *
 *   GET    /api/autogen/answer-tasks?applicationId=N    the application (…/apply/:bidId)
 *   GET    /api/autogen/answer-tasks?jobLink=…          the application this page is for
 *   GET    /api/autogen/answer-tasks/search?q=…         the job picker's search
 *   GET    /api/autogen/answer-tasks/saved?…  POST …    answers typed on earlier pages
 *   POST   /api/autogen/answer-tasks                    questions for ChatGPT (apply/ai-answers.js)
 *   GET    /api/autogen/answer-tasks/:id  POST …/cancel
 *   GET    /api/resume-db/download?id=N&kind=resume|cover   the PDF from romva.space
 *   PATCH  /api/resume-db                               Applied on romva.space (from Draft only)
 *   POST   /api/resume-db/generate-docs                 nothing to make: romva.space has the files
 *   GET    /api/profiles   PATCH /api/profiles/:id      the token's Profile, and its saved answers
 *
 * The Profile each page gets has the answers for the page's job site (the
 * Profile's shared answer defaults on romva.space, apply/defaults.js): the
 * site is known from the address of the page that asks.
 *
 * The Autofill counts applications by number; romva.space by uuid. betaR gives
 * each application a number of its own the first time it is seen (kept in
 * chrome.storage.local "applicationIds").
 */

import { api, note } from './romva.js';
import '../lib/salary.js';
import { answersFor, profileFor, saveAnswers } from './answers.js';
import * as ai from './ai-answers.js';
import * as defaults from './defaults.js';
import { siteForUrl } from './site-forms.js';
import '../lib/job-link.js';

const jobLinkKey = (url) => globalThis.JobMachJobLink?.jobLinkKey?.(url) ?? String(url || '').trim().toLowerCase();

// ---------------------------------------------------------------------------- numbers ↔ uuids
const IDS = 'applicationIds';
let idChain = Promise.resolve();

async function readIds() {
  const { [IDS]: map } = await chrome.storage.local.get(IDS);
  return map && map.byBid && map.byNum ? map : { next: 1, byBid: {}, byNum: {} };
}

/** betaR's number for a romva.space application (made the first time). */
export function numberFor(bidId) {
  const run = idChain.then(async () => {
    const map = await readIds();
    if (map.byBid[bidId]) return map.byBid[bidId];
    const n = map.next++;
    map.byBid[bidId] = n;
    map.byNum[n] = bidId;
    await chrome.storage.local.set({ [IDS]: map });
    return n;
  });
  idChain = run.catch(() => undefined);
  return run;
}

export async function bidFor(n) {
  return (await readIds()).byNum[Number(n)] ?? null;
}

// ---------------------------------------------------------------------------- romva.space data
const DATA_TTL = 10 * 60_000;
const dataCache = new Map(); // bidId → { at, data }

/** What to fill in for an application: GET /api/auto-make/apply/:bidId (applicant, PDFs, job post, Resume JSON). */
export async function dataFor(bidId, { fresh = false } = {}) {
  const hit = dataCache.get(bidId);
  if (!fresh && hit && Date.now() - hit.at < DATA_TTL) return hit.data;
  const data = await api(`/api/auto-make/apply/${encodeURIComponent(bidId)}`);
  dataCache.set(bidId, { at: Date.now(), data });
  if (data?.applicant) await chrome.storage.local.set({ lastApplicant: data.applicant }).catch(() => undefined);
  return data;
}

export function dropData(bidId) {
  dataCache.delete(bidId);
}

const STATUS_TTL = 60_000;
const statusCache = new Map(); // bidId → { at, status, number }

/** The application's status (and No.) on romva.space: GET /api/bids/:id. */
async function bidInfo(bidId, { fresh = false } = {}) {
  const hit = statusCache.get(bidId);
  if (!fresh && hit && Date.now() - hit.at < STATUS_TTL) return hit;
  const bid = await api(`/api/bids/${encodeURIComponent(bidId)}`);
  const info = { at: Date.now(), status: bid?.status ?? 'Draft', number: bid?.number ?? hit?.number ?? null };
  statusCache.set(bidId, info);
  return info;
}

export async function statusOf(bidId, options) {
  return (await bidInfo(bidId, options)).status;
}

function setStatus(bidId, status) {
  statusCache.set(bidId, { ...(statusCache.get(bidId) ?? { number: null }), at: Date.now(), status });
}

/** The Autofill's stage: Draft (and the statuses that never sent it) is "unapplied"; anything else counts as applied. */
export function stageOf(status) {
  const value = String(status ?? '').trim();
  if (!value || /^(draft|skip|failed|expired|other)$/i.test(value)) return 'unapplied';
  return value.toLowerCase();
}

let everyJob = null; // { at, promise }
const EVERY_JOB_TTL = 5 * 60_000;

/** Every application on romva.space, any status, newest first (the job search, and matching a page by its link). */
export function everyApplication({ fresh = false } = {}) {
  if (!fresh && everyJob && Date.now() - everyJob.at < EVERY_JOB_TTL) return everyJob.promise;
  const promise = (async () => {
    try {
      return (await api('/api/auto-make/apply/all?limit=1000'))?.jobs ?? [];
    } catch (error) {
      if (error.status === 401) throw error;
      const bids = await api('/api/bids');
      return (Array.isArray(bids) ? bids : bids?.items ?? []).map((b) => ({
        bidId: b.id,
        number: b.number,
        company: b.company,
        role: b.role,
        jobUrl: b.jobUrl ?? '',
        status: b.status,
        createdAt: b.bidDate,
      }));
    }
  })();
  everyJob = { at: Date.now(), promise };
  promise.catch(() => {
    if (everyJob?.promise === promise) everyJob = null;
  });
  return promise;
}

let meCache = null; // { at, profile }

/** The token's Profile ({ id, name }), or null (`fresh`: asked again, after a new token). */
export async function tokenProfile({ fresh = false } = {}) {
  if (!fresh && meCache && Date.now() - meCache.at < 5 * 60_000) return meCache.profile;
  const me = await api('/api/auth/me');
  meCache = { at: Date.now(), profile: me?.token?.profile ?? null };
  return meCache.profile;
}

// ---------------------------------------------------------------------------- the shapes the Autofill reads
const KIT_KEY = 'applicationAutofillKits';

async function promptKitFor(profileId) {
  const { [KIT_KEY]: kits = {} } = await chrome.storage.local.get(KIT_KEY);
  return String(kits?.[String(profileId)] || '').trim();
}

/**
 * The Profile, for the token (from an application's applicant, else the last one seen),
 * with the answers for the site of `pageUrl` (the shared answer defaults; this Chrome's
 * own answers without a token).
 */
/**
 * The Profile's own current job: the top of its work history on romva.space (GET /api/profiles/:id),
 * kept 10 minutes. "Current / Most Recent Company" is always the real one (the user, 2026-11-30:
 * Airbnb), never the company a job's tailored Resume lists first. '' when it cannot be read.
 */
const topJobs = new Map();
async function profileTopJob(profileId) {
  const kept = topJobs.get(profileId);
  if (kept && Date.now() - kept.at < 10 * 60_000) return kept.job;
  let job = { company: '', title: '', birthDate: '', birthYear: '', education: null };
  try {
    const data = await api(`/api/profiles/${encodeURIComponent(profileId)}`);
    const profile = data?.profile ?? data;
    const history = profile?.workExperience;
    const top = Array.isArray(history) ? history.find((entry) => String(entry?.company ?? '').trim()) : null;
    if (top) job = { ...job, company: String(top.company).trim(), title: String(top.title ?? '').trim() };
    // The Profile's own education (Edit Profile → Education): school, degree, major and its dates
    // (YYYY-MM-DD; endDate null = still studying), for School / Degree / Discipline / Start and End
    // date month and year (Greenhouse, 2026-11-30: "End date year" was left empty without them).
    job.education = profileEducationEntry(profile?.education);
    // The birth date (or year), for "Which age group do you belong to?" (the user, 2026-11-30).
    job.birthDate = String(profile?.dateOfBirth ?? '').trim();
    job.birthYear = String(profile?.birthYear ?? '').trim();
  } catch {
    // not readable: what the application data says
  }
  topJobs.set(profileId, { job, at: Date.now() });
  return job;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2012-04-01" → { year: "2012", month: "April" }; "2016" → { year: "2016", month: "" }; else empty. */
function dateParts(value) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^((?:19|20)\d{2})(?:-(\d{1,2}))?/);
  if (!match) return { year: '', month: '' };
  const month = match[2] ? MONTH_NAMES[Number(match[2]) - 1] ?? '' : '';
  return { year: match[1], month };
}

/** The Profile's first education entry with a school or degree, as betaR's answers keep it; null: none. */
export function profileEducationEntry(list) {
  const entry = Array.isArray(list) ? list.find((item) => String(item?.university ?? item?.degree ?? '').trim()) : null;
  if (!entry) return null;
  const start = dateParts(entry.startDate);
  const end = dateParts(entry.endDate);
  return {
    school: String(entry.university ?? '').trim(),
    degree: String(entry.degree ?? '').trim(),
    major: String(entry.major ?? '').trim(),
    location: String(entry.location ?? '').trim(),
    startYear: start.year,
    startMonth: start.month,
    endYear: end.year,
    endMonth: end.month,
  };
}

async function profileNow(applicant, pageUrl = '') {
  const owner = await tokenProfile().catch(() => null);
  const profileId = owner?.id || 'romva';
  let known = applicant ?? (await chrome.storage.local.get('lastApplicant')).lastApplicant ?? null;
  // Before romva.space sends profileCompany itself (backend 2bdc3b7): the Profile's top job, read here.
  if (known && owner?.id) {
    const top = await profileTopJob(owner.id);
    if (top.company && !known.profileCompany) known = { ...known, profileCompany: top.company, profileTitle: known.profileTitle || top.title };
    if (!known.dateOfBirth && top.birthDate) known = { ...known, dateOfBirth: top.birthDate };
    if (!known.birthYear && top.birthYear) known = { ...known, birthYear: top.birthYear };
    if (top.education && !known.profileEducation) known = { ...known, profileEducation: top.education };
  }
  const answers = owner?.id ? await defaults.answersForSite(owner.id, siteForUrl(pageUrl)).catch(() => null) : null;
  return profileFor(known, answers ?? (await answersFor(profileId)), profileId, await promptKitFor(profileId));
}

const text = (value) => (typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim());

/**
 * The Resume's work history as JobMach's Built Resume JSON has it (work_experience:
 * role_title, role_company, bullets.bullet_N), from either shape romva.space keeps:
 * the structured one (roleTitles, companies, bullets) or the maker's flat one
 * (Role-Title-N, Role-Company-N / Company-N, Role-Bullet-N-M).
 */
export function workFrom(made) {
  if (!made || typeof made !== 'object') return [];
  const bulletsOf = (list) => Object.fromEntries((Array.isArray(list) ? list : []).map((line, i) => [`bullet_${i + 1}`, text(line)]).filter(([, line]) => line));
  if (Array.isArray(made.roleTitles)) {
    return made.roleTitles
      .map((role, i) => ({ role_title: text(role), role_company: text(made.companies?.[i]), bullets: bulletsOf(made.bullets?.[i]) }))
      .filter((entry) => entry.role_title || entry.role_company);
  }
  const jobs = new Map();
  const job = (n) => {
    if (!jobs.has(n)) jobs.set(n, { role_title: '', role_company: '', bullets: {} });
    return jobs.get(n);
  };
  for (const [key, value] of Object.entries(made)) {
    const value_ = text(typeof value === 'object' && value ? value.text : value);
    if (!value_ || /^<<[^>]+>>$/.test(value_)) continue;
    let m;
    if ((m = /^role[-_ ]?title[-_ ]?(\d+)$/i.exec(key))) job(Number(m[1])).role_title = value_;
    else if ((m = /^(?:role[-_ ]?)?company[-_ ]?(\d+)$/i.exec(key))) job(Number(m[1])).role_company = value_;
    else if ((m = /^role[-_ ]?bullet[-_ ]?(\d+)[-_ ](\d+)$/i.exec(key))) job(Number(m[1])).bullets[`bullet_${m[2]}`] = value_;
  }
  return [...jobs.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, entry]) => entry)
    .filter((entry) => entry.role_title || entry.role_company);
}

/** The Resume JSON for ChatGPT and the Work Experience boxes: romva.space's, with work_experience added. */
export function resumeJsonFor(data) {
  let made = null;
  try {
    made = data?.resumeText ? JSON.parse(data.resumeText) : null;
  } catch {
    made = null;
  }
  const applicant = data?.applicant ?? {};
  if (!made || typeof made !== 'object') {
    // An old or hand-uploaded Resume has no JSON: what is known, so ChatGPT still has the current job.
    return JSON.stringify({
      name: applicant.fullName || '',
      current_company: applicant.currentCompany || '',
      current_title: applicant.currentTitle || '',
      note: 'romva.space has no Resume JSON for this application; the Resume PDF is attached to the form.',
    });
  }
  const work = workFrom(made);
  return JSON.stringify(work.length && !made.work_experience ? { ...made, work_experience: work } : made);
}

/**
 * The middle of the salary range a job post gives (lib/salary.js): the answer for "desired salary"
 * (the user's rule: the company's own figure first, else the Profile's, 150000 by default). null: none.
 */
export function salaryMidpoint(post) {
  return globalThis.BetarSalary.salaryMidpoint(post);
}

/** The application as the Autofill reads it (JobMach's applicationPublic), for a page at `pageUrl`. */
async function applicationPublic(n, data, status, number, pageUrl = '') {
  const profile = await profileNow(data.applicant, pageUrl || data.jobUrl);
  // This application's own: the cover letter text (a "Cover letter" text box), and the posted salary range's middle.
  profile.cover_letter_text = String(data.coverLetterText || '');
  const middle = salaryMidpoint(data.jobDescription);
  if (middle) profile.application_answers.questions.desiredSalary = String(middle);
  // Not in the job description: the form page looks for the company's figure on itself (application-autofill.js).
  profile.salary_from_post = Boolean(middle);
  return {
    id: n,
    number: number ?? null, // romva.space's No. (shown in the Autofill window)
    bidId: data.bidId,
    profileId: profile.id,
    assignedTo: null,
    jobLink: data.jobUrl || '',
    jobTitle: data.role || '',
    company: data.company || '',
    salary: '',
    stage: stageOf(status),
    status: status || 'Draft',
    appliedAt: '',
    hasResumeFile: Boolean(data.resume?.base64),
    hasCoverFile: Boolean(data.coverLetter?.base64),
    jobDescription: data.jobDescription || '',
    resumeJson: resumeJsonFor(data),
    profile,
    profileName: profile.full_name || '',
  };
}

export async function loadApplication(n, pageUrl = '') {
  const bidId = await bidFor(n);
  if (!bidId) return { ok: false, reason: 'no_match' };
  const [data, info] = await Promise.all([dataFor(bidId), bidInfo(bidId).catch(() => ({ status: 'Draft', number: null }))]);
  return { ok: true, application: await applicationPublic(Number(n), data, info.status, info.number, pageUrl) };
}

const matchNorm = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function labelScore(have, want) {
  if (!have || !want) return 0;
  if (have === want) return 5;
  if (have.includes(want) || want.includes(have)) return 3;
  const hw = have.split(' ').filter((w) => w.length > 2);
  let hits = 0;
  for (const w of want.split(' ').filter((x) => x.length > 2)) if (hw.includes(w)) hits += 1;
  return hits;
}

/** The application this page is for: the same job link, else (unique) title + company. Drafts first, then the newest. */
async function matchByLink(jobLink, hints, pageUrl = '') {
  const key = jobLinkKey(jobLink);
  const all = await everyApplication();
  let matches = key && key.length >= 5 ? all.filter((job) => job.jobUrl && jobLinkKey(job.jobUrl) === key) : [];
  if (!matches.length && (hints.jobTitle || hints.company)) {
    const wantTitle = matchNorm(hints.jobTitle);
    const wantCompany = matchNorm(hints.company);
    if (wantTitle.length >= 3 && wantCompany.length >= 2) {
      const scored = all
        .map((job) => ({ job, score: labelScore(matchNorm(job.role), wantTitle) >= 2 && labelScore(matchNorm(job.company), wantCompany) >= 2 ? labelScore(matchNorm(job.role), wantTitle) + labelScore(matchNorm(job.company), wantCompany) : 0 }))
        .filter((s) => s.score)
        .sort((a, b) => b.score - a.score);
      if (scored.length && !(scored.length > 1 && scored[0].score === scored[1].score)) matches = [scored[0].job];
    }
  }
  if (!matches.length) return { ok: false, reason: 'no_match' };
  matches.sort((a, b) => Number(b.status === 'Draft') - Number(a.status === 'Draft') || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return loadApplication(await numberFor(matches[0].bidId), pageUrl);
}

async function searchRows(query) {
  const q = String(query || '').trim().toLowerCase();
  const all = await everyApplication();
  const owner = await tokenProfile().catch(() => null);
  const words = q.split(/[^a-z0-9&'#-]+/).filter(Boolean).slice(0, 6);
  const rows = (q ? all.filter((job) => words.every((w) => `#${job.number ?? ''} ${job.company} ${job.role}`.toLowerCase().includes(w))) : all).slice(0, 20);
  return Promise.all(
    rows.map(async (job) => ({
      id: await numberFor(job.bidId),
      number: job.number ?? null,
      company: job.company || '',
      jobTitle: job.role || '',
      profileId: owner?.id || 'romva',
      profileName: owner?.name || '',
      stage: stageOf(job.status),
      appliedAt: job.createdAt || '',
      hasResume: true,
      jobLink: job.jobUrl || '',
    })),
  );
}

// ---------------------------------------------------------------------------- Applied on romva.space
/** Applications this Chrome set to Applied (an Undo in the Autofill window puts them back to Draft). */
const markedHere = new Set();
const appliedListeners = new Set();

/** Told when an application becomes Applied (the auto-apply loop closes its tab and goes on). */
export function onApplied(listener) {
  appliedListeners.add(listener);
}

/**
 * The site said the application was sent: Applied on romva.space, as the
 * Applications page's status change does. Only from Draft: a status set by hand is kept.
 */
export async function markApplied(bidId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const status = await statusOf(bidId, { fresh: true });
      if (status === 'Applied') return { ok: true, status, text: 'Already Applied on romva.space.' };
      if (status !== 'Draft') return { ok: true, status, text: `Left as ${status} on romva.space.` };
      await api('/api/bids/bulk/status', { method: 'POST', body: { ids: [bidId], status: 'Applied' } });
      setStatus(bidId, 'Applied');
      markedHere.add(bidId);
      for (const listener of appliedListeners) listener(bidId);
      return { ok: true, status: 'Applied', text: 'Marked Applied on romva.space.' };
    } catch (error) {
      if (attempt) return { ok: false, status: '', text: `Could not mark it Applied on romva.space (${String(error.message).replace(/\.\s*$/, '')}): change it there yourself.` };
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  return { ok: false, status: '', text: '' };
}

/**
 * The job is closed (the page says so: Ashby's "Application submission is unavailable", "no longer
 * accepting applications"…): Expired on romva.space (the user, 2026-11-30). Only a Draft is changed;
 * an application already Applied (or further) is left as it is.
 */
export async function markExpired(bidId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const status = await statusOf(bidId, { fresh: true });
      if (status === 'Expired') return { ok: true, status, text: 'Already Expired on romva.space.' };
      if (status !== 'Draft') return { ok: true, status, text: `Left as ${status} on romva.space.` };
      await api('/api/bids/bulk/status', { method: 'POST', body: { ids: [bidId], status: 'Expired' } });
      setStatus(bidId, 'Expired');
      return { ok: true, status: 'Expired', text: 'Marked Expired on romva.space.' };
    } catch (error) {
      if (attempt) return { ok: false, status: '', text: `Could not mark it Expired on romva.space (${String(error.message).replace(/\.\s*$/, '')}): change it there yourself.` };
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  return { ok: false, status: '', text: '' };
}

async function undoApplied(bidId) {
  if (!markedHere.has(bidId)) return statusOf(bidId).catch(() => 'Applied');
  await api('/api/bids/bulk/status', { method: 'POST', body: { ids: [bidId], status: 'Draft' } });
  markedHere.delete(bidId);
  setStatus(bidId, 'Draft');
  return 'Draft';
}

// ---------------------------------------------------------------------------- the routes
function json(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: JSON.stringify(data ?? {}),
    error: status >= 400 ? String(data?.error || data?.message || `HTTP ${status}`) : undefined,
  };
}

function readBody(body) {
  if (body == null || body === '') return {};
  if (typeof body === 'object') return body;
  try {
    return JSON.parse(String(body));
  } catch {
    return {};
  }
}

async function route(method, path, params, body, pageUrl = '') {
  // The page's application
  if (method === 'GET' && path === '/api/autogen/answer-tasks') {
    const n = Number(params.get('applicationId') || '');
    if (n) return json(200, await loadApplication(n, pageUrl));
    const hints = { jobTitle: params.get('jobTitle') || '', company: params.get('company') || '' };
    return json(200, await matchByLink(params.get('jobLink') || '', hints, pageUrl));
  }
  if (method === 'GET' && path === '/api/autogen/answer-tasks/search') {
    return json(200, { rows: await searchRows(params.get('q') || '') });
  }

  // Answers typed on earlier pages of this application (a multi-page form)
  if (path === '/api/autogen/answer-tasks/saved') {
    const key = 'savedAnswers';
    const { [key]: all = {} } = await chrome.storage.local.get(key);
    if (method === 'GET') {
      const entry = all[String(Number(params.get('applicationId') || ''))];
      return json(200, { answers: entry?.answers ?? [], savedAt: entry?.savedAt ?? null });
    }
    if (method === 'POST') {
      const payload = readBody(body);
      const n = Number(payload.applicationId || '');
      if (!n) return json(400, { error: 'applicationId required' });
      const answers = (Array.isArray(payload.answers) ? payload.answers : [])
        .filter((item) => item && String(item.question || '').trim())
        .map((item) => ({ question: String(item.question).trim().slice(0, 600), element: String(item.element || 'text').slice(0, 40), value: item.value }));
      all[String(n)] = { answers, savedAt: new Date().toISOString() };
      // Only the last 300 applications' answers are kept.
      const keys = Object.keys(all).sort((a, b) => Number(a) - Number(b));
      for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete all[old];
      await chrome.storage.local.set({ [key]: all });
      return json(200, { ok: true, count: answers.length });
    }
  }

  // ChatGPT
  if (method === 'POST' && path === '/api/autogen/answer-tasks') {
    const payload = readBody(body);
    const n = Number(payload.applicationId || '');
    const prompt = String(payload.prompt || '').trim();
    const questions = Array.isArray(payload.questions) ? payload.questions : [];
    if (!n) return json(400, { error: 'applicationId is required.' });
    if (!prompt || !questions.length) return json(400, { error: 'A prompt and at least one question are required.' });
    const task = await ai.enqueue({ applicationId: n, prompt, questions });
    return json(200, { ok: true, task: { id: task.id, status: task.status, applicationId: n } });
  }
  const taskMatch = path.match(/^\/api\/autogen\/answer-tasks\/(\d+)$/);
  if (method === 'GET' && taskMatch) {
    const task = await ai.getTask(Number(taskMatch[1]));
    return task ? json(200, { task }) : json(404, { error: 'Task not found.' });
  }
  const cancelMatch = path.match(/^\/api\/autogen\/answer-tasks\/(\d+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    await ai.cancel(Number(cancelMatch[1]));
    return json(200, { ok: true });
  }

  // Files and status
  if (method === 'GET' && path === '/api/resume-db/download') {
    const bidId = await bidFor(params.get('id'));
    if (!bidId) return { ok: false, status: 404, text: '', error: 'Unknown application.' };
    const data = await dataFor(bidId);
    const file = params.get('kind') === 'cover' ? data.coverLetter : data.resume;
    if (!file?.base64) return { ok: false, status: 404, text: '', error: params.get('kind') === 'cover' ? 'romva.space has no cover letter PDF for this application.' : 'romva.space has no Resume PDF for this application.' };
    return { ok: true, status: 200, text: '', base64: file.base64, contentType: file.type || 'application/pdf', fileName: file.name || 'Resume.pdf' };
  }
  if (method === 'PATCH' && path === '/api/resume-db') {
    const payload = readBody(body);
    const n = Number(payload.rowIndex || payload.id || '');
    const bidId = await bidFor(n);
    if (!bidId) return json(400, { error: 'Unknown application.' });
    const stage = String(payload.pipelineStageId || 'applied');
    if (stage === 'applied') {
      const result = await markApplied(bidId);
      const data = await dataFor(bidId).catch(() => null);
      await note(`${result.ok ? 'Sent' : 'Sent, not marked'} — ${data?.company ?? ''} — ${data?.role ?? ''}. ${result.text}`, result.ok ? 'ok' : 'warn');
      if (!result.ok) return json(502, { error: result.text });
      return json(200, { ok: true, id: n, stage: stageOf(result.status), appliedAt: new Date().toISOString() });
    }
    const status = await undoApplied(bidId);
    return json(200, { ok: true, id: n, stage: stageOf(status), appliedAt: '' });
  }
  if (method === 'DELETE' && path === '/api/resume-db') {
    return json(400, { error: 'Delete applications on romva.space.' });
  }
  if (method === 'POST' && path === '/api/resume-db/generate-docs') {
    const payload = readBody(body);
    const bidId = await bidFor(payload.id || payload.applicationId);
    const data = bidId ? await dataFor(bidId, { fresh: true }) : null;
    return json(200, {
      ok: true,
      hasResumeFile: Boolean(data?.resume?.base64),
      hasCoverFile: Boolean(data?.coverLetter?.base64),
      coverSkipped: data?.coverLetter?.base64 ? null : 'romva.space has no cover letter for this application yet (the Resume maker makes it)',
      resumeFileName: data?.resume?.name || '',
      coverFileName: data?.coverLetter?.name || '',
    });
  }

  // The Profile
  if (method === 'GET' && path === '/api/profiles') {
    return json(200, { profiles: [await profileNow(null, pageUrl)] });
  }
  const profileMatch = path.match(/^\/api\/profiles\/([^/]+)$/);
  if (method === 'PATCH' && profileMatch) {
    const payload = readBody(body);
    const profileId = decodeURIComponent(profileMatch[1]);
    // "Save to profile" in the Autofill window: the new question and answer come first in its list
    // (the rest is the dashboard's). Saved on romva.space for every betaR on the Profile.
    const saved = payload.application_answers?.saved;
    if (Array.isArray(saved) && saved.length) {
      const owner = await tokenProfile().catch(() => null);
      if (owner?.id) {
        await defaults.addSaved(owner.id, { question: saved[0]?.question, answer: saved[0]?.answer, site: siteForUrl(pageUrl) });
      } else {
        const current = await answersFor(profileId);
        await saveAnswers(profileId, { ...current, saved });
      }
    }
    if (payload.promptKit != null || payload.autofillPromptKit != null) {
      const { [KIT_KEY]: kits = {} } = await chrome.storage.local.get(KIT_KEY);
      kits[profileId] = String(payload.autofillPromptKit ?? payload.promptKit ?? '');
      await chrome.storage.local.set({ [KIT_KEY]: kits });
    }
    return json(200, { profile: await profileNow(null, pageUrl) });
  }

  return json(404, { error: `betaR has no ${method} ${path}` });
}

/**
 * A backendFetch from the Autofill: { url, method, body, binary } →
 * { ok, status, text, base64?, contentType?, fileName?, error? }. `sender`: the page
 * (frame) that asks, for its job site.
 */
export async function handle(request, sender = null) {
  let parsed;
  try {
    parsed = new URL(String(request.url || ''));
  } catch {
    return json(400, { error: 'Invalid backend URL.' });
  }
  const path = (parsed.pathname || '').replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/')) return json(404, { error: 'Not an Autofill API path.' });
  try {
    return await route(String(request.method || 'GET').toUpperCase(), path, parsed.searchParams, request.body, String(sender?.url || sender?.tab?.url || ''));
  } catch (error) {
    return json(error.status === 401 ? 401 : 500, { error: String(error?.message || error) });
  }
}
