/**
 * betaR — romva.space calls for Apply, with the Romva token (no sign-in, no
 * cookies): it acts as the token's Profile, made by the Super Admin on
 * romva.space → Tokens. The Resume maker (maker.js) has its own copy.
 *
 * Also the Apply log ("events", the dashboard's Auto apply card) and the
 * badge: how many applications need you.
 */

export const DEFAULTS = { apiUrl: 'https://www.romva.space' };

export class ApiError extends Error {
  /** `data`: the error's own data from romva.space (a 409's newer version, say). */
  constructor(status, message, data) {
    super(message);
    this.status = status;
    if (data !== undefined) this.data = data;
  }
}

export const NO_TOKEN = 'No Romva token: open the betaR dashboard and paste the token for your Profile.';

export async function settings() {
  const { settings: saved } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(saved ?? {}) };
}

/** A call as the token's Profile. */
export async function api(path, { method = 'GET', body } = {}) {
  const { apiUrl, token } = await settings();
  if (!token) throw new ApiError(401, NO_TOKEN);
  let response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, '')}${path}`, {
      method,
      credentials: 'omit', // the token alone: whoever is signed in to romva.space in this Chrome does not matter
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new ApiError(0, `Could not reach romva.space (${error.message}).`);
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message =
      response.status === 401
        ? `The Romva token was refused (${data?.error?.message || 'revoked?'}). Paste a new one in the betaR dashboard.`
        : data?.error?.message || `${response.status} ${response.statusText}`;
    throw new ApiError(response.status, message, data?.error?.data);
  }
  return data;
}

/** A line in the Apply log, newest first (the dashboard and the popup show it). */
export async function note(text, kind = 'info') {
  const { events = [] } = await chrome.storage.local.get('events');
  events.unshift({ at: Date.now(), text, kind });
  await chrome.storage.local.set({ events: events.slice(0, 120) });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The promise, or a rejection after `ms` (a page with a dialog open never answers). */
export function within(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('The page did not answer in time.')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
