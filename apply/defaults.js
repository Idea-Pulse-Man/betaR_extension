/**
 * betaR — the Profile's shared answer defaults, as kept on romva.space (the background only).
 *
 * betaR 3.0.0 (QUESTION-GROUPS-PLAN phase 2, the user 2026-12-12: "remove all before qa on betaR, and
 * get them from the server"): betaR keeps no Q&A of its own and edits none. romva.space keeps, per
 * Profile, one document (apply/defaults-doc.js: the common answers, the default questions, each job
 * site's Auto-submit / Dry run / Off — set on romva.space → Edit Profile → Job sites), the saved
 * answers and the job-site password; the Questions tab keeps the Profile's own answers
 * (apply/profile-questions.js). This Chrome keeps only a hidden copy (chrome.storage.local
 * "sharedDefaults", by Profile), so forms are filled at once and while romva.space cannot be reached:
 *
 * - Loaded when the token is pasted, when romva.space says it changed (the live stream,
 *   apply/question-live.js), every 15 minutes, and before each auto-apply job.
 * - What a bidder saves in the Autofill window (Study, "Save to profile") and ChatGPT's answers that
 *   are the same for every job go to the Profile's Questions (saveAnswers), never into this copy.
 * - Kept from before, so nothing is lost on the way: a Profile with no document yet gets its first one
 *   (this Chrome's 1.2.0 Answers or the confirmed answers with the Profile's own), and a change or a
 *   saved answer an older betaR could not send yet goes up. A change refused because the document
 *   changed meanwhile is dropped: romva.space's is the Profile's.
 */

import { api, within } from './romva.js';
import { localAnswers } from './answers.js';
import { applyPicks, cleanAnswer, docFromLocal, effectiveAnswers, normalizeDoc, questionKey, reviewClash } from './defaults-doc.js';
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
  // A clash an older betaR left for its Defaults tab: romva.space's answers are the Profile's.
  if (copy.conflict) {
    copy.conflict = null;
    copy.pending = null;
  }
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

// ---------------------------------------------------------------------------- left from an older betaR
/** Sends a change an older betaR left waiting here. A 409: merged and sent again when nothing clashes, else dropped. */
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
        // Both changed the same answers: romva.space's are the Profile's (betaR has no Defaults tab to choose on).
        copy.pending = null;
        copy.conflict = null;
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

/** One page's questions (Study): romva.space keeps them while Study is on for the site there too. */
export function addLearned(profileId, { site, job = '', fields }) {
  return api(path(profileId, '/apply-defaults/learned'), { method: 'POST', body: { site, job: text(job).slice(0, 200), fields } });
}

/**
 * Answers a bidder chose in the Autofill window (Study, "Save to profile": `edited`, over any answer)
 * or ChatGPT's answers that are the same for every job (`forms`: only where the Profile has none):
 * they become the Profile's own answers on romva.space (Edit Profile → Questions), and this Chrome's
 * copy of that list is loaded again at once. → { saved, skipped }
 */
export async function saveAnswers(profileId, { site = 'other', job = '', origin = 'edited', items = [] }) {
  const list = (Array.isArray(items) ? items : [])
    .map((item) => ({
      question: text(item?.question).slice(0, 600),
      answer: cleanAnswer(item?.answer),
      element: text(item?.element).slice(0, 40),
      options: (Array.isArray(item?.options) ? item.options : []).map((option) => text(option).slice(0, 300)).filter(Boolean).slice(0, 60),
    }))
    // A technical question is never saved (the user, 2026-12-01): AI answers it for each job.
    .filter((item) => item.question && (Array.isArray(item.answer) ? item.answer.length : item.answer) && !isTechQuestion(item.question))
    .slice(0, 50);
  if (!list.length) return { saved: 0, skipped: [] };
  const result = await api(path(profileId, '/questions/save'), {
    method: 'POST',
    body: { site: text(site) || 'other', job: text(job).slice(0, 200), origin: origin === 'forms' ? 'forms' : 'edited', worker: await computerName(), items: list },
  });
  await profileQuestions.refresh(profileId).catch(() => undefined);
  return { saved: Number(result?.saved) || 0, skipped: Array.isArray(result?.skipped) ? result.skipped : [] };
}
