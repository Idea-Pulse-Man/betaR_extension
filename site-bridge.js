/**
 * betaR (copied from altv) — runs on romva.space pages: lets the site's **Apply**
 * button (Applications table, a row's Actions) ask this extension to open one job
 * and fill in its application form. Use betaR or altv in one Chrome, not both:
 * both would answer the button.
 *
 * The page cannot call the extension directly, so it posts a window message;
 * this script passes it to the background worker and posts the answer back.
 * It also marks the page (`<html data-romva-apply>`) so the site knows the
 * extension is there (frontend/src/components/ApplyJobButton.tsx).
 */

document.documentElement.dataset.romvaApply = chrome.runtime.getManifest().version;

// The Resume maker (maker.js): the website's Start window asks which computer this
// browser is ("maker-worker"), and "Run resume" wakes the maker at once ("maker-run").
document.documentElement.dataset.romvaMaker = '1';
window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.source !== 'romva-site') return;
  const { type, requestId } = event.data;
  if (type !== 'maker-run' && type !== 'maker-worker') return;
  const answer = (result) =>
    window.postMessage({ source: 'romva-extension', type: `${type}-result`, requestId, ...result }, window.location.origin);
  try {
    chrome.runtime.sendMessage({ type }, (result) => {
      if (chrome.runtime.lastError) answer({ ok: false, error: chrome.runtime.lastError.message });
      else answer({ ok: true, ...(result ?? {}) });
    });
  } catch {
    answer({ ok: false, error: 'The extension was updated. Refresh this page and try again.' });
  }
});

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.source !== 'romva-site') return;
  const { type, bidId, requestId } = event.data;
  if (type !== 'apply' || typeof bidId !== 'string') return;

  const answer = (result) =>
    window.postMessage({ source: 'romva-extension', type: 'apply-result', requestId, ...result }, window.location.origin);

  try {
    chrome.runtime.sendMessage({ type: 'apply-one', bidId }, (result) => {
      if (chrome.runtime.lastError) answer({ ok: false, error: chrome.runtime.lastError.message });
      else answer(result ?? { ok: false, error: 'No answer from the extension.' });
    });
  } catch {
    // The extension was reloaded after this page opened: the page must be refreshed.
    answer({ ok: false, error: 'The extension was updated. Refresh this page and try again.' });
  }
});

// The romva hub desktop app's Apply button: it opens
// `<romva.space>/applications#romva-apply=<bidId>,<bidId>…` in Chrome. Each job
// opens in its own tab and is filled as from the site's Apply button; this
// helper tab then closes.
(() => {
  const match = /[#&]romva-apply=([0-9a-f,-]+)/i.exec(window.location.hash);
  if (!match) return;
  const bidIds = match[1].split(',').filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (bidIds.length === 0) return;
  try {
    chrome.runtime.sendMessage({ type: 'apply-from-app', bidIds });
  } catch {
    // The extension was reloaded meanwhile: nothing to do from this tab.
  }
})();
