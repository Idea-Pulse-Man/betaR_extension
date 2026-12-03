/**
 * betaR — the Resume maker (background), as in Romva Apply (altv). The steps of each Resume are
 * romva.space's (the make engine, backend src/maker/engine.ts); this computer's
 * browser only does each task it is given: open a new chat on the AI site,
 * ask (ai-ask.js) and hand the answer back.
 *
 *   GET  /api/maker/next?worker=…       a task, or none (asked every 30 s while idle,
 *                                       right after each answer, and at once on "Run"
 *                                       from the website: site-bridge.js); `notice`:
 *                                       why romva.space stopped this computer
 *   POST /api/maker/tasks/:id/answer    the answer        /failed   why not
 *   POST /api/maker/tasks/:id/heartbeat every minute while an answer is being written
 *   POST /api/maker/status              which AI sites are signed in, and why it waits
 *
 * Whether this computer makes Resumes, for which Profile and how, is its Start
 * window's choice on romva.space (or in the romva hub app) — saved on the
 * server for this computer's name (`worker`).
 *
 * Several at once (the Start window's "Resumes at once", 1–3): the maker tells
 * romva.space which tasks it is working on (`busy`) and is given more until that
 * many run. Each runs in a window of its own ("slot"), one tab per question,
 * closed when it is answered: a window's front tab is not slowed down the way a
 * background tab is. A tab whose site is signed out is left open to sign in
 * there (one: the one before is closed), and the maker waits (30 s, doubling up
 * to 10 minutes). Never more AI tabs than chats running (2.6.1, sweepAiTabs):
 * before each new chat, after each one ends and every minute while it works,
 * every ChatGPT / Claude / Gemini / DeepSeek / Grok tab in an ordinary window that is
 * not a running chat's (nor the sign-in tab, nor the one you are looking at)
 * is closed.
 *
 * storage.session "maker": { tasks: { [taskId]: { tabId, slot, site, startedAt,
 * worker, number, company, step, label } }, windows: { [slot]: windowId },
 * slots, last, waiting, pausedUntil… } — plus the oldest task's fields at the
 * top (taskId, number, company…), which the popup shows.
 *
 * The romva hub app writes romva-config.json next to this file (this computer's
 * name, the server) and proxy-config.json (the proxy's sign-in); without the app
 * the name is made up once and kept.
 */

const POLL = 'romva-maker-poll';
const BEAT = 'romva-maker-beat';
// A little over ai-ask.js's 20 minutes for an answer, so the tab's own limit is reached first.
const TASK_LIMIT_MS = 22 * 60_000;
const DEFAULT_API = 'https://www.romva.space';

// ---------------------------------------------------------------------------- settings
async function fileConfig(name) {
  try {
    const response = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' });
    return response.ok ? await response.json() : {};
  } catch {
    return {};
  }
}

async function apiSettings() {
  const [{ settings: saved = {} }, file] = await Promise.all([chrome.storage.local.get('settings'), fileConfig('romva-config.json')]);
  return { apiUrl: (file.apiUrl || saved.apiUrl || DEFAULT_API).replace(/\/+$/, ''), token: saved.token || '' };
}

/** This computer's name on romva.space: the app's (romva-config.json), else one made up once. */
export async function workerName() {
  const file = await fileConfig('romva-config.json');
  if (file.worker) return String(file.worker);
  const { makerWorker } = await chrome.storage.local.get('makerWorker');
  if (makerWorker) return makerWorker;
  const made = `chrome · ${crypto.randomUUID().slice(0, 8)}`;
  await chrome.storage.local.set({ makerWorker: made });
  return made;
}

async function call(path, { method = 'GET', body } = {}) {
  const { apiUrl, token } = await apiSettings();
  if (!token) throw Object.assign(new Error('No Romva token'), { status: 401 });
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    credentials: 'omit',
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || `${response.status}`), { status: response.status });
  return data;
}

// ---------------------------------------------------------------------------- state
/** The most at once, whatever romva.space says (its Start windows offer 1–3). */
const MAX_SLOTS = 3;

async function state() {
  const { maker = {} } = await chrome.storage.session.get('maker');
  return maker;
}

/** The tasks being worked on, oldest first. */
const running = (maker) => Object.values(maker.tasks ?? {}).sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));

// Several tasks start and finish at the same time: each change is written after the one before,
// or one would undo another.
let writes = Promise.resolve();
function update(change) {
  const write = writes.then(async () => {
    const before = await state();
    const after = { ...before, ...change(before) };
    // The oldest task's fields at the top, for what shows one (the popup, older dashboards).
    const first = running(after)[0];
    Object.assign(after, {
      taskId: first?.id ?? null,
      tabId: first?.tabId ?? null,
      site: first?.site ?? null,
      startedAt: first?.startedAt ?? null,
      number: first?.number ?? null,
      company: first?.company ?? null,
      step: first?.step ?? null,
      label: first?.label ?? null,
    });
    await chrome.storage.session.set({ maker: after });
    return after;
  });
  writes = write.catch(() => undefined);
  return write;
}
const setState = (changes) => update(() => changes);
const setTask = (id, task) => update((now) => ({ tasks: { ...(now.tasks ?? {}), [id]: task } }));
const dropTask = (id, changes = {}) =>
  update((now) => {
    const tasks = { ...(now.tasks ?? {}) };
    delete tasks[id];
    return { ...changes, tasks };
  });

/** The Resume maker's own log (the dashboard's Resume card), newest first; Apply's is background.js's "events". */
async function note(text, kind = 'info') {
  const { makerEvents = [] } = await chrome.storage.local.get('makerEvents');
  makerEvents.unshift({ at: Date.now(), text, kind });
  await chrome.storage.local.set({ makerEvents: makerEvents.slice(0, 80) });
}

/**
 * Handed in / failed since the Start window's Start (the dashboard's Resume log
 * shows them, and sets them back to 0 on Start): one at a time, as several chats end together.
 */
let counting = Promise.resolve();
function tally(ok) {
  counting = counting.then(async () => {
    const { makerCounts } = await chrome.storage.local.get('makerCounts');
    const counts = { ok: 0, failed: 0, since: Date.now(), ...(makerCounts ?? {}) };
    counts[ok ? 'ok' : 'failed'] += 1;
    await chrome.storage.local.set({ makerCounts: counts });
  }).catch(() => undefined);
  return counting;
}

function chatUrl(task) {
  const choice = task.options?.choice ?? {};
  switch (task.site) {
    case 'chatgpt': {
      const work = String(choice.mode ?? '').toLowerCase() === 'work';
      const url = new URL('https://chatgpt.com/');
      // Work mode is only in an ordinary chat; it has no Web search switch.
      if (task.options?.temporary !== false && !work) url.searchParams.set('temporary-chat', 'true');
      if (task.options?.webSearch && !work) url.searchParams.set('hints', 'search');
      return url.toString();
    }
    case 'claude':
      return task.options?.temporary !== false ? 'https://claude.ai/new?incognito' : 'https://claude.ai/new';
    case 'gemini':
      return 'https://gemini.google.com/app';
    case 'deepseek':
      return 'https://chat.deepseek.com/';
    case 'grok':
      return 'https://grok.com/';
    default:
      throw new Error(`Unknown AI site: ${task.site}`);
  }
}

/** The first window ("slot") no task is using: 0, 1, 2. */
function freeSlot(maker) {
  const used = new Set(running(maker).map((task) => task.slot ?? 0));
  for (let slot = 0; ; slot += 1) if (!used.has(slot)) return slot;
}

/** A tab for the question, in the slot's own window (made when missing), in front within that window. */
async function openTab(url, slot) {
  const windowId = (await state()).windows?.[slot] ?? (slot === 0 ? (await state()).windowId : null);
  if (windowId) {
    try {
      await chrome.windows.get(windowId);
      return (await chrome.tabs.create({ windowId, url, active: true })).id;
    } catch {
      // The window was closed.
    }
  }
  // Side by side, a little apart, so each chat can be seen.
  const made = await chrome.windows.create({ url, focused: false, type: 'normal', ...(slot > 0 ? { left: 60 + slot * 60, top: 40 + slot * 60 } : {}) });
  await update((now) => ({ windows: { ...(now.windows ?? {}), [slot]: made.id } }));
  return made.tabs[0].id;
}

function loaded(tabId, ms = 60_000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listen);
      clearTimeout(timer);
      resolve();
    };
    const listen = (id, info) => {
      if (id === tabId && info.status === 'complete') done();
    };
    const timer = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(listen);
    chrome.tabs.get(tabId).then((tab) => tab.status === 'complete' && done(), done);
  });
}

async function closeTab(tabId) {
  if (tabId) await chrome.tabs.remove(tabId).catch(() => undefined);
}

/** Tabs just opened for a task, not noted as its tab yet: never swept meanwhile. */
const opening = new Set();

/** Every tab of the AI sites the maker (and Apply's form answers) chat on. */
const AI_TABS = ['https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://claude.ai/*', 'https://gemini.google.com/*', 'https://chat.deepseek.com/*', 'https://grok.com/*'];

/**
 * No more AI tabs than chats running (the user, 2026-12-02: "only 3 ChatGPT tabs working every time;
 * when you start a new chat, close the other tabs without a running prompt"). Closed: every ChatGPT /
 * Claude / Gemini / DeepSeek / Grok tab that is not a running task's (at most 3, "Resumes at once"). Kept:
 * the running tasks' tabs, Apply's form-answer chat windows (apply/ai-answers.js), the one tab left
 * to sign in while the maker waits for that, and the tab you are looking at. Run before each new chat,
 * after each chat ends, and every minute while the maker works.
 */
async function sweepAiTabs() {
  const now = await state();
  const keep = new Set(running(now).map((task) => task.tabId).filter(Boolean));
  if (now.signInTab && (now.pausedUntil ?? 0) > Date.now()) keep.add(now.signInTab);
  const { answerTasks } = await chrome.storage.session.get('answerTasks').catch(() => ({}));
  const answerWindows = new Set(Object.values(answerTasks?.tasks ?? {}).map((task) => task.windowId).filter(Boolean));
  const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  // Only tabs in ordinary windows: the form answers' chats are popup windows of their own.
  const tabs = await chrome.tabs.query({ url: AI_TABS, windowType: 'normal' }).catch(() => []);
  let closed = 0;
  for (const tab of tabs) {
    if (keep.has(tab.id) || opening.has(tab.id) || answerWindows.has(tab.windowId) || tab.id === front?.id) continue;
    await closeTab(tab.id);
    closed += 1;
  }
  if (closed) await note(`Closed ${closed} AI tab(s) with no chat running (at most ${MAX_SLOTS} chats at once)`);
  return closed;
}

// ---------------------------------------------------------------------------- the loop
let polling = false;

/**
 * Asks romva.space for work until it has none or as many run as were chosen.
 * `force` ("Run"): asks even when that many seemed to run (the number may have
 * just been raised in the Start window).
 */
async function poll({ force = false } = {}) {
  if (polling) return;
  polling = true;
  try {
    const worker = await workerName();
    for (let i = 0; i < MAX_SLOTS; i += 1) {
      const now = await state();
      if ((now.pausedUntil ?? 0) > Date.now()) return;
      const busy = running(now).map((task) => task.id);
      if (busy.length >= MAX_SLOTS) return;
      if (busy.length >= (now.slots ?? 1) && !(force && i === 0)) return;
      const reply = (await call(`/api/maker/next?worker=${encodeURIComponent(worker)}&busy=${busy.join(',')}`)) ?? {};
      if (Number.isInteger(reply.parallel) && reply.parallel !== now.slots) await setState({ slots: reply.parallel });
      if (!reply.task) {
        // Nothing (more) for now. Why romva.space stopped this computer, when it did — not while others still run.
        if (!busy.length) await stopNotice(reply.notice);
        return;
      }
      if (busy.includes(reply.task.id)) return;
      await start(reply.task, worker);
    }
  } catch (error) {
    // No token yet, romva.space unreachable, or this computer not started: quiet, the alarm asks again.
    if (error?.status && error.status !== 401 && error.status !== 404) console.warn('Resume maker:', error.message);
  } finally {
    polling = false;
  }
}

const SITE_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', deepseek: 'DeepSeek', gemini: 'Gemini', grok: 'Grok' };
const stepName = (step) => (step === 'letter' ? 'cover letter' : step === 'draft' ? 'Step 1' : 'Resume');
/** The step in words, as romva.space names it ("Step 1 of 2 · information", "Step 2 of 2 · Resume", "Resume", "Cover letter"). */
const stepText = (task) => task.label || stepName(task.step);

/**
 * Why romva.space stopped this computer (its Profile has no prompts for the
 * Start window's Method): into the log once, and the toolbar's hover text.
 */
async function stopNotice(notice) {
  const now = await state();
  if ((notice ?? null) === (now.notice ?? null)) return;
  await setState({ notice: notice ?? null });
  if (notice) {
    title(`stopped — ${notice}`);
    await note(`Stopped by romva.space: ${notice}`, 'error');
  }
}

/** The toolbar icon's hover text: what the Resume maker is doing (its badge is Apply's sign-in count). */
function title(text) {
  chrome.action.setTitle({ title: `betaR\nResume maker: ${text}` }).catch(() => undefined);
}

/** The task's tab is opened and noted; the asking goes on by itself, so the next task can start meanwhile. */
async function start(task, worker) {
  await sweepAiTabs();
  const slot = freeSlot(await state());
  const tabId = await openTab(chatUrl(task), slot);
  opening.add(tabId);
  // What the dashboard and the popup show as "Now".
  await setTask(task.id, {
    id: task.id,
    tabId,
    slot,
    site: task.site,
    startedAt: Date.now(),
    worker,
    number: task.number,
    company: task.company,
    step: task.step,
    label: task.label ?? null,
  });
  opening.delete(tabId);
  await setState({ notice: null });
  const what = stepText(task);
  title(`#${task.number} ${task.company} — ${what} with ${SITE_NAMES[task.site] ?? task.site}`);
  await note(`#${task.number} ${task.company} — ${what} with ${task.site}${task.attempt > 1 ? ' (again)' : ''}`);
  void ask(task, tabId);
}

async function ask(task, tabId) {
  await loaded(tabId);
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['ai-ask.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (t) => void window.__romvaMakerAsk(t), args: [task] });
  } catch (error) {
    await finish(task.id, { error: `Could not work in the ${task.site} tab: ${error.message}`, unavailable: true });
  }
}

/** The task's end: the answer or why not, to romva.space; the tab closed (kept for a sign-in). */
async function finish(taskId, { answer, error, unavailable = false, tabId = null }) {
  const now = await state();
  const task = now.tasks?.[taskId];
  if (!task) {
    // A task no longer worked on here (romva.space gave it up, or it ran out of time): its tab is closed.
    // Not a form's question asked on Claude / Gemini / DeepSeek / Grok (apply/ai-answers.js closes its own window).
    if (!String(taskId ?? '').startsWith('betar-answer-')) await closeTab(tabId);
    return;
  }
  const worker = task.worker ?? (await workerName());
  try {
    if (answer !== undefined) await call(`/api/maker/tasks/${taskId}/answer`, { method: 'POST', body: { worker, answer } });
    else await call(`/api/maker/tasks/${taskId}/failed`, { method: 'POST', body: { worker, reason: error, unavailable } });
  } catch (failed) {
    await note(`could not hand the answer in: ${failed.message}`, 'error');
  }
  const last = { number: task.number, company: task.company, step: task.step, label: task.label ?? null, site: task.site, ok: answer !== undefined, error: error ?? null, at: Date.now() };
  await tally(answer !== undefined);
  if (unavailable) {
    // Left open to sign in there; the maker waits, longer each time (the others running finish meanwhile).
    const pauses = Math.min((now.pauses ?? 0) + 1, 6);
    const waitMs = Math.min(10 * 60_000, 30_000 * 2 ** (pauses - 1));
    // One tab to sign in is enough: the one left before is closed.
    if (now.signInTab && now.signInTab !== task.tabId) await closeTab(now.signInTab);
    await dropTask(taskId, { pauses, pausedUntil: Date.now() + waitMs, signInTab: task.tabId, last, waiting: error });
    title(`waiting — ${error}`);
    await note(`${error} Trying again in ${Math.round(waitMs / 1000)} s.`, 'error');
    await call('/api/maker/status', { method: 'POST', body: { worker, sites: { [task.site]: 'out' }, note: error } }).catch(() => undefined);
    return;
  }
  await closeTab(task.tabId);
  // A wait for a sign-in another chat ran into stays until its time is up.
  const waitOver = ((await state()).pausedUntil ?? 0) <= Date.now();
  await dropTask(taskId, { last, ...(waitOver ? { pauses: 0, pausedUntil: 0, waiting: null } : {}) });
  title(answer !== undefined ? `#${task.number} ${task.company} — ${stepText(task)} handed in` : `failed — ${error}`);
  if (error) await note(`#${task.number ?? '?'} ${task.company ?? ''} — ${error}`, 'error');
  else {
    const took = Math.max(1, Math.round((Date.now() - (task.startedAt ?? Date.now())) / 60_000));
    await note(`#${task.number ?? '?'} ${task.company ?? ''} — ${stepText(task)} handed in (${took} min)`, 'ok');
  }
  await sweepAiTabs();
  void poll();
}

// ---------------------------------------------------------------------------- events
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case 'maker-answer':
      void finish(message.taskId, { answer: message.answer, tabId: sender.tab?.id ?? null });
      return false;
    case 'maker-error':
      void finish(message.taskId, { error: message.reason, unavailable: message.unavailable, tabId: sender.tab?.id ?? null });
      return false;
    case 'maker-note':
      void note(message.text, 'warn');
      return false;
    case 'maker-run': // "Run resume" on romva.space (site-bridge.js) or the dashboard: ask now, and stop waiting out a pause
      void (async () => {
        await setState({ pausedUntil: 0, waiting: null });
        const signIn = (await state()).signInTab;
        if (signIn) await closeTab(signIn);
        void poll({ force: true });
        sendResponse({ ok: true, worker: await workerName() });
      })();
      return true;
    case 'maker-worker': // which computer this is, and its token's Profile, for the website's Start window
      void (async () => {
        const worker = await workerName();
        // The token works for one Profile: the Start window must choose that one.
        const me = await call('/api/auth/me').catch(() => null);
        const profile = me?.token?.profile ?? null;
        sendResponse({ worker, profile: profile ? { id: profile.id, name: profile.name } : null });
      })();
      return true;
    default:
      return false;
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === POLL) {
    void poll();
    return;
  }
  if (alarm.name !== BEAT) return;
  const now = await state();
  for (const task of running(now)) await beat(task);
  // While the maker works (or worked in the last half hour): tabs left over (a restart, a lost answer) go.
  if (running(now).length || Date.now() - (now.last?.at ?? 0) < 30 * 60_000) await sweepAiTabs();
});

/** Each running task, every minute: still there, not too slow, and romva.space told it is being worked on. */
async function beat(task) {
  // The tab was closed, or the answer never came: given up.
  const tab = await chrome.tabs.get(task.tabId).catch(() => null);
  if (!tab) {
    await finish(task.id, { error: 'The AI tab was closed.', unavailable: true });
    return;
  }
  if (Date.now() - (task.startedAt ?? 0) > TASK_LIMIT_MS) {
    await finish(task.id, { error: `The AI did not finish answering in ${TASK_LIMIT_MS / 60_000} minutes.` });
    return;
  }
  try {
    await call(`/api/maker/tasks/${task.id}/heartbeat`, { method: 'POST', body: { worker: task.worker } });
  } catch (error) {
    if (error.status === 409 || error.status === 404) {
      // romva.space gave the application up (or another computer has it): stop here.
      await closeTab(task.tabId);
      await dropTask(task.id);
    }
  }
}

function alarms() {
  chrome.alarms.create(POLL, { periodInMinutes: 0.5 });
  chrome.alarms.create(BEAT, { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(alarms);
chrome.runtime.onStartup.addListener(alarms);
alarms();

// ---------------------------------------------------------------------------- proxy sign-in
// The romva hub app starts its Chrome with the proxy (--proxy-server) and writes its
// sign-in to proxy-config.json: { "username": "…", "password": "…" }.
chrome.webRequest?.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) {
      callback({});
      return;
    }
    fileConfig('proxy-config.json').then((proxy) =>
      callback(proxy.username ? { authCredentials: { username: proxy.username, password: proxy.password ?? '' } } : {}),
    );
  },
  { urls: ['<all_urls>'] },
  ['asyncBlocking'],
);
