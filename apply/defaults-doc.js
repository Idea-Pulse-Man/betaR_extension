/**
 * betaR — the shared answer defaults document (schema 1), as kept on
 * romva.space (GET/PUT /api/profiles/:id/apply-defaults): one per Profile,
 * the same for every betaR on it.
 *
 *   personal  form-only changes to the Profile's own details ({ city: "San Mateo" })
 *   allSites  the common answers, by group: questions, eeo, education, remote, more
 *   qa        the questions and answers for every site: the built-in ones (DEFAULT_QA) with
 *             their answers, then those a bidder added
 *   sites     per job site: autoSubmit (on / dry / off), study (on unless false — studyDefault 'on'; true: auto apply keeps the
 *             questions it meets on the site's forms, as possible Q&A), the answers that differ there
 *             ("questions.howDidYouHear", "qa.referred", "qa.wd.phoneDevice"), and the
 *             questions only it asks that a bidder added (qa)
 *
 * The job-site password and the saved answers are kept apart on romva.space, never here.
 * Pure functions (no extension APIs): used by the background, the dashboard and the tests.
 */

import { DEFAULT_ANSWERS, EDUCATION_FIELDS, EEO_FIELDS, MORE_FIELDS, QUESTION_FIELDS, REMOTE_FIELDS, normalizeAnswers } from './answers.js';
import { isTechQuestion } from './study.js';
import { AUTO_SUBMIT, DEFAULT_AUTO_SUBMIT, DEFAULT_QA, PERSONAL_FIELDS, SITES, SITE_DEFAULTS, SITE_IDS, SITE_QA, siteName } from './site-forms.js';

/** The common answer groups kept in `allSites`, with their fields (apply/answers.js). */
export const GROUPS = [
  ['questions', 'Work eligibility', QUESTION_FIELDS],
  ['eeo', 'Voluntary EEO', EEO_FIELDS],
  ['education', 'Education', EDUCATION_FIELDS],
  ['remote', 'Remote work', REMOTE_FIELDS],
  ['more', 'More', MORE_FIELDS],
];
const FIELD = new Map(GROUPS.flatMap(([group, , fields]) => fields.map((field) => [`${group}.${field.key}`, field])));
/** A common answer's field ({ key, label, options? }), by "group.key". */
export const commonField = (key) => FIELD.get(key) ?? null;

const KEY = /^[A-Za-z0-9_.-]{1,80}$/;
const QA_BY_ID = new Map(DEFAULT_QA.map((entry) => [entry.id, entry]));
export const builtInQa = (id) => QA_BY_ID.get(id) ?? null;
const siteQaById = (siteId, id) => (SITE_QA[siteId] ?? []).find((entry) => entry.id === id) ?? null;

const J = (value) => JSON.stringify(value ?? null);
const text = (value) => String(value ?? '').trim();

/** An answer as kept: text (up to 4000 characters) or a list of choices. */
export function cleanAnswer(value) {
  if (Array.isArray(value)) return value.map((item) => text(item).slice(0, 300)).filter(Boolean).slice(0, 50);
  return text(value).slice(0, 4000);
}

/** A question in lower case without punctuation (romva.space keeps one saved answer per such key). */
export function questionKey(question) {
  return String(question ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

/** A new id for a question a bidder adds ("u-3f9c1a2b"). */
export const newQaId = () => `u-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`).replace(/-/g, '').slice(0, 10)}`;

function cleanQaList(list, isBuiltIn) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const id = text(item?.id);
    if (!KEY.test(id) || seen.has(id) || isBuiltIn(id) || !text(item?.question)) continue;
    seen.add(id);
    out.push({ id, question: text(item.question).slice(0, 600), answer: cleanAnswer(item.answer) });
  }
  return out.slice(0, 200);
}

/** Whether `key` may be one of a site's own answers. */
function overrideAllowed(key, siteId, userQa, siteQa) {
  if (key.startsWith('qa.')) {
    const id = key.slice(3);
    return QA_BY_ID.has(id) || userQa.some((entry) => entry.id === id) || Boolean(siteQaById(siteId, id)) || siteQa.some((entry) => entry.id === id);
  }
  return FIELD.has(key);
}

/** The value as the field takes it: one of its options (case aside), else null. */
function fieldValue(field, value) {
  if (!field?.options) return cleanAnswer(value);
  const want = text(value).toLowerCase();
  return field.options.find((option) => option.toLowerCase() === want) ?? null;
}

/** `studyDefault`: Study is on for a site unless its `study` is false (betaR 2.6.0). */
export const STUDY_DEFAULT = 'on';

/** Every part present and within bounds; built-in questions in their order, with the document's answers. */
export function normalizeDoc(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const set = normalizeAnswers({ ...(src.allSites && typeof src.allSites === 'object' ? src.allSites : {}) });
  const allSites = Object.fromEntries(GROUPS.map(([group]) => [group, { ...set[group] }]));

  const personal = {};
  for (const field of PERSONAL_FIELDS) {
    const value = src.personal?.[field.key];
    if (typeof value === 'string' && value.trim()) personal[field.key] = value.trim().slice(0, 500);
  }

  const given = new Map();
  for (const item of Array.isArray(src.qa) ? src.qa : []) if (item && QA_BY_ID.has(item.id) && !given.has(item.id)) given.set(item.id, item);
  const qa = DEFAULT_QA.map((entry) => ({ id: entry.id, question: entry.question, answer: given.has(entry.id) ? cleanAnswer(given.get(entry.id).answer) : entry.answer }));
  const userQa = cleanQaList(src.qa, (id) => QA_BY_ID.has(id));
  qa.push(...userQa);

  // Study is on unless switched off (betaR 2.6.0, the user 2026-12-01: "save the step and questions").
  // A document from before (no studyDefault) said "off" for every site never switched on: all on now.
  const studyDefaultOn = src.studyDefault === STUDY_DEFAULT;
  const sites = {};
  for (const id of SITE_IDS) {
    const site = src.sites?.[id] && typeof src.sites[id] === 'object' ? src.sites[id] : {};
    const own = cleanQaList(site.qa, (qaId) => Boolean(siteQaById(id, qaId)) || QA_BY_ID.has(qaId));
    const answers = {};
    for (const [key, value] of Object.entries(site.answers && typeof site.answers === 'object' ? site.answers : {})) {
      if (!KEY.test(key) || !overrideAllowed(key, id, userQa, own)) continue;
      const field = FIELD.get(key);
      const kept = field ? (text(value) === '' ? '' : fieldValue(field, value)) : cleanAnswer(value);
      if (kept !== null) answers[key] = kept;
    }
    sites[id] = {
      autoSubmit: AUTO_SUBMIT.includes(site.autoSubmit) ? site.autoSubmit : DEFAULT_AUTO_SUBMIT,
      study: studyDefaultOn ? site.study !== false : true,
      answers,
      ...(own.length ? { qa: own } : {}),
    };
  }
  return { schema: 1, studyDefault: STUDY_DEFAULT, personal, allSites, qa, sites };
}

/**
 * The answers for one site, in the shape apply/answers.js profileFor takes: the common
 * groups with this site's own answers over them, the Q&A (with this site's answers), the
 * questions only this site asks, the personal changes, and the site's Auto-submit switch.
 */
export function effectiveAnswers(doc, siteId = 'other') {
  const d = normalizeDoc(doc);
  const id = SITE_IDS.includes(siteId) ? siteId : 'other';
  const site = d.sites[id];
  const merged = structuredClone(d.allSites);
  const into = (key, value) => {
    const dot = key.indexOf('.');
    const group = key.slice(0, dot);
    const name = key.slice(dot + 1);
    if (!merged[group] || !(name in merged[group])) return false;
    merged[group][name] = value;
    return true;
  };
  // What the site's forms are known to take there, while no bidder has set its own.
  for (const [key, value] of Object.entries(SITE_DEFAULTS[id] ?? {})) into(key, value);
  const siteSet = [];
  for (const [key, value] of Object.entries(site.answers)) {
    if (key.startsWith('qa.')) continue;
    if (into(key, value)) siteSet.push(key);
  }
  const set = normalizeAnswers(merged);
  const own = (qaId, fallback) => (`qa.${qaId}` in site.answers ? site.answers[`qa.${qaId}`] : fallback);
  const qa = d.qa.map((entry) => {
    const built = QA_BY_ID.get(entry.id);
    return {
      id: entry.id,
      question: entry.question,
      answer: own(entry.id, entry.answer),
      ...(built?.rule ? { rule: true } : {}),
      ...(built?.match ? { match: built.match } : {}),
      ...(built?.yesNo ? { yesNo: true } : {}),
      ...(built ? {} : { user: true }),
      ...(`qa.${entry.id}` in site.answers ? { site: true } : {}),
    };
  });
  // A bidder's own questions for this site first (the Autofill window's Study, the Defaults tab):
  // what a person set for the site beats a built-in wording that also matches.
  const siteQa = [
    ...(site.qa ?? []).map((entry) => ({ ...entry, answer: own(entry.id, entry.answer), user: true })),
    ...(SITE_QA[id] ?? []).map((entry) => ({ id: entry.id, question: entry.question, answer: own(entry.id, entry.answer), match: entry.match, ...(entry.yesNo ? { yesNo: true } : {}) })),
  ];
  return { ...set, personal: { ...d.personal }, qa, siteQa, siteSet, siteId: id, autoSubmit: site.autoSubmit };
}

// ---------------------------------------------------------------------------- Study (the Autofill window)
/**
 * The Autofill window's Study: ticked questions with their answers go into the Q&A, for
 * `scope` 'site' (only `siteId`: its own questions) or 'all' (every site: the Q&A, and the
 * same question taken out of each site's own, so it cannot answer otherwise there).
 * A question already there (worded alike) gets the new answer. Returns { doc, added,
 * updated, summary }; items without a question or an answer are left out.
 */
export function studyInto(raw, { siteId = 'other', scope = 'site', items = [] } = {}) {
  const doc = normalizeDoc(raw);
  const id = SITE_IDS.includes(siteId) ? siteId : 'other';
  const all = scope === 'all';
  let added = 0;
  let updated = 0;
  const done = [];
  const seen = new Set();
  let tech = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const question = text(item?.question).slice(0, 600);
    const answer = cleanAnswer(item?.answer);
    const key = questionKey(question);
    if (!key || seen.has(key) || (Array.isArray(answer) ? !answer.length : !answer)) continue;
    // A technical question is never kept (the user, 2026-12-01): ChatGPT answers it for each job.
    if (isTechQuestion(question)) {
      tech += 1;
      continue;
    }
    seen.add(key);
    const same = (entry) => questionKey(entry.question) === key;
    // A built-in question worded alike keeps its words (and rule): only its answer changes, for every
    // site (the Q&A) or for this site (the site's own answer of it).
    const builtIn = DEFAULT_QA.find(same) ?? (all ? null : (SITE_QA[id] ?? []).find(same));
    // Else the list it goes into: a bidder's own entries.
    const list = all ? doc.qa : (doc.sites[id].qa ??= []);
    const there = builtIn ? null : list.find((entry) => same(entry) && !QA_BY_ID.has(entry.id) && !siteQaById(id, entry.id));
    // Already this answer there (auto apply shares ChatGPT's answers page after page): nothing to save.
    const sameAnswer = (value) => JSON.stringify(cleanAnswer(value)) === JSON.stringify(answer);
    const current = builtIn ? (all ? doc.qa.find((entry) => entry.id === builtIn.id)?.answer : doc.sites[id].answers[`qa.${builtIn.id}`]) : there?.answer;
    const stillElsewhere = all && Object.values(doc.sites).some((site) => (builtIn ? `qa.${builtIn.id}` in site.answers : (site.qa ?? []).some(same)));
    if ((builtIn || there) && sameAnswer(current) && !stillElsewhere) continue;
    if (builtIn) {
      if (all) {
        doc.qa.find((entry) => entry.id === builtIn.id).answer = answer;
        for (const site of Object.values(doc.sites)) delete site.answers[`qa.${builtIn.id}`];
      } else {
        doc.sites[id].answers[`qa.${builtIn.id}`] = answer;
      }
      updated += 1;
    } else if (there) {
      there.question = question;
      there.answer = answer;
      updated += 1;
    } else {
      list.push({ id: newQaId(), question, answer });
      added += 1;
    }
    if (all && !builtIn) {
      for (const site of Object.values(doc.sites)) {
        if (!site.qa) continue;
        site.qa = site.qa.filter((entry) => !same(entry));
        if (!site.qa.length) delete site.qa;
      }
    }
    done.push(`${question.length > 60 ? `${question.slice(0, 58)}…` : question} → ${valueText(answer)}`);
  }
  const where = all ? 'all sites' : siteName(id);
  const summary = done.length ? `Study (${where}): ${done.slice(0, 2).join('; ')}${done.length > 2 ? `; ${done.length - 2} more` : ''}`.slice(0, 300) : '';
  return { doc: normalizeDoc(doc), added, updated, summary, tech };
}

// ---------------------------------------------------------------------------- the first document
const DECLINE = 'Decline to answer';
const optionLike = (options, value) => {
  const want = text(value).toLowerCase();
  return want ? options.find((option) => option.toLowerCase() === want) ?? null : null;
};

/** The Profile's own job-form answers (romva.space's `seed`) as common answers; only what is clear. */
export function seedAnswers(seed) {
  const s = seed && typeof seed === 'object' ? seed : {};
  const out = { questions: {}, eeo: {}, remote: {} };
  const declines = (value) => /decline|prefer not|not (wish|want) to|don'?t wish/i.test(value);
  const gender = text(s.gender);
  if (gender) {
    if (declines(gender)) out.eeo.gender = DECLINE;
    else if (/non[- ]?binary/i.test(gender)) out.eeo.gender = 'Non-binary';
    else if (/^(fe)?male$|^(wo)?man$/i.test(gender)) out.eeo.gender = /^f|^w/i.test(gender) ? 'Female' : 'Male';
  }
  const ethnicity = text(s.ethnicity);
  if (ethnicity) {
    if (declines(ethnicity)) out.eeo.race = DECLINE;
    else {
      const asian = /south asian|indian|pakistan|bangladesh|sri lank|nepal/i.test(ethnicity)
        ? 'South Asian'
        : /southeast asian|filipino|vietnam|thai|indonesia|malays/i.test(ethnicity)
          ? 'Southeast Asian'
          : /east asian|chinese|japanese|korean|taiwan/i.test(ethnicity)
            ? 'East Asian'
            : '';
      if (asian || /\basian\b/i.test(ethnicity)) {
        out.eeo.race = 'Asian';
        if (asian) out.eeo.asianGroup = asian;
      } else if (/black|african/i.test(ethnicity)) out.eeo.race = 'Black or African American';
      else if (/white|caucasian/i.test(ethnicity)) out.eeo.race = 'White';
      else if (/two or more|multi/i.test(ethnicity)) out.eeo.race = 'Two or more races';
      else if (/american indian|alaska/i.test(ethnicity)) out.eeo.race = 'American Indian or Alaska Native';
      else if (/hawaiian|pacific islander/i.test(ethnicity)) out.eeo.race = 'Native Hawaiian or Other Pacific Islander';
      if (/hispanic|latin[oax]/i.test(ethnicity)) out.eeo.hispanicLatino = /not hispanic|non[- ]hispanic/i.test(ethnicity) ? 'No' : 'Yes';
      else if (out.eeo.race) out.eeo.hispanicLatino = 'No';
    }
  }
  const veteran = text(s.veteranStatus);
  if (veteran) out.eeo.veteran = declines(veteran) ? DECLINE : /\bnot\b|^no\b|non[- ]?veteran/i.test(veteran) ? 'Not a protected veteran' : /protected|^yes|veteran/i.test(veteran) ? 'Protected veteran' : undefined;
  const disability = text(s.disabilityStatus);
  if (disability) out.eeo.disability = declines(disability) ? DECLINE : /^no\b|\bnot\b|don'?t|do not/i.test(disability) ? 'No disability' : /^yes|have a disability|disabled/i.test(disability) ? 'Has a disability' : undefined;
  const lgbtq = text(s.lgbtqIdentity);
  if (lgbtq) {
    if (declines(lgbtq)) out.eeo.sexualOrientation = DECLINE;
    else if (/^no\b|\bnot\b|hetero|straight/i.test(lgbtq)) {
      out.eeo.sexualOrientation = 'Heterosexual';
      out.eeo.transgender = 'No';
    } else {
      const orientation = optionLike(EEO_FIELDS.find((field) => field.key === 'sexualOrientation').options, lgbtq);
      if (orientation) out.eeo.sexualOrientation = orientation;
    }
  }
  const clearance = text(s.securityClearance);
  if (clearance) out.questions.securityClearance = /ts\s*\/\s*sci/i.test(clearance) ? 'TS/SCI' : /top secret/i.test(clearance) ? 'Top Secret' : /\bsecret\b/i.test(clearance) ? 'Secret' : /public trust/i.test(clearance) ? 'Public Trust' : /^(none|no)\b/i.test(clearance) ? 'None' : undefined;
  if (text(s.noticePeriod)) out.questions.noticePeriod = text(s.noticePeriod).slice(0, 200);
  const relocate = text(s.openToRelocation);
  if (/^yes\b/i.test(relocate)) out.questions.willingToRelocate = 'Yes';
  else if (/^no\b/i.test(relocate)) out.questions.willingToRelocate = 'No';
  const drug = text(s.drugTestWillingness);
  if (/^yes\b/i.test(drug)) out.questions.drugScreen = 'Yes';
  else if (/^no\b/i.test(drug)) out.questions.drugScreen = 'No';
  if (text(s.timezone)) out.remote.timeZone = text(s.timezone).slice(0, 200);
  for (const group of Object.values(out)) for (const [key, value] of Object.entries(group)) if (value === undefined) delete group[key];
  return out;
}

/**
 * The first document for a Profile with none on romva.space: this Chrome's betaR 1.2.0
 * Answers when it has them (what a bidder set), else the confirmed answers with the
 * Profile's own job-form answers (`seed`) over them. 1.2.0's links become personal info.
 */
export function docFromLocal(local, seed) {
  const doc = normalizeDoc({});
  if (local && typeof local === 'object') {
    const set = normalizeAnswers(local);
    for (const [group] of GROUPS) doc.allSites[group] = { ...set[group] };
    for (const key of ['linkedin', 'github', 'website']) if (text(set.links[key])) doc.personal[key] = text(set.links[key]);
  } else {
    const seeded = seedAnswers(seed);
    for (const [group, values] of Object.entries(seeded)) Object.assign(doc.allSites[group], values);
  }
  return normalizeDoc(doc);
}

// ---------------------------------------------------------------------------- changes, clashes, words
/** The document as one flat map ("allSites.questions.workAuthorized" → "Yes"), to compare two of them. */
export function flatten(doc) {
  const d = normalizeDoc(doc);
  const out = {};
  for (const [key, value] of Object.entries(d.personal)) out[`personal.${key}`] = value;
  for (const [group, values] of Object.entries(d.allSites)) for (const [key, value] of Object.entries(values)) out[`allSites.${group}.${key}`] = value;
  for (const entry of d.qa) out[`qa.${entry.id}`] = { question: entry.question, answer: entry.answer };
  for (const [id, site] of Object.entries(d.sites)) {
    out[`sites.${id}.autoSubmit`] = site.autoSubmit;
    out[`sites.${id}.study`] = site.study;
    for (const [key, value] of Object.entries(site.answers)) out[`sites.${id}.answers.${key}`] = value;
    for (const entry of site.qa ?? []) out[`sites.${id}.qa.${entry.id}`] = { question: entry.question, answer: entry.answer };
  }
  return out;
}

/** The document a flat map stands for (flatten's other way). */
export function unflatten(flat) {
  const doc = { schema: 1, studyDefault: STUDY_DEFAULT, personal: {}, allSites: {}, qa: [], sites: {} };
  for (const [key, value] of Object.entries(flat ?? {})) {
    let m;
    if ((m = /^personal\.(.+)$/.exec(key))) doc.personal[m[1]] = value;
    else if ((m = /^allSites\.([^.]+)\.(.+)$/.exec(key))) (doc.allSites[m[1]] ??= {})[m[2]] = value;
    else if ((m = /^qa\.(.+)$/.exec(key))) doc.qa.push({ id: m[1], ...(value ?? {}) });
    else if ((m = /^sites\.([^.]+)\.autoSubmit$/.exec(key))) (doc.sites[m[1]] ??= { answers: {} }).autoSubmit = value;
    else if ((m = /^sites\.([^.]+)\.study$/.exec(key))) (doc.sites[m[1]] ??= { answers: {} }).study = value;
    else if ((m = /^sites\.([^.]+)\.answers\.(.+)$/.exec(key))) ((doc.sites[m[1]] ??= { answers: {} }).answers ??= {})[m[2]] = value;
    else if ((m = /^sites\.([^.]+)\.qa\.(.+)$/.exec(key))) ((doc.sites[m[1]] ??= { answers: {} }).qa ??= []).push({ id: m[2], ...(value ?? {}) });
  }
  // Keep the bidders' questions in the order they had (flatten writes them in order).
  return normalizeDoc(doc);
}

/** A flat key in words: "Workday · How did you hear about us?". */
export function labelFor(key) {
  let m;
  if ((m = /^personal\.(.+)$/.exec(key))) return `Personal info · ${PERSONAL_FIELDS.find((field) => field.key === m[1])?.label ?? m[1]}`;
  if ((m = /^allSites\.(.+)$/.exec(key))) return `Common answers · ${FIELD.get(m[1])?.label ?? m[1]}`;
  if ((m = /^qa\.(.+)$/.exec(key))) return `Q&A · ${QA_BY_ID.get(m[1])?.question ?? 'a question a bidder added'}`;
  if ((m = /^sites\.([^.]+)\.autoSubmit$/.exec(key))) return `${siteName(m[1])} · Auto-submit`;
  if ((m = /^sites\.([^.]+)\.study$/.exec(key))) return `${siteName(m[1])} · Study`;
  if ((m = /^sites\.([^.]+)\.answers\.qa\.(.+)$/.exec(key))) return `${siteName(m[1])} · ${QA_BY_ID.get(m[2])?.question ?? siteQaById(m[1], m[2])?.question ?? 'a question a bidder added'}`;
  if ((m = /^sites\.([^.]+)\.answers\.(.+)$/.exec(key))) return `${siteName(m[1])} · ${FIELD.get(m[2])?.label ?? m[2]}`;
  if ((m = /^sites\.([^.]+)\.qa\./.exec(key))) return `${siteName(m[1])} · a question only it asks`;
  return key;
}

/** A value in words, for History and the clash review. */
export function valueText(value) {
  if (value === undefined) return '(none)';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (value && typeof value === 'object' && !Array.isArray(value)) return valueText(value.answer);
  if (Array.isArray(value)) return value.join(', ') || '(empty)';
  const shown = text(value);
  if (!shown) return 'Not set';
  return { on: 'Auto-submit', dry: 'Dry run', off: 'Off' }[shown] ?? shown;
}

/** The keys that differ between two documents. */
export function changedKeys(a, b) {
  const A = flatten(a);
  const B = flatten(b);
  return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((key) => J(A[key]) !== J(B[key]));
}

/** What changed from `before` to `after`, in words (History's summary). */
export function summarize(before, after) {
  const B = flatten(before);
  const A = flatten(after);
  const keys = changedKeys(before, after);
  if (!keys.length) return 'No change';
  const parts = keys.slice(0, 3).map((key) => (A[key] === undefined ? `${labelFor(key)} removed` : `${labelFor(key)} → ${valueText(A[key])}`));
  const more = keys.length > 3 ? `; ${keys.length - 3} more` : '';
  return `${parts.join('; ')}${more}`.slice(0, 300);
}

/**
 * Two bidders changed the answers from the same `base`: `mine` and `theirs` (saved on
 * romva.space meanwhile). What only one of them changed is kept; `both` lists what both
 * changed, differently (mine is in `merged` until a choice is made).
 */
export function reviewClash(base, mine, theirs) {
  const B = flatten(base);
  const M = flatten(mine);
  const T = flatten(theirs);
  const merged = {};
  const both = [];
  for (const key of new Set([...Object.keys(B), ...Object.keys(M), ...Object.keys(T)])) {
    const b = J(B[key]);
    const m = J(M[key]);
    const t = J(T[key]);
    const take = (value) => {
      if (value !== undefined) merged[key] = value;
    };
    if (m === t || t === b) take(M[key]);
    else if (m === b) take(T[key]);
    else {
      both.push({ key, label: labelFor(key), mine: M[key], theirs: T[key] });
      take(M[key]);
    }
  }
  return { both, merged };
}

/** The merged document with a choice per clashing answer ({ key: 'mine' | 'theirs' }; mine when none). */
export function applyPicks(clash, picks = {}) {
  const flat = { ...clash.merged };
  for (const item of clash.both) {
    if ((typeof picks === 'string' ? picks : picks[item.key]) !== 'theirs') continue;
    if (item.theirs === undefined) delete flat[item.key];
    else flat[item.key] = item.theirs;
  }
  return unflatten(flat);
}

export { SITES, DEFAULT_ANSWERS };
