/**
 * betaR on a JobDiva job (the user, 2026-12-10 and 12-16): the job post's "Apply Now" is pressed, then
 * "Quick Apply (No Account)" in its pop-up (never Sign Into My Account / Create an Account + Apply). On the
 * form, the phone box has its own flag and "+1" in front of it, so the number goes in without "+1" (it
 * showed "+1 +1 (213) 555-0100"); the consent tick box ("By proceeding, you acknowledge and consent …") is
 * ticked. Nothing is submitted.
 *
 *   node test/jobdiva.mjs            (CHROME=…\chrome.exe and PUPPETEER_CORE=… to override)
 */
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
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
const BID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
fake.bids.set(BID, { id: BID, number: 114, company: 'Akraya', role: 'Senior Data Scientist', path: '/jobdiva/14', status: 'Draft', createdAt: new Date().toISOString() });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-jobdiva-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,1000'],
});

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

try {
  const id = await browser.installExtension(extension);
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`), { timeout: 20_000 });
  const worker = await sw.worker();
  await worker.evaluate((apiUrl) => chrome.storage.local.set({ settings: { token: 'rmv_test', apiUrl } }), fake.url);
  const dashboard = await browser.newPage();
  await dashboard.goto(`chrome-extension://${id}/dashboard.html`);
  await sleep(1500);

  const opened = await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), BID);
  check(opened?.ok === true, `Apply opened the JobDiva job (${JSON.stringify(opened)})`);
  let job = null;
  for (let i = 0; i < 20 && !job; i++) {
    job = (await browser.pages()).find((p) => p.url().includes('/jobdiva/14'));
    if (!job) await sleep(500);
  }
  await job.setViewport({ width: 1280, height: 1000 });
  const read = () =>
    job
      .evaluate(() => ({
        first: document.getElementById('jd-first')?.value || '',
        email: document.getElementById('jd-email')?.value || '',
        phone: document.getElementById('jd-phone')?.value || '',
        consent: Boolean(document.getElementById('jd-consent')?.checked),
        sent: /Thank you for applying/.test(document.body.innerText),
        quick: window.__jdQuick || 0,
        wrong: window.__jdWrong || '',
      }))
      .catch(() => ({}));
  let got = {};
  for (let i = 0; i < 60; i++) {
    got = await read();
    if (got.phone && got.consent) break;
    await sleep(1000);
  }
  await sleep(2000);
  got = await read();
  console.log(JSON.stringify(got));
  await job.screenshot({ path: path.join(SHOTS, 'betar-jobdiva-filled.png'), fullPage: true });
  check(got.quick === 1 && !got.wrong, `"Apply Now", then "Quick Apply (No Account)" pressed (quick ${got.quick}, wrong choice: ${got.wrong || 'none'})`);
  check(got.first === 'Jordan' && /@/.test(got.email), `name and email (${got.first}, ${got.email})`);
  check(got.phone.replace(/\D/g, '') === '2135550100' && !/\+/.test(got.phone), `the phone without +1: the box has its own +1 (${got.phone})`);
  check(got.consent, 'the "By proceeding, you acknowledge and consent" box ticked');
  check(!got.sent, 'not submitted (Apply: you submit)');

  // 3.3.0 (the user, 2026-12-18, Apolis): Autofill ran on the job post and read nothing, then the Quick Apply
  // form opened at the same address: its questions are listed without pressing Autofill, and Alt+G reads them.
  const post = await browser.newPage();
  await post.setViewport({ width: 1280, height: 1000 });
  await post.goto(`${fake.url}/jobdiva/14`);
  await sleep(2500);
  const inPost = (name) =>
    worker.evaluate(async (n) => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [n], func: (x) => (x === 'run' ? (window.JobStrikeApplicationAutofill.run(), true) : window.JobStrikeApplicationAutofill?.[x]?.() ?? null) });
      return r?.result ?? null;
    }, name);
  await inPost('run');
  let empty = null;
  for (let i = 0; i < 30; i++) {
    empty = await inPost('summary');
    if (empty && !empty.running && /No application questions/i.test(empty.status)) break;
    await sleep(500);
  }
  check(empty?.questions === 0 && !empty.filledPage, `the job post read empty is not "filled" (${empty?.questions} questions, filled ${empty?.filledPage})`);
  await post.click('#jd-apply');
  await sleep(300);
  await post.click('#jd-quick');
  let came = null;
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    came = await inPost('summary');
    if (came?.questions > 0) break;
  }
  check(came?.questions >= 5 && /questions? on this page/i.test(came.status), `the pop-up's questions listed by themselves (${came?.questions}: ${came?.status})`);
  await post.keyboard.down('Alt');
  await post.keyboard.press('KeyG');
  await post.keyboard.up('Alt');
  await sleep(500);
  const key = await inPost('summary');
  check(/none new|questions? on this page/i.test(key?.status || ''), `Alt+G reads the questions (${key?.status})`);
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
}
console.log(failed ? '\nJOBDIVA FAILED' : '\nJOBDIVA PASSED');
process.exit(failed ? 1 : 0);
