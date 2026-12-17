/**
 * A job page that says the job is closed (Ashby's "Application submission is unavailable at this
 * time") → Expired on romva.space; a page that says it was sent (Ashby's "Your application to Juniper
 * Square was successfully submitted") → Applied and the tab closed. Both opened with Apply, as from
 * Manual apply; the closed one also with auto apply's own mode is not needed (same check).
 *
 *   node test/closed.mjs            (CHROME=…\chrome.exe and PUPPETEER_CORE=… to override)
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fake = await startFake();
const CLOSED = 'eeeeeeee-1515-4eee-8eee-eeeeeeeeeeee';
const SENT = 'ffffffff-1616-4fff-8fff-ffffffffffff';
fake.bids.set(CLOSED, { id: CLOSED, number: 115, company: 'Runway', role: 'Sr/Staff Product Manager', path: '/closed/15', status: 'Draft', createdAt: new Date().toISOString() });
fake.bids.set(SENT, { id: SENT, number: 116, company: 'Juniper Square', role: 'Customer Success Manager', path: '/sent/16', status: 'Draft', createdAt: new Date().toISOString() });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-closed-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1200,900'],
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

  for (const [bid, path, want] of [
    [CLOSED, '/closed/15', 'Expired'],
    [SENT, '/sent/16', 'Applied'],
  ]) {
    const opened = await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), bid);
    check(opened?.ok === true, `Apply opened ${path}`);
    let status = '';
    let tabOpen = true;
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      status = fake.bids.get(bid).status;
      tabOpen = (await browser.pages()).some((p) => p.url().includes(path));
      if (status === want && !tabOpen) break;
    }
    check(status === want, `${path} → ${want} on romva.space (${status})`);
    check(!tabOpen, `the ${want === 'Applied' ? 'sent' : 'closed job'}'s tab was closed`);
  }
  const log = await worker.evaluate(async () => JSON.stringify((await chrome.storage.local.get(null)) || {}).match(/Closed — [^"]{0,160}/)?.[0] || '');
  console.log('log:', log);
  // Current / Most Recent Company: Airbnb (the Profile's own top job), not Apple (the tailored Resume's first).
  const COMPANY = '17171717-1717-4171-8171-171717171717';
  fake.bids.set(COMPANY, { id: COMPANY, number: 117, company: 'Initech', role: 'Platform Engineer', path: '/company/17', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), COMPANY);
  let form = null;
  let got = {};
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    form ??= (await browser.pages()).find((p) => p.url().includes('/company/17'));
    got = form ? await form.evaluate(() => ({ current: document.getElementById('current_company')?.value, recent: document.getElementById('recent_company')?.value })).catch(() => ({})) : {};
    if (got.current && got.recent) break;
  }
  check(got.current === 'Airbnb', `Current Company: Airbnb (${got.current})`);
  check(got.recent === 'Airbnb', `Most Recent Company: Airbnb (${got.recent})`);
  // School: typed in the words school lists use, then picked (UC Berkeley, never an Extension / City College).
  const SCHOOL = '18181818-1818-4181-8181-181818181818';
  fake.bids.set(SCHOOL, { id: SCHOOL, number: 118, company: 'Hooli', role: 'Data Engineer', path: '/school/18', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), SCHOOL);
  let schoolPage = null;
  let picked = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    schoolPage ??= (await browser.pages()).find((p) => p.url().includes('/school/18'));
    picked = schoolPage ? await schoolPage.evaluate(() => document.getElementById('school_value')?.value || '').catch(() => '') : '';
    if (picked) break;
  }
  check(picked === 'University of California, Berkeley', `School picked from the list: University of California, Berkeley (${picked || 'nothing picked'})`);
  // Age group: the list opened as it is, the group holding the Profile's age (born 1992-03-15).
  const AGE = '19191919-1919-4191-8191-191919191919';
  fake.bids.set(AGE, { id: AGE, number: 119, company: 'Hooli', role: 'Analyst', path: '/age/19', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), AGE);
  const today = new Date();
  const years = today.getFullYear() - 1992 - (today.getMonth() < 2 || (today.getMonth() === 2 && today.getDate() < 15) ? 1 : 0);
  const wantAge = ['18-24', '25-34', '35-44', '45-54'].find((g) => { const [a, b] = g.split('-').map(Number); return years >= a && years <= b; });
  let agePage = null;
  let group = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    agePage ??= (await browser.pages()).find((p) => p.url().includes('/age/19'));
    group = agePage ? await agePage.evaluate(() => document.getElementById('age_value')?.value || '').catch(() => '') : '';
    if (group) break;
  }
  check(group === wantAge, `Age group picked from the list: ${wantAge} (${group || 'nothing picked'})`);
  // Location the site guessed ("California, United States"): searched and picked again with the city.
  const PLACE = '20202020-2020-4202-8202-202020202020';
  fake.bids.set(PLACE, { id: PLACE, number: 120, company: 'Hooli', role: 'Planner', path: '/place/20', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), PLACE);
  let placePage = null;
  let place = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    placePage ??= (await browser.pages()).find((p) => p.url().includes('/place/20'));
    place = placePage ? await placePage.evaluate(() => document.getElementById('place_value')?.value || '').catch(() => '') : '';
    if (/millbrae/i.test(place)) break;
  }
  check(place === 'Millbrae, California, United States', `Location: the site's guess replaced by Millbrae, California, United States (${place})`);
  // "Location — Please confirm the US state you are based": the state, typed slowly, picked once the list shows it.
  const STATE = '23232323-2323-4232-8232-232323232323';
  fake.bids.set(STATE, { id: STATE, number: 123, company: 'Hooli', role: 'Designer', path: '/state/23', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), STATE);
  let statePage = null;
  let us = {};
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    statePage ??= (await browser.pages()).find((p) => p.url().includes('/state/23'));
    us = statePage ? await statePage.evaluate(() => ({ picked: document.getElementById('state_value')?.value || '', typed: document.getElementById('typed_at_pick')?.value || '' })).catch(() => ({})) : {};
    if (us.picked) break;
  }
  if (!us.picked) {
    const row = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: '*://*/state/23*' });
      if (!tab) return null;
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { const api = window.JobStrikeApplicationAutofill; return { row: (api?.report?.() || []).find((r) => /location/i.test(r.q)), field: (api?.fields?.() || []).find((f) => /location/i.test(f.question)) }; } });
      return r?.result ?? null;
    });
    console.log('    state row:', JSON.stringify(row));
  }
  check(us.picked === 'California, USA', `US state Location: California, USA (${us.picked || 'nothing picked'})`);
  check(Boolean(us.typed) && us.typed.length <= 3, `picked while typing slowly, after "${us.typed}" (not the whole word)`);
  // Two other menus stuck open (Gender, Veteran): the visa sponsorship list still gets its own "No".
  const STUCK = '22222222-2222-4222-8222-222222222222';
  fake.bids.set(STUCK, { id: STUCK, number: 122, company: 'Hooli', role: 'Enterprise Solutions Engineer', path: '/stuck/22', status: 'Draft', createdAt: new Date().toISOString() });
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), STUCK);
  let stuckPage = null;
  let visa = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    stuckPage ??= (await browser.pages()).find((p) => p.url().includes('/stuck/22'));
    visa = stuckPage ? await stuckPage.evaluate(() => document.getElementById('visa_value')?.value || '').catch(() => '') : '';
    if (visa) break;
  }
  // What betaR's own window says about it (from: profile = betaR's rules; altv = the second pass).
  const visaRow = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: '*://*/stuck/22*' });
    if (!tab) return null;
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (() => { const api = window.JobStrikeApplicationAutofill; const row = (api?.report?.() || []).find((r) => /visa sponsorship/i.test(r.q)); const field = (api?.fields?.() || []).find((f) => /visa sponsorship/i.test(f.question)); return row ? { ...row, options: field?.options || [] } : null; })() });
    return r?.result ?? null;
  });
  console.log('    visa row:', JSON.stringify(visaRow));
  check(visa === 'No', `Visa sponsorship: No, with the Gender and Veteran menus open (${visa || 'nothing picked'})`);
  check(visaRow?.status === 'filled' && !/Male|veteran/i.test(JSON.stringify(visaRow?.options || visaRow?.choices || '')), `betaR's window shows it filled, without Gender / Veteran choices (${visaRow?.status} ${visaRow?.from || ''} ${visaRow?.why || ''})`);
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
}
console.log(failed ? '\nCLOSED FAILED' : '\nCLOSED PASSED');
process.exit(failed ? 1 : 0);
