/**
 * betaR end to end: loads the extension into Chrome (puppeteer-core, Chrome's own
 * Extensions.loadUnpacked), points it at a fake romva.space (test/fake-romva.mjs)
 * and applies to its jobs:
 *   4. romva.space's Apply button → filled, not submitted; the person submits → Applied
 *   then auto apply:
 *   1. a one-page form            → filled, submitted, Applied on romva.space
 *   2. a two-page form            → Next, filled, submitted, Applied
 *   3. a sign-in that fails       → three tries, then "Needs you", still Draft
 *   5. Workday-style, new account → Apply, Apply Manually, Create Account, 5 steps, Submit, Applied
 *   6. Workday-style, account exists → Create Account fails, Sign In, 5 steps, Submit, Applied
 *   7. a security code by email   → typed in from romva.space's Outlook read, Applied
 *   8. a form inside a frame      → the frame's form opened, filled, submitted, Applied
 *   9. a remote job's questions   → time zone, overlap, start date, referral, felony, age,
 *                                   communities, language, salary from the post, cover letter,
 *                                   SMS ticked, job news not ticked → Applied
 *  10. email first, then password → Apply for this job online, email + Next, password + Sign In → Applied
 *  11. Jobvite (jobs.jobvite.com)  → the site's own answers (How did you hear, a Q&A answered its own
 *                                   way, a question only it asks) → Applied; Study is on for Jobvite:
 *                                   its questions are kept on romva.space (not the Profile's details)
 *  12. Taleo (acme.taleo.net)      → Dry run: filled, not submitted, left for you with a report
 *   then the dashboard's Defaults tab: a change saved (version 2), another bidder's save merged by
 *   itself, a clash chosen in the review, a site's switch and own answer, a question for every
 *   site, History, and a second computer loading the Profile (nothing sent). The job-site password
 *   set in 1.2.0 moves up to romva.space first.
 *
 *   node test/e2e.mjs            (CHROME=…\chrome.exe and PUPPETEER_CORE=… to override)
 *
 * Screenshots go to the folder in SHOTS (default: the system temp folder).
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PASSWORD, startFake } from './fake-romva.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || tmpdir();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fake = await startFake();
const profileDir = mkdtempSync(path.join(tmpdir(), 'betar-e2e-'));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: profileDir,
  // Jobs 11 and 12 are on job sites' own addresses, served by the fake.
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,920', '--host-resolver-rules=MAP jobs.jobvite.com 127.0.0.1,MAP acme.taleo.net 127.0.0.1'],
});

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

try {
  const id = await browser.installExtension(extension);
  console.log('betaR loaded:', id);
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`), { timeout: 20_000 });
  const worker = await swTarget.worker();
  await worker.evaluate(
    (apiUrl, password) =>
      chrome.storage.local.set({
        settings: { token: 'rmv_test', apiUrl },
        autoApplySettings: { submit: true, limit: 10, pauseSec: 1, maxMinutes: 5 },
        // The job-site password as betaR 1.2.0 kept it (the old Answers card): it moves up to romva.space.
        answers: { 'prof-1': { account: { password } } },
      }),
    fake.url,
    PASSWORD,
  );

  const dashboard = await browser.newPage();
  await dashboard.setViewport({ width: 1280, height: 1100 });
  await dashboard.goto(`chrome-extension://${id}/dashboard.html`);
  await sleep(2500);
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-dashboard-before.png'), fullPage: true });

  // romva.space's Apply button (job 4): the form is filled, never submitted; the person submits, then it is Applied.
  const opened = await dashboard.evaluate(() => chrome.runtime.sendMessage({ type: 'apply-one', bidId: '44444444-4444-4444-8444-444444444444' }));
  check(opened?.ok === true, `Apply button opened job 4 (${JSON.stringify(opened)})`);
  let jobPage = null;
  for (let i = 0; i < 20 && !jobPage; i++) {
    jobPage = (await browser.pages()).find((p) => p.url().includes('/jobs/4'));
    if (!jobPage) await sleep(500);
  }
  let filled = {};
  for (let i = 0; i < 40; i++) {
    filled = await jobPage
      .evaluate(() => ({
        first: document.querySelector('#first_name')?.value,
        email: document.querySelector('#email')?.value,
        auth: document.querySelector('#auth')?.value,
        sponsor: document.querySelector('input[name=sponsor]:checked')?.value,
        resume: document.querySelector('#resume')?.files?.[0]?.name,
      }))
      .catch(() => ({}));
    if (filled.first && filled.auth && filled.sponsor && filled.resume) break;
    await sleep(1000);
  }
  check(filled.first === 'Jordan' && filled.email === 'jordan.tester@example.com', `job 4 filled the name and email (${filled.first}, ${filled.email})`);
  check(filled.auth === 'Yes' && filled.sponsor === 'No', `job 4 filled work authorization and sponsorship (${filled.auth}, ${filled.sponsor})`);
  check(/Hooli_resume\.pdf$/.test(filled.resume || ''), `job 4 attached the Resume (${filled.resume})`);
  await sleep(6000);
  check(!fake.submissions['/jobs/4/submit'], 'job 4 was not submitted by betaR (Apply button: you submit)');
  await jobPage.screenshot({ path: path.join(SHOTS, 'betar-job4-filled.png'), fullPage: true });
  // betaR 2.8.0: you change an answer, then submit — Study keeps the page with your answer.
  await jobPage.evaluate(() => {
    const phone = document.querySelector('#phone');
    phone.value = '6505550199';
    phone.dispatchEvent(new Event('input', { bubbles: true }));
    phone.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await jobPage.click('button[type=submit]');
  for (let i = 0; i < 20 && [...fake.bids.values()].find((b) => b.number === 104).status !== 'Applied'; i++) await sleep(1000);
  check([...fake.bids.values()].find((b) => b.number === 104).status === 'Applied', 'job 4 became Applied after you submitted it');
  const mine = () => fake.shared.learned.find((row) => /phone/i.test(row.question) && row.lastAnswer === '6505550199');
  for (let i = 0; i < 10 && !mine(); i++) await sleep(500);
  check(mine()?.lastSource === 'You', `Study at Submit kept your phone answer (${JSON.stringify(mine() ?? fake.shared.learned.filter((row) => /phone/i.test(row.question)))})`);
  const auth4 = fake.shared.learned.find((row) => row.site === mine()?.site && /legally authorized/i.test(row.question));
  check(auth4?.lastAnswer === 'Yes' && auth4?.lastSource !== 'You', `…and betaR's own answers with where they came from (${auth4?.lastAnswer}, ${auth4?.lastSource})`);

  const started = await dashboard.evaluate(() => chrome.runtime.sendMessage({ type: 'auto-start' }));
  check(started?.ok === true, `auto apply started (${JSON.stringify(started)})`);

  const status = (n) => [...fake.bids.values()].find((b) => b.number === n)?.status;
  const deadline = Date.now() + 600_000;
  let needs = {};
  while (Date.now() < deadline) {
    needs = (await worker.evaluate(() => chrome.storage.local.get('needsYou'))).needsYou ?? {};
    const applied = [101, 102, 105, 106, 107, 108, 109, 110, 111].every((n) => status(n) === 'Applied');
    // Needs you: job 3 (sign-in refused) and job 12 (Taleo dry run). Job 7's emailed code comes from romva.space now.
    if (applied && Object.keys(needs).length >= 2) break;
    await sleep(3000);
  }
  await sleep(1500);
  await dashboard.bringToFront();
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-dashboard-after.png'), fullPage: true });
  const popup = await browser.newPage();
  await popup.setViewport({ width: 380, height: 1000 });
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await sleep(2000);
  await popup.screenshot({ path: path.join(SHOTS, 'betar-popup.png'), fullPage: true });

  const { events = [], autoApply = {} } = await worker.evaluate(() => chrome.storage.local.get(['events', 'autoApply']));
  console.log('\nApply log (newest first):');
  for (const e of events.slice(0, 30)) console.log(`  [${e.kind}] ${e.text}`);
  console.log('');

  check(status(101) === 'Applied', `job 1 (one page) is Applied on romva.space — ${status(101)}`);
  check(status(102) === 'Applied', `job 2 (two pages) is Applied on romva.space — ${status(102)}`);
  check(status(103) === 'Draft', `job 3 (sign-in that fails) is still Draft — ${status(103)}`);
  const three = Object.values(needs).find((n) => n.company === 'Initech');
  check(Boolean(three) && /could not sign in/i.test(three.reason) && /incorrect email or password/i.test(three.reason), `job 3 is under Needs you — ${three?.reason}`);
  check(status(105) === 'Applied', `job 5 (Workday-style, new account) is Applied — ${status(105)}`);
  check(status(106) === 'Applied', `job 6 (Workday-style, account exists) is Applied — ${status(106)}`);
  check(fake.accountLog.includes('created acme-wd'), `job 5 created the account (${fake.accountLog.join(', ')})`);
  check(fake.accountLog.includes('exists globex-wd') && fake.accountLog.includes('signed in globex-wd'), 'job 6 found the account and signed in');
  const wd1 = fake.submissions['/wd/acme-wd/apply/1'] || '';
  check(/first=Jordan/.test(wd1) && /city=Millbrae/.test(wd1) && /state=California/.test(wd1) && /zip=94030/.test(wd1), `Workday step 1 sent name and address (${wd1.slice(0, 160)})`);
  check(/previous=No/.test(wd1), 'Workday step 1: previously worked here = No');
  check(/source=[A-Za-z]/.test(wd1), `Workday step 1: how did you hear = ${(/source=([^&]*)/.exec(wd1) || [])[1]}`);
  check(/filename="Jordan_Tester_Acme_Workday_resume\.pdf"/.test(fake.submissions['/wd/acme-wd/apply/2'] || ''), 'Workday step 2 sent the Resume');
  check(/authorized=Yes/.test(fake.submissions['/wd/acme-wd/apply/3'] || '') && /sponsorship=No/.test(fake.submissions['/wd/acme-wd/apply/3'] || ''), 'Workday step 3: authorized Yes, sponsorship No');
  const wd4 = decodeURIComponent((fake.submissions['/wd/acme-wd/apply/4'] || '').replace(/\+/g, ' '));
  check(/gender=Male/.test(wd4) && /ethnicity=Asian/.test(wd4) && /veteran=I am not a protected veteran/.test(wd4) && /terms=yes/.test(wd4), `Workday step 4: EEO and terms (${wd4})`);
  check(status(107) === 'Applied', `job 7 (security code) is Applied — ${status(107)}`);
  check(/security_code=K7Q2M9XP/.test(fake.submissions['/jobs/7/code'] || ''), `job 7: the emailed code was typed in (${fake.submissions['/jobs/7/code'] || 'not sent'})`);
  check(fake.mailAsks.length >= 1 && /since=/.test(fake.mailAsks[0]), `job 7: asked romva.space for the code (${fake.mailAsks.join(' | ')})`);
  check(status(108) === 'Applied' && Boolean(fake.submissions['/embed/8/submit']), `job 8 (form in a frame) is Applied — ${status(108)}`);

  // Job 9: a remote job's questions.
  check(status(109) === 'Applied', `job 9 (remote questions) is Applied — ${status(109)}`);
  const nine = fake.submissions['/jobs/9/submit'] || '';
  const field = (name) => [...nine.matchAll(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`, 'g'))].map((m) => m[1]);
  const startDay = field('start')[0] || '';
  check(field('tz')[0] === 'Pacific Time (US & Canada)', `job 9: time zone = ${field('tz')[0]}`);
  check(field('overlap')[0] === '4 hours or more', `job 9: overlap = ${field('overlap')[0]}`);
  check(field('wfh')[0] === 'Yes', `job 9: works from where they live = ${field('wfh')[0]}`);
  check(/^\d{4}-\d\d-\d\d$/.test(startDay) && Date.parse(startDay) > Date.now() - 86_400_000, `job 9: start date = ${startDay} (tomorrow, or the next Monday)`);
  check(field('referred')[0] === 'No' && (field('referrer')[0] ?? '') === '', `job 9: referred = ${field('referred')[0]}, referrer box empty (“${field('referrer')[0]}”)`);
  check(field('felony')[0] === 'No' && field('ofac')[0] === 'No', `job 9: felony = ${field('felony')[0]}, sanctioned countries = ${field('ofac')[0]}`);
  check(field('age')[0] === '30-39', `job 9: age range = ${field('age')[0]}`);
  check(field('communities').join(',') === 'Parent', `job 9: communities = ${field('communities').join(',')}`);
  // betaR 2.9.0: the Profile's own answer from its question list (romva.space), not the built-in English.
  check(field('language')[0] === 'Spanish', `job 9: primary language = ${field('language')[0]} (from the Profile's question list)`);
  check(fake.shared.questionHits >= 1, `betaR downloaded the Profile's question list (${fake.shared.questionHits} asks)`);
  check(field('salary')[0] === '160000', `job 9: desired salary = ${field('salary')[0]} (the middle of $140,000 - $180,000)`);
  check(/Dear team/.test(field('cover')[0] || ''), 'job 9: the cover letter box got the cover letter');
  check(field('sms')[0] === 'yes' && field('news').length === 0, `job 9: text messages ticked (${field('sms')[0]}), job news left unticked (${field('news').length ? 'ticked' : 'empty'})`);

  // Job 10: an email-first sign-in.
  check(status(110) === 'Applied', `job 10 (email first, then password) is Applied — ${status(110)}`);
  check(fake.accountLog.includes('icims email') && fake.accountLog.includes('signed in icims'), 'job 10: the email page, then the password page, signed in');
  const one = fake.submissions['/jobs/1/submit'] || '';
  check(/name="first_name"\r\n\r\nJordan/.test(one), 'job 1 sent the first name');
  check(/name="email"\r\n\r\njordan\.tester@example\.com/.test(one), 'job 1 sent the email');
  check(/filename="Jordan_Tester_Acme_Robotics_resume\.pdf"/.test(one), 'job 1 sent the Resume PDF');
  check(/name="auth"\r\n\r\nYes/.test(one), 'job 1: authorized to work = Yes');
  check(/name="sponsor"\r\n\r\nNo/.test(one), 'job 1: sponsorship = No');
  check(/name="gender"\r\n\r\nMale/.test(one), 'job 1: gender = Male');
  const two = fake.submissions['/jobs/2/submit'] || '';
  check(/filename="Jordan_Tester_Globex_resume\.pdf"/.test(two) && /name="auth"\r\n\r\nYes/.test(two), 'job 2 (page 2) sent the Resume and work authorization');
  check(fake.shared.password === PASSWORD, "1.2.0's job-site password moved up to romva.space");

  // Job 11: Jobvite's own answers.
  check(status(111) === 'Applied', `job 11 (Jobvite) is Applied — ${status(111)}`);
  const eleven = fake.submissions['/jobvite/11/submit'] || '';
  const field11 = (name) => (new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(eleven) || [])[1];
  check(field11('source') === 'Company website', `job 11: how did you hear = ${field11('source')} (Jobvite's own; elsewhere Jobright AI)`);
  check(field11('license') === 'Yes', `job 11: driver's license = ${field11('license')} (a Q&A not set for all sites, Yes on Jobvite)`);
  check(field11('oncall') === 'Yes', `job 11: on-call rotations = ${field11('oncall')} (a question only Jobvite asks)`);
  check(field11('felony') === 'No', `job 11: felony = ${field11('felony')}`);
  // Study (on for Jobvite): its questions were kept, with the answers betaR gave; not the Profile's details.
  const learned = fake.shared.learned.filter((row) => row.site === 'jobvite');
  const learnedQ = (re) => learned.find((row) => re.test(row.question));
  check(learnedQ(/driver/i)?.lastAnswer === 'Yes' && /site/i.test(learnedQ(/driver/i)?.lastSource ?? ''), `Study kept Jobvite's license question (${learnedQ(/driver/i)?.lastAnswer}, ${learnedQ(/driver/i)?.lastSource})`);
  check(learnedQ(/on-call/i)?.lastAnswer === 'Yes' && learnedQ(/felony/i)?.lastAnswer === 'No' && learnedQ(/hear about/i)?.lastAnswer === 'Company website', `Study kept on-call, felony and how-did-you-hear (${learned.length} questions)`);
  // betaR 2.6.0: every question of the page (the Profile's details too), with its step; never the Resume upload.
  check(learned.some((row) => /first name/i.test(row.question)) && !learned.some((row) => /resume/i.test(row.question) && row.element === 'file'), `Study kept every question but the upload (${learned.map((row) => row.question).join(' | ')})`);
  check(learned.length > 0 && learned.every((row) => row.step >= 1), `each with its step (${[...new Set(learned.map((row) => `${row.step}${row.stepTitle ? ` ${row.stepTitle}` : ''}`))].join(', ')})`);
  // betaR 2.8.0: every site's questions are kept, whatever its Study switch says.
  check(new Set(fake.shared.learned.map((row) => row.site)).size >= 2, `Study kept questions from every site (${[...new Set(fake.shared.learned.map((row) => row.site))].join(', ')})`);

  // Job 12: Taleo in Dry run.
  check(status(112) === 'Draft' && !fake.submissions['/taleo/12/submit'], `job 12 (Taleo, Dry run) was not submitted — ${status(112)}`);
  const twelve = Object.values(needs).find((n) => n.company === 'Stark Industries');
  check(Boolean(twelve) && /Dry run on Taleo/.test(twelve.reason), `job 12 is under Needs you — ${twelve?.reason}`);
  const reported = twelve?.report?.pages?.flatMap((page) => page.fields) ?? [];
  check(reported.some((f) => /first name/i.test(f.q) && f.v === 'Jordan') && reported.some((f) => /sponsorship/i.test(f.q) && f.v === 'No'), `job 12's report says what went in (${reported.length} fields)`);
  check((autoApply.count ?? 0) === 9, `this run counted ${autoApply.count} applied (9 expected: job 7 too, with its emailed code)`);

  // ---- The Defaults tab
  const setField = (target, value) =>
    dashboard.evaluate(
      (t, v) => {
        const node = document.getElementById(`f-${t}`);
        if (!node) return false;
        node.value = v;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      },
      target,
      value,
    );
  const act = (name, arg) =>
    dashboard.evaluate(
      (a, g) => {
        const node = [...document.querySelectorAll('#defaultsPage [data-act]')].find((n) => n.dataset.act === a && (g === null || n.dataset.arg === g));
        if (!node || node.disabled) return false;
        node.click();
        return true;
      },
      name,
      arg ?? null,
    );
  const bar = () => dashboard.evaluate(() => document.querySelector('#defaultsPage .dsync')?.innerText ?? '');
  const until = async (test, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (await test()) return true;
      await sleep(300);
    }
    return false;
  };
  await dashboard.bringToFront();
  // betaR 2.9.1: Settings → "Reload questions" downloads the whole list again at once (else every hour).
  const hitsBefore = fake.shared.questionHits;
  await dashboard.evaluate(() => document.querySelector('.tabs [data-tab="settings"]').click());
  await dashboard.evaluate(() => document.getElementById('questionsReload').click());
  const questionsLine = () => dashboard.evaluate(() => document.getElementById('questionsLine')?.textContent ?? '');
  check(await until(async () => /^1 answer · 0 technical/.test(await questionsLine())) && fake.shared.questionHits > hitsBefore, `Settings → Reload questions: ${await questionsLine()}`);
  await dashboard.evaluate(() => document.querySelector('.tabs [data-tab="defaults"]').click());
  check(await until(async () => /version 1\b/.test(await bar())), `the Defaults tab loaded version 1 (${(await bar()).split('\n')[0]})`);
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-defaults-common.png'), fullPage: true });
  check(await setField('allSites.questions.desiredSalary', '155000'), 'typed a desired salary');
  check(/1 change/.test(await bar()), 'one change, not saved yet');
  await act('save');
  check(await until(() => fake.shared.version === 2), `saved on romva.space as version ${fake.shared.version}`);
  check(fake.shared.defaults?.allSites?.questions?.desiredSalary === '155000', 'romva.space has the new desired salary');
  check(await until(async () => /version 2\b/.test(await bar())), 'the tab shows version 2');
  // Another bidder saves other answers meanwhile: merged by itself.
  fake.otherSave((d) => {
    d.allSites.more.suffix = 'Jr';
  });
  await setField('allSites.remote.timeZone', 'Eastern Time');
  await act('save');
  check(await until(() => fake.shared.version === 4), `merged with another bidder's save: version ${fake.shared.version}`);
  check(fake.shared.defaults.allSites.more.suffix === 'Jr' && fake.shared.defaults.allSites.remote.timeZone === 'Eastern Time', 'both changes kept');
  // Both changed the same answer: the review.
  fake.otherSave((d) => {
    d.allSites.questions.noticePeriod = '1 month';
  });
  await until(async () => /version 4\b/.test(await bar()));
  await setField('allSites.questions.noticePeriod', '3 weeks');
  await act('save');
  check(await until(async () => /changed both here and there/.test(await bar())), 'the clash is shown for a choice');
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-defaults-clash.png'), fullPage: true });
  await act('resolve', 'theirs');
  check(await until(() => fake.shared.version === 6), `saved after the choice: version ${fake.shared.version}`);
  check(fake.shared.defaults.allSites.questions.noticePeriod === '1 month', "took theirs (the other bidder's 1 month)");
  // A site's switch, and its own answer.
  await act('section', 'taleo');
  await act('mode', 'taleo|on');
  await act('section', 'workday');
  // Indeed is Workday's own already (its lists have no Jobright AI): another answer is kept as Workday's.
  check(await setField('site.workday.questions.howDidYouHear', 'Company Career Site'), "typed Workday's own How did you hear");
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-defaults-workday.png'), fullPage: true });
  await act('save');
  check(await until(() => fake.shared.version === 7), `saved: version ${fake.shared.version}`);
  check(
    fake.shared.defaults.sites.taleo.autoSubmit === 'on' && fake.shared.defaults.sites.workday.answers['questions.howDidYouHear'] === 'Company Career Site',
    `Taleo on Auto-submit (${fake.shared.defaults.sites.taleo.autoSubmit}); Workday's own How did you hear (${fake.shared.defaults.sites.workday.answers['questions.howDidYouHear']})`,
  );
  // Study: Jobvite's learned questions on its page; one added to its Q&A.
  await act('section', 'jobvite');
  check(
    await until(async () => /Learned on Jobvite \(\d+\)/.test(await dashboard.evaluate(() => document.querySelector('#defaultsPage .dcontent')?.innerText ?? ''))),
    'Jobvite’s page lists what Study learned',
  );
  const felonyId = fake.shared.learned.find((row) => row.site === 'jobvite' && /felony/i.test(row.question))?.id;
  check(await act('adoptLearned', `jobvite|${felonyId}`), 'pressed Add to Q&A on the felony question');
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-defaults-learned.png'), fullPage: true });
  await act('save');
  check(await until(() => fake.shared.version === 8), `saved: version ${fake.shared.version}`);
  check(
    fake.shared.defaults.sites.jobvite.qa?.some((e) => /felony/i.test(e.question) && e.answer === 'No'),
    'the learned question is in Jobvite’s Q&A (No)',
  );
  // A question for every site.
  await act('section', 'qa');
  await dashboard.evaluate(() => {
    for (const [id, value] of [['new-q-all', 'Do you have a passport?'], ['new-a-all', 'Yes']]) {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await act('addQa', 'all');
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-defaults-qa.png'), fullPage: true });
  await act('save');
  check(await until(() => fake.shared.version === 9), `saved: version ${fake.shared.version}`);
  check(fake.shared.defaults.qa.some((e) => e.question === 'Do you have a passport?' && e.answer === 'Yes'), 'the question for every site is on romva.space');
  await act('section', 'history');
  check(await until(async () => (await dashboard.evaluate(() => document.querySelector('#defaultsPage .dcontent')?.innerText ?? '')).includes('v9')), 'History lists version 9');
  // A second computer opens the Profile: romva.space's version 8, nothing sent.
  const putsBefore = fake.shared.puts.length;
  await worker.evaluate(() => chrome.storage.local.remove('sharedDefaults'));
  const second = await dashboard.evaluate(() => chrome.runtime.sendMessage({ type: 'defaults-view', force: true }));
  check(second?.view?.version === 9 && fake.shared.puts.length === putsBefore, `a second computer loads version ${second?.view?.version}, sends nothing`);
  check(
    second?.view?.working?.sites?.workday?.answers?.['questions.howDidYouHear'] === 'Company Career Site' && second?.view?.password === PASSWORD,
    'with the answers and the job-site password',
  );
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close().catch(() => undefined);
  fake.close();
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    // Chrome may still hold a file
  }
}
console.log(failed ? '\nE2E FAILED' : '\nE2E PASSED');
process.exit(failed ? 1 : 0);
