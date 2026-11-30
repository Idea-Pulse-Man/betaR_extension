/**
 * betaR on a Dayforce-style form (Ant Design selects, like jobs.dayforcehcm.com's Personal
 * Information): the Apply button opens it, and the lists are filled the way the person fills them —
 * Mobile Phone Number's code "us +1", Country "United States of America" (not "United States Minor
 * Outlying Islands", deep in a 230-row list drawn only as it scrolls), State "California", How did
 * you hear "Indeed" (no Jobright on the list). The phone number goes in without "+1" (its code is
 * picked), only as the mobile: Home Phone Number and its code stay empty. Nothing is submitted. Needs the internet (the page loads Ant Design from unpkg).
 *
 *   node test/dayforce.mjs            (CHROME=…\chrome.exe and PUPPETEER_CORE=… to override)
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
const BID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
fake.bids.set(BID, { id: BID, number: 113, company: 'Central Insurance', role: 'Machine Learning Engineer', path: '/dayforce/13', status: 'Draft', createdAt: new Date().toISOString() });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-dayforce-')),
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
  check(opened?.ok === true, `Apply opened the Dayforce job (${JSON.stringify(opened)})`);
  let job = null;
  for (let i = 0; i < 20 && !job; i++) {
    job = (await browser.pages()).find((p) => p.url().includes('/dayforce/13'));
    if (!job) await sleep(500);
  }
  await job.setViewport({ width: 1280, height: 1000 });
  const read = () =>
    job
      .evaluate(() => {
        const chosen = (id) => document.getElementById(id)?.closest('.ant-select')?.querySelector('.ant-select-selection-item')?.getAttribute('title') || '';
        const value = (id) => document.getElementById(id)?.value || '';
        return {
          mobileCode: chosen('mobilePhoneCode'),
          homeCode: chosen('homePhoneCode'),
          mobile: value('mobilePhone'),
          home: value('homePhone'),
          country: chosen('country'),
          state: chosen('state'),
          heard: chosen('heard'),
          contact: chosen('contactMethod'),
          first: value('firstName'),
          city: value('city'),
          zip: value('zip'),
          sent: /Thank you for applying/.test(document.body.innerText),
        };
      })
      .catch(() => ({}));
  let got = {};
  for (let i = 0; i < 90; i++) {
    got = await read();
    if (got.mobileCode && got.country && got.state && got.heard && got.mobile) break;
    await sleep(1000);
  }
  await sleep(3000);
  got = await read();
  console.log(JSON.stringify(got));
  if (process.env.DEBUG) {
    const host = await job.evaluateHandle(() => document.getElementById('betar-application-autofill'));
    console.log(await host.evaluate((n) => (n ? n.shadowRoot.querySelector('#list')?.innerText || n.shadowRoot.innerHTML.slice(0, 3000) : 'no dialog')));
  }
  await job.screenshot({ path: path.join(SHOTS, 'betar-dayforce-filled.png'), fullPage: true });
  check(got.contact === 'Email', `Preferred Contact Method: Email (${got.contact})`);
  check(got.first === 'Jordan' && got.city === 'Millbrae' && got.zip === '94030', `name, city and zip (${got.first}, ${got.city}, ${got.zip})`);
  check(got.mobileCode === 'us +1', `Mobile Phone Number's code: us +1, replacing the "ca +1" it started on (${got.mobileCode})`);
  check(got.mobile.replace(/\D/g, '') === '2135550100', `the mobile number without +1 (${got.mobile})`);
  check(!got.home && !got.homeCode, `Home Phone Number and its code left empty: the phone is a mobile (${got.home || '-'}, ${got.homeCode || '-'})`);
  check(got.country === 'United States of America', `Country: United States of America (${got.country})`);
  check(got.state === 'California', `State/Province: California (${got.state})`);
  check(got.heard === 'Indeed', `How did you hear about this job?: Indeed (${got.heard})`);
  check(!got.sent, 'not submitted (Apply: you submit)');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
}
console.log(failed ? '\nDAYFORCE FAILED' : '\nDAYFORCE PASSED');
process.exit(failed ? 1 : 0);
