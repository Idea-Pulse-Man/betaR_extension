/**
 * betaR 2.9.0 — the Profile's question list (QUESTION-GROUPS-PLAN.md, phase 1): every question Study
 * met, grouped on romva.space, with this Profile's answers (Edit Profile → Questions). Downloaded
 * with the Profile's token and kept only in betaR's own storage (never shown here, no file): on
 * start, and every few minutes when romva.space says its version changed. The form rules fill from
 * it first (autofill/betar-rules.js, `profileQa`); a technical question is never on it (AI answers
 * it for each job from the Resume).
 *
 *   storage.local `profileQuestions`: { [profileId]: { version, items: [{ question, answer, group }],
 *                                       technical: [question], loadedAt, checkedAt, error } }
 */

import { api, within } from './romva.js';

const KEY = 'profileQuestions';
/** How often the version is asked (the alarm, and a form older than this). */
export const CHECK_MS = 3 * 60_000;

const text = (value) => String(value ?? '').trim();

async function readAll() {
  const all = (await chrome.storage.local.get(KEY))[KEY];
  return all && typeof all === 'object' ? all : {};
}

async function readOne(profileId) {
  const one = (await readAll())[String(profileId)];
  return one && typeof one === 'object' ? one : { version: '', items: [], technical: [], loadedAt: 0, checkedAt: 0, error: '' };
}

async function writeOne(profileId, copy) {
  const all = await readAll();
  all[String(profileId)] = copy;
  await chrome.storage.local.set({ [KEY]: all });
}

const cleanItems = (items) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({ question: text(item?.question).slice(0, 600), answer: Array.isArray(item?.answer) ? item.answer.map(text).filter(Boolean) : text(item?.answer), group: text(item?.group) }))
    .filter((item) => item.question && (Array.isArray(item.answer) ? item.answer.length : item.answer));

/**
 * Asks romva.space for this Profile's list: only its version when nothing changed (same: true),
 * else the whole list. Never throws: on a failure the copy here stays as it was.
 */
export async function refresh(profileId) {
  if (!profileId) return null;
  const copy = await readOne(profileId);
  try {
    const query = copy.version && copy.loadedAt ? `?version=${encodeURIComponent(copy.version)}` : '';
    const result = await api(`/api/profiles/${encodeURIComponent(profileId)}/questions/betar${query}`);
    const now = Date.now();
    const next = result?.same
      ? { ...copy, checkedAt: now, error: '' }
      : { version: text(result?.version), items: cleanItems(result?.items), technical: (Array.isArray(result?.technical) ? result.technical : []).map(text).filter(Boolean).slice(0, 5000), loadedAt: now, checkedAt: now, error: '' };
    await writeOne(profileId, next);
    return next;
  } catch (error) {
    // An older romva.space (no question list yet: 404) or no connection: the copy here as it is.
    await writeOne(profileId, { ...copy, checkedAt: Date.now(), error: String(error?.message || error).slice(0, 200) });
    return copy;
  }
}

/** The answers for a form: the copy here (checked again first when older than a few minutes). */
export async function answersFor(profileId) {
  if (!profileId) return [];
  let copy = await readOne(profileId);
  if (!copy.checkedAt) copy = (await within(refresh(profileId), 6000).catch(() => null)) ?? copy;
  else if (Date.now() - copy.checkedAt > CHECK_MS) void refresh(profileId);
  return copy.items.map(({ question, answer }) => ({ question, answer }));
}

/** How many answers betaR holds for the Profile (the dashboard's line). */
export async function summary(profileId) {
  const copy = await readOne(profileId);
  return { answers: copy.items.length, technical: copy.technical.length, loadedAt: copy.loadedAt, checkedAt: copy.checkedAt, error: copy.error };
}
