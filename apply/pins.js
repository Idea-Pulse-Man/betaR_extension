/**
 * betaR — which application a tab is for (JobMach's Autofill tab pin, from its
 * auto-bid/background.js): tabId → { applicationId, at }. The Autofill window in
 * the page asks for it ("claimAutofillPendingPin") each time it loads, so the
 * job stays known across the form's pages, sign-ins and other sites in the tab.
 * Sticky until the tab closes. applicationId is betaR's number for the
 * romva.space application (apply/bridge.js).
 */

const KEY = 'autofill_pending_pins';

async function readPins() {
  try {
    const result = await chrome.storage.session.get(KEY);
    const raw = result?.[KEY];
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

async function writePins(map) {
  try {
    await chrome.storage.session.set({ [KEY]: map });
  } catch {
    // ignore
  }
}

export async function setPin(tabId, applicationId) {
  const id = Number(applicationId);
  const tab = Number(tabId);
  if (!Number.isFinite(tab) || tab <= 0 || !Number.isFinite(id) || id <= 0) return;
  const map = await readPins();
  map[String(tab)] = { applicationId: id, at: Date.now() };
  await writePins(map);
}

/** The tab's pin, refreshed (not consumed: it stays until the tab closes). */
export async function claimPin(tabId) {
  const tab = Number(tabId);
  if (!Number.isFinite(tab) || tab <= 0) return null;
  const map = await readPins();
  const entry = map[String(tab)];
  if (!entry) return null;
  const id = Number(entry.applicationId);
  if (!Number.isFinite(id) || id <= 0) {
    delete map[String(tab)];
    await writePins(map);
    return null;
  }
  map[String(tab)] = { applicationId: id, at: Date.now() };
  await writePins(map);
  return id;
}

export async function pinOf(tabId) {
  const entry = (await readPins())[String(Number(tabId))];
  const id = Number(entry?.applicationId);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export async function clearPin(tabId) {
  const tab = Number(tabId);
  if (!Number.isFinite(tab) || tab <= 0) return;
  const map = await readPins();
  if (!(String(tab) in map)) return;
  delete map[String(tab)];
  await writePins(map);
}

/** The Autofill's pin messages: true when the message was one (answered). */
export function onPinMessage(message, sender, sendResponse) {
  const tabId = sender.tab?.id || message.tabId;
  if (message.action === 'claimAutofillPendingPin') {
    claimPin(tabId).then(
      (applicationId) => sendResponse({ applicationId }),
      () => sendResponse({ applicationId: null }),
    );
    return true;
  }
  if (message.action === 'setAutofillPendingPin') {
    setPin(tabId, message.applicationId).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  if (message.action === 'clearAutofillPendingPin') {
    clearPin(tabId).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  return false;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearPin(tabId);
});
