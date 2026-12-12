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
 * 3. **Defaults** (apply/defaults.js): the Profile's shared answers on
 *    romva.space (each job site's default form, the Q&A for every site, saved
 *    answers, the job-site password), loaded every 15 minutes and before each
 *    auto-apply job; the dashboard's Defaults tab edits them through here.
 */

import { workerName } from './maker.js';
import * as bridge from './apply/bridge.js';
import { onPinMessage } from './apply/pins.js';
import * as ai from './apply/ai-answers.js';
import * as runner from './apply/runner.js';
import * as defaults from './apply/defaults.js';
import { note } from './apply/romva.js';
import { siteForUrl, siteName } from './apply/site-forms.js';
import { studyBatches, studyFields } from './apply/study.js';
import * as profileQuestions from './apply/profile-questions.js';

defaults.useComputerName(workerName);
// The same name as the Resume maker's: romva.space sends a ChatGPT sign-out once for this computer, whichever saw it.
ai.useComputerName(workerName);

/** The token's Profile id, for the Defaults tab's messages. */
async function profileIdNow() {
  const owner = await bridge.tokenProfile();
  if (!owner?.id) throw new Error('No Romva token for a Profile: paste it under Settings.');
  return owner.id;
}

/** Study pages sent lately (betaR 2.8.0): tab, site, job and fields → when, so a page goes once. */
const studySent = new Map();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  // The Resume maker's messages are maker.js's to answer — except a form's questions asked on Claude,
  // Gemini, DeepSeek or Grok (ai-ask.js answers them as maker-answer / maker-error, under a form's request id).
  if (String(message.type ?? '').startsWith('maker-') && !String(message.taskId ?? '').startsWith('betar-answer-')) return false;

  // The Autofill in the job pages.
  if (message.action === 'backendFetch') {
    bridge.handle(message, sender).then(sendResponse, (error) => sendResponse({ ok: false, status: 0, error: String(error?.message || error), text: '' }));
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
    // Claude, Gemini, DeepSeek or Grok answering a form's questions (ai-ask.js, as for the Resume maker):
    // its maker-answer / maker-error, for a form's request id, goes to the same queue.
    case 'maker-answer':
    case 'maker-error':
      if (String(message.taskId ?? '').startsWith('betar-answer-')) {
        void ai.onChatMessage(
          message.type === 'maker-answer'
            ? { type: 'chatgpt-answer', requestId: message.taskId, answer: message.answer, how: 'reply (ai-ask)' }
            : { type: 'chatgpt-error', requestId: message.taskId, error: message.reason, unavailable: message.unavailable },
          sender,
        );
      }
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
    case 'key': // one of the keys for a tab ({ command, tabId }): the popup / dashboard / tests, as the key does
      return answer(
        chrome.tabs.get(message.tabId).then(async (tab) => {
          const handler = KEYS[message.command];
          if (!handler) throw new Error(`No such key: ${message.command}`);
          await handler(tab);
          return { ok: true };
        }),
      );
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
    // The dashboard's Defaults tab.
    case 'defaults-view':
      return answer(profileIdNow().then((id) => defaults.view(id, { force: Boolean(message.force) })).then((view) => ({ ok: true, view })));
    case 'defaults-save':
      return answer(
        profileIdNow()
          .then((id) => defaults.save(id, { doc: message.doc, base: message.base, summary: message.summary }).then(() => defaults.view(id)))
          .then((view) => ({ ok: true, view })),
      );
    case 'defaults-resolve':
      return answer(
        profileIdNow()
          .then((id) => defaults.resolve(id, { doc: message.doc ?? null, drop: Boolean(message.drop) }).then(() => defaults.view(id)))
          .then((view) => ({ ok: true, view })),
      );
    case 'defaults-retry':
      return answer(profileIdNow().then((id) => defaults.retry(id).then(() => defaults.view(id))).then((view) => ({ ok: true, view })));
    case 'defaults-saved-delete':
      return answer(profileIdNow().then((id) => defaults.deleteSaved(id, message.id).then(() => defaults.view(id))).then((view) => ({ ok: true, view })));
    case 'defaults-password':
      return answer(profileIdNow().then((id) => defaults.setPassword(id, message.password).then(() => defaults.view(id))).then((view) => ({ ok: true, view })));
    case 'defaults-learned':
      return answer(profileIdNow().then((id) => defaults.learned(id, message.site ?? '')).then((rows) => ({ ok: true, rows: Array.isArray(rows) ? rows : [] })));
    case 'defaults-learned-dismiss':
      return answer(profileIdNow().then((id) => defaults.setLearnedDismissed(id, message.id, message.dismissed !== false)).then((row) => ({ ok: true, row })));
    case 'defaults-learned-delete':
      return answer(profileIdNow().then((id) => defaults.deleteLearned(id, message.id)).then(() => ({ ok: true })));
    // The Autofill window's Study: the job site of the page (frame) that asks, and the ticked
    // questions with their answers into the Q&A (this site only, or every site).
    case 'study-where': {
      const siteId = siteForUrl(String(sender?.url || sender?.tab?.url || ''));
      sendResponse({ ok: true, site: siteId, name: siteName(siteId) });
      return false;
    }
    // betaR 2.8.0 (the user, 2026-12-12: "save all questions and answers on supabase … every
    // platform"): the page's questions with the answers the form holds as you press Submit / Next
    // (yours too), from any application form, kept on romva.space for its site. The same page with
    // the same answers twice in 30 minutes is sent once.
    case 'study-page': {
      // The page's own address (sent again from the next page after a Submit that left at once).
      const siteId = siteForUrl(/^https?:\/\//i.test(String(message.url || '')) ? String(message.url) : String(sender?.url || sender?.tab?.url || ''));
      const fields = studyFields(Array.isArray(message.fields) ? message.fields : [], { stepTitle: String(message.stepTitle || '') });
      const job = String(message.job || '').trim().slice(0, 200);
      const said = `${siteId}|${job}|${JSON.stringify(fields)}`;
      const now = Date.now();
      for (const [key, at] of studySent) if (now - at > 30 * 60_000) studySent.delete(key);
      if (!fields.length || studySent.has(said)) {
        sendResponse({ ok: true, learned: 0 });
        return false;
      }
      studySent.set(said, now);
      return answer(
        profileIdNow().then(async (id) => {
          let learned = 0;
          for (const batch of studyBatches(fields)) learned += (await defaults.addLearned(id, { site: siteId, job, fields: batch }))?.learned || 0;
          if (learned) void note(`Study: ${learned} question(s) from ${siteName(siteId)} kept as sent${job ? ` — ${job}` : ''}`);
          return { ok: true, learned, site: siteId };
        }).catch((error) => {
          studySent.delete(said);
          throw error;
        }),
      );
    }
    // Settings → "Reload questions": the Profile's whole question list again, now.
    case 'questions-refresh':
      return answer(
        profileIdNow().then(async (id) => {
          const copy = await profileQuestions.refresh(id, { force: true });
          return { ok: !copy?.error, ...(await profileQuestions.summary(id)) };
        }),
      );
    case 'questions-summary':
      return answer(profileIdNow().then(async (id) => ({ ok: true, ...(await profileQuestions.summary(id)) })));
    case 'study-add': {
      const siteId = siteForUrl(String(sender?.url || sender?.tab?.url || ''));
      const scope = message.scope === 'all' ? 'all' : 'site';
      return answer(
        profileIdNow().then(async (id) => {
          const result = await defaults.study(id, { siteId, scope, items: Array.isArray(message.items) ? message.items.slice(0, 50) : [] });
          const where = scope === 'all' ? 'all sites' : siteName(siteId);
          if (result.added || result.updated) void note(`Study: ${result.added + result.updated} question(s) for ${where} — ${result.saved === 'sent' ? 'saved on romva.space' : result.saved === 'clash' ? 'a clash to choose on the Defaults tab' : 'kept here, sent when romva.space answers'}`);
          // The answers the page's site gets now, so the window uses them at once.
          const answers = await defaults.answersForSite(id, siteId).catch(() => null);
          return { ok: true, ...result, site: siteId, name: siteName(siteId), where, answers };
        }),
      );
    }
    case 'defaults-history':
      return answer(profileIdNow().then((id) => defaults.history(id)).then((rows) => ({ ok: true, rows: Array.isArray(rows) ? rows : [] })));
    default:
      break;
  }
  // Every message is answered, so the sender's promise never fails with "the message port closed".
  sendResponse({ ok: true });
  return false;
});

/**
 * The keys: Alt+B fills the form on this tab; altv's other three — Alt+U puts the Resume, cover letter
 * and photo in the page's upload boxes now (altv's Alt+R), Alt+Q answers the question you are in
 * (altv's Alt+A), Alt+X stops filling this tab or starts it again (altv's Alt+S).
 */
const KEYS = { 'fill-form': runner.fillTab, 'upload-files': runner.uploadNow, 'answer-focused': runner.answerFocused, 'stop-tab': runner.stopTab };
chrome.commands.onCommand.addListener((command, tab) => {
  const handler = KEYS[command];
  if (!handler) return;
  if (tab) void handler(tab);
  else void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([active]) => (active ? handler(active) : undefined));
});

chrome.windows.onRemoved.addListener((windowId) => {
  void ai.onWindowRemoved(windowId);
  void runner.onWindowRemoved(windowId);
});

const ALARM = 'betar-apply';
const DEFAULTS_ALARM = 'betar-defaults';
// betaR 2.9.0: the Profile's question list — its version asked every hour, the list downloaded
// again only when it changed (and at once when betaR starts, or with Settings → Reload questions).
const QUESTIONS_ALARM = 'betar-questions';
const refreshQuestions = () =>
  bridge
    .tokenProfile()
    .then((owner) => (owner?.id ? profileQuestions.refresh(owner.id) : null))
    .catch(() => undefined);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === QUESTIONS_ALARM) {
    void refreshQuestions();
    return;
  }
  if (alarm.name === DEFAULTS_ALARM) {
    // The shared answers, every 15 minutes: a newer version from another bidder.
    void bridge
      .tokenProfile()
      .then((owner) => (owner?.id ? defaults.load(owner.id, { force: true }) : null))
      .catch(() => undefined);
    return;
  }
  if (alarm.name !== ALARM) return;
  void runner.pump();
  void ai.checkTimeouts();
});

function schedule() {
  chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.create(DEFAULTS_ALARM, { periodInMinutes: defaults.REFRESH_MS / 60_000 });
  chrome.alarms.create(QUESTIONS_ALARM, { periodInMinutes: profileQuestions.CHECK_MS / 60_000 });
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
schedule();
void runner.pump();
void refreshQuestions();
void ai.pump();
// The shared answers when the token is pasted or changed (the dashboard's Settings).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const before = changes.settings.oldValue ?? {};
  const after = changes.settings.newValue ?? {};
  if (before.token === after.token && before.apiUrl === after.apiUrl) return;
  setTimeout(() => {
    void bridge
      .tokenProfile({ fresh: true })
      .then((owner) => (owner?.id ? defaults.load(owner.id, { force: true }) : null))
      .catch(() => undefined);
  }, 500);
});
