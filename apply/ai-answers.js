/**
 * betaR — ChatGPT's answers to an application form's open questions.
 *
 * The Autofill window on the job page (JobMach's) builds the prompt from its
 * prompt kit (autofill/application-autofill-kit.js: the job post, the Resume
 * JSON, the Profile and the questions) and queues it (POST
 * /api/autogen/answer-tasks, served by apply/bridge.js). Here each one is asked
 * in a new temporary ChatGPT chat, in a small window of its own that closes by
 * itself (chatgpt.js, as altv does), its JSON answer is read, and the Autofill
 * picks it up (GET /api/autogen/answer-tasks/:id) and fills the form.
 *
 * One chat at a time; the others wait their turn. Kept in storage.session, so
 * a restarted worker still knows the chat it is waiting for.
 */

import { api, note } from './romva.js';

let computerName = async () => {
  const { makerWorker } = await chrome.storage.local.get('makerWorker');
  return String(makerWorker || 'chrome');
};
/** This computer's name on romva.space (maker.js's workerName, handed in by background.js), for its alerts. */
export function useComputerName(fn) {
  computerName = async () => String((await fn().catch(() => '')) || 'chrome');
}

/**
 * romva.space's Telegram alert ("signout chatgpt · Dec 1 15:42 EST", to the Profile's person): ChatGPT
 * could not be used (`problem`: its words; romva.space sends each problem once), or works again (null).
 * Never waited for; an older server without it answers 404, ignored.
 */
function tellTelegram(problem) {
  void (async () => {
    await api('/api/telegram/ai', { method: 'POST', body: { worker: await computerName(), site: 'chatgpt', problem } });
  })().catch(() => undefined);
}

const CHAT_URL = 'https://chatgpt.com/?temporary-chat=true';
const KEY = 'answerTasks';
/** A little over chatgpt.js's own 10 minutes for an answer. */
const ANSWER_LIMIT_MS = 12 * 60_000;
/** Finished tasks are forgotten after this long. */
const KEEP_MS = 2 * 60 * 60_000;

let cache = null;

async function load() {
  if (!cache) {
    const stored = await chrome.storage.session.get(KEY).catch(() => ({}));
    cache = stored?.[KEY] && typeof stored[KEY] === 'object' ? stored[KEY] : { next: 1, tasks: {} };
    cache.tasks ??= {};
    cache.next ??= 1;
  }
  return cache;
}

async function store() {
  const all = await load();
  const cutoff = Date.now() - KEEP_MS;
  for (const [id, task] of Object.entries(all.tasks)) {
    if (['completed', 'failed', 'cancelled'].includes(task.status) && (task.finishedAt ?? 0) < cutoff) delete all.tasks[id];
  }
  await chrome.storage.session.set({ [KEY]: all }).catch(() => undefined);
}

function publicTask(task, ahead = 0) {
  return {
    id: task.id,
    applicationId: task.applicationId,
    status: task.status,
    error: task.error || '',
    answers: task.answers || null,
    questions: Array.isArray(task.questions) ? task.questions : [],
    createdAt: task.createdAt,
    claimedAt: task.claimedAt || null,
    queueAhead: ahead,
  };
}

/**
 * A question set for the AI's chat. `site` asks that AI's tab whatever Settings says (Generate on
 * romva.space names its AI); `generate` ({ profileId, jobId }) marks a Generate part, whose answers
 * go back to romva.space when the chat ends (useFinished).
 */
export async function enqueue({ applicationId, prompt, questions, label = '', site = '', generate = null }) {
  const all = await load();
  const id = all.next++;
  all.tasks[id] = {
    id,
    applicationId,
    prompt: String(prompt || ''),
    questions: Array.isArray(questions) ? questions : [],
    label,
    siteWanted: OTHER_SITES[site] || site === 'chatgpt' ? site : '',
    generate: generate && typeof generate === 'object' ? generate : null,
    status: 'queued',
    createdAt: new Date().toISOString(),
    answers: null,
    error: '',
  };
  await store();
  void pump();
  return publicTask(all.tasks[id]);
}

export async function getTask(id) {
  const all = await load();
  const task = all.tasks[id];
  if (!task) return null;
  const ahead = task.status === 'queued' ? Object.values(all.tasks).filter((t) => t.status === 'queued' && t.id < task.id).length : 0;
  return publicTask(task, ahead);
}

/** Questions still being asked for this application (the dashboard says "asking ChatGPT"). */
export async function busyFor(applicationId) {
  const all = await load();
  return Object.values(all.tasks).some((t) => t.applicationId === applicationId && (t.status === 'queued' || t.status === 'generating'));
}

/** Called with each finished task (completed, failed or cancelled): Generate parts go back to romva.space. */
let onFinished = async () => undefined;
export function useFinished(fn) {
  onFinished = fn;
}

async function finish(task, changes) {
  Object.assign(task, changes, { finishedAt: Date.now() });
  const windowId = task.windowId;
  task.windowId = null; // first, so closing it is not taken for a closed window
  if (windowId) await chrome.windows.remove(windowId).catch(() => undefined);
  await store();
  await Promise.resolve(onFinished(publicTask(task), task)).catch(() => undefined);
  void pump();
}

/** A Generate part waiting or being asked here (only one at a time is taken from romva.space). */
export async function generateBusy() {
  const all = await load();
  return Object.values(all.tasks).some((t) => t.generate && (t.status === 'queued' || t.status === 'generating'));
}

export async function cancel(id) {
  const all = await load();
  const task = all.tasks[id];
  if (!task || !['queued', 'generating'].includes(task.status)) return;
  await finish(task, { status: 'cancelled' });
}

function waitForTabLoaded(tabId, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('chatgpt.com did not load.'));
    }, timeoutMs);
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete') listener(tabId, { status: 'complete' });
    }, () => undefined);
  });
}

/**
 * A new temporary ChatGPT chat with the message; the answer comes back later as a
 * runtime message (chatgpt-answer / chatgpt-error). A visible, unfocused window rather
 * than a background tab: a hidden page may be slowed.
 */
/** The other AI sites for the form's questions (Settings → "AI for form questions"), opened as the Resume maker opens them. */
const OTHER_SITES = {
  claude: { name: 'Claude', url: 'https://claude.ai/new?incognito' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' },
  deepseek: { name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  // Grok has no private-chat link that was seen to work: a plain new chat (signed in) each time.
  grok: { name: 'Grok', url: 'https://grok.com/' },
};

/** The name of the AI a request went to ("ChatGPT", "Claude"…). */
const aiName = (task) => OTHER_SITES[task?.site]?.name ?? 'ChatGPT';

/** The AI chosen for the form's questions: chatgpt (the default), claude, gemini, deepseek or grok. */
export async function qaSite() {
  const { settings } = await chrome.storage.local.get('settings').catch(() => ({}));
  return OTHER_SITES[settings?.qaAi] ? settings.qaAi : 'chatgpt';
}

async function startChat(message, requestId, wanted = '') {
  const site = wanted || (await qaSite());
  if (site !== 'chatgpt') {
    // ai-ask.js (the Resume maker's hands on each site) types it, waits for the whole reply and reads
    // only the reply; its maker-answer / maker-error comes back through background.js to onChatMessage.
    const win = await chrome.windows.create({ url: OTHER_SITES[site].url, type: 'popup', focused: false, width: 520, height: 720, left: 40, top: 40 });
    const tabId = win.tabs[0].id;
    try {
      await waitForTabLoaded(tabId);
      await chrome.scripting.executeScript({ target: { tabId }, files: ['ai-ask.js'] });
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (task) => void window.__romvaMakerAsk(task),
        args: [{ id: requestId, site, message, options: { temporary: true } }],
      });
    } catch (error) {
      await chrome.windows.remove(win.id).catch(() => undefined);
      throw error;
    }
    return win.id;
  }
  const win = await chrome.windows.create({ url: CHAT_URL, type: 'popup', focused: false, width: 520, height: 720, left: 40, top: 40 });
  const tabId = win.tabs[0].id;
  try {
    await waitForTabLoaded(tabId);
    // ai-ask.js first: its model picker (window.__romvaPickModel) sets Instant before the message is sent.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['ai-ask.js', 'chatgpt.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (text, id) => window.__romvaAsk(text, id), args: [message, requestId] });
  } catch (error) {
    await chrome.windows.remove(win.id).catch(() => undefined);
    throw error;
  }
  return win.id;
}

let pumping = false;

/** Starts the next waiting question set, unless one is being answered. */
export async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    const all = await load();
    const tasks = Object.values(all.tasks);
    if (tasks.some((t) => t.status === 'generating')) return;
    const next = tasks.filter((t) => t.status === 'queued').sort((a, b) => a.id - b.id)[0];
    if (!next) return;
    next.status = 'generating';
    next.site = next.siteWanted || (await qaSite());
    next.claimedAt = new Date().toISOString();
    next.startedAt = Date.now();
    next.requestId = `betar-answer-${next.id}-${crypto.randomUUID()}`;
    await store();
    try {
      const windowId = await startChat(next.prompt, next.requestId, next.site);
      if (next.status === 'generating') {
        next.windowId = windowId;
        await store();
      } else {
        await chrome.windows.remove(windowId).catch(() => undefined); // cancelled meanwhile
      }
    } catch (error) {
      await finish(next, { status: 'failed', error: `${aiName(next)} could not be asked: ${error.message}` });
      await note(`${aiName(next)} could not be asked: ${error.message}`, 'error');
    }
  } finally {
    pumping = false;
  }
}

/** The first JSON value in ChatGPT's answer: the whole text, a ```json block, or the outermost {…}. */
export function extractJson(text) {
  const raw = String(text ?? '').trim();
  const tries = [];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1]);
  tries.push(raw);
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) tries.push(raw.slice(first, last + 1));
  const firstList = raw.indexOf('[');
  const lastList = raw.lastIndexOf(']');
  if (firstList >= 0 && lastList > firstList && (first < 0 || firstList < first)) tries.push(raw.slice(firstList, lastList + 1));
  for (const candidate of tries) {
    try {
      return JSON.parse(candidate.trim());
    } catch {
      // the next one
    }
  }
  // Balanced braces from each "{": an answer with words around the JSON.
  for (let start = raw.indexOf('{'); start >= 0; start = raw.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < raw.length; i++) {
      const c = raw[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          return JSON.parse(raw.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new Error("ChatGPT's answer was not the JSON asked for.");
}

/** ChatGPT's answer in the shape the Autofill reads: { applicationId, answers: [{ id, value, alternatives, confidence }] }. */
export function parseAnswers(text, applicationId, questions = []) {
  const list = bestAnswerList(text, questions);
  if (!list) throw new Error("ChatGPT's answer had no list of answers.");
  const answers = list
    .filter((item) => item && typeof item === 'object' && String(item.id ?? '').trim())
    .map((item) => ({
      id: String(item.id),
      value: valueOf(item),
      alternatives: Array.isArray(item.alternatives) ? item.alternatives : [],
      confidence: item.confidence || 'high',
    }));
  return { applicationId, answers };
}

/**
 * Every JSON object or list in the text, outermost first, in order. The text may be the whole chat
 * page (our prompt, with its example and the Profile, and then ChatGPT's reply): a "{" or "[" that
 * opens no JSON (in plain words) is skipped. Strings are tracked only inside a JSON value.
 */
export function jsonCandidates(text) {
  const raw = String(text ?? '');
  const found = [];
  let i = 0;
  while (i < raw.length && found.length < 200) {
    const start = raw.slice(i).search(/[{[]/);
    if (start < 0) break;
    const from = i + start;
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let j = from; j < raw.length; j++) {
      const c = raw[j];
      if (inString) {
        if (c === '\\') j++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) {
        end = j;
        break;
      }
    }
    if (end < 0) {
      i = from + 1;
      continue;
    }
    try {
      found.push(JSON.parse(raw.slice(from, end + 1)));
      i = end + 1;
    } catch {
      i = from + 1;
    }
  }
  return found;
}

/**
 * The answers in ChatGPT's text: of every JSON value in it, the list with the most answers to the
 * questions asked (a later one wins a tie: ChatGPT's reply comes after our prompt). Without the
 * questions: the first JSON value, as before.
 */
function bestAnswerList(text, questions = []) {
  const ids = new Set(questions.map((q) => String(q.id)));
  let first = null;
  try {
    first = answerList(extractJson(text), questions);
  } catch {
    // none of the quick tries: the full search below
  }
  if (!ids.size) return first;
  const score = (list) => (list ? list.filter((item) => ids.has(String(item.id))).length : 0);
  let best = score(first) ? first : null;
  let bestScore = score(first);
  for (const candidate of jsonCandidates(text)) {
    const list = answerList(candidate, questions);
    const s = score(list);
    if (s && s >= bestScore) {
      best = list;
      bestScore = s;
    }
  }
  return best;
}

/** An answer item's value, whatever ChatGPT called it. */
function valueOf(item) {
  const value = item.value ?? item.answer ?? item.response ?? item.selected ?? item.choice ?? item.text ?? '';
  return value && typeof value === 'object' && !Array.isArray(value) ? valueOf(value) : value;
}

/**
 * The answers as [{ id, value, … }], from any shape ChatGPT gives (a Profile's own prompt kit may ask for
 * another): a list; { answers: [...] }; { questions: [...] } (the questions sent back, filled in);
 * { answers: { "<id>": value } }; { "<id>": value }; nested under data / result / response; an item
 * keyed by its question's wording instead of its id. null: none of these.
 */
function answerList(data, questions = []) {
  const ids = new Set(questions.map((q) => String(q.id)));
  const byWording = new Map(questions.map((q) => [String(q.question || '').trim().toLowerCase(), String(q.id)]));
  const idOf = (item) => {
    const id = String(item?.id ?? item?.questionId ?? item?.question_id ?? '').trim();
    if (id) return id;
    const wording = String(item?.question ?? item?.label ?? '').trim().toLowerCase();
    return byWording.get(wording) || '';
  };
  const fromArray = (array) => {
    const items = array.filter((item) => item && typeof item === 'object').map((item) => ({ ...item, id: idOf(item) }));
    return items.some((item) => item.id) ? items : null;
  };
  const fromMap = (map) => {
    const keys = Object.keys(map);
    const known = keys.filter((key) => ids.has(key) || byWording.has(key.trim().toLowerCase()));
    if (!known.length) return null;
    return known.map((key) => {
      const raw = map[key];
      const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { value: raw };
      return { ...item, id: ids.has(key) ? key : byWording.get(key.trim().toLowerCase()) };
    });
  };
  const visit = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 3) return null;
    if (Array.isArray(node)) return fromArray(node);
    // One answer on its own: { "id": "q1", "value": "No" }.
    if (idOf(node) && ['value', 'answer', 'response', 'selected', 'choice'].some((key) => key in node)) return fromArray([node]);
    for (const key of ['answers', 'questions', 'fields', 'items', 'results']) {
      const inner = node[key];
      if (Array.isArray(inner)) {
        const list = fromArray(inner);
        if (list) return list;
      } else if (inner && typeof inner === 'object') {
        const list = fromMap(inner) || visit(inner, depth + 1);
        if (list) return list;
      }
    }
    const direct = fromMap(node);
    if (direct) return direct;
    for (const key of ['data', 'result', 'response', 'output', 'application']) {
      const list = visit(node[key], depth + 1);
      if (list) return list;
    }
    return null;
  };
  return visit(data);
}

/** chatgpt.js answered (or could not). False: not one of these chats. */
export async function onChatMessage(message, sender) {
  const all = await load();
  const task = Object.values(all.tasks).find((t) => t.requestId && t.requestId === message.requestId);
  if (!task) return false;
  if (task.status !== 'generating') {
    // Cancelled or given up meanwhile: only the chat is closed.
    const windowId = task.windowId ?? sender.tab?.windowId;
    task.windowId = null;
    if (windowId) await chrome.windows.remove(windowId).catch(() => undefined);
    await store();
    return true;
  }
  if (!task.windowId && sender.tab?.windowId) task.windowId = sender.tab.windowId;
  if (message.type === 'chatgpt-error') {
    // ChatGPT itself (signed out, a "verify you are human" check): the popup shows it by its Sign in button.
    // The popup's "Sign in to ChatGPT" button is for ChatGPT only.
    if (message.unavailable && aiName(task) === 'ChatGPT') {
      await chrome.storage.local.set({ chatgptProblem: message.error });
      tellTelegram(String(message.error || 'ChatGPT could not be used.'));
    }
    await note(`${aiName(task)} could not answer: ${message.error}`, 'error');
    await finish(task, { status: 'failed', error: String(message.error || `${aiName(task)} could not answer.`) });
    return true;
  }
  // ChatGPT answered after a problem: romva.space's alert for it is over (the next one is sent again).
  const { chatgptProblem } = await chrome.storage.local.get('chatgptProblem');
  if (chatgptProblem && aiName(task) === 'ChatGPT') tellTelegram(null);
  await chrome.storage.local.remove('chatgptProblem');
  try {
    const answers = parseAnswers(message.answer, task.applicationId, task.questions || []);
    await finish(task, { status: 'completed', answers });
    await note(`${aiName(task)} answered ${answers.answers.length} of ${task.questions.length} question(s)`);
  } catch (error) {
    // What ChatGPT said (its start), to see why it could not be read.
    const all = String(message.answer ?? '').replace(/\s+/g, ' ').trim();
    const said = all.length > 900 ? `${all.slice(0, 300)} … ${all.slice(-600)}` : all;
    await note(`${error.message} ChatGPT said (${all.length} characters; ${message.how || 'how not known'}): ${said || '(nothing)'}`, 'error');
    // Asked once more by itself, in a new chat (the user, 2026-12-02: "why you can't answer, just ask GPT"
    // — Menlo Security: "ChatGPT's answer had no list of answers").
    if (!task.retried) {
      const windowId = task.windowId;
      task.windowId = null;
      if (windowId) await chrome.windows.remove(windowId).catch(() => undefined);
      Object.assign(task, {
        status: 'queued',
        retried: true,
        requestId: null,
        prompt: `${task.prompt}\n\nReply with the JSON only, in one code block: {"answers":[{"id":"<id>","answer":"<text, or a list of option texts>"}]}, one entry for every question above.`,
      });
      await store();
      await note(`${aiName(task)}'s answer could not be read: asking once more.`, 'warn');
      void pump();
      return true;
    }
    await finish(task, { status: 'failed', error: error.message });
  }
  return true;
}

/** The ChatGPT window closed by hand: that question set failed (the Autofill says so; Check again asks once more). */
export async function onWindowRemoved(windowId) {
  const all = await load();
  const task = Object.values(all.tasks).find((t) => t.status === 'generating' && t.windowId === windowId);
  if (task) await finish(task, { status: 'failed', error: `The ${aiName(task)} window was closed.` });
}

/** A chat that never answered is given up; the next one starts. */
export async function checkTimeouts() {
  const all = await load();
  for (const task of Object.values(all.tasks)) {
    if (task.status === 'generating' && Date.now() - (task.startedAt ?? 0) > ANSWER_LIMIT_MS) {
      await finish(task, { status: 'failed', error: `${aiName(task)} took too long to answer.` });
      await note(`${aiName(task)} took too long to answer.`, 'error');
    }
  }
  void pump();
}
