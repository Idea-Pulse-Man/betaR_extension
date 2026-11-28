/**
 * betaR — background worker.
 *
 * 1. **Resume** (maker.js, from altv): this computer's Resume maker. Tasks
 *    from romva.space's make engine, asked on the AI sites in this Chrome
 *    (ai-ask.js). Started from the dashboard or romva.space's Start window.
 * 2. **Apply** (apply/): JobMach's Autofill (autofill/, the "apply part" of
 *    JobMach) fills each application form, with its data served from
 *    romva.space (apply/bridge.js) and ChatGPT for the open questions
 *    (apply/ai-answers.js). apply/runner.js drives the job tabs:
 *    - **Auto apply**: the Ready applications one after another, each filled
 *      and submitted by itself; one that needs a person is left for you.
 *    - romva.space's **Apply** button (site-bridge.js) and **Alt+B**: the form
 *      on that tab is filled; you submit.
 */

import './maker.js';
import * as bridge from './apply/bridge.js';
import { onPinMessage } from './apply/pins.js';
import * as ai from './apply/ai-answers.js';
import * as runner from './apply/runner.js';
import { note } from './apply/romva.js';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  // The Resume maker's messages are maker.js's to answer.
  if (String(message.type ?? '').startsWith('maker-')) return false;

  // The Autofill in the job pages.
  if (message.action === 'backendFetch') {
    bridge.handle(message).then(sendResponse, (error) => sendResponse({ ok: false, status: 0, error: String(error?.message || error), text: '' }));
    return true;
  }
  if (onPinMessage(message, sender, sendResponse)) return true;

  const answer = (promise) => {
    promise.then(
      (result) => sendResponse(result ?? { ok: true }),
      (error) => sendResponse({ ok: false, error: String(error?.message || error) }),
    );
    return true;
  };

  switch (message.type) {
    case 'chatgpt-answer':
    case 'chatgpt-error':
      void ai.onChatMessage(message, sender);
      break;
    case 'apply-one': // romva.space's Apply button (site-bridge.js)
      return answer(runner.applyOne(message.bidId, sender.tab));
    case 'apply-from-app': // the romva hub app's Apply / "Apply to all" (site-bridge.js)
      void (async () => {
        for (const bidId of message.bidIds ?? []) {
          const result = await runner.applyOne(bidId, sender.tab).catch((error) => ({ ok: false, error: error.message }));
          if (!result?.ok) await note(`Could not open an application from the romva hub app: ${result?.error ?? 'unknown error'}`, 'error');
        }
        if (sender.tab?.id) await chrome.tabs.remove(sender.tab.id).catch(() => undefined);
      })();
      break;
    case 'fill-tab': // the popup's "Fill this tab": the same as Alt+B
      void chrome.tabs.get(message.tabId).then(runner.fillTab, () => undefined);
      break;
    case 'auto-start':
      return answer(runner.startAuto());
    case 'auto-stop':
      return answer(runner.stopAuto('stopped by you.'));
    case 'auto-settings':
      return answer(runner.saveAutoSettings(message.settings).then((settings) => ({ ok: true, settings })));
    case 'needs-forget':
      return answer(runner.forgetNeeds(message.bidId).then(() => ({ ok: true })));
    case 'needs-forget-all':
      return answer(runner.forgetNeeds(null).then(() => ({ ok: true })));
    default:
      break;
  }
  // Every message is answered, so the sender's promise never fails with "the message port closed".
  sendResponse({ ok: true });
  return false;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'fill-form') return;
  if (tab) void runner.fillTab(tab);
  else void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([active]) => runner.fillTab(active));
});

chrome.windows.onRemoved.addListener((windowId) => {
  void ai.onWindowRemoved(windowId);
  void runner.onWindowRemoved(windowId);
});

const ALARM = 'betar-apply';
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return;
  void runner.pump();
  void ai.checkTimeouts();
});

function schedule() {
  chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
schedule();
void runner.pump();
void ai.pump();
