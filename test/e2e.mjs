/**
 * betaR end to end: loads the extension into Chrome (puppeteer-core, Chrome's own
 * Extensions.loadUnpacked), points it at a fake romva.space (test/fake-romva.mjs)
 * and runs auto apply over its three jobs:
 *   1. a one-page form            → filled, submitted, Applied on romva.space
 *   2. a two-page form            → Next, filled, submitted, Applied
 *   3. a sign-in page             → left under "Needs you", still Draft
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
import { startFake } from './fake-romva.mjs';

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
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,920'],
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
    (apiUrl) =>
      chrome.storage.local.set({
        settings: { token: 'rmv_test', apiUrl },
        autoApplySettings: { submit: true, limit: 5, pauseSec: 1, maxMinutes: 4 },
      }),
    fake.url,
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
  await jobPage.click('button[type=submit]');
  for (let i = 0; i < 20 && [...fake.bids.values()].find((b) => b.number === 104).status !== 'Applied'; i++) await sleep(1000);
  check([...fake.bids.values()].find((b) => b.number === 104).status === 'Applied', 'job 4 became Applied after you submitted it');

  const started = await dashboard.evaluate(() => chrome.runtime.sendMessage({ type: 'auto-start' }));
  check(started?.ok === true, `auto apply started (${JSON.stringify(started)})`);

  const status = (n) => [...fake.bids.values()].find((b) => b.number === n)?.status;
  const deadline = Date.now() + 240_000;
  let needs = {};
  while (Date.now() < deadline) {
    needs = (await worker.evaluate(() => chrome.storage.local.get('needsYou'))).needsYou ?? {};
    if (status(101) === 'Applied' && status(102) === 'Applied' && Object.keys(needs).length >= 1) break;
    await sleep(2000);
  }
  await sleep(1500);
  await dashboard.bringToFront();
  await dashboard.screenshot({ path: path.join(SHOTS, 'betar-dashboard-after.png'), fullPage: true });
  await dashboard.evaluate(() => {
    document.getElementById('answersBox').open = true;
  });
  await sleep(500);
  const answersBox = await dashboard.$('#answersBox');
  await answersBox.screenshot({ path: path.join(SHOTS, 'betar-answers.png') });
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
  check(status(103) === 'Draft', `job 3 (sign-in) is still Draft — ${status(103)}`);
  const three = Object.values(needs).find((n) => n.company === 'Initech');
  check(Boolean(three) && /sign in/i.test(three.reason), `job 3 is under Needs you — ${three?.reason}`);
  const one = fake.submissions['/jobs/1/submit'] || '';
  check(/name="first_name"\r\n\r\nJordan/.test(one), 'job 1 sent the first name');
  check(/name="email"\r\n\r\njordan\.tester@example\.com/.test(one), 'job 1 sent the email');
  check(/filename="Jordan_Tester_Acme_Robotics_resume\.pdf"/.test(one), 'job 1 sent the Resume PDF');
  check(/name="auth"\r\n\r\nYes/.test(one), 'job 1: authorized to work = Yes');
  check(/name="sponsor"\r\n\r\nNo/.test(one), 'job 1: sponsorship = No');
  check(/name="gender"\r\n\r\nMale/.test(one), 'job 1: gender = Male');
  const two = fake.submissions['/jobs/2/submit'] || '';
  check(/filename="Jordan_Tester_Globex_resume\.pdf"/.test(two) && /name="auth"\r\n\r\nYes/.test(two), 'job 2 (page 2) sent the Resume and work authorization');
  check((autoApply.count ?? 0) >= 2, `this run counted ${autoApply.count} applied`);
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
