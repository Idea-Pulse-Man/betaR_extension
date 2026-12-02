/**
 * betaR 2.5.0 — altv's functions in betaR, on fake job pages (test/fake-romva.mjs):
 *   /altv/21   files first; the site's own wrong company and email replaced once; the cover letter in a
 *              toolbar editor; the photo; the Resume pasted as text; Work Experience 1 with its title,
 *              company and start month / year from the Profile; a country list without the United
 *              States → Other + "please specify" → United States; Alt+X stops the tab while ChatGPT is
 *              asked (it is left for you); Alt+Q answers the question you are in
 *   /upload/22 Alt+U: no file box, only "My Computer" → pressed and handed the Resume
 *
 *   node test/altv-parity.mjs     (CHROME=…\chrome.exe and PUPPETEER_CORE=… to override)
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
const ALTV = '21212121-2121-4212-8212-212121212121';
const UPLOAD = '22222222-2222-4222-8222-222222222222';
fake.bids.set(ALTV, { id: ALTV, number: 121, company: 'Globex', role: 'Backend Engineer', path: '/altv/21', status: 'Draft', createdAt: new Date().toISOString() });
fake.bids.set(UPLOAD, { id: UPLOAD, number: 122, company: 'Globex', role: 'Data Analyst', path: '/upload/22', status: 'Draft', createdAt: new Date().toISOString() });
const REDRAW = '23232323-2323-4232-8232-232323232323';
fake.bids.set(REDRAW, { id: REDRAW, number: 123, company: 'Globex', role: 'Platform Engineer', path: '/redraw/23', status: 'Draft', createdAt: new Date().toISOString() });
const ZUORA = '24242424-2424-4242-8242-242424242424';
fake.bids.set(ZUORA, { id: ZUORA, number: 124, company: 'Zuora', role: 'Solutions Engineer', path: '/zuora/24', status: 'Draft', createdAt: new Date().toISOString() });
const JFROG = '26262626-2626-4262-8262-262626262626';
fake.bids.set(JFROG, { id: JFROG, number: 126, company: 'JFrog', role: 'Professional Services DevOps Architect', path: '/jfrog/26?gh_jid=26', status: 'Draft', createdAt: new Date().toISOString() });
const SKILLSOFT = '25252525-2525-4252-8252-252525252525';
fake.bids.set(SKILLSOFT, { id: SKILLSOFT, number: 125, company: 'Skillsoft', role: 'Solutions Partner', path: '/skillsoft/25', status: 'Draft', createdAt: new Date().toISOString() });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADFUL ? false : true,
  pipe: true,
  enableExtensions: true,
  userDataDir: mkdtempSync(path.join(tmpdir(), 'betar-altv-')),
  // chatgpt.com unreachable: ChatGPT is asked and never answers (the tab waits, for Alt+X).
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1200,900', '--host-resolver-rules=MAP chatgpt.com 127.0.0.1:9, MAP *.chatgpt.com 127.0.0.1:9'],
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
  // ChatGPT's window gets nothing put in it: the question waits (as when ChatGPT is slow).
  await worker.evaluate(() => {
    const real = chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.scripting.executeScript = async (details) => {
      const tab = await chrome.tabs.get(details.target.tabId).catch(() => null);
      if (/chatgpt\.com|127\.0\.0\.1:9/.test(tab?.url || tab?.pendingUrl || '')) return [{ result: true }];
      return real(details);
    };
  });
  const dashboard = await browser.newPage();
  await dashboard.goto(`chrome-extension://${id}/dashboard.html`);
  await sleep(1500);

  // ---- /altv/21 with the Apply button
  const opened = await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), ALTV);
  check(opened?.ok === true, 'Apply opened /altv/21');
  let job = null;
  for (let i = 0; i < 30 && !job; i++) {
    job = (await browser.pages()).find((p) => p.url().includes('/altv/21'));
    if (!job) await sleep(500);
  }
  const read = () =>
    job.evaluate(() => ({
      email: document.getElementById('email').value,
      company: document.getElementById('current_company').value,
      resume: document.getElementById('resume').files?.[0]?.name || '',
      photo: document.getElementById('photo').files?.[0]?.name || '',
      cover: document.getElementById('cover_editor').innerText.trim(),
      pasted: document.getElementById('resume_text').value,
      title: document.getElementById('wx_title').value,
      wxCompany: document.getElementById('wx_company').value,
      month: document.getElementById('wx_month').value,
      year: document.getElementById('wx_year').value,
      citizenship: document.getElementById('citizenship').value,
      other: document.getElementById('citizenship_other').value,
    }));
  let got = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    got = await read().catch(() => null);
    if (got?.cover && got?.year && got?.other) break;
  }
  console.log('    page:', JSON.stringify(got));
  const rows = await worker.evaluate(async () => {
    const tab = (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/altv/21'));
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JobStrikeApplicationAutofill?.report?.() ?? [] });
    return r?.result ?? [];
  });
  for (const row of rows) if (process.env.VERBOSE || /company|email/i.test(row.q)) console.log(`    ${row.q} · ${row.status} · ${row.from} · ${row.v} · ${row.key}${row.why ? ` (${row.why})` : ''}`);
  check(got?.email === 'jordan.tester@example.com', `the site's own email replaced by the Profile's (${got?.email})`);
  check(got?.company === 'Airbnb', `the site's own company "Apple" replaced by the real one (${got?.company})`);
  check(/\.pdf$/i.test(got?.resume || ''), `Resume attached (${got?.resume})`);
  check(/^photo\.(jpg|png|webp)$/.test(got?.photo || ''), `photo attached to "Profile Photo" (${got?.photo})`);
  check(/Dear team/.test(got?.cover || ''), `cover letter typed into the toolbar editor (${(got?.cover || '').slice(0, 30)})`);
  check(/Jordan Tester/.test(got?.pasted || '') && /Airbnb/.test(got?.pasted || '') && /April 2021/.test(got?.pasted || ''), 'the Resume pasted as text, with its jobs and their dates');
  check(got?.title === 'Senior Software Engineer' && got?.wxCompany === 'Airbnb', `Work Experience 1: title and company (${got?.title} · ${got?.wxCompany})`);
  check(got?.month === 'April' && got?.year === '2021', `Work Experience 1: start month and year from the Profile (${got?.month} ${got?.year})`);
  check(got?.citizenship === 'Other' && got?.other === 'United States', `a country list without the United States: Other, specified United States (${got?.citizenship} · ${got?.other})`);

  // Alt+X while ChatGPT is asked ("Why do you want to join Globex?"): stopped, and left for you.
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/altv/21'))?.id);
  let waiting = false;
  for (let i = 0; i < 30 && !waiting; i++) {
    waiting = await worker.evaluate(async (tab) => {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab }, func: () => window.JobStrikeApplicationAutofill?.summary?.() ?? null });
      return Boolean(r?.result?.waiting);
    }, tabId).catch(() => false);
    if (!waiting) await sleep(1000);
  }
  check(waiting, 'ChatGPT is asked the open question (the tab waits)');
  await dashboard.evaluate((tab) => chrome.runtime.sendMessage({ type: 'key', command: 'stop-tab', tabId: tab }), tabId);
  await sleep(1500);
  const after = await worker.evaluate(async (tab) => {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab }, func: () => window.JobStrikeApplicationAutofill?.summary?.() ?? null });
    const { needsYou = {} } = await chrome.storage.local.get('needsYou');
    return { summary: r?.result ?? null, needs: Object.values(needsYou).find((n) => n.tabId === tab)?.reason || '' };
  }, tabId);
  check(!after.summary?.waiting && /stopped it \(Alt\+X\)|Stopped \(Alt\+X\)/i.test(after.summary?.status || ''), `Alt+X stopped the tab (${(after.summary?.status || '').slice(0, 60)})`);
  check(/stopped it/.test(after.needs), `the job is left for you (${after.needs})`);

  // Alt+Q in "Current Company" after you typed something else: the rule's answer, replacing it.
  await job.evaluate(() => {
    const box = document.getElementById('current_company');
    box.value = 'Initech';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
  });
  await dashboard.evaluate((tab) => chrome.runtime.sendMessage({ type: 'key', command: 'answer-focused', tabId: tab }), tabId);
  let company = '';
  for (let i = 0; i < 15; i++) {
    await sleep(700);
    company = await job.evaluate(() => document.getElementById('current_company').value);
    if (company === 'Airbnb') break;
  }
  if (company !== 'Airbnb') {
    const status = await worker.evaluate(async (tab) => {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab }, func: () => ({ s: window.JobStrikeApplicationAutofill?.summary?.()?.status ?? null, a: document.activeElement?.id || document.activeElement?.tagName }) });
      return r?.result;
    }, tabId);
    console.log('    after Alt+Q:', JSON.stringify(status));
    const direct = await worker.evaluate(async (tab) => {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab },
        func: async () => {
          document.getElementById('current_company').focus();
          try {
            await window.JobStrikeApplicationAutofill.answerFocused();
            return `done: ${window.JobStrikeApplicationAutofill.summary().status}`;
          } catch (error) {
            return `threw: ${error?.stack || error}`;
          }
        },
      });
      return r?.result;
    }, tabId);
    console.log('    Alt+Q called directly:', String(direct).slice(0, 400));
  }
  check(company === 'Airbnb', `Alt+Q answered the question you are in (${company})`);

  // ---- /upload/22: Alt+U with only a "My Computer" button
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), UPLOAD);
  let up = null;
  for (let i = 0; i < 30 && !up; i++) {
    up = (await browser.pages()).find((p) => p.url().includes('/upload/22'));
    if (!up) await sleep(500);
  }
  await sleep(4000);
  const upTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/upload/22'))?.id);
  await dashboard.evaluate((tab) => chrome.runtime.sendMessage({ type: 'key', command: 'upload-files', tabId: tab }), upTab);
  let picked = '';
  for (let i = 0; i < 20; i++) {
    await sleep(700);
    picked = await up.evaluate(() => document.getElementById('picked').textContent);
    if (picked) break;
  }
  check(/Attached: .*\.pdf/i.test(picked), `Alt+U pressed "My Computer" and handed it the Resume (${picked || 'nothing'})`);
  // ---- /redraw/23 (the user's screenshot, 2026-12-02): Education drawn again after the Resume and after
  // the School; an SMS consent naming the phone (Yes / No); "Race and Ethnicity" with "Asian (Not Hispanic or Latino)".
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), REDRAW);
  let rd = null;
  for (let i = 0; i < 30 && !rd; i++) {
    rd = (await browser.pages()).find((p) => p.url().includes('/redraw/23'));
    if (!rd) await sleep(500);
  }
  const readRedraw = () =>
    rd.evaluate(() => ({
      school: document.getElementById('school').value,
      degree: document.getElementById('degree').value,
      discipline: document.getElementById('discipline').value,
      sms: document.getElementById('sms').value,
      race: document.getElementById('race').value,
      hispanic: document.getElementById('hispanic').value,
      race2: document.getElementById('race2')?.value ?? '',
      asianGroup: document.getElementById('asian_group')?.value ?? '',
      auth: document.getElementById('auth').value,
      emp: ['emp_company', 'emp_title', 'emp_start_month', 'emp_start_year', 'emp_end_month', 'emp_end_year'].map((id) => document.getElementById(id).value),
      empCurrent: document.getElementById('emp_current').checked,
      authError: document.getElementById('auth-error').textContent,
      redrawn: Boolean(document.body.dataset.redrawn && document.body.dataset.schoolRedrawn),
    }));
  let redrawn = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    redrawn = await readRedraw().catch(() => null);
    if (redrawn?.school && redrawn?.degree && redrawn?.discipline && redrawn?.sms && redrawn?.race && redrawn?.asianGroup && redrawn?.auth && !redrawn?.authError && redrawn?.emp?.[3]) break;
  }
  console.log('    redraw page:', JSON.stringify(redrawn));
  const redrawRows = await worker.evaluate(async () => {
    const tab = (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/redraw/23'));
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JobStrikeApplicationAutofill?.report?.() ?? [] });
    return r?.result ?? [];
  });
  if (process.env.DEBUG_SCAN) {
    const scanned = await worker.evaluate(async () => {
      const tab = (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/redraw/23'));
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (window.JobStrikeFormScan?.scan?.({ tag: false }) || []).map((q) => `${q.question} | ${q.kind} | ${q.element} | section=${q.section || ''}`) });
      return r?.result ?? [];
    });
    for (const line of scanned) console.log(`    scan: ${line}`);
  }
  for (const row of redrawRows) if (row.status !== 'filled') console.log(`    ${row.q} · ${row.status} · ${row.from} · ${row.v} · ${row.why || ''}`);
  check(redrawn?.redrawn, 'the page drew its Education boxes again (after the Resume, after the School)');
  check(redrawn?.school === 'University of California - Berkeley' && redrawn?.degree === "Bachelor's Degree" && redrawn?.discipline === 'Computer Science', `School, Degree, Discipline filled in the redrawn boxes (${redrawn?.school} · ${redrawn?.degree} · ${redrawn?.discipline})`);
  check(redrawn?.sms === 'Yes', `SMS consent that names the phone: Yes (${redrawn?.sms})`);
  check(redrawn?.race === 'Asian (Not Hispanic or Latino)', `Race and Ethnicity: the Asian choice (${redrawn?.race})`);
  check(redrawn?.auth === 'Yes' && !redrawn?.authError, `a Yes / No list that shows the choice late: Yes, and no "required" left on it (${redrawn?.auth} · ${redrawn?.authError || 'no error'})`);
  check(JSON.stringify(redrawn?.emp) === JSON.stringify(['Airbnb', 'Senior Software Engineer', 'April', '2021', '', '']) && redrawn?.empCurrent === true, `Greenhouse "Employment" (no number): the Resume's current job, its start, no end, Current role ticked (${JSON.stringify(redrawn?.emp)} · ${redrawn?.empCurrent})`);
  check(redrawn?.hispanic === 'No' && redrawn?.race2 === 'Asian' && redrawn?.asianGroup === 'South Asian', `Hispanic/Latino No → race Asian → the Asian group shown then: South Asian (${redrawn?.hispanic} · ${redrawn?.race2} · ${redrawn?.asianGroup})`);

  // ---- /zuora/24: a generic upload box under "Your CV or Résumé", a ZIP in 5 boxes, Greenhouse Employment ids, GDPR boxes.
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), ZUORA);
  let zu = null;
  for (let i = 0; i < 30 && !zu; i++) {
    zu = (await browser.pages()).find((p) => p.url().includes('/zuora/24'));
    if (!zu) await sleep(500);
  }
  const readZuora = () =>
    zu.evaluate(() => ({
      upload: document.getElementById('upload').files?.[0]?.name || '',
      zip: [0, 1, 2, 3, 4].map((i) => document.getElementById(`zip${i}`).value),
      job: ['company-name-0', 'title-0', 'start-date-month-0', 'start-date-year-0'].map((id) => document.getElementById(id).value),
      current: document.getElementById('current-role-0_1').checked,
      retention: document.getElementById('gdpr_retention_consent_given_1').checked,
      demographic: document.getElementById('gdpr_demographic_data_consent_given_1').checked,
    }));
  let zuora = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    zuora = await readZuora().catch(() => null);
    if (zuora?.upload && zuora?.job?.[3] && zuora?.demographic && zuora?.zip?.[4]) break;
  }
  console.log('    zuora page:', JSON.stringify(zuora));
  check(/\.pdf$/i.test(zuora?.upload || ''), `"Upload File (PDF, Word or Text)" under "Your CV or Résumé" got the Resume (${zuora?.upload || 'nothing'})`);
  check(zuora?.zip?.join('') === '94030' && zuora.zip.every((c) => c.length === 1), `a ZIP code in 5 boxes: one digit each (${JSON.stringify(zuora?.zip)})`);
  check(JSON.stringify(zuora?.job) === JSON.stringify(['Airbnb', 'Senior Software Engineer', 'April', '2021']) && zuora?.current === true, `Greenhouse Employment by its ids: the Resume's job, its start, Current role (${JSON.stringify(zuora?.job)} · ${zuora?.current})`);
  check(zuora?.retention === true && zuora?.demographic === true, `the GDPR consent boxes ticked (keep my data: ${zuora?.retention} · demographic data: ${zuora?.demographic})`);

  // ---- /skillsoft/25: plain lists showing their first choice unpicked; a list the page empties after it was read.
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), SKILLSOFT);
  let ss = null;
  for (let i = 0; i < 30 && !ss; i++) {
    ss = (await browser.pages()).find((p) => p.url().includes('/skillsoft/25'));
    if (!ss) await sleep(500);
  }
  const readSkillsoft = () =>
    ss.evaluate(() => {
      const shown = (id) => document.getElementById(id).selectedOptions[0]?.textContent || '';
      return { name: document.getElementById('first_name').value, employee: shown('employee'), before: shown('before'), veteran: shown('veteran_status'), gender: shown('gender'), hispanic: shown('hispanic'), emptied: Boolean(window.__emptied), auth: document.getElementById('lazy_auth').value, region: document.getElementById('lazy_region').value, gdpr: document.getElementById('gdpr_ack').value, gdprPicked: Boolean(window.__gdprPicked), gdprError: document.getElementById('gdpr_ack-error').textContent };
    });
  let skill = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    skill = await readSkillsoft().catch(() => null);
    if (skill?.emptied && skill?.gender === 'Male' && skill?.hispanic === 'No' && skill?.employee === 'No') break;
  }
  await sleep(1500);
  skill = (await readSkillsoft().catch(() => null)) || skill;
  console.log('    skillsoft page:', JSON.stringify(skill));
  check(skill?.employee === 'No' && skill?.before === 'No', `plain lists that show "Yes" before anyone picks: No for "current employee" / "worked here before" (${skill?.employee} · ${skill?.before})`);
  check(skill?.gender === 'Male' && skill?.veteran === 'I am not a protected veteran', `Gender / Veteran lists that show their first choice unpicked: the Profile's answers (${skill?.gender} · ${skill?.veteran})`);
  check(skill?.emptied && skill?.hispanic === 'No', `a list read as "already filled", then emptied by the page: filled again (${skill?.hispanic} · emptied ${skill?.emptied})`);
  check(skill?.auth === 'Yes', `"Are you legally authorized … in the country where this position is located, without … sponsorship?" with its choices unread: Yes, not a country (${skill?.auth || 'empty'})`);
  check(skill?.gdpr === 'I acknowledge/accept' && skill?.gdprPicked && !skill?.gdprError, `"GDPR Acknowledgement" showing its only choice with "This field is required": the choice is picked again (${skill?.gdpr} · picked ${skill?.gdprPicked} · ${skill?.gdprError || 'no error'})`);
  const skillRows = await worker.evaluate(async () => {
    const tab = (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/skillsoft/25'));
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JobStrikeApplicationAutofill?.report?.() ?? [] });
    return r?.result ?? [];
  });
  const regionRow = skillRows.find((row) => /currently based/i.test(row.q)) || {};
  // betaR itself, not altv's pass afterwards: "United States" fit none, the list's choices were read, North America.
  check(skill?.region === 'North America' && regionRow.from === 'profile', `an answer that fits no choice is given again from the list's own choices: North America, by betaR (${skill?.region || 'empty'} · ${regionRow.from || '?'} · ${regionRow.key || ''})`);

  // ---- /jfrog/26?gh_jid=26: its own form (not a Greenhouse embed), a number box for the phone, select2 lists.
  await dashboard.evaluate((bidId) => chrome.runtime.sendMessage({ type: 'apply-one', bidId }), JFROG);
  let jf = null;
  for (let i = 0; i < 30 && !jf; i++) {
    jf = (await browser.pages()).find((p) => p.url().includes('/jfrog/26'));
    if (!jf) await sleep(500);
  }
  const readJfrog = () =>
    jf.evaluate(() => ({
      name: document.querySelector('[name=first_name]').value,
      phone: document.querySelector('[name=phone]').value,
      resume: document.getElementById('job_resume').files?.[0]?.name || '',
      race: document.getElementById('select2-race-container').textContent,
      gender: document.getElementById('select2-gender-container').textContent,
    }));
  let frog = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    frog = await readJfrog().catch(() => null);
    if (frog?.name && frog?.phone && frog?.gender !== 'Please select' && frog?.race !== 'Please select') break;
  }
  await sleep(1500);
  const frogRows = await worker.evaluate(async () => {
    const tab = (await chrome.tabs.query({ url: '*://127.0.0.1/*' })).find((t) => t.url.includes('/jfrog/26'));
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JobStrikeApplicationAutofill?.report?.() ?? [] });
    return r?.result ?? [];
  });
  console.log('    jfrog page:', JSON.stringify(frog), '· rows:', frogRows.map((row) => row.q).join(' | '));
  check(frog?.name === 'Jordan' && /\.pdf$/i.test(frog?.resume || ''), `"?gh_jid=" in the address with the form on the page: read and filled (${frog?.name || 'nothing'} · ${frog?.resume || 'no Resume'})`);
  check(/^\d{10}$/.test(frog?.phone || ''), `the phone in a number box: its 10 digits (${frog?.phone || 'empty'})`);
  check(frog?.race === 'Asian' && frog?.gender === 'Male', `select2 lists: the Profile's choices, shown in their boxes (${frog?.race} · ${frog?.gender})`);
  check(frogRows.some((row) => row.q === 'race') && !frogRows.some((row) => /^(asian|male|please select)$/i.test(String(row.q))), `a select2 box is never read as a question named after its choice (${frogRows.map((row) => row.q).join(' | ')})`);

  // ---- The job lookup fails (romva.space busy; the user's screenshot 2026-12-02: no job card, the Resume
  // row "Attach it yourself" with no reason): the card says so with "Pick the job", and so does the status.
  fake.control.failLookup = true;
  const lone = await browser.newPage();
  // Another host (localhost): no job picked for this site earlier in the test.
  await lone.goto(`${fake.url.replace('127.0.0.1', 'localhost')}/zuora/24`);
  await sleep(2500);
  await worker.evaluate(async () => {
    const tabs = (await chrome.tabs.query({ url: '*://localhost/*' })).filter((t) => t.url.endsWith('/zuora/24'));
    const tab = tabs.sort((a, b) => a.id - b.id)[tabs.length - 1];
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { void window.JobStrikeApplicationAutofill?.run?.(); return true; } });
  });
  let lookup = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    lookup = await worker.evaluate(async () => {
      const tabs = (await chrome.tabs.query({ url: '*://localhost/*' })).filter((t) => t.url.endsWith('/zuora/24'));
      const tab = tabs.sort((a, b) => a.id - b.id)[tabs.length - 1];
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JobStrikeApplicationAutofill?.summary?.() ?? null });
      return r?.result ?? null;
    });
    if (lookup && !lookup.running && !lookup.filling && /review/i.test(lookup.status)) break;
  }
  fake.control.failLookup = false;
  console.log('    lookup failed:', JSON.stringify({ card: lookup?.jobCard, status: lookup?.status }));
  check(/couldn't look this job up/i.test(lookup?.jobCard || '') && /pick the job/i.test(lookup?.jobCard || ''), `the job lookup failed: the card says so, with Pick the job (${lookup?.jobCard || 'no card'})`);
  check(/pick the job above/i.test(lookup?.status || '') && /the resume is left/i.test(lookup?.status || '') && !/all \d+ required fields? (is|are) filled/i.test(lookup?.status || ''), `the status names the Resume left, never "all required filled" (${lookup?.status || ''})`);
  await lone.close();

  const sent = Object.keys(fake.submissions).filter((p) => /altv|upload|redraw|zuora|skillsoft|jfrog/.test(p));
  check(!sent.length, 'nothing submitted (both left for you)');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await browser.close();
  fake.close();
}
console.log(failed ? '\nALTV PARITY FAILED' : '\nALTV PARITY PASSED');
process.exit(failed ? 1 : 0);
