/**
 * betaR 3.0.0 — romva.space's live stream (QUESTION-GROUPS-PLAN phase 2). While betaR is on and
 * connected with the Profile's token it holds one stream open (GET …/questions/live, Server-Sent
 * Events read with fetch, as the token goes in a header) and is told at once when:
 *
 *   questions  the Profile's question list changed → its version is asked, the list loaded when new
 *   defaults   the shared answers changed (romva.space → Job sites: Auto-submit / Dry run / Off)
 *   generate   a Generate part waits for this betaR's AI tab
 *
 * Each (re)connection first checks the version (anything missed while betaR was off or offline
 * comes then). A dropped stream is opened again by itself (5 s, then longer, up to 1 minute), and the
 * background's 30-second alarm opens it again if the worker was stopped. The hourly check and
 * Settings → "Reload questions" stay as the backup.
 *
 * Chrome stops an idle extension worker after 30 seconds; each ping (romva.space sends one every
 * 25 s) calls an extension API, which keeps the worker, and so the stream, alive.
 */

import { settings } from './romva.js';

const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 60_000;
/** No byte for this long (romva.space pings every 25 s): the stream is taken as dead and opened again. */
const QUIET_MS = 70_000;

const state = {
  profileId: '',
  controller: null,
  connected: false,
  connectedAt: 0,
  lastEventAt: 0,
  lastSignal: '',
  error: '',
  retryMs: RETRY_FIRST_MS,
  retryTimer: null,
  quietTimer: null,
};

let handlers = { connected: async () => undefined, signal: async () => undefined };

/** What to do on a (re)connection (check the version) and on each signal. */
export function useHandlers(next) {
  handlers = { ...handlers, ...next };
}

/** For the dashboard's line ("live", or why not). */
export function status() {
  return { profileId: state.profileId, connected: state.connected, connectedAt: state.connectedAt, lastEventAt: state.lastEventAt, lastSignal: state.lastSignal, error: state.error };
}

/** Reads the stream's blocks ("event: …\ndata: …\n\n"); comments (": ping") count as signs of life. */
export function parseBlocks(buffer) {
  const events = [];
  let rest = buffer.replace(/\r\n/g, '\n');
  let at;
  while ((at = rest.indexOf('\n\n')) !== -1) {
    const block = rest.slice(0, at);
    rest = rest.slice(at + 2);
    let event = 'message';
    const data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

function clearTimers() {
  if (state.retryTimer) clearTimeout(state.retryTimer);
  if (state.quietTimer) clearTimeout(state.quietTimer);
  state.retryTimer = null;
  state.quietTimer = null;
}

function heard() {
  state.lastEventAt = Date.now();
  if (state.quietTimer) clearTimeout(state.quietTimer);
  state.quietTimer = setTimeout(() => {
    state.error = 'romva.space went quiet';
    state.controller?.abort();
  }, QUIET_MS);
  // An extension API call: Chrome keeps the worker (and this stream) running.
  void chrome.runtime.getPlatformInfo?.().catch?.(() => undefined);
}

function later(profileId) {
  if (state.retryTimer || state.profileId !== profileId) return;
  const wait = state.retryMs;
  state.retryMs = Math.min(state.retryMs * 2, RETRY_MAX_MS);
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null;
    void connect(profileId);
  }, wait);
}

/** Opens the stream for this Profile (another Profile's stream is closed first). Never throws. */
export async function connect(profileId) {
  if (!profileId) {
    disconnect();
    return;
  }
  if (state.profileId === profileId && (state.controller || state.retryTimer)) return;
  if (state.profileId !== profileId) disconnect();
  state.profileId = profileId;
  const { apiUrl, token } = await settings();
  if (!token) {
    state.error = 'no token';
    return;
  }
  const controller = new AbortController();
  state.controller = controller;
  try {
    const response = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/profiles/${encodeURIComponent(profileId)}/questions/live`, {
      credentials: 'omit',
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error(`${response.status} ${response.statusText}`.trim());
    state.connected = true;
    state.connectedAt = Date.now();
    state.error = '';
    state.retryMs = RETRY_FIRST_MS;
    heard();
    // Anything missed while not connected: the version is asked now.
    void Promise.resolve(handlers.connected(profileId)).catch(() => undefined);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      heard();
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseBlocks(buffer);
      buffer = parsed.rest;
      for (const { event, data } of parsed.events) {
        if (event !== 'questions') continue;
        let signals = [];
        try {
          signals = JSON.parse(data)?.signals ?? [];
        } catch {
          signals = [];
        }
        for (const signal of Array.isArray(signals) ? signals : []) {
          state.lastSignal = String(signal);
          void Promise.resolve(handlers.signal(String(signal), profileId)).catch(() => undefined);
        }
      }
    }
    if (!state.error) state.error = 'romva.space closed the stream';
  } catch (error) {
    if (!controller.signal.aborted || !state.error) state.error = controller.signal.aborted ? state.error || 'stopped' : String(error?.message || error);
  } finally {
    if (state.controller === controller) {
      state.controller = null;
      state.connected = false;
      if (state.quietTimer) clearTimeout(state.quietTimer);
      state.quietTimer = null;
      // Opened again by itself unless it was closed on purpose (another Profile, no token).
      if (state.profileId === profileId) later(profileId);
    }
  }
}

/** Closes the stream (no token, another Profile). */
export function disconnect() {
  const controller = state.controller;
  state.profileId = '';
  state.controller = null;
  state.connected = false;
  clearTimers();
  controller?.abort();
}

/** The 30-second alarm: opened again when the worker was stopped (the stream died with it). */
export function ensure(profileId) {
  if (!profileId) return;
  if (state.profileId !== profileId || (!state.controller && !state.retryTimer)) void connect(profileId);
}
