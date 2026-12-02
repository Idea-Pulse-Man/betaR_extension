/**
 * betaR — Study: the questions of a filled form page, as kept on romva.space
 * while Study is on for its job site (possible Q&A for the site's default
 * form; POST /api/profiles/:id/apply-defaults/learned).
 *
 * Only the questions worth an answer of their own: not the Profile's details
 * (name, email, phone, address, links), education, uploads, passwords,
 * agreements or EEO (the common answers have those). Pure functions: used by
 * the runner, the dashboard and the tests.
 */

import '../lib/tech-question.js';

const text = (value) => String(value ?? '').trim();
/** A technical question is never kept (the user, 2026-12-01): ChatGPT answers it for each job. */
export const isTechQuestion = (question) => Boolean(globalThis.BetarTech?.isTech?.(question));

/** The Autofill's answer keys for the Profile's own details and education (not Q&A). */
const PROFILE_KEYS = /^(firstName|lastName|fullName|preferredName|middleName|email|phone\w*|address\w*|city|state|postalCode|zip\w*|country|location|linkedin|github|website|portfolio\w*|currentCompany|currentTitle|defaultPassword|school|major|degree|gpa|education\w*|startYear|endYear|jobLocation)$/i;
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
  if (source === 'profile') {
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
 * options, required, answer, source }. 80 at most.
 */
export function studyFields(fields) {
  const out = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    const question = text(field?.question);
    if (!question || out.length >= 80) continue;
    if (['eeo', 'agreement', 'cover'].includes(field.kind) || ['file', 'password'].includes(field.element) || /password/i.test(question)) continue;
    if (PROFILE_KEYS.test(text(field.key).replace(/^betar\./, ''))) continue;
    if (question.length <= 40 && PROFILE_WORDS.test(question)) continue;
    if (isTechQuestion({ question, kind: field.kind || 'question', element: field.element })) continue;
    const failed = field.status === 'needs';
    const value = failed ? '' : field.value;
    const answer = Array.isArray(value) ? value.map((item) => text(item).slice(0, 300)).filter(Boolean).slice(0, 50) : text(value).slice(0, 4000);
    const empty = Array.isArray(answer) ? !answer.length : !answer;
    out.push({
      question: question.slice(0, 600),
      element: text(field.element).slice(0, 40),
      options: (Array.isArray(field.options) ? field.options : []).map((item) => text(item).slice(0, 300)).filter(Boolean).slice(0, 60),
      required: Boolean(field.required),
      answer,
      source: (empty ? 'Left empty' : sourceWords(field)).slice(0, 60),
    });
  }
  return out;
}
