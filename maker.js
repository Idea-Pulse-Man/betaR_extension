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
 * The AI chats open in a window of their own, one tab per question, closed
 * when it is answered. A tab whose site is signed out is left open to sign in
 * there, and the maker waits (30 s, doubling up to 10 minutes).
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
async function state() {
  const { maker = {} } = await chrome.storage.session.get('maker');
  return maker;
}
async function setState(changes) {
  const maker = { ...(await state()), ...changes };
  await chrome.storage.session.set({ maker });
  return maker;
}

/** The Resume maker's own log (the dashboard's Resume card), newest first; Apply's is background.js's "events". */
async function note(text, kind = 'info') {
  const { makerEvents = [] } = await chrome.storage.local.get('makerEvents');
  makerEvents.unshift({ at: Date.now(), text, kind });
  await chrome.storage.local.set({ makerEvents: makerEvents.slice(0, 80) });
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
    default:
      throw new Error(`Unknown AI site: ${task.site}`);
  }
}

/** A tab for the question, in the maker's own window (made when missing), in front within that window. */
async function openTab(url) {
  const { windowId } = await state();
  if (windowId) {
    try {
      await chrome.windows.get(windowId);
      return (await chrome.tabs.create({ windowId, url, active: true })).id;
    } catch {
      // The window was closed.
    }
  }
  const made = await chrome.windows.create({ url, focused: false, type: 'normal' });
  await setState({ windowId: made.id });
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

// ---------------------------------------------------------------------------- the loop
let polling = false;

async function poll() {
  if (polling) return;
  const now = await state();
  if (now.taskId || (now.pausedUntil ?? 0) > Date.now()) return;
  polling = true;
  try {
    const worker = await workerName();
    const { task, notice } = (await call(`/api/maker/next?worker=${encodeURIComponent(worker)}`)) ?? {};
    if (task) await start(task, worker);
    else await stopNotice(notice);
  } catch (error) {
    // No token yet, romva.space unreachable, or this computer not started: quiet, the alarm asks again.
    if (error?.status && error.status !== 401 && error.status !== 404) console.warn('Resume maker:', error.message);
  } finally {
    polling = false;
  }
}

const SITE_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', deepseek: 'DeepSeek', gemini: 'Gemini' };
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

async function start(task, worker) {
  const tabId = await openTab(chatUrl(task));
  // What the dashboard and the popup show as "Now".
  await setState({
    taskId: task.id,
    tabId,
    site: task.site,
    startedAt: Date.now(),
    worker,
    number: task.number,
    company: task.company,
    step: task.step,
    label: task.label ?? null,
    notice: null,
  });
  const what = stepText(task);
  title(`#${task.number} ${task.company} — ${what} with ${SITE_NAMES[task.site] ?? task.site}`);
  await note(`#${task.number} ${task.company} — ${what} with ${task.site}${task.attempt > 1 ? ' (again)' : ''}`);
  await loaded(tabId);
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['ai-ask.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (t) => void window.__romvaMakerAsk(t), args: [task] });
  } catch (error) {
    await finish(task.id, { error: `Could not work in the ${task.site} tab: ${error.message}`, unavailable: true });
  }
}

/** The task's end: the answer or why not, to romva.space; the tab closed (kept for a sign-in). */
async function finish(taskId, { answer, error, unavailable = false }) {
  const now = await state();
  if (now.taskId !== taskId) return;
  const worker = now.worker ?? (await workerName());
  try {
    if (answer !== undefined) await call(`/api/maker/tasks/${taskId}/answer`, { method: 'POST', body: { worker, answer } });
    else await call(`/api/maker/tasks/${taskId}/failed`, { method: 'POST', body: { worker, reason: error, unavailable } });
  } catch (failed) {
    await note(`could not hand the answer in: ${failed.message}`, 'error');
  }
  const last = { number: now.number, company: now.company, step: now.step, label: now.label ?? null, site: now.site, ok: answer !== undefined, error: error ?? null, at: Date.now() };
  if (unavailable) {
    // Left open to sign in there; the maker waits, longer each time.
    const pauses = Math.min((now.pauses ?? 0) + 1, 6);
    const waitMs = Math.min(10 * 60_000, 30_000 * 2 ** (pauses - 1));
    await setState({ taskId: null, tabId: null, pauses, pausedUntil: Date.now() + waitMs, signInTab: now.tabId, last, waiting: error });
    title(`waiting — ${error}`);
    await note(`${error} Trying again in ${Math.round(waitMs / 1000)} s.`, 'error');
    await call('/api/maker/status', { method: 'POST', body: { worker, sites: { [now.site]: 'out' }, note: error } }).catch(() => undefined);
    return;
  }
  await closeTab(now.tabId);
  await setState({ taskId: null, tabId: null, pauses: 0, pausedUntil: 0, last, waiting: null });
  title(answer !== undefined ? `#${now.number} ${now.company} — ${stepText(now)} handed in` : `failed — ${error}`);
  if (error) await note(`#${now.number ?? '?'} ${now.company ?? ''} — ${error}`, 'error');
  else {
    const took = Math.max(1, Math.round((Date.now() - (now.startedAt ?? Date.now())) / 60_000));
    await note(`#${now.number ?? '?'} ${now.company ?? ''} — ${stepText(now)} handed in (${took} min)`, 'ok');
  }
  void poll();
}

// ---------------------------------------------------------------------------- events
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case 'maker-answer':
      void finish(message.taskId, { answer: message.answer });
      return false;
    case 'maker-error':
      void finish(message.taskId, { error: message.reason, unavailable: message.unavailable });
      return false;
    case 'maker-note':
      void note(message.text, 'warn');
      return false;
    case 'maker-run': // "Run resume" on romva.space (site-bridge.js) or the dashboard: ask now, and stop waiting out a pause
      void (async () => {
        await setState({ pausedUntil: 0, waiting: null });
        const signIn = (await state()).signInTab;
        if (signIn) await closeTab(signIn);
        void poll();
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
  if (!now.taskId) return;
  // The tab was closed, or the answer never came: given up.
  const tab = await chrome.tabs.get(now.tabId).catch(() => null);
  if (!tab) {
    await finish(now.taskId, { error: 'The AI tab was closed.', unavailable: true });
    return;
  }
  if (Date.now() - (now.startedAt ?? 0) > TASK_LIMIT_MS) {
    await finish(now.taskId, { error: `The AI did not finish answering in ${TASK_LIMIT_MS / 60_000} minutes.` });
    return;
  }
  try {
    await call(`/api/maker/tasks/${now.taskId}/heartbeat`, { method: 'POST', body: { worker: now.worker } });
  } catch (error) {
    if (error.status === 409 || error.status === 404) {
      // romva.space gave the application up (or another computer has it): stop here.
      await closeTab(now.tabId);
      await setState({ taskId: null, tabId: null });
    }
  }
});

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
