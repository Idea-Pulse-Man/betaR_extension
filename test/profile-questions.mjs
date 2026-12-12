/**
 * betaR 2.9.0 checks (node test/profile-questions.mjs): QUESTION-GROUPS-PLAN phase 1 — Study sends
 * each question's group and kind (no answer for a technical one), and the form rules fill from the
 * Profile's question list (romva.space Edit Profile → Questions) before the built-in rules.
 */
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('../lib/tech-question.js');
await import('../autofill/betar-rules.js');
const R = globalThis.BetarRules;
const { studyFields, groupOf } = await import('../apply/study.js');
const { profileFor } = await import('../apply/answers.js');

// --- Study: groups and kinds
assert.equal(groupOf({ key: 'needsSponsorship' }), 'rule:needsSponsorship', 'a Profile common answer rule');
assert.equal(groupOf({ key: 'betar.criminal' }), 'rule:criminal', 'a built-in rule');
assert.equal(groupOf({ key: 'betar.qa.criminal' }), 'rule:criminal', 'the Q&A answer of the same default question: one group');
assert.equal(groupOf({ key: 'email' }), 'profile:email');
assert.equal(groupOf({ key: 'eeo.gender' }), 'profile:eeo.gender');
assert.equal(groupOf({ key: 'resume.experience.start.month' }), 'profile:resume.experience.start');
for (const key of ['', 'betar.saved', 'saved', 'betar.leave', 'betar.site.abc123', 'betar.profileQa']) assert.equal(groupOf({ key }), '', `no group for "${key}"`);
const kept = studyFields([
  { question: 'Will you require visa sponsorship?', kind: 'question', element: 'radio group', options: ['Yes', 'No'], value: 'No', source: 'profile', key: 'needsSponsorship', status: 'filled' },
  { question: 'How many years of Python experience do you have?', kind: 'question', element: 'text', value: '6', source: 'chatgpt', status: 'filled' },
  { question: 'Are you comfortable with on-call rotations?', kind: 'question', element: 'dropdown', value: 'Yes', source: 'chatgpt', status: 'filled' },
]);
assert.deepEqual(kept.map((f) => [f.group, f.type, f.answer]), [['rule:needsSponsorship', 'personal', 'No'], ['', 'technical', ''], ['', 'personal', 'Yes']]);
console.log('ok   Study: each question with its group (rule / Profile / by wording) and kind; a technical one without its answer');

// --- The rules: the Profile's list first
const applicant = { fullName: 'Blake Lane', city: 'Austin', state: 'Texas', country: 'United States' };
const ask = (question, profile) => R.answer({ kind: 'question', required: true, ...question }, profile);
const sponsor = { question: 'Do you need visa sponsorship?', element: 'radio group', options: ['Yes', 'No'] };
const felony = { question: 'Have you ever been convicted of a felony or misdemeanor?', element: 'radio group', options: ['Yes', 'No'] };
const python = { question: 'How many years of Python experience do you have?', element: 'text' };
const none = profileFor(applicant, { profileQa: [] }, 'p2');
const mine = profileFor(applicant, {
  profileQa: [
    { question: 'Have you ever been convicted of a felony or misdemeanor?', answer: 'Yes' },
    { question: 'Do you need visa sponsorship?', answer: 'Yes' },
    { question: 'How many years of Python experience do you have?', answer: '9' },
  ],
}, 'p2');
assert.equal(ask(felony, none)?.value, 'No', 'without the list: the built-in rule (the main persona)');
assert.deepEqual([ask(felony, mine)?.value, ask(felony, mine)?.key], ['Yes', 'betar.profileQa'], 'the Profile’s own answer beats the built-in rule');
assert.equal(ask(sponsor, mine)?.value, 'Yes');
assert.notEqual(ask(python, mine)?.key, 'betar.profileQa', 'a technical question never comes from the list (AI answers it for each job)');
assert.equal(ask({ question: 'Have you been convicted of a crime in the last 7 years?', element: 'radio group', options: ['Yes', 'No'] }, mine)?.key === 'betar.profileQa', false, 'only the same wording (a group’s own wordings), never a loose match');
console.log('ok   the rules: the Profile’s list first (its own wording), before the built-in rules; never a technical question');

// --- betaR 3.0.0: romva.space's live stream, read block by block (a ping counts as life, not a signal)
const { parseBlocks } = await import('../apply/question-live.js');
const read = parseBlocks('retry: 5000\n\n: ping\n\nevent: questions\ndata: {"signals":["defaults"]}\n\nevent: questions\ndata: {"sig');
assert.deepEqual(read.events, [{ event: 'questions', data: '{"signals":["defaults"]}' }]);
assert.equal(read.rest, 'event: questions\ndata: {"sig', 'a half block waits for the rest');
console.log('ok   the live stream: signals read, pings skipped, a half block kept');

console.log('\nAll profile question checks passed.');
