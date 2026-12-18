/**
 * betaR — Study: the questions of a filled form page, as kept on romva.space
 * (POST /api/profiles/:id/apply-defaults/learned) for every job site: every
 * question with its step, the answer it got and where it came from (2.6.0);
 * since 2.8.0 (the user, 2026-12-12: "save all questions and answers on
 * supabase … every platform") whatever the site's Study switch says, technical
 * questions with their answers, and again when you press Submit / Next with the
 * answers the form holds then (yours too). And sharedAnswers: ChatGPT's answers
 * that are the same for every job, for the Q&A every site shares. Pure
 * functions: used by the runner and the tests.
 */

import '../lib/tech-question.js';

const text = (value) => String(value ?? '').trim();
/** A technical question never goes into the Q&A (the user, 2026-12-01): ChatGPT answers it for each job. */
export const isTechQuestion = (question) => Boolean(globalThis.BetarTech?.isTech?.(question));

/** A short label that names one of the Profile's details. */
const PROFILE_WORDS = /^((first|last|middle|full|legal|given|family|preferred)\s*)?name\b|e-?mail|phone|mobile|^(street )?address|^city\b|^state\b|province|zip|postal|^country\b|linkedin|github|website|portfolio|^resume|^cv\b|cover letter|^location\b|^current (company|employer)\b/i;

/** Where a field's answer came from, in words (the Autofill's source and answer key). */
export function sourceWords(field) {
  const key = text(field?.key);
  const source = text(field?.from ?? field?.source);
  if (source === 'application') return 'Each application';
  if (source === 'chatgpt') return 'ChatGPT';
  if (source === 'you') return 'You';
  if (source === 'saved') return 'An earlier page';
  if (source === 'prepared') return 'Agreement';
  if (source === 'altv') return 'altv rule';
  if (source === 'page') return 'Already on the page';
  if (source === 'profile') {
    if (/^betar\.profileQa$/.test(key)) return 'Profile questions';
    if (/^betar\.site\./.test(key)) return 'This site’s answer';
    if (/^betar\.qa\./.test(key)) return 'Q&A (all sites)';
    if (/^(betar\.)?saved$/.test(key)) return 'Saved answer';
    if (/^betar\./.test(key)) return 'Q&A (betaR rule)';
    return 'Profile / common answers';
  }
  return field?.status === 'empty' || !source ? 'Left empty' : source;
}

/**
 * The page's questions to keep (the Autofill's fields(): { question, kind, element, options,
 * required, value, source, key, status }), as the server takes them: { question, element,
 * options, required, answer, source, step, stepTitle }. All of them (sent 80 a time: studyBatches).
 *
 * betaR 2.6.0 (the user, 2026-12-01: "save the step and questions … save all case of question if you
 * know"): every question of the page, with the answer betaR gave and where it came from — the
 * Profile's details, EEO and agreements too, so a site's whole form can be read step by step. Never a
 * password or an upload. Since 2.8.0 a technical question keeps its answer too (the one for this job).
 */
export function studyFields(fields, { step = 0, stepTitle = '' } = {}) {
  const out = [];
  const where = { step: Number.isInteger(step) && step > 0 && step <= 50 ? step : 0, stepTitle: text(stepTitle).slice(0, 120) };
  for (const field of Array.isArray(fields) ? fields : []) {
    const question = text(field?.question);
    if (!question || out.length >= 400) continue;
    if (['file', 'password'].includes(field.element) || /password/i.test(question)) continue;
    const tech = isTechQuestion({ question, kind: field.kind || 'question', element: field.element });
    // An answer the form did not take counts as empty (at Submit / Next the form's own value is read).
    // A technical question keeps no answer (the user, 2026-12-12): AI answers it for each job.
    const value = field.status === 'needs' || tech ? '' : field.value;
    const answer = Array.isArray(value) ? value.map((item) => text(item).slice(0, 300)).filter(Boolean).slice(0, 50) : text(value).slice(0, 4000);
    const empty = Array.isArray(answer) ? !answer.length : !answer;
    out.push({
      question: question.slice(0, 600),
      element: text(field.element).slice(0, 40),
      options: (Array.isArray(field.options) ? field.options : []).map((item) => text(item).slice(0, 300)).filter(Boolean).slice(0, 60),
      required: Boolean(field.required),
      answer,
      source: (tech ? 'Technical: AI each job' : empty ? 'Left empty' : sourceWords(field)).slice(0, 60),
      ...where,
      group: groupOf(field),
      type: tech ? 'technical' : 'personal',
    });
  }
  return out;
}

/** Keys of answers taken from the Profile itself (name, contact, education, EEO, the Resume's entries). */
const PROFILE_KEY = /^(firstName|lastName|middleName|fullName|preferredName|email|phone\w*|address\w*|city|state|postalCode|zipCode|county|country|location|linkedin|github|website|portfolio|twitter|facebook|school|degree|major|gpa|defaultPassword|resume\..+|eeo\..+|education\..+)$/;

/**
 * A question's group for romva.space (QUESTION-GROUPS-PLAN): the rule or default question that
 * answered it ("rule:needsSponsorship"), or a Profile detail ("profile:email"); "" when nothing
 * named answered it (ChatGPT, you, a site's own answer): romva.space groups it by its wording.
 */
export function groupOf(field) {
  let key = text(field?.key).replace(/^betar\./, '');
  if (!key || /^(saved|leave|profileQa)$|^site\./.test(key)) return '';
  // A default question's answer from the Q&A and the same rule's built-in answer: one group.
  key = key.replace(/^qa\./, '').replace(/\.(date|month|year)$/, '');
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(key)) return '';
  return PROFILE_KEY.test(key) ? `profile:${key}` : `rule:${key}`;
}

/** The kept questions in batches of 80 (what the server takes at once). */
export function studyBatches(fields, size = 80) {
  const out = [];
  for (let i = 0; i < fields.length; i += size) out.push(fields.slice(i, i + size));
  return out;
}

/** Answers made for one job, never shared ("Why Acme?", essays, pay, dates, links, names, years of a skill). */
const ONE_JOB = /\bwhy\b|tell (us|me)|describe|explain|elaborate|what (interests|excites|attracts|motivates|draws)|about (you|yourself)|cover letter|anything else|additional (info|information|comments|details)|salary|compensation|\bpay\b|\bwage|hourly|rate expect|expected (pay|rate)|\bote\b|start date|date (available|you can start)|when (can|could|would) you (start|begin)|available to start|notice|\bdate\b|years? of (experience|professional)|how many years|portfolio|\burl\b|\blink\b|website|referr|name of|who (referred|told)|summar/i;

/**
 * betaR 2.6.0 (the user, 2026-12-01: "Save at once, all sites"): ChatGPT's answers to non-technical
 * questions that are the same for every job ("Are you comfortable with on-call rotations?" → Yes) go
 * into the Q&A every site shares, so the next form anywhere fills them without asking ChatGPT. Never a
 * technical question, an answer for one job (the company's name, "why", essays, pay, dates, links,
 * names) or a long text. → [{ question, answer }]
 */
export function sharedAnswers(fields, { company = '' } = {}) {
  const name = text(company).toLowerCase();
  const out = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    const question = text(field?.question);
    const from = text(field?.from ?? field?.source);
    if (!question || from !== 'chatgpt' || field.status !== 'filled') continue;
    if ((field.kind || 'question') !== 'question' || ['file', 'password', 'long text', 'textarea'].includes(field.element)) continue;
    if (isTechQuestion({ question, kind: 'question', element: field.element })) continue;
    if (ONE_JOB.test(question) || (name.length >= 3 && question.toLowerCase().includes(name))) continue;
    if (question.length <= 40 && PROFILE_WORDS.test(question)) continue;
    const answer = Array.isArray(field.value) ? field.value.map(text).filter(Boolean) : text(field.value);
    if (Array.isArray(answer) ? !answer.length : !answer || answer.length > 120) continue;
    const choice = /group|buttons|dropdown|radio|checkbox|select|yes/i.test(text(field.element)) || (Array.isArray(field.options) && field.options.length > 0);
    // A typed answer is shared only when short and plain (a Yes / No, a number of days…).
    if (!choice && (Array.isArray(answer) || answer.length > 40)) continue;
    out.push({ question: question.slice(0, 600), answer });
  }
  return out.slice(0, 30);
}
