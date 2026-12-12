/**
 * betaR — the Profile's shared answer defaults, kept in step with romva.space
 * (the background only; the dashboard asks through messages).
 *
 * romva.space keeps one document per Profile (apply/defaults-doc.js), its
 * History, the saved answers and the job-site password (encrypted, apart). This
 * Chrome keeps a copy (chrome.storage.local "sharedDefaults", by Profile), so
 * forms are filled at once and while romva.space cannot be reached:
 *
 * - Loaded when the token is pasted, every 15 minutes, before each auto-apply
 *   job, and when the dashboard's Defaults tab opens.
 * - A save names the version it was made on. Saved meanwhile by someone else
 *   (409): what only one of the two changed is merged and saved again by
 *   itself; answers both changed wait for a choice on the Defaults tab
 *   (`conflict`). Not reachable: the change waits here (`pending`, "not sent
 *   yet") and is used meanwhile.
 * - Saved answers ("Save to profile" in the Autofill window) go up at once,
 *   apart from the document (never a clash); the password too.
 * - The first time (romva.space has none): this Chrome's betaR 1.2.0 Answers
 *   (or the confirmed answers with the Profile's own) go up as version 1, with
 *   1.2.0's password and saved answers.
 * - An older romva.space without these calls (`serverMissing`): everything is
 *   kept in this Chrome, as in 1.2.0, and goes up once it has them.
 */

import { api, within } from './romva.js';
import { localAnswers } from './answers.js';
import { applyPicks, cleanAnswer, docFromLocal, effectiveAnswers, normalizeDoc, questionKey, reviewClash, studyInto, summarize } from './defaults-doc.js';
import { personalFromProfile, SITE_IDS } from './site-forms.js';
import { isTechQuestion } from './study.js';
import * as profileQuestions from './profile-questions.js';

const KEY = 'sharedDefaults';
/** A copy older than this is loaded again (and before each auto-apply job). */
export const REFRESH_MS = 15 * 60_000;
/** After a failed load, the next try waits this long (unless asked for). */
const RETRY_MS = 60_000;

const J = (value) => JSON.stringify(value ?? null);
const text = (value) => String(value ?? '').trim();

let computerName = async () => {
  const { makerWorker } = await chrome.storage.local.get('makerWorker');
  return String(makerWorker || 'chrome');
};
/** How History names this computer (maker.js's workerName: "chrome · 0fde9aef"). */
export function useComputerName(fn) {
  computerName = async () => String((await fn().catch(() => '')) || 'chrome');
}

export function blankCopy() {
  return {
    version: 0, // romva.space's version this copy has (0: none there yet)
    savedAt: null,
    savedBy: '',
    doc: null, // romva.space's document at `version`
    saved: [], // the saved answers ({ id, question, answer, site, savedBy, at })
    seed: {}, // the Profile's own job-form answers (for a first document)
    hasPassword: false,
    password: '',
    passwordPending: false, // set here, not sent yet
    profileInfo: null, // the Profile's personal info (PERSONAL_FIELDS keys)
    loadedAt: 0,
    triedAt: 0,
    serverMissing: false, // romva.space has no apply-defaults calls (it needs its update)
    error: '',
    pending: null, // { doc, base, baseVersion, summary, at, first? }: saved here, not on romva.space yet
    conflict: null, // { version, savedAt, savedBy, doc, here?, previous? }: answers both changed
    migrated: false, // 1.2.0's password and saved answers were moved up
    savedQueue: [], // saved answers not sent yet
  };
}

async function readCopy(profileId) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  return { ...blankCopy(), ...(all[String(profileId)] ?? {}) };
}

async function writeCopy(profileId, copy) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  all[String(profileId)] = copy;
  await chrome.storage.local.set({ [KEY]: all });
}

/** One change at a time per Profile (loads, saves and saved answers from many tabs). */
const chains = new Map();
function locked(profileId, task) {
  const key = String(profileId);
  const run = (chains.get(key) ?? Promise.resolve()).then(task, task);
  chains.set(key, run.catch(() => undefined));
  return run;
}

const path = (profileId, rest = '') => `/api/profiles/${encodeURIComponent(profileId)}${rest}`;

/** romva.space without these calls: an older version (404 "No route…"), or one whose token rules do not have them yet (403). */
export function missingServer(error) {
  return (error?.status === 404 && /no route matches/i.test(error.message)) || (error?.status === 403 && /own profile/i.test(error.message));
}

/** The document forms get: the one not sent yet, else romva.space's, else the first one (1.2.0's or the confirmed answers). */
export function workingDoc(copy, local) {
  if (copy.pending?.doc) return normalizeDoc(copy.pending.doc);
  if (copy.doc) return normalizeDoc(copy.doc);
  return docFromLocal(local, copy.seed);
}

// ---------------------------------------------------------------------------- loading
/** The copy, loaded again from romva.space when older than 15 minutes (or `force`). */
export function load(profileId, { force = false } = {}) {
  return locked(profileId, () => loadNow(profileId, force));
}

async function loadNow(profileId, force) {
  let copy = await readCopy(profileId);
  const due = force || !copy.loadedAt || Date.now() - copy.loadedAt > REFRESH_MS;
  if (!due || (!force && Date.now() - copy.triedAt < RETRY_MS)) return copy;
  copy.triedAt = Date.now();
  let data;
  try {
    data = await api(path(profileId, '/apply-defaults'));
  } catch (error) {
    copy.serverMissing = missingServer(error);
    copy.error = copy.serverMissing ? '' : error.message;
    await writeCopy(profileId, copy);
    return copy;
  }
  Object.assign(copy, {
    version: Number(data?.version) || 0,
    savedAt: data?.savedAt ?? null,
    savedBy: String(data?.savedBy ?? ''),
    doc: data?.defaults ? normalizeDoc(data.defaults) : null,
    saved: Array.isArray(data?.saved) ? data.saved : [],
    seed: data?.seed && typeof data.seed === 'object' ? data.seed : {},
    hasPassword: Boolean(data?.hasJobSitePassword),
    loadedAt: Date.now(),
    serverMissing: false,
    error: '',
  });
  const profile = await api(path(profileId)).catch(() => null);
  if (profile) copy.profileInfo = personalFromProfile(profile.profile ?? profile);
  const local = await localAnswers(profileId);
  const computer = await computerName();

  // The job-site password: one set here while romva.space was unreachable goes up; else romva.space's.
  if (copy.passwordPending) {
    await api(path(profileId, '/job-site-password'), { method: 'PUT', body: { password: copy.password } })
      .then(() => {
        copy.passwordPending = false;
        copy.hasPassword = Boolean(copy.password);
      })
      .catch(() => undefined);
  } else if (copy.hasPassword) {
    const got = await api(path(profileId, '/job-site-password')).catch(() => null);
    if (got) copy.password = String(got.password ?? '');
  } else {
    copy.password = '';
  }

  // Once: this Chrome's 1.2.0 password and saved answers move up (its answers go up as version 1 below).
  if (!copy.migrated) {
    const localPassword = typeof local?.account?.password === 'string' ? local.account.password : '';
    if (!copy.hasPassword && localPassword) {
      copy.password = localPassword;
      await api(path(profileId, '/job-site-password'), { method: 'PUT', body: { password: localPassword } })
        .then(() => {
          copy.hasPassword = true;
        })
        .catch(() => {
          copy.passwordPending = true;
        });
    }
    const known = new Set(copy.saved.map((item) => questionKey(item.question)));
    for (const item of (Array.isArray(local?.saved) ? local.saved : []).slice(0, 200)) {
      if (!text(item?.question) || known.has(questionKey(item.question))) continue;
      known.add(questionKey(item.question));
      copy.savedQueue.push({ question: text(item.question), answer: cleanAnswer(item.answer), site: '' });
    }
    copy.migrated = true;
  }
  await flushSaved(profileId, copy, computer);

  // romva.space has none yet: the first answers go up as version 1.
  if (copy.version === 0 && !copy.pending) {
    copy.pending = {
      doc: docFromLocal(local, copy.seed),
      base: null,
      baseVersion: 0,
      summary: local ? 'First answers: betaR 1.2.0’s Answers from this Chrome' : 'First answers: the confirmed answers and the Profile’s own',
      at: Date.now(),
      first: true,
    };
  }
  await writeCopy(profileId, copy);
  if (copy.pending && !copy.conflict) copy = await pushNow(profileId, copy);
  return copy;
}

/** The copy now: loaded first when there is none; else as it is (loaded again in the background when old). */
async function current(profileId) {
  const copy = await readCopy(profileId);
  if (copy.loadedAt || copy.triedAt) {
    if (Date.now() - copy.loadedAt > REFRESH_MS) void load(profileId).catch(() => undefined);
    return copy;
  }
  return within(load(profileId), 8000).catch(() => copy);
}

// ---------------------------------------------------------------------------- saving
/** Sends the change waiting here. A 409: merged and sent again when nothing clashes, else `conflict`. */
async function pushNow(profileId, copy, retried = false) {
  const pending = copy.pending;
  if (!pending) return copy;
  try {
    const result = await api(path(profileId, '/apply-defaults'), {
      method: 'PUT',
      body: { baseVersion: pending.baseVersion, defaults: normalizeDoc(pending.doc), summary: text(pending.summary).slice(0, 300), computer: await computerName() },
    });
    Object.assign(copy, {
      version: result.version,
      savedAt: result.savedAt,
      savedBy: result.savedBy,
      doc: normalizeDoc(pending.doc),
      pending: null,
      conflict: null,
      error: '',
      serverMissing: false,
      loadedAt: Date.now(),
    });
  } catch (error) {
    if (error.status === 409 && error.data) {
      const theirs = normalizeDoc(error.data.defaults ?? {});
      Object.assign(copy, {
        version: Number(error.data.version) || 0,
        savedAt: error.data.savedAt ?? null,
        savedBy: String(error.data.savedBy ?? ''),
        doc: error.data.defaults ? theirs : null,
        loadedAt: Date.now(),
        error: '',
      });
      if (pending.first) {
        // Another computer's first answers came first: theirs are the Profile's.
        copy.pending = null;
        copy.conflict = null;
      } else {
        const clash = reviewClash(pending.base ?? normalizeDoc({}), pending.doc, theirs);
        if (!clash.both.length && !retried) {
          copy.pending = { ...pending, doc: applyPicks(clash), base: theirs, baseVersion: copy.version };
          return pushNow(profileId, copy, true);
        }
        copy.conflict = { version: copy.version, savedAt: copy.savedAt, savedBy: copy.savedBy, doc: theirs };
      }
    } else if (missingServer(error)) {
      copy.serverMissing = true;
      copy.error = '';
    } else {
      copy.error = error.message;
    }
  }
  await writeCopy(profileId, copy);
  return copy;
}

/**
 * The Defaults tab's Save: `doc` as changed from `base` (what the tab showed). When the
 * answers changed underneath meanwhile, the two are merged; answers both changed are a
 * `conflict` to choose from.
 */
export function save(profileId, { doc, base, summary = '' }) {
  return locked(profileId, () => saveNow(profileId, doc, base, summary));
}

async function saveNow(profileId, doc, base, summary) {
  const copy = await readCopy(profileId);
  const local = await localAnswers(profileId);
  const now = workingDoc(copy, local);
  const from = copy.pending ? { base: copy.pending.base, baseVersion: copy.pending.baseVersion } : { base: copy.doc, baseVersion: copy.version };
  let mine = normalizeDoc(doc);
  const edited = base ? normalizeDoc(base) : now;
  if (J(edited) !== J(now)) {
    const clash = reviewClash(edited, mine, now);
    if (clash.both.length) {
      copy.conflict = { version: from.baseVersion, savedAt: copy.savedAt, savedBy: copy.savedBy, doc: now, here: true, previous: copy.pending ?? null };
      copy.pending = { doc: mine, base: edited, baseVersion: from.baseVersion, summary: text(summary) || summarize(edited, mine), at: Date.now() };
      await writeCopy(profileId, copy);
      return copy;
    }
    mine = applyPicks(clash);
  }
  copy.pending = { doc: mine, base: from.base, baseVersion: from.baseVersion, summary: (text(summary) || summarize(now, mine)).slice(0, 300), at: Date.now() };
  copy.conflict = null;
  await writeCopy(profileId, copy);
  return pushNow(profileId, copy);
}

/**
 * The Autofill window's Study: the ticked questions and their answers go into the Q&A, for
 * this site only (`scope` 'site') or for every site ('all'), saved on romva.space as a new
 * version for every betaR on the Profile. For every site, a saved answer to the same question
 * ("Save to profile", asked before the Q&A) goes, so it cannot answer otherwise.
 * { added, updated, saved: 'sent' | 'waiting' | 'clash', error }.
 */
export async function study(profileId, { siteId, scope, items }) {
  await current(profileId);
  const result = await locked(profileId, async () => {
    const copy = await readCopy(profileId);
    const now = workingDoc(copy, await localAnswers(profileId));
    const made = studyInto(now, { siteId, scope, items });
    if (!made.added && !made.updated) return { added: 0, updated: 0, tech: made.tech, saved: 'sent', error: '' };
    const after = await saveNow(profileId, made.doc, now, made.summary);
    const saved = after.conflict ? 'clash' : after.pending ? 'waiting' : 'sent';
    return { added: made.added, updated: made.updated, tech: made.tech, saved, error: after.error || '' };
  });
  if (scope === 'all' && (result.added || result.updated)) {
    const keys = new Set((items ?? []).map((item) => questionKey(item?.question)).filter(Boolean));
    const copy = await readCopy(profileId);
    for (const row of copy.saved.filter((item) => keys.has(questionKey(item.question)))) await deleteSaved(profileId, row.id).catch(() => undefined);
  }
  return result;
}

/** After a clash: `doc` (the answers chosen) is saved; `drop` keeps romva.space's and drops the change made here. */
export function resolve(profileId, { doc = null, drop = false } = {}) {
  return locked(profileId, async () => {
    const copy = await readCopy(profileId);
    const conflict = copy.conflict;
    if (!conflict) return copy;
    if (drop) {
      copy.pending = conflict.here ? conflict.previous ?? null : null;
      copy.conflict = null;
      await writeCopy(profileId, copy);
      return copy;
    }
    const from = conflict.here
      ? { base: conflict.previous?.base ?? copy.doc, baseVersion: conflict.previous?.baseVersion ?? copy.version }
      : { base: conflict.doc, baseVersion: conflict.version };
    const chosen = normalizeDoc(doc ?? copy.pending?.doc);
    copy.pending = { doc: chosen, base: from.base, baseVersion: from.baseVersion, summary: `After a clash: ${summarize(conflict.doc, chosen)}`.slice(0, 300), at: Date.now() };
    copy.conflict = null;
    await writeCopy(profileId, copy);
    return pushNow(profileId, copy);
  });
}

/** Tries again to send what waits here (the dashboard's Retry). */
export function retry(profileId) {
  return locked(profileId, async () => {
    let copy = await readCopy(profileId);
    copy.triedAt = 0;
    await writeCopy(profileId, copy);
    copy = await loadNow(profileId, true);
    return copy;
  });
}

// ---------------------------------------------------------------------------- saved answers, password
async function flushSaved(profileId, copy, computer) {
  const queue = Array.isArray(copy.savedQueue) ? copy.savedQueue : [];
  copy.savedQueue = [];
  for (const entry of queue) {
    try {
      const row = await api(path(profileId, '/apply-defaults/saved'), { method: 'POST', body: { ...entry, computer } });
      copy.saved = [row, ...copy.saved.filter((item) => item.id !== row.id && questionKey(item.question) !== questionKey(row.question))];
    } catch {
      copy.savedQueue.push(entry);
    }
  }
}

/** "Save to profile" in the Autofill window: one question and its answer, for every betaR on the Profile. */
export function addSaved(profileId, { question, answer, site = '' }) {
  return locked(profileId, async () => {
    const copy = await readCopy(profileId);
    const entry = { question: text(question).slice(0, 600), answer: cleanAnswer(answer), site: text(site).slice(0, 40) };
    // A technical question is never saved (the user, 2026-12-01): ChatGPT answers it for each job.
    if (!entry.question || isTechQuestion(entry.question)) return copy;
    const same = (item) => questionKey(item.question) === questionKey(entry.question);
    try {
      const row = await api(path(profileId, '/apply-defaults/saved'), { method: 'POST', body: { ...entry, computer: await computerName() } });
      copy.saved = [row, ...copy.saved.filter((item) => item.id !== row.id && !same(item))];
    } catch (error) {
      // Used here at once, sent when romva.space answers.
      copy.savedQueue = [...(copy.savedQueue ?? []).filter((item) => !same(item)), entry];
      copy.saved = [{ id: `local-${Date.now()}`, ...entry, savedBy: 'this computer (not sent yet)', at: new Date().toISOString() }, ...copy.saved.filter((item) => !same(item))];
      if (missingServer(error)) copy.serverMissing = true;
      else copy.error = error.message;
    }
    await writeCopy(profileId, copy);
    return copy;
  });
}

export function deleteSaved(profileId, id) {
  return locked(profileId, async () => {
    const copy = await readCopy(profileId);
    const item = copy.saved.find((row) => row.id === id);
    if (!item) return copy;
    if (!String(id).startsWith('local-')) {
      try {
        await api(path(profileId, `/apply-defaults/saved/${encodeURIComponent(id)}`), { method: 'DELETE' });
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    copy.saved = copy.saved.filter((row) => row.id !== id);
    copy.savedQueue = (copy.savedQueue ?? []).filter((row) => questionKey(row.question) !== questionKey(item.question));
    await writeCopy(profileId, copy);
    return copy;
  });
}

/** The job-site password ("" removes it): on romva.space, encrypted; here until it can be sent. */
export function setPassword(profileId, password) {
  return locked(profileId, async () => {
    const copy = await readCopy(profileId);
    const value = String(password ?? '').slice(0, 128);
    copy.password = value;
    try {
      await api(path(profileId, '/job-site-password'), { method: 'PUT', body: { password: value } });
      copy.hasPassword = Boolean(value);
      copy.passwordPending = false;
    } catch (error) {
      copy.passwordPending = true;
      if (missingServer(error)) copy.serverMissing = true;
      else copy.error = error.message;
    }
    await writeCopy(profileId, copy);
    return copy;
  });
}

export async function history(profileId) {
  return api(path(profileId, '/apply-defaults/history'));
}

// ---------------------------------------------------------------------------- what forms get
/**
 * The answers for a page on `siteId` (apply/answers.js profileFor takes them): the common
 * answers with the site's own over them, the Q&A, the site's questions, the personal
 * changes, the saved answers and the job-site password.
 */
export async function answersForSite(profileId, siteId) {
  const copy = await current(profileId);
  const local = await localAnswers(profileId);
  const answers = effectiveAnswers(workingDoc(copy, local), siteId);
  // Before the first sync, 1.2.0's own password and saved answers (they move up with it).
  const localPassword = !copy.migrated && typeof local?.account?.password === 'string' ? local.account.password : '';
  answers.account = { password: copy.password || localPassword };
  const localSaved = !copy.migrated && Array.isArray(local?.saved) ? local.saved : [];
  answers.saved = [...copy.saved, ...localSaved].map((item) => ({ question: item.question, answer: item.answer }));
  // betaR 2.9.0: the Profile's question list from romva.space (Edit Profile → Questions), filled first.
  answers.profileQa = await profileQuestions.answersFor(profileId).catch(() => []);
  return answers;
}

/** A site's Auto-submit switch: 'on', 'dry' or 'off'. */
export async function autoSubmitFor(profileId, siteId) {
  const copy = await current(profileId);
  const doc = workingDoc(copy, await localAnswers(profileId));
  return doc.sites[SITE_IDS.includes(siteId) ? siteId : 'other'].autoSubmit;
}

/** Study on a site: the questions auto apply meets on its forms go to romva.space. */
export async function studyFor(profileId, siteId) {
  const copy = await current(profileId);
  const doc = workingDoc(copy, await localAnswers(profileId));
  return doc.sites[SITE_IDS.includes(siteId) ? siteId : 'other'].study === true;
}

/** One page's questions (Study): romva.space keeps them while Study is on for the site there too. */
export function addLearned(profileId, { site, job = '', fields }) {
  return api(path(profileId, '/apply-defaults/learned'), { method: 'POST', body: { site, job: text(job).slice(0, 200), fields } });
}

/** The questions Study kept (one site's, or every site's). */
export function learned(profileId, site = '') {
  return api(path(profileId, `/apply-defaults/learned${site ? `?site=${encodeURIComponent(site)}` : ''}`));
}

export function setLearnedDismissed(profileId, id, dismissed) {
  return api(path(profileId, `/apply-defaults/learned/${encodeURIComponent(id)}`), { method: 'PATCH', body: { dismissed: Boolean(dismissed) } });
}

export function deleteLearned(profileId, id) {
  return api(path(profileId, `/apply-defaults/learned/${encodeURIComponent(id)}`), { method: 'DELETE' });
}

/** For the dashboard's Defaults tab: the copy, the document forms get now, and this computer's name. */
export async function view(profileId, { force = false } = {}) {
  const copy = force ? await load(profileId, { force: true }) : await current(profileId);
  const local = await localAnswers(profileId);
  return { ...copy, working: workingDoc(copy, local), hasLocal: Boolean(local), computer: await computerName() };
}
