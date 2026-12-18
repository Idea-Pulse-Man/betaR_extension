/**
 * Lever reads the uploaded Resume (parseResume.js) and overwrites every box not changed by hand:
 * Current company ("Apple", the Resume's top job), Current location… On a REAL Lever form, with
 * Lever's parse answer faked (nothing is uploaded or sent), checks that betaR's answers win
 * whichever comes first (2026-12-10):
 *   A. betaR fills, then Lever's read finishes: Airbnb and "Millbrae, CA, USA" are kept.
 *   B. Lever's read fills "Apple" first, then betaR (replaced once): Airbnb.
 *
 *   node test/lever-company.mjs [https://jobs.lever.co/<company>/<job id>/apply]
 */
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const JOB = process.argv[2] || 'https://jobs.lever.co/planettechnologies/a3c7bd0c-a2a6-41fe-9be9-804638ade14b/apply';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const work = mkdtempSync(path.join(tmpdir(), 'betar-lever-company-'));
const resume = path.join(work, 'resume.pdf');
writeFileSync(resume, '%PDF-1.4\n% test resume\n');
/** What Lever's /parseResume would answer for a Resume whose top job is Apple. */
const PARSED = JSON.stringify({ position: 'Apple', location: { name: 'Cupertino, CA, USA', id: 'x' }, phone: '', name: '', email: '' });

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  userDataDir: path.join(work, 'chrome'),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,1000'],
});

async function open(parseDelayMs) {
  const page = await browser.newPage();
  let parsedAt = 0;
  page.parsedAt = () => parsedAt;
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    // Lever's Resume read (POST /parseResume), never its script /js/parseResume.js.
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/parseResume') {
      await sleep(parseDelayMs);
      parsedAt = Date.now();
      return req.respond({ status: 200, contentType: 'application/json', body: PARSED });
    }
    // Nothing else goes to the company.
    if (req.method() !== 'GET' && !/hcaptcha/.test(req.url())) return req.abort();
    return req.continue();
  });
  await page.goto(JOB, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.addScriptTag({ path: path.join(extension, 'autofill/application-autofill-fill.js') });
  return page;
}

const fillBoth = (page) =>
  page.evaluate(async () => {
    const org = document.querySelector('input[name=org]');
    const place = document.querySelector('input.location-input');
    org.setAttribute('data-betar-q', 'org');
    place.setAttribute('data-betar-q', 'loc');
    const company = await window.JobStrikeFormFill.fill({ id: 'org', question: 'Current company', element: 'text', answerStyle: 'text' }, 'Airbnb', { replace: true });
    const companyAt = Date.now();
    const location = await window.JobStrikeFormFill.fill({ id: 'loc', question: 'Current location', element: 'text', answerStyle: 'text' }, 'Millbrae, CA', {
      alternatives: ['Millbrae', 'Millbrae, CA, USA'],
      replace: true,
    });
    return { company: company.status, location: location.status, companyAt };
  });

const shown = (page) =>
  page.evaluate(() => ({
    org: document.querySelector('input[name=org]').value,
    place: document.querySelector('input.location-input').value,
    selected: document.querySelector('#selected-location').value,
  }));

const upload = async (page) => {
  const input = await page.$('#resume-upload-input');
  await input.uploadFile(resume);
};

try {
  // A. betaR first, Lever's read finishes 3 s later.
  {
    const page = await open(8000);
    await upload(page);
    const done = await fillBoth(page);
    await sleep(3000);
    const got = await shown(page);
    console.log('A', JSON.stringify({ done, got }));
    check(done.company === 'filled' && done.location === 'filled', 'A: both filled');
    // Current company is typed while Lever reads; the location waits for the read (its hidden place).
    check(page.parsedAt() > done.companyAt, "A: Lever's read finished after betaR typed Current company");
    check(got.org === 'Airbnb', `A: Current company kept after Lever's read: "${got.org}"`);
    check(/^Millbrae, CA/.test(got.place), `A: Current location kept after Lever's read: "${got.place}"`);
    check(/millbrae/i.test(got.selected), `A: Lever's hidden picked place is Millbrae too: ${got.selected}`);
    await page.close();
  }
  // B. Lever's read first ("Apple"), then betaR replaces it once.
  {
    const page = await open(200);
    await upload(page);
    await sleep(1500);
    const before = await shown(page);
    check(before.org === 'Apple', `B: Lever filled "${before.org}" from the Resume`);
    await fillBoth(page);
    await sleep(500);
    const got = await shown(page);
    console.log('B', JSON.stringify({ before, got }));
    check(got.org === 'Airbnb', `B: Current company now "${got.org}"`);
    check(/^Millbrae, CA/.test(got.place) && /millbrae/i.test(got.selected), `B: Current location "${got.place}", picked place set`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failed ? 'FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
