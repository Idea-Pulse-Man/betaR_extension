/**
 * Lever's "Current location" on a REAL Lever form (jobs.lever.co): betaR types the city key by key,
 * Lever's own list comes up, and its "Millbrae, CA, USA" row is picked (the hidden selectedLocation
 * is filled), as the user does (2026-12-10). Also: the scanner's question for it, and what the box
 * holds after the box is left. Nothing is sent: the form's submit is blocked and never pressed.
 * Needs the internet.
 *
 *   node test/lever-location.mjs [https://jobs.lever.co/<company>/<job id>/apply]
 */
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const puppeteer = require(process.env.PUPPETEER_CORE || path.resolve(extension, '../resume_agent/node_modules/puppeteer-core'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const JOB = process.argv[2] || 'https://jobs.lever.co/planettechnologies/a3c7bd0c-a2a6-41fe-9be9-804638ade14b/apply';

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-lever-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1320,1000'],
});
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    // Nothing goes to the company: the application's POST and uploads are blocked.
    if (req.method() !== 'GET' && !/hcaptcha/.test(req.url())) return req.abort();
    return req.continue();
  });
  await page.goto(JOB, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.addScriptTag({ path: path.join(extension, 'autofill/application-autofill-fill.js') });
  const run = async (answer) =>
    page.evaluate(async (answer) => {
      const box = document.querySelector('input.location-input');
      box.setAttribute('data-betar-q', 'loc');
      const outcome = await window.JobStrikeFormFill.fill(
        { id: 'loc', question: 'Current location', element: 'text', answerStyle: 'text' },
        answer.value,
        { alternatives: answer.alternatives, replace: true },
      );
      await new Promise((r) => setTimeout(r, 400));
      // Leaving the box afterwards must keep it (Lever empties it when its list is still open).
      box.dispatchEvent(new FocusEvent('blur'));
      await new Promise((r) => setTimeout(r, 200));
      return { outcome, shown: box.value, selected: document.querySelector('#selected-location')?.value || '' };
    }, answer);

  const got = await run({ value: 'Millbrae, CA', alternatives: ['Millbrae', 'Millbrae, CA, United States', 'Millbrae, CA, USA'] });
  console.log(JSON.stringify(got));
  check(got.outcome.status === 'filled', `filled (${got.outcome.status} ${got.outcome.reason})`);
  check(/^Millbrae, CA/i.test(got.shown), `box shows Lever's own row: "${got.shown}"`);
  check(/millbrae/i.test(got.selected), 'hidden selectedLocation holds the picked place');
} finally {
  await browser.close();
}
console.log(failed ? 'FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
