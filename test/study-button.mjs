/**
 * betaR 2.4.0 checks (node test/study-button.mjs): the Autofill window's Study button —
 * ticked questions with their answers into the Q&A for this job site only or for every
 * site (apply/defaults-doc.js studyInto), and the answer rules using them on the next form.
 */
import assert from 'node:assert/strict';

const doc = await import('../apply/defaults-doc.js');
const { profileFor } = await import('../apply/answers.js');
globalThis.window = globalThis;
await import('../autofill/betar-rules.js');
const R = globalThis.BetarRules;

const applicant = { fullName: 'Jordan Tester', city: 'Millbrae', state: 'California', country: 'United States' };
const profileOn = (d, site) => profileFor(applicant, doc.effectiveAnswers(d, site), 'p1');
const ask = (question, profile) => R.answer({ kind: 'question', required: true, ...question }, profile);
const privacy = { question: 'Privacy Notice', element: 'dropdown', options: ['I acknowledge', 'I do not acknowledge'] };
const blank = doc.normalizeDoc({});

// --- This site only
const one = doc.studyInto(blank, { siteId: 'ashby', scope: 'site', items: [{ question: 'Privacy Notice', answer: 'I acknowledge' }] });
assert.equal(one.added, 1);
assert.equal(one.doc.sites.ashby.qa.length, 1);
assert.equal(one.doc.sites.ashby.qa[0].answer, 'I acknowledge');
assert.match(one.summary, /^Study \(Ashby\): Privacy Notice → I acknowledge/);
assert.equal(ask(privacy, profileOn(one.doc, 'ashby')).value, 'I acknowledge');
assert.equal(ask(privacy, profileOn(one.doc, 'ashby')).key, `betar.site.${one.doc.sites.ashby.qa[0].id}`);
assert.equal(ask(privacy, profileOn(one.doc, 'greenhouse')).key, 'betar.acknowledge', 'another site: not studied there (the built-in acknowledge rule answers it)');
// Studied again (worded alike): the same entry gets the new answer.
const again = doc.studyInto(one.doc, { siteId: 'ashby', scope: 'site', items: [{ question: 'Privacy notice:', answer: 'I do not acknowledge' }] });
assert.deepEqual([again.added, again.updated, again.doc.sites.ashby.qa.length], [0, 1, 1]);
assert.equal(ask(privacy, profileOn(again.doc, 'ashby')).value, 'I do not acknowledge');
console.log('ok   Study for this site only: kept in the site’s own questions, answered there only, again = updated');

// --- All sites
const all = doc.studyInto(one.doc, { siteId: 'ashby', scope: 'all', items: [{ question: 'Privacy Notice', answer: 'I do not acknowledge' }] });
assert.equal(all.added, 1);
assert.ok(all.doc.qa.some((entry) => entry.question === 'Privacy Notice' && entry.answer === 'I do not acknowledge'));
assert.equal(all.doc.sites.ashby.qa, undefined, 'the site’s own answer goes: it would answer otherwise there');
for (const site of ['ashby', 'greenhouse', 'workday', 'other']) assert.equal(ask(privacy, profileOn(all.doc, site)).value, 'I do not acknowledge', site);
console.log('ok   Study for all sites: in the Q&A, every site answers it, the site’s own same question removed');

// --- A built-in question worded alike: its answer changes, its words stay
const builtIn = doc.studyInto(blank, { siteId: 'lever', scope: 'site', items: [{ question: 'Were you referred by a current employee?', answer: 'Yes' }] });
assert.deepEqual([builtIn.added, builtIn.updated], [0, 1]);
assert.equal(builtIn.doc.sites.lever.answers['qa.referred'], 'Yes');
assert.equal(builtIn.doc.sites.lever.qa, undefined);
const builtInAll = doc.studyInto(builtIn.doc, { siteId: 'lever', scope: 'all', items: [{ question: 'Were you referred by a current employee?', answer: 'Yes' }] });
assert.equal(builtInAll.doc.qa.find((entry) => entry.id === 'referred').answer, 'Yes');
assert.equal(builtInAll.doc.sites.lever.answers['qa.referred'], undefined);
console.log('ok   Study on a built-in question: only its answer (this site’s, or every site’s)');

// --- Left out: no answer, no question; several at once
const some = doc.studyInto(blank, {
  siteId: 'greenhouse',
  scope: 'site',
  items: [{ question: 'Empty one', answer: '' }, { question: '', answer: 'x' }, { question: 'Which days can you interview?', answer: ['Monday', 'Friday'] }, { question: 'Which tools?', answer: ['Jira', 'Git'] }, { question: 'Start date flexibility?', answer: 'Yes' }],
});
assert.deepEqual([some.added, some.updated], [2, 0]);
assert.deepEqual(some.doc.sites.greenhouse.qa.map((entry) => entry.question), ['Which days can you interview?', 'Start date flexibility?']);
assert.equal(some.tech, 1, 'a technical question (Which tools?) is not kept');
const nothing = doc.studyInto(blank, { siteId: 'greenhouse', scope: 'site', items: [{ question: 'Empty one', answer: [] }] });
assert.deepEqual([nothing.added, nothing.updated, nothing.summary], [0, 0, '']);
console.log('ok   Study leaves out what has no question or no answer; lists of choices kept');

// --- A site's own question beats the built-in wording that also matches (Workday's Phone Device Type)
const wd = doc.studyInto(blank, { siteId: 'workday', scope: 'site', items: [{ question: 'Phone Device Type (Mobile, Home)', answer: 'Mobile' }] });
assert.equal(doc.effectiveAnswers(wd.doc, 'workday').siteQa[0].question, 'Phone Device Type (Mobile, Home)');
assert.equal(doc.effectiveAnswers(blank, 'workday').siteQa[0].id, 'wd.phoneDevice');
console.log('ok   A bidder’s own site questions come before the built-in ones');
console.log('\nAll Study button checks passed.');
