/**
 * betaR unit checks (node test/unit.mjs): reading ChatGPT's answers, the Resume
 * JSON for the Autofill, the Profile and answers it reads, and the ChatGPT
 * question queue with a stand-in chrome.
 */
import assert from 'node:assert/strict';

// A stand-in chrome: storage in memory, windows/tabs/scripting that "work".
const store = { local: {}, session: {} };
const area = (name) => ({
  async get(keys) {
    const all = store[name];
    if (keys == null) return { ...all };
    const list = Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => k in all).map((k) => [k, structuredClone(all[k])]));
  },
  async set(values) {
    Object.assign(store[name], structuredClone(values));
  },
  async remove(keys) {
    for (const k of Array.isArray(keys) ? keys : [keys]) delete store[name][k];
  },
});
const removed = [];
const listener = { addListener() {}, removeListener() {} };
globalThis.chrome = {
  storage: { local: area('local'), session: area('session') },
  windows: { create: async () => ({ id: 7, tabs: [{ id: 70 }] }), remove: async (id) => removed.push(id) },
  tabs: { get: async (id) => ({ id, status: 'complete' }), onUpdated: listener, onRemoved: listener },
  webNavigation: { onCreatedNavigationTarget: listener },
  action: { setBadgeText: async () => undefined, setBadgeBackgroundColor: async () => undefined },
  scripting: { executeScript: async () => [{ result: true }] },
};

const ai = await import('../apply/ai-answers.js');
const { workFrom, resumeJsonFor, stageOf } = await import('../apply/bridge.js');
const { normalizeAnswers, profileFor, DEFAULT_ANSWERS } = await import('../apply/answers.js');

// --- ChatGPT's answer
assert.deepEqual(ai.extractJson('{"answers":[{"id":"q1","value":"Yes"}]}').answers[0].value, 'Yes');
assert.equal(ai.extractJson('Here you go:\n```json\n{"answers":[{"id":"q2","value":"No"}]}\n```\nGood luck').answers[0].id, 'q2');
assert.equal(ai.extractJson('Sure! {"applicationId": 3, "answers": [{"id": "a", "value": "x {not json}"}]} — done').answers[0].value, 'x {not json}');
assert.throws(() => ai.extractJson('I cannot help with that.'));
const parsed = ai.parseAnswers('{"applicationId":5,"answers":[{"id":"q1","value":["A","B"],"confidence":"low"},{"id":"","value":"dropped"},{"id":"q3","answer":"from answer"}]}', 5);
assert.equal(parsed.applicationId, 5);
assert.deepEqual(parsed.answers.map((a) => a.id), ['q1', 'q3']);
assert.deepEqual(parsed.answers[0].value, ['A', 'B']);
assert.equal(parsed.answers[1].value, 'from answer');
console.log('ok   ChatGPT answers are read (plain, fenced, with words around, errors)');

// --- The Resume JSON
const structured = { roleTitles: ['Senior Engineer', 'Engineer'], companies: ['Airbnb', 'PayPal'], bullets: [['Led A', 'Built B'], ['Did C']] };
assert.deepEqual(workFrom(structured), [
  { role_title: 'Senior Engineer', role_company: 'Airbnb', bullets: { bullet_1: 'Led A', bullet_2: 'Built B' } },
  { role_title: 'Engineer', role_company: 'PayPal', bullets: { bullet_1: 'Did C' } },
]);
const flat = { 'Role-Title-1': 'Staff Engineer', 'Role-Company-1': 'Airbnb', 'Role-Bullet-1-1': 'Shipped', 'Role-title-2': 'Engineer', 'Company-2': 'PayPal', 'Role-Company-3': '<<Role-Company-3>>' };
assert.deepEqual(workFrom(flat), [
  { role_title: 'Staff Engineer', role_company: 'Airbnb', bullets: { bullet_1: 'Shipped' } },
  { role_title: 'Engineer', role_company: 'PayPal', bullets: {} },
]);
const json = JSON.parse(resumeJsonFor({ resumeText: JSON.stringify(structured) }));
assert.equal(json.work_experience.length, 2);
assert.equal(json.roleTitles[0], 'Senior Engineer');
assert.match(resumeJsonFor({ resumeText: '', applicant: { fullName: 'A B', currentCompany: 'Airbnb' } }), /no Resume JSON/);
console.log('ok   romva.space Resume JSON → work_experience (structured and flat shapes)');

// --- Status → the Autofill's stage
assert.equal(stageOf('Draft'), 'unapplied');
assert.equal(stageOf('Skip'), 'unapplied');
assert.equal(stageOf('Applied'), 'applied');
assert.equal(stageOf('Screening'), 'screening');
console.log('ok   statuses: Draft is unapplied, the rest counts as applied');

// --- Answers and the Profile
const answers = normalizeAnswers({ questions: { needsSponsorship: 'yes', desiredSalary: ' 180000 ' }, eeo: { gender: 'Martian' } });
assert.equal(answers.questions.needsSponsorship, 'Yes');
assert.equal(answers.questions.desiredSalary, '180000');
assert.equal(answers.eeo.gender, DEFAULT_ANSWERS.eeo.gender, 'an answer that is not an option falls back');
const profile = profileFor({ fullName: 'Jordan Tester', email: 'j@x.com', phone: '+1 213', city: 'Millbrae', state: 'California', zipCode: '94030', linkedin: 'https://linkedin.com/in/j', noticePeriod: '3 weeks' }, answers, 'p1', 'KIT');
assert.equal(profile.full_name, 'Jordan Tester');
assert.deepEqual(profile.work_emails, ['j@x.com']);
assert.equal(profile.postal_code, '94030');
assert.equal(profile.application_answers.questions.noticePeriod, '3 weeks', "the Profile's notice period wins over the default");
assert.equal(profile.education.school, 'University of California - Berkeley');
assert.equal(profile.promptKit, 'KIT');
assert.equal(profile.application_answers.questions.defaultPassword, '', 'no job-site password by default');
const withPassword = profileFor({ email: 'j@x.com' }, normalizeAnswers({ account: { password: ' Pa55!word ' } }), 'p1');
assert.equal(withPassword.application_answers.questions.defaultPassword, ' Pa55!word ', 'the password is kept as typed, for password boxes');
assert.equal(normalizeAnswers({ account: { password: 'x'.repeat(300) } }).account.password.length, 128);
console.log('ok   answers normalized; the Profile in JobMach\'s shape; the job-site password');

// --- Big job sites are never auto-applied on
const { bigBoard } = await import('../apply/runner.js');
assert.equal(bigBoard('https://www.linkedin.com/jobs/view/123'), 'LinkedIn');
assert.equal(bigBoard('https://uk.indeed.com/viewjob?jk=1'), 'Indeed');
assert.equal(bigBoard('https://www.glassdoor.com/job-listing/x'), 'Glassdoor');
assert.equal(bigBoard('https://job-boards.greenhouse.io/acme/jobs/1'), '');
assert.equal(bigBoard('https://notlinkedin.com/jobs'), '');
assert.equal(bigBoard('not a url'), '');
console.log('ok   LinkedIn / Indeed / Glassdoor are left for you; Greenhouse is not');

// --- The ChatGPT queue: ask, answer, done
const task = await ai.enqueue({ applicationId: 9, prompt: 'Answer these', questions: [{ id: 'q1', question: 'Why us?' }] });
await new Promise((r) => setTimeout(r, 50));
const running = await ai.getTask(task.id);
assert.equal(running.status, 'generating');
const requestId = store.session.answerTasks.tasks[task.id].requestId;
assert.ok(requestId);
const handled = await ai.onChatMessage({ type: 'chatgpt-answer', requestId, answer: '{"answers":[{"id":"q1","value":"Because."}]}' }, { tab: { windowId: 7 } });
assert.equal(handled, true);
const done = await ai.getTask(task.id);
assert.equal(done.status, 'completed');
assert.equal(done.answers.answers[0].value, 'Because.');
assert.ok(removed.includes(7), 'the ChatGPT window is closed');
const second = await ai.enqueue({ applicationId: 9, prompt: 'Again', questions: [{ id: 'q2', question: 'Q?' }] });
await new Promise((r) => setTimeout(r, 50));
const rid = store.session.answerTasks.tasks[second.id].requestId;
await ai.onChatMessage({ type: 'chatgpt-error', requestId: rid, error: 'ChatGPT is not signed in', unavailable: true }, {});
assert.equal((await ai.getTask(second.id)).status, 'failed');
assert.equal(store.local.chatgptProblem, 'ChatGPT is not signed in');
console.log('ok   ChatGPT queue: asked, answered, failed when signed out');

console.log('\nUNIT PASSED');
