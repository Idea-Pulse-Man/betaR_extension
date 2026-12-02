/**
 * The survey's report: which questions the job sites' forms ask, and how betaR answers them now.
 * Reads survey.mjs's JSON lines and runs betaR's CURRENT rules on every saved question again
 * (offline: autofill/*.js in a Node VM), so the report shows the rules as they are today.
 *
 *   node test/survey/report.mjs <results.jsonl> [report.md] [--json open.json]
 *
 * Each question is one of:
 *   rule      a betaR rule, the Profile or the shared Q&A answers it (betaR.* / Profile keys)
 *   leave     left empty on purpose (a rule's leave: home phone beside a mobile, "if different" names…)
 *   upload    an upload (Resume, cover letter, photo)
 *   agree     an agreement tick box (ticked) / a marketing box (left unticked)
 *   eeo       a voluntary EEO question (the Profile's EEO answers)
 *   tech      a technical question: never saved, ChatGPT answers it for each job
 *   gpt       nothing answers it yet: ChatGPT decides (a candidate for a new shared answer)
 *   puzzle    a puzzle / bot test, left empty
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { profileFor } from '../../apply/answers.js';
import { effectiveAnswers, normalizeDoc } from '../../apply/defaults-doc.js';
import { siteForUrl } from '../../apply/site-forms.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '../..');
const [, , input, output] = process.argv;
const jsonAt = process.argv.indexOf('--json');
const jsonOut = jsonAt > 0 ? process.argv[jsonAt + 1] : '';
if (!input) {
  console.error('usage: node test/survey/report.mjs <results.jsonl> [report.md] [--json open.json]');
  process.exit(2);
}

// ---------------------------------------------------------------- betaR's page scripts in a VM
const FILES = ['lib/salary.js', 'lib/tech-question.js', 'autofill/betar-rules.js', 'autofill/application-autofill-profile.js'];
const sandbox = { console, URL, Date, Math, JSON, RegExp, Intl, location: { hostname: '', href: '' }, document: { body: { innerText: '' } } };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const file of FILES) vm.runInContext(readFileSync(path.join(extension, file), 'utf8'), sandbox, { filename: file });
const P = sandbox.JobStrikeProfileAnswers;
const R = sandbox.BetarRules;
const T = sandbox.BetarTech;

const APPLICANT = {
  firstName: 'Jordan', lastName: 'Tester', fullName: 'Jordan Tester', email: 'jordan.tester@example.com', phone: '4155550123',
  address: '100 Example Ave', city: 'Millbrae', state: 'California', zipCode: '94030', country: 'United States', location: 'Millbrae, California',
  linkedin: 'https://www.linkedin.com/in/jordan-tester', github: 'https://github.com/jordantester', website: 'https://jordantester.dev',
  profileCompany: 'Airbnb', profileTitle: 'Senior Software Engineer', dateOfBirth: '1990-05-17', noticePeriod: '2 weeks',
};
const DOC = normalizeDoc({});
const profiles = new Map();
const profileOf = (url) => {
  const site = siteForUrl(url);
  if (!profiles.has(site)) {
    const p = profileFor(APPLICANT, effectiveAnswers(DOC, site), 'survey');
    p.cover_letter_text = 'Dear hiring team, …';
    p.resume_text = 'Jordan Tester\n…';
    profiles.set(site, p);
  }
  return profiles.get(site);
};

function classify(raw, questions, url) {
  const q = { ...raw };
  if (q.element === 'file') return { kind: 'upload' };
  if (R.isPuzzle(q)) return { kind: 'puzzle' };
  if (q.kind === 'agreement') return { kind: 'agree' };
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  sandbox.location.hostname = host;
  const profile = profileOf(url);
  const job = { title: 'Senior Software Engineer', company: 'Acme' };
  let rule = null;
  let found = null;
  try {
    rule = R.answer(q, profile, { questions, job });
    found = P.answerFromProfile(q, profile, job, { questions });
  } catch (error) {
    return { kind: 'gpt', error: String(error.message) };
  }
  if (rule?.leave) return { kind: 'leave' };
  if (q.kind === 'eeo') return { kind: 'eeo', key: found?.key || '' };
  if (found && !found.needs) return { kind: 'rule', key: found.key || '', value: Array.isArray(found.value) ? found.value.join(' | ') : String(found.value ?? '') };
  if (T.isTech(q)) return { kind: 'tech' };
  return { kind: 'gpt' };
}

// ---------------------------------------------------------------- read
const lines = readFileSync(input, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const forms = lines.filter((r) => r.status === 'form');
const byPlatform = new Map();
for (const r of lines) {
  const p = r.platform.startsWith('company:') ? 'company sites' : r.platform;
  if (!byPlatform.has(p)) byPlatform.set(p, { links: 0, form: 0, closed: 0, account: 0, other: 0, questions: 0, kinds: {} });
  const row = byPlatform.get(p);
  row.links += 1;
  if (r.status === 'form') row.form += 1;
  else if (r.status === 'closed') row.closed += 1;
  else if (r.status === 'account') row.account += 1;
  else row.other += 1;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/\*/g, '').replace(/\s+/g, ' ').trim();
const totals = {};
const open = new Map(); // normalized wording → { q, count, platforms:Set, required, options, el }
const tech = new Map();
const ruleKeys = {};
for (const r of forms) {
  const p = r.platform.startsWith('company:') ? 'company sites' : r.platform;
  const row = byPlatform.get(p);
  const raws = (r.questions || []).map((q) => q.raw || { question: q.q, element: q.el, answerStyle: q.style, kind: q.kind, eeo: q.eeo, required: q.req, section: q.section, options: q.options });
  for (const raw of raws) {
    const c = classify(raw, raws, r.url || r.link);
    totals[c.kind] = (totals[c.kind] || 0) + 1;
    row.kinds[c.kind] = (row.kinds[c.kind] || 0) + 1;
    row.questions += 1;
    if (c.kind === 'rule') ruleKeys[c.key] = (ruleKeys[c.key] || 0) + 1;
    const into = c.kind === 'gpt' ? open : c.kind === 'tech' ? tech : null;
    if (!into) continue;
    const key = norm(raw.question).slice(0, 160);
    if (!into.has(key)) into.set(key, { q: String(raw.question).slice(0, 220), count: 0, platforms: new Set(), required: 0, el: raw.element, options: (raw.options || []).slice(0, 8) });
    const item = into.get(key);
    item.count += 1;
    item.platforms.add(p);
    if (raw.required) item.required += 1;
  }
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '–');
const all = Object.values(totals).reduce((a, b) => a + b, 0);
const out = [];
out.push('# Application forms survey', '');
out.push(`${lines.length} job links from the romva database (the Nov 2026 export), ${forms.length} application forms reached and read with betaR's own scanner. A closed Greenhouse / Ashby / Lever job was replaced by an open job at the same company. Nothing was typed, picked or sent.`, '');
out.push('## How betaR answers the questions (current rules)', '');
out.push('| | Questions | Share |', '|---|---:|---:|');
const NAMES = { rule: 'Rule, Profile or shared Q&A', eeo: 'Voluntary EEO (Profile)', agree: 'Agreement tick box', upload: 'Upload (Resume / cover letter / photo)', leave: 'Left empty on purpose', tech: 'Technical: ChatGPT for each job (never saved)', gpt: 'No rule yet: ChatGPT decides', puzzle: 'Puzzle / bot test (left empty)' };
for (const kind of Object.keys(NAMES)) if (totals[kind]) out.push(`| ${NAMES[kind]} | ${totals[kind]} | ${pct(totals[kind], all)} |`);
out.push(`| **All** | **${all}** | |`, '');
out.push('## Job sites', '');
out.push('| Site | Links | Forms read | Closed | Account first | No form / blocked | Questions | Rule | ChatGPT (no rule) | Tech |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const [p, row] of [...byPlatform.entries()].sort((a, b) => b[1].links - a[1].links)) {
  if (row.links < 2 && p !== 'company sites') continue;
  out.push(`| ${p} | ${row.links} | ${row.form} | ${row.closed} | ${row.account} | ${row.other} | ${row.questions} | ${pct(row.kinds.rule || 0, row.questions)} | ${pct(row.kinds.gpt || 0, row.questions)} | ${pct(row.kinds.tech || 0, row.questions)} |`);
}
out.push('');
const list = (map, n) => [...map.values()].sort((a, b) => b.count - a.count || b.platforms.size - a.platforms.size).slice(0, n);
out.push('## Questions no rule answers yet (ChatGPT decides), most asked first', '');
out.push('| Seen | Required | Sites | Question | Kind / options |', '|---:|---:|---|---|---|');
for (const item of list(open, 150)) out.push(`| ${item.count} | ${item.required} | ${[...item.platforms].slice(0, 4).join(', ')} | ${item.q.replace(/\|/g, '/')} | ${item.el}${item.options.length ? `: ${item.options.join(' / ').replace(/\|/g, '/').slice(0, 120)}` : ''} |`);
out.push('', '## Technical questions (never saved; ChatGPT answers them for each job), most asked first', '');
out.push('| Seen | Question |', '|---:|---|');
for (const item of list(tech, 60)) out.push(`| ${item.count} | ${item.q.replace(/\|/g, '/')} |`);
out.push('', '## What answers the rest (answer keys, most used first)', '');
out.push(Object.entries(ruleKeys).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([k, n]) => `\`${k}\` ${n}`).join(' · '), '');
const text = out.join('\n');
if (output) writeFileSync(output, text);
else console.log(text);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ totals, open: list(open, 400).map((x) => ({ ...x, platforms: [...x.platforms] })), tech: list(tech, 200).map((x) => ({ ...x, platforms: [...x.platforms] })) }, null, 1));
console.error(`forms ${forms.length} · questions ${all} · ${Object.entries(totals).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
