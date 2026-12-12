/**
 * betaR's dashboard (the extension's options page, and "Open dashboard" in the
 * popup), one tab per part:
 *
 * - Resume: this computer's Resume maker (altv's, unchanged) — what it is doing
 *   now (maker.js keeps it in storage.session "maker"), which AI sites are signed
 *   in, and its Start window: order, start No., the Method, each line's AI with
 *   that AI's settings. Start / Stop save them on romva.space for this computer
 *   (PUT /api/auto-make/computers/:worker, with the token). The Profile is the token's.
 * - Manual apply: the Ready applications (up to 20), each with Apply (the same as
 *   romva.space's Apply button: the job opens, its form is filled, the person
 *   submits), the tabs being filled that way, and the Alt+B key.
 * - Auto apply: Start / Stop, its options, the next Ready applications, the tabs
 *   being filled and the ones that need you (apply/runner.js keeps them).
 * - No Defaults tab since 3.0.0 (QUESTION-GROUPS-PLAN phase 2): the answers and each job site's
 *   Auto-submit / Dry run / Off are romva.space's (Edit Profile → Questions / Job sites); betaR keeps a
 *   hidden copy (apply/defaults.js, apply/profile-questions.js), live from romva.space's stream.
 * - Settings (its own tab): the Romva token and romva.space's address.
 * Two logs with Clear: Resume (maker.js "makerEvents") and Apply ("events", shown
 * on both apply tabs).
 */

import { sourceWords } from './apply/study.js';

const DEFAULTS = { apiUrl: 'https://www.romva.space' };
const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

const AIS = [
  ['chatgpt', 'ChatGPT'],
  ['claude', 'Claude'],
  ['deepseek', 'DeepSeek'],
  ['gemini', 'Gemini'],
  ['grok', 'Grok'],
];
const NAMES = Object.fromEntries(AIS);
const CHATGPT_MODELS = {
  chat: ['GPT-6', 'GPT-6.2', 'GPT-5.6 Sol'],
  work: ['GPT-6 Sol', 'GPT-6.2 Sol', 'GPT-6.2 Astra', 'GPT-6.1 Sol', 'GPT-6.1 Terra', 'GPT-6 Astra', 'GPT-6 Luna', 'GPT-5.6 Sol', 'Default'],
};
const CLAUDE_MODELS = ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5', 'Fable 5.2'];
const SITE_DEFAULTS = {
  chatgpt: { mode: 'chat', model: 'GPT-6', effort: 'high' },
  claude: { model: 'Opus 5.5', thinking: true },
  deepseek: { deepThink: true, search: true },
  gemini: {},
  grok: {},
};
const SITE_HOME = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  deepseek: 'https://chat.deepseek.com/',
  gemini: 'https://gemini.google.com/app',
  grok: 'https://grok.com/',
};

// ---------------------------------------------------------------------------- settings and calls
async function settings() {
  const { settings: saved } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(saved ?? {}) };
}

async function saveSettings(patch) {
  await chrome.storage.local.set({ settings: { ...(await settings()), ...patch } });
}

/** A call to romva.space with the Romva token (no sign-in, no cookies). */
async function call(path, { method = 'GET', body } = {}) {
  const { apiUrl, token } = await settings();
  if (!token) throw Object.assign(new Error('No Romva token: paste it under Settings.'), { noToken: true });
  const response = await fetch(`${apiUrl.replace(/\/+$/, '')}${path}`, {
    method,
    credentials: 'omit',
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || `romva.space answered ${response.status}`), { status: response.status });
  return data;
}

// ---------------------------------------------------------------------------- state
let me = null; // /api/auth/me with the token: its Profile
let worker = ''; // this computer's name (maker.js)
let computer = null; // this computer's row on romva.space
let order = 'up';
let method = 'one'; // 'one': the Resume prompt; 'two': Step 1 (information) → Step 2 (Resume)
let parallel = 1; // Resumes at once: how many applications this computer makes side by side (1–3)
let prompts = null; // the Profile's prompts (/api/profiles/:id/prompts): what the Method needs
let touched = false; // the form was changed here: not overwritten by the server's copy
const parts = { draft: startPart('deepseek'), resume: startPart('chatgpt'), letter: startPart('chatgpt') };

/** A line: its AI, and every AI's settings as last set on it (saved ones first). */
function startPart(site, own, models) {
  const bySite = {};
  for (const [id] of AIS) bySite[id] = { ...SITE_DEFAULTS[id], ...(models?.[id] ?? {}), ...(id === site ? (own ?? {}) : {}) };
  return { site, bySite };
}

const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const minutes = (from) => {
  const m = Math.max(0, Math.round((Date.now() - from) / 60_000));
  return m < 1 ? 'just now' : `${m} min`;
};
const stepName = (step) => (step === 'letter' ? 'cover letter' : step === 'draft' ? 'Step 1' : 'Resume');
/** The step in words, as romva.space names it ("Step 2 of 2 · Resume"…). */
const stepText = (task) => task.label || stepName(task.step);

/** The lines of the table for the Method: Step 1 and Step 2, or the Resume; then the cover letter. */
const lines = () =>
  method === 'two'
    ? [['draft', 'Step 1 · information'], ['resume', 'Step 2 · Resume'], ['letter', 'Cover letter']]
    : [['resume', 'Resume'], ['letter', 'Cover letter']];

/** What the Profile lacks for the Method (its prompts, its own template): empty when it can make Resumes that way. */
function missingPrompts() {
  if (!prompts) return [];
  const needs =
    method === 'two'
      ? [!prompts.resumeStep1Prompt?.trim() && 'Step 1 prompt', !prompts.resumeStep2Prompt?.trim() && 'Step 2 prompt']
      : [!prompts.resumePrompt?.trim() && 'Resume prompt'];
  return [...needs, !prompts.hasOwnTemplate && 'Resume template'].filter(Boolean);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

function setDot(id, kind) {
  $(id).className = `dot${kind ? ` ${kind}` : ''}`;
}

// ---------------------------------------------------------------------------- the AI table
function select(value, options, onChange) {
  const node = el('select', { onchange: (event) => onChange(event.target.value) });
  for (const [key, label] of options) node.append(el('option', { value: key, textContent: label, selected: key === value }));
  if (!options.some(([key]) => key === value) && value) node.append(el('option', { value, textContent: value, selected: true }));
  return node;
}

function check(label, on, onChange) {
  return el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: on, onchange: (event) => onChange(event.target.checked) }), label);
}

function renderParts() {
  const rows = [];
  for (const [key, title] of lines()) {
    const part = parts[key];
    const options = part.bySite[part.site];
    const set = (changes) => {
      touched = true;
      part.bySite[part.site] = { ...options, ...changes };
      renderParts();
    };
    const settingsCell = el('div', { class: 'opts' });
    if (part.site === 'chatgpt') {
      const mode = String(options.mode || 'chat');
      settingsCell.append(
        select(mode, [['chat', 'Chat'], ['work', 'Work']], (value) => set({ mode: value, model: CHATGPT_MODELS[value]?.[0] ?? '' })),
        select(String(options.model || ''), (CHATGPT_MODELS[mode] ?? []).map((name) => [name, name]), (value) => set({ model: value })),
        select(String(options.effort || 'high'), [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], (value) => set({ effort: value })),
      );
    } else if (part.site === 'claude') {
      settingsCell.append(
        select(String(options.model || CLAUDE_MODELS[0]), CLAUDE_MODELS.map((name) => [name, name]), (value) => set({ model: value })),
        check('Extended thinking', options.thinking !== false, (on) => set({ thinking: on })),
      );
    } else if (part.site === 'deepseek') {
      settingsCell.append(
        check('DeepThink', options.deepThink !== false, (on) => set({ deepThink: on })),
        check('Search', options.search !== false, (on) => set({ search: on })),
      );
    } else {
      // Gemini and Grok: no switches are set, each asks with the site's own default model.
      settingsCell.append(el('span', { class: 'muted', textContent: `${NAMES[part.site] ?? part.site}'s own default model` }));
    }
    rows.push(
      el(
        'tr',
        {},
        el('td', { class: 'part', textContent: title }),
        el(
          'td',
          { class: 'ai' },
          select(part.site, AIS, (value) => {
            touched = true;
            part.site = value;
            renderParts();
            void renderSites();
          }),
        ),
        el('td', {}, settingsCell),
      ),
    );
  }
  $('parts').replaceChildren(...rows);
}

function renderMethod() {
  $('methodOne').className = method === 'one' ? 'on' : '';
  $('methodTwo').className = method === 'two' ? 'on' : '';
  $('methodNote').textContent =
    method === 'one'
      ? "One AI writes the Resume with the Profile's Resume prompt."
      : "Step 1's AI writes the information the Resume needs (company, role, experience); Step 2's AI writes the Resume from it. Each step uses its own prompt from the Profile.";
  const missing = missingPrompts();
  $('promptsMsg').hidden = missing.length === 0;
  $('promptsMsg').textContent = !missing.length
    ? ''
    : method === 'two'
      ? `This Profile has no ${missing.join(' or ')} for Two steps. Add them on romva.space (Profiles → Prompts & Template), or choose One step.`
      : `This Profile has no ${missing.join(' or ')} yet. Add it on romva.space (Profiles → Prompts & Template).`;
  renderParts();
}

function renderParallel() {
  for (const n of [1, 2, 3]) $(`parallel${n}`).className = parallel === n ? 'on' : '';
  $('parallelNote').textContent =
    parallel === 1
      ? 'One application at a time.'
      : `${parallel} applications side by side, each in its own window and AI chat. The AI sites may slow down or limit you sooner.`;
}

function renderOrder() {
  $('up').className = order === 'up' ? 'on' : '';
  $('down').className = order === 'down' ? 'on' : '';
  $('startFrom').placeholder = order === 'up' ? 'lowest' : 'highest';
  $('orderNote').textContent =
    (order === 'up' ? 'From the start No. up (450, 451, 452…)' : 'From the start No. down (450, 449, 448…)') +
    '. Past the end it carries on with what is left. Several computers can work on one Profile from different points: no Resume is made twice.';
}

/** The form from this computer's saved choices (unless changed here). */
function fillForm() {
  if (touched || !computer) return;
  const choices = computer.choices ?? {};
  order = computer.order === 'down' ? 'down' : 'up';
  $('startFrom').value = computer.startFrom ? String(computer.startFrom) : '';
  method = choices.method === 'two' ? 'two' : 'one';
  parallel = [1, 2, 3].includes(choices.parallel) ? choices.parallel : 1;
  parts.draft = startPart(choices.draftAi ?? 'deepseek', choices.parts?.draft, choices.models);
  parts.resume = startPart(choices.ai ?? 'chatgpt', choices.parts?.resume, choices.models);
  parts.letter = startPart(choices.letterAi ?? choices.ai ?? 'chatgpt', choices.parts?.letter, choices.models);
  renderOrder();
  renderMethod();
  renderParallel();
  // The sign-in chips follow the AIs now chosen.
  void renderSites();
}

// ---------------------------------------------------------------------------- the AI sites
async function siteState(site) {
  try {
    if (site === 'chatgpt') {
      const response = await fetch('https://chatgpt.com/api/auth/session', { credentials: 'include', cache: 'no-store' });
      if (!response.ok) return 'unknown';
      const session = await response.json();
      return session?.user ? 'in' : 'out';
    }
    if (site === 'claude') {
      const response = await fetch('https://claude.ai/api/organizations', { credentials: 'include', cache: 'no-store' });
      if (response.status === 401 || response.status === 403) return 'out';
      if (!response.ok) return 'unknown';
      const organizations = await response.json();
      return Array.isArray(organizations) && organizations.length ? 'in' : 'unknown';
    }
  } catch {
    return 'unknown';
  }
  return 'unknown';
}

async function renderSites() {
  const used = [...new Set(lines().map(([key]) => parts[key].site))];
  const states = await Promise.all(used.map(siteState));
  $('sites').replaceChildren(
    ...used.map((site, i) => {
      const state = states[i];
      const kind = state === 'in' ? 'ok' : state === 'out' ? 'err' : '';
      const text = state === 'in' ? 'signed in' : state === 'out' ? 'signed out: sign in' : 'open to check';
      return el(
        'a',
        { href: SITE_HOME[site], target: '_blank', title: `Open ${NAMES[site]} in this Chrome` },
        el('span', { class: 'pill' }, el('span', { class: `dot ${kind}` }), `${NAMES[site]} · ${text}`),
      );
    }),
  );
}

// ---------------------------------------------------------------------------- the Resume card
async function renderResume() {
  const { maker = {} } = await chrome.storage.session.get('maker');
  const running = Boolean(computer?.running);
  const now = $('resumeNow');
  let headline;
  let detail;
  let dot;
  // Several at once (Resumes at once): one line each, oldest first.
  const tasks = Object.values(maker.tasks ?? {}).sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  const others = tasks.slice(1).map((task) =>
    el(
      'div',
      { class: 'muted', style: 'font-size:12px;margin-top:2px' },
      `#${task.number ?? '?'} ${task.company ?? ''} — ${stepText(task)} · with ${NAMES[task.site] ?? task.site} · ${minutes(task.startedAt ?? Date.now())}`,
    ),
  );
  if (maker.taskId) {
    headline = `#${maker.number ?? '?'} ${maker.company ?? ''} — ${stepText(maker)}`;
    detail = `with ${NAMES[maker.site] ?? maker.site} · ${minutes(maker.startedAt ?? Date.now())}${tasks.length > 1 ? ` · ${tasks.length} at once` : ''}`;
    dot = 'busy';
  } else if (maker.waiting && (maker.pausedUntil ?? 0) > Date.now()) {
    headline = 'Waiting';
    detail = `${maker.waiting} Tries again at ${time(maker.pausedUntil)}.`;
    dot = 'warn';
  } else if (running) {
    headline = 'Ready';
    detail = 'Waiting for the next application (it asks romva.space every 30 seconds).';
    dot = 'ok';
  } else {
    headline = computer ? 'Stopped' : 'Not started yet';
    detail = 'Choose below and press Start.';
    dot = '';
  }
  const last = maker.last
    ? el(
        'div',
        { class: maker.last.ok ? 'muted' : 'err', style: 'font-size:12px;margin-top:4px' },
        `Last: #${maker.last.number ?? '?'} ${maker.last.company ?? ''} — ${stepText(maker.last)} ${maker.last.ok ? 'handed in' : `failed: ${maker.last.error ?? ''}`} at ${time(maker.last.at)}`,
      )
    : null;
  // (altv passes `last` even when it is null, which shows "null" after the detail.)
  now.replaceChildren(...[el('strong', { textContent: headline }), el('span', { class: 'muted', textContent: detail }), ...others, last].filter(Boolean));
  $('resumeState').textContent = maker.taskId ? 'Working' : running ? 'Running' : 'Stopped';
  setDot('resumeDot', running || maker.taskId ? dot || 'ok' : '');
  $('start').textContent = running ? 'Save and keep running' : 'Start';
  // Blocked while the Profile has no prompts for the Method (romva.space refuses it too).
  $('start').disabled = !me || !worker || missingPrompts().length > 0;
  $('stop').disabled = !running;
  if (computer?.status?.note && !maker.taskId) {
    // Stopped by romva.space (the Profile lost its prompts), or why it waits.
    $('resumeMsg').className = computer.status.stopped ? 'msg err' : 'msg muted';
    $('resumeMsg').textContent = computer.status.stopped ? `Stopped by romva.space: ${computer.status.note}` : computer.status.note;
  }
}

// ---------------------------------------------------------------------------- the Auto apply card
async function focusTab(tabId) {
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return true;
  } catch {
    return false;
  }
}

const row = (text, ...actions) => {
  const shown = actions.filter(Boolean);
  return el('li', {}, el('span', { textContent: text, title: text }), shown.length ? el('span', { style: 'display:flex;gap:10px' }, ...shown) : null);
};

/** Where a field's answer came from, in words (the Autofill's source and answer key). */
const fromWords = (field) => sourceWords(field);

/** A dry run's report: each page's fields, what went in, from where. */
function reportItem(report) {
  const rows = [];
  (report.pages ?? []).forEach((page, i) => {
    rows.push(el('tr', {}, el('td', { colSpan: 3, class: 'muted', textContent: `Page ${i + 1} · ${page.url}` })));
    for (const field of page.fields ?? []) {
      const empty = !String(field.v ?? '').trim();
      rows.push(
        el(
          'tr',
          {},
          el('td', { textContent: `${field.q}${field.required ? ' *' : ''}` }),
          el('td', { class: empty && field.required ? 'warn' : '', textContent: empty ? '(empty)' : field.v }),
          el('td', { class: 'muted', textContent: fromWords(field) }),
        ),
      );
    }
  });
  return el(
    'li',
    { class: 'needs-report', style: 'display:block' },
    el('div', {
      class: 'muted',
      textContent: report.dry
        ? `Dry run on ${report.siteName ?? report.site}: what went in each field. Switch the site to Auto-submit on romva.space (Edit Profile → Job sites) once these are right.`
        : `What went in each field before betaR stopped (${report.siteName ?? report.site}).`,
    }),
    el('table', {}, el('tbody', {}, ...rows)),
  );
}

/** Needs you entries whose dry-run report is open. */
const openReports = new Set();
const link = (text, onClick) => el('button', { class: 'link', textContent: text, onclick: onClick });

const AUTO_DEFAULTS = { submit: true, limit: 25, pauseSec: 20, maxMinutes: 12 };
async function autoSettings() {
  const { autoApplySettings } = await chrome.storage.local.get('autoApplySettings');
  return { ...AUTO_DEFAULTS, ...(autoApplySettings ?? {}) };
}

let optionsTouched = false; // a number being typed: not overwritten meanwhile

function renderOptNote(s) {
  $('optNote').textContent =
    s.submit !== false
      ? 'Each form is filled and submitted by itself on the sites set to Auto-submit (romva.space → Edit Profile → Job sites); on a site in Dry run it is filled and left for you at the final Submit, with a report. One that needs you (a sign-in, a captcha, a question nobody could answer, a form the site would not take) stays open under Needs you, and the next one starts.'
      : 'Each form is filled, then left open for you to check and submit; the next one starts.';
}

async function renderOptions() {
  if (optionsTouched) return;
  const s = await autoSettings();
  $('optSubmit').checked = s.submit !== false;
  $('optLimit').value = String(s.limit);
  $('optPause').value = String(s.pauseSec);
  $('optMinutes').value = String(s.maxMinutes);
  renderOptNote(s);
}

async function saveOptions() {
  const settings = {
    submit: $('optSubmit').checked,
    limit: Number($('optLimit').value),
    pauseSec: Number($('optPause').value),
    maxMinutes: Number($('optMinutes').value),
  };
  const answer = await send({ type: 'auto-settings', settings });
  optionsTouched = false;
  if (answer?.settings) renderOptNote(answer.settings);
  await renderOptions();
}

async function renderApply() {
  const { applyJobs = {} } = await chrome.storage.session.get('applyJobs');
  const { autoApply = {}, needsYou = {} } = await chrome.storage.local.get(['autoApply', 'needsYou']);
  const settings = await autoSettings();
  const open = Object.values(applyJobs);
  const current = open.find((job) => job.mode === 'auto') ?? null;
  const needs = Object.values(needsYou).sort((a, b) => b.at - a.at);
  const running = Boolean(autoApply.running);

  let headline;
  let detail;
  let dot;
  if (current) {
    headline = `${current.company} — ${current.role}`;
    detail = `${current.step || 'Working'} · ${minutes(current.startedAt ?? Date.now())}`;
    dot = 'busy';
  } else if (running && autoApply.note === 'waiting') {
    headline = 'Waiting for Ready applications';
    detail = 'None left: betaR looks again every 2 minutes (the Resume maker makes more).';
    dot = 'warn';
  } else if (running && autoApply.note) {
    headline = 'Waiting';
    detail = autoApply.note;
    dot = 'warn';
  } else if (running) {
    const wait = Math.ceil(((autoApply.nextAt ?? 0) - Date.now()) / 1000);
    headline = 'Next application';
    detail = wait > 0 ? `starts in ${wait} s` : 'starting…';
    dot = 'ok';
  } else {
    headline = 'Stopped';
    detail = me ? 'Press Start: betaR applies to the Ready applications on romva.space, one after another.' : 'Paste the Romva token under Settings first.';
    dot = '';
  }
  const count = running
    ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, `This run: ${autoApply.count ?? 0} of ${settings.limit} applied`)
    : null;
  $('applyNow').replaceChildren(...[el('strong', { textContent: headline }), el('span', { class: 'muted', textContent: detail }), count].filter(Boolean));
  $('applyState').textContent = running ? (current ? 'Applying' : 'Running') : needs.length ? `${needs.length} need you` : 'Stopped';
  setDot('applyDot', running ? dot || 'ok' : needs.length ? 'warn' : '');
  $('autoStart').disabled = running || !me;
  $('autoStop').disabled = !running;

  const openRow = (job) => row(`${job.company} — ${job.role}${job.step ? ` · ${job.step}` : ''}`, link('Show', () => focusTab(job.tabId)));
  const autoOpen = open.filter((job) => job.mode === 'auto');
  const manualOpen = open.filter((job) => job.mode !== 'auto');
  $('open').replaceChildren(...(autoOpen.length ? autoOpen.map(openRow) : [row('Nothing. Press Start.')]));
  $('manualOpen').replaceChildren(
    ...(manualOpen.length ? manualOpen.map(openRow) : [row('Nothing. Press Apply on a job, Apply on romva.space, or the key on a form.')]),
  );
  $('manualState').textContent = manualOpen.length ? `${manualOpen.length} filling` : 'Ready';
  setDot('manualDot', manualOpen.length ? 'busy' : me ? 'ok' : '');
  openBids = new Set(open.map((job) => job.bidId).filter(Boolean));
  $('needs').replaceChildren(
    ...(needs.length
      ? needs.flatMap((job) => {
          const items = [
            row(
              `${job.company} — ${job.role}: ${job.reason}`,
              link('Open', async () => {
                if (!(await focusTab(job.tabId))) await chrome.tabs.create({ url: job.jobUrl });
              }),
              job.report
                ? link(openReports.has(job.bidId) ? 'Hide report' : 'Report', () => {
                    if (openReports.has(job.bidId)) openReports.delete(job.bidId);
                    else openReports.add(job.bidId);
                    void renderApply();
                  })
                : null,
              link('Forget', () => send({ type: 'needs-forget', bidId: job.bidId })),
            ),
          ];
          if (job.report && openReports.has(job.bidId)) items.push(reportItem(job.report));
          return items;
        })
      : [row('None.')]),
  );
  $('needsCount').textContent = needs.length ? `(${needs.length})` : '';
  $('forgetAll').hidden = needs.length < 2;
  const [command] = (await chrome.commands.getAll()).filter((c) => c.name === 'fill-form');
  $('shortcut').textContent = command?.shortcut || 'not set';
  $('manualShortcut').textContent = command?.shortcut || 'not set';
}

/** Applications with a tab open now (Manual apply shows Show instead of Apply). */
let openBids = new Set();

/** Manual apply: the Ready applications on romva.space, each with Apply. */
async function renderReady() {
  if (!me) {
    $('ready').replaceChildren(row('Paste the Romva token under Settings.'));
    $('readyCount').textContent = '';
    return;
  }
  try {
    const ready = (await call('/api/auto-make/apply/next?limit=20'))?.jobs ?? [];
    $('ready').replaceChildren(
      ...(ready.length
        ? ready.map((job) =>
            row(
              `#${job.number ?? '?'} ${job.company} — ${job.role}`,
              openBids.has(job.bidId)
                ? link('Filling · Show', async () => {
                    const { applyJobs = {} } = await chrome.storage.session.get('applyJobs');
                    const open = Object.values(applyJobs).find((item) => item.bidId === job.bidId);
                    if (open) await focusTab(open.tabId);
                  })
                : el('button', {
                    class: 'primary small',
                    textContent: 'Apply',
                    title: job.jobUrl || '',
                    onclick: async (event) => {
                      event.target.disabled = true;
                      const answer = await send({ type: 'apply-one', bidId: job.bidId });
                      if (!answer?.ok) {
                        event.target.disabled = false;
                        window.alert(`Could not open it: ${answer?.error ?? 'no answer from betaR'}`);
                      }
                    },
                  }),
            ),
          )
        : [row('No Ready application (a Draft of the last 14 days with a job link, its Resume and its cover letter).')]),
    );
    $('readyCount').textContent = ready.length ? `(${ready.length}${ready.length === 20 ? '+' : ''})` : '';
  } catch (error) {
    $('ready').replaceChildren(row(error.message));
    $('readyCount').textContent = '';
  }
}

/** Next up again shortly (several changes in a row ask romva.space once). */
let nextTimer = 0;
function nextSoon() {
  clearTimeout(nextTimer);
  nextTimer = setTimeout(() => {
    void renderNext();
    void renderReady();
  }, 1500);
}

/** The next Ready applications on romva.space (what auto apply takes next). */
async function renderNext() {
  if (!me) {
    $('nextUp').replaceChildren(row('Paste the Romva token under Settings.'));
    $('nextCount').textContent = '';
    return;
  }
  const { autoApply = {}, needsYou = {} } = await chrome.storage.local.get(['autoApply', 'needsYou']);
  const skip = [...new Set([...(autoApply.running ? autoApply.tried ?? [] : []), ...Object.keys(needsYou)])].slice(-150);
  try {
    const ready = (await call(`/api/auto-make/apply/next?limit=5&skip=${skip.join(',')}`))?.jobs ?? [];
    $('nextUp').replaceChildren(
      ...(ready.length
        ? ready.map((job) => row(`#${job.number ?? '?'} ${job.company} — ${job.role}`, link('Open', () => send({ type: 'apply-one', bidId: job.bidId }))))
        : [row('No Ready application (a Draft of the last 14 days with a job link, its Resume and its cover letter).')]),
    );
    $('nextCount').textContent = ready.length ? `(${ready.length}${ready.length === 5 ? '+' : ''})` : '';
  } catch (error) {
    $('nextUp').replaceChildren(row(error.message));
    $('nextCount').textContent = '';
  }
}

// ---------------------------------------------------------------------------- the two logs
const logItems = (entries) =>
  entries.length
    ? entries.map((event) =>
        el(
          'li',
          { class: event.kind === 'error' ? 'err' : event.kind === 'warn' ? 'warn' : event.kind === 'ok' ? 'ok' : '' },
          el('span', { textContent: `${time(event.at)}  ${event.text}`, title: event.text }),
        ),
      )
    : [row('Nothing yet.')];

async function renderLogs() {
  const { events = [], makerEvents = [] } = await chrome.storage.local.get(['events', 'makerEvents']);
  $('resumeLog').replaceChildren(...logItems(makerEvents));
  $('applyLog').replaceChildren(...logItems(events));
  $('manualLog').replaceChildren(...logItems(events));
}

/** Success and failed numbers in a log's head: since the Start window's Start (Resume), this run (Auto apply). */
const tallyChips = (ok, failed, okWord, title) => [
  el('span', { class: 'chip green', textContent: `✓ ${ok} ${okWord}`, title }),
  el('span', { class: 'chip red', textContent: `✗ ${failed} failed`, title }),
];

async function renderTallies() {
  const { makerCounts, autoApply } = await chrome.storage.local.get(['makerCounts', 'autoApply']);
  $('resumeTally').replaceChildren(
    ...(makerCounts
      ? tallyChips(makerCounts.ok ?? 0, makerCounts.failed ?? 0, 'done', `Resumes and cover letters since ${new Date(makerCounts.since).toLocaleString()} (Start sets them back to 0)`)
      : []),
  );
  $('applyTally').replaceChildren(
    ...(autoApply?.startedAt
      ? tallyChips(autoApply.count ?? 0, autoApply.failed ?? 0, 'sent', `Auto apply's run since ${new Date(autoApply.startedAt).toLocaleString()}: failed = left for you, closed or could not load`)
      : []),
  );
}

// ---------------------------------------------------------------------------- the tabs
const TABS = ['resume', 'manual', 'auto', 'settings'];
/** Before 1.6.0 Resume and Auto apply shared one tab, "main"; the Defaults tab went in 3.0.0. */
const OLD_TABS = { main: 'resume', defaults: 'settings' };

function showTab(name) {
  const wanted = OLD_TABS[name] ?? name;
  const tab = TABS.includes(wanted) ? wanted : 'resume';
  for (const id of TABS) $(`tab-${id}`).hidden = id !== tab;
  for (const node of document.querySelectorAll('.tabs [data-tab]')) node.classList.toggle('on', node.dataset.tab === tab);
  try {
    localStorage.setItem('betarTab', tab);
  } catch {
    // a page without storage
  }
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  if (tab === 'manual') void renderReady();
}

function firstTab() {
  const fromHash = location.hash.replace(/^#/, '');
  if (TABS.includes(fromHash) || OLD_TABS[fromHash]) return fromHash;
  try {
    return localStorage.getItem('betarTab') || 'resume';
  } catch {
    return 'resume';
  }
}

// ---------------------------------------------------------------------------- romva.space
async function loadServer() {
  const current = await settings();
  if (document.activeElement !== $('token')) $('token').value = current.token ?? '';
  if (document.activeElement !== $('apiUrl')) $('apiUrl').value = current.apiUrl;
  if (document.activeElement !== $('qaAi')) $('qaAi').value = current.qaAi || 'chatgpt';
  const answer = await send({ type: 'maker-worker' });
  worker = answer?.worker ?? '';
  $('worker').textContent = worker || 'this computer';
  try {
    me = await call('/api/auth/me');
    const profile = me?.token?.profile;
    $('profile').textContent = profile ? `Profile: ${profile.name}` : 'Token works';
    const expiresAt = me?.token?.expiresAt ? new Date(me.token.expiresAt) : null;
    const days = expiresAt ? Math.ceil((expiresAt.getTime() - Date.now()) / 86_400_000) : null;
    setDot('profileDot', days !== null && days <= 7 ? 'warn' : 'ok');
    $('profile').title = expiresAt ? `The token expires ${expiresAt.toLocaleDateString()}` : '';
    $('who').textContent = profile ? `Resumes and applications for ${profile.name}, on ${(await settings()).apiUrl.replace(/^https?:\/\//, '')}` : '';
    $('tokenNotice').hidden = true;
    // The Profile's prompts: what the Method needs (the token may read its own Profile's).
    prompts = profile?.id ? await call(`/api/profiles/${encodeURIComponent(profile.id)}/prompts`).catch(() => null) : null;
    const rows = await call('/api/auto-make/computers');
    computer = (Array.isArray(rows) ? rows : []).find((r) => r.worker === worker) ?? null;
    setDot('computerDot', computer?.online ? 'ok' : computer ? 'warn' : '');
    fillForm();
  } catch (error) {
    me = null;
    computer = null;
    $('profile').textContent = error.noToken ? 'No token' : error.status === 401 ? 'Token refused' : 'Cannot reach romva.space';
    $('profile').title = error.message;
    setDot('profileDot', 'err');
    setDot('computerDot', '');
    $('who').textContent = error.message;
    $('tokenNotice').hidden = !error.noToken && error.status !== 401;
  }
  await renderResume();
  const hadMe = loadServer.hadMe;
  loadServer.hadMe = Boolean(me);
  await renderApply();
  if (!hadMe && me) {
    void renderNext();
    void renderReady();
  }
}

/**
 * The Platform filter on romva.space's Applications page as it is now (the
 * most recently used tab with that page open): Start makes only those
 * platforms. Nothing is kept — each Start reads it again. null: no
 * Applications page open (then every platform).
 */
async function applicationsPlatformFilter() {
  const tabs = await chrome.tabs.query({
    url: ['https://romva.space/*', 'https://www.romva.space/*', 'http://localhost/*', 'http://127.0.0.1/*'],
  });
  tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  for (const tab of tabs) {
    try {
      const [{ result } = {}] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const data = document.documentElement.dataset;
          return data.romvaPlatforms === undefined ? null : { keys: data.romvaPlatforms, labels: data.romvaPlatformLabels ?? '' };
        },
      });
      if (result) return { keys: result.keys.split(',').filter(Boolean), labels: result.labels };
    } catch {
      // A tab that cannot be read (still loading, discarded): the next one.
    }
  }
  return null;
}

async function save(running) {
  $('resumeMsg').className = 'msg muted';
  $('resumeMsg').textContent = running ? 'Starting…' : 'Stopping…';
  try {
    const draft = parts.draft.bySite[parts.draft.site];
    const resume = parts.resume.bySite[parts.resume.site];
    const letter = parts.letter.bySite[parts.letter.site];
    const number = Number($('startFrom').value);
    // Start: the platforms picked in the Applications filter now. Stop: what it ran with.
    const filter = running ? await applicationsPlatformFilter() : null;
    const platforms = running ? (filter?.keys ?? []) : (computer?.choices?.platforms ?? []);
    const body = {
      running,
      profileId: me?.token?.profile?.id ?? null,
      order,
      startFrom: Number.isInteger(number) && number > 0 ? number : null,
      choices: {
        method,
        ai: parts.resume.site,
        draftAi: parts.draft.site,
        letterAi: parts.letter.site,
        // Per AI too, for what reads only that: the Resume's settings win when two lines use one AI.
        models: {
          ...SITE_DEFAULTS,
          ...(method === 'two' ? { [parts.draft.site]: draft } : {}),
          [parts.letter.site]: letter,
          [parts.resume.site]: resume,
        },
        parts: { draft, resume, letter },
        platforms,
        parallel,
      },
    };
    const wasRunning = Boolean(computer?.running);
    computer = await call(`/api/auto-make/computers/${encodeURIComponent(worker)}`, { method: 'PUT', body });
    // A fresh Start counts from 0 ("Save and keep running" goes on counting).
    if (running && !wasRunning) await chrome.storage.local.set({ makerCounts: { ok: 0, failed: 0, since: Date.now() } });
    touched = false;
    if (running) await send({ type: 'maker-run' });
    $('resumeMsg').textContent = running
      ? `Running: it starts on the next application now. Platforms: ${platforms.length ? filter.labels || platforms.join(', ') : 'all'}${filter ? ' (Applications filter)' : ' (no Applications page open)'}.`
      : 'Stopped.';
  } catch (error) {
    $('resumeMsg').className = 'msg err';
    $('resumeMsg').textContent = `Could not ${running ? 'start' : 'stop'}: ${error.message}`;
  }
  await renderResume();
}

// ---------------------------------------------------------------------------- events
$('version').textContent = chrome.runtime.getManifest().version;
$('up').addEventListener('click', () => {
  touched = true;
  order = 'up';
  renderOrder();
});
$('down').addEventListener('click', () => {
  touched = true;
  order = 'down';
  renderOrder();
});
$('startFrom').addEventListener('input', () => {
  touched = true;
});
for (const [id, value] of [['methodOne', 'one'], ['methodTwo', 'two']]) {
  $(id).addEventListener('click', () => {
    touched = true;
    method = value;
    renderMethod();
    void renderSites();
    void renderResume();
  });
}
for (const n of [1, 2, 3]) {
  $(`parallel${n}`).addEventListener('click', () => {
    touched = true;
    parallel = n;
    renderParallel();
  });
}
$('start').addEventListener('click', () => save(true));
$('stop').addEventListener('click', () => save(false));
$('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('manualShortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('readyRefresh').addEventListener('click', () => void renderReady());
$('clearManualLog').addEventListener('click', () => chrome.storage.local.set({ events: [] }));
$('clearResumeLog').addEventListener('click', () => chrome.storage.local.set({ makerEvents: [] }));
$('clearApplyLog').addEventListener('click', () => chrome.storage.local.set({ events: [] }));
$('optSubmit').addEventListener('change', () => {
  optionsTouched = true;
  void saveOptions();
});
for (const id of ['optLimit', 'optPause', 'optMinutes']) {
  $(id).addEventListener('input', () => {
    optionsTouched = true;
  });
  $(id).addEventListener('change', () => void saveOptions());
}
$('autoStart').addEventListener('click', async () => {
  $('autoMsg').className = 'msg muted';
  $('autoMsg').textContent = 'Starting…';
  const answer = await send({ type: 'auto-start' });
  $('autoMsg').className = answer?.ok ? 'msg muted' : 'msg err';
  $('autoMsg').textContent = answer?.ok ? 'Running: keep its window open (and not minimized).' : `Could not start: ${answer?.error ?? 'no answer from betaR'}`;
  await renderApply();
});
$('autoStop').addEventListener('click', async () => {
  $('autoMsg').className = 'msg muted';
  $('autoMsg').textContent = 'Stopping…';
  const answer = await send({ type: 'auto-stop' });
  $('autoMsg').textContent = answer?.ok ? 'Stopped.' : `Could not stop: ${answer?.error ?? 'no answer from betaR'}`;
  await renderApply();
});
$('forgetAll').addEventListener('click', async () => {
  const { needsYou = {} } = await chrome.storage.local.get('needsYou');
  const count = Object.keys(needsYou).length;
  if (!count || !window.confirm(`Forget all ${count} applications that need you? Their tabs stay open; nothing changes on romva.space.`)) return;
  await send({ type: 'needs-forget-all' });
});
for (const node of document.querySelectorAll('[data-tab]')) node.addEventListener('click', () => showTab(node.dataset.tab));
$('token').addEventListener('change', async (event) => {
  await saveSettings({ token: event.target.value.trim() });
  await loadServer();
  void reloadQuestions();
});

// betaR 2.9.1: the Profile's question list (romva.space Edit Profile → Questions): how many answers betaR
// holds and when it last checked; "Reload questions" downloads it again now (else every hour).
const atTime = (ms) => (ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
function showQuestions(info) {
  if (!info?.ok && !info?.checkedAt) {
    $('questionsLine').textContent = info?.error || 'no Profile token yet';
    return;
  }
  // betaR 3.0.0: "live" while romva.space's stream is open (changes arrive at once).
  const liveWord = info.live?.connected ? 'live' : info.live?.error ? `not live (${info.live.error})` : '';
  const parts = [`${info.answers} answer${info.answers === 1 ? '' : 's'}`, `${info.technical} technical (AI each job)`, `checked ${atTime(info.checkedAt)}`, ...(liveWord ? [liveWord] : [])];
  $('questionsLine').textContent = `${parts.join(' · ')}${info.error ? ` — ${info.error}` : ''}`;
}
async function reloadQuestions() {
  $('questionsReload').disabled = true;
  $('questionsLine').textContent = 'downloading…';
  showQuestions(await send({ type: 'questions-refresh' }));
  $('questionsReload').disabled = false;
}
$('questionsReload').addEventListener('click', () => void reloadQuestions());
void send({ type: 'questions-summary' }).then(showQuestions);
// The AI that answers the application forms' questions (apply/ai-answers.js reads settings.qaAi).
$('qaAi').addEventListener('change', async (event) => {
  await saveSettings({ qaAi: event.target.value });
});
$('apiUrl').addEventListener('change', async (event) => {
  await saveSettings({ apiUrl: event.target.value.trim() || DEFAULTS.apiUrl });
  await loadServer();
  void reloadQuestions();
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.maker) void renderResume();
  if (changes.applyJobs || changes.autoApply || changes.needsYou || changes.autoApplySettings) void renderApply();
  if (changes.applyJobs || changes.needsYou || changes.autoApply?.newValue?.tried?.length !== changes.autoApply?.oldValue?.tried?.length) nextSoon();
  if (changes.autoApplySettings) void renderOptions();
  if (changes.events || changes.makerEvents) void renderLogs();
  if (changes.makerCounts || changes.autoApply) void renderTallies();
  // A change from romva.space's live stream (or the hourly check): the Settings line follows.
  if (changes.profileQuestions) void send({ type: 'questions-summary' }).then(showQuestions);
});

showTab(firstTab());
renderOrder();
renderParallel();
renderParts();
void loadServer();
void renderSites();
void renderApply();
void renderOptions();
void renderTallies();
void renderLogs();
void renderNext();
void renderReady();
setInterval(loadServer, 15_000);
setInterval(renderApply, 5_000);
setInterval(renderNext, 30_000);
setInterval(() => {
  if (!$('tab-manual').hidden) void renderReady();
}, 30_000);
setInterval(renderResume, 10_000);
setInterval(renderSites, 60_000);
