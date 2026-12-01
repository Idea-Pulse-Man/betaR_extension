/**
 * betaR — runs inside a new chatgpt.com chat (a copy of altv/chatgpt.js). It answers the
 * questions the application form's Autofill sends to ChatGPT (apply/ai-answers.js).
 *
 * `window.__romvaAsk(message, requestId)` types the message into ChatGPT,
 * sends it, waits for the whole answer and reports it back to the background
 * worker (`chatgpt-answer`), or why it could not (`chatgpt-error`; `unavailable`
 * when ChatGPT itself is the problem — signed out, a "verify you are human"
 * check — rather than this application).
 *
 * The message ends with a unique marker line. The answer is ChatGPT's own last
 * reply: its code block holding JSON, else its text (a reply in plain text, as
 * "JSON only, no markdown" often comes) — never a code block in our own message
 * (a prompt kit's example). It is done when nothing is streaming and the text
 * has not changed for three seconds. (1.9.1: before, any code block on the
 * page counted, so the example in the prompt was read back and nothing filled.)
 */
(() => {
  if (window.__romvaAsk) return;

  const COMPOSER = '#prompt-textarea, textarea[name="prompt"], #mobile-composer-prompt, [contenteditable="true"][role="textbox"]';
  const SEND = [
    'button[data-testid="send-button"]',
    '#composer-submit-button',
    'button[aria-label="Send message"]',
    'button[aria-label="Send prompt"]',
  ].join(', ');
  const ANSWER_TIMEOUT_MS = 10 * 60_000;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  class Unavailable extends Error {}

  async function waitFor(check, timeoutMs, stepMs = 500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = check();
      if (value) return value;
      await sleep(stepMs);
    }
    return null;
  }

  function signedOut() {
    return Array.from(document.querySelectorAll('button, a')).some((el) => /^log in$/i.test((el.innerText || '').trim()));
  }

  /** A "verify you are human" page (Cloudflare's, or ChatGPT's own) where the chat should be. */
  function humanCheck() {
    return (
      Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], #challenge-form, #challenge-running, input[name="cf-turnstile-response"]')) ||
      /^just a moment/i.test(document.title) ||
      /verify you are (a )?human|checking (if the site connection is secure|your browser)/i.test((document.body?.innerText || '').slice(0, 3000))
    );
  }

  function freshChat() {
    return (
      !location.pathname.startsWith('/c/') &&
      document.querySelectorAll('pre').length === 0 &&
      !/(You said:|ChatGPT said:)/.test(document.body.innerText || '')
    );
  }

  function fill(editor, text) {
    const isField = editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT';
    editor.focus();
    if (isField) editor.select();
    else document.execCommand('selectAll');
    document.execCommand('delete');
    document.execCommand('insertText', false, text);
    let got = isField ? editor.value : editor.innerText;
    if (got.replace(/\s+/g, '').length < text.replace(/\s+/g, '').length * 0.95) {
      if (isField) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value').set;
        setter.call(editor, text);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const data = new DataTransfer();
        data.setData('text/plain', text);
        editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }
      got = isField ? editor.value : editor.innerText;
    }
    if (got.replace(/\s+/g, '').length < text.replace(/\s+/g, '').length * 0.95) {
      throw new Error('Could not type the prompt into ChatGPT. The chatgpt.com page may have changed.');
    }
  }

  async function send(editor) {
    const button = await waitFor(
      () =>
        Array.from(document.querySelectorAll(SEND)).find(
          (b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true',
        ),
      15_000,
    );
    if (button) button.click();
    else editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  }

  const ASSISTANT = '[data-message-author-role="assistant"]';
  const USER = '[data-message-author-role="user"]';

  /**
   * Where the answer stands. ChatGPT's own reply (the last assistant message after ours) is read
   * first: its code block, else its text, so a code block in OUR message (a prompt kit's example)
   * is never taken for the answer. Without those message marks (a changed page): the code blocks
   * outside our message, then the page's text after the marker.
   */
  function snapshot(marker, assistantsBefore) {
    const assistants = document.querySelectorAll(ASSISTANT);
    const reply = assistants.length > assistantsBefore ? assistants[assistants.length - 1] : null;
    const pres = reply
      ? Array.from(reply.querySelectorAll('pre'), (p) => p.innerText || '')
      : Array.from(document.querySelectorAll('pre'))
          .filter((p) => !p.closest(USER) && !(p.innerText || '').includes(marker))
          .map((p) => p.innerText || '');
    const replyText = reply ? reply.innerText || '' : '';
    const body = document.body.innerText || '';
    const at = body.lastIndexOf(marker);
    const tail = at >= 0 ? body.slice(at + marker.length) : '';
    const streaming = Array.from(document.querySelectorAll('button')).some((b) => {
      const label = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''}`;
      return /\bstop\b|stop[-_ ]?(generating|streaming|response|button)/i.test(label);
    });
    return { pres, replyText, tail, streaming, replied: Boolean(reply) };
  }

  let lastHow = '';

  async function ask(message) {
    const editor = await waitFor(() => document.querySelector(COMPOSER), 30_000);
    if (!editor) {
      // romva.space's Telegram alert tells these apart: "verify human chatgpt" / "not working chatgpt · did not load".
      if (humanCheck()) throw new Unavailable('ChatGPT wants a "verify you are human" check. Do it on chatgpt.com in this browser.');
      throw new Unavailable('ChatGPT did not load. Check chatgpt.com in this browser (sign in, or a "verify you are human" check).');
    }
    if (signedOut()) throw new Unavailable('ChatGPT is not signed in in this Chrome. Click the betaR icon, then "Sign in to ChatGPT"');
    if (!(await waitFor(freshChat, 20_000))) throw new Unavailable('ChatGPT did not open a new, empty chat.');

    // Instant, not the thinking effort the Resume maker left behind ("Medium" took minutes, 2026-11-30).
    // Whatever cannot be chosen stays as it is.
    if (window.__romvaPickModel) {
      try {
        await Promise.race([window.__romvaPickModel({ effort: 'instant' }), sleep(15_000)]);
      } catch {
        // asked as it is
      }
    }

    const marker = `Request ${crypto.randomUUID()}`;
    const assistantsBefore = document.querySelectorAll(ASSISTANT).length;
    fill(editor, `${message}\n\n${marker}`);
    await send(editor);

    const deadline = Date.now() + ANSWER_TIMEOUT_MS;
    let started = false;
    let last = '';
    let stableSince = 0;
    while (Date.now() < deadline) {
      await sleep(1000);
      const answer = snapshot(marker, assistantsBefore);
      // Started: ChatGPT is writing, or its reply is there (a reply in plain text has no code block).
      started ||= answer.streaming || answer.replied || answer.pres.length > 0 || /\{[\s\S]*\}/.test(answer.tail);
      const key = JSON.stringify([answer.pres, answer.replyText, answer.tail]);
      if (!started || answer.streaming) {
        stableSince = 0;
        last = key;
        continue;
      }
      if (key !== last || !stableSince) {
        last = key;
        stableSince = Date.now();
        continue;
      }
      if (Date.now() - stableSince >= 3000) {
        const block = [...answer.pres].reverse().find((text) => text.includes('{') && text.includes('}'));
        const fromReply = /[{[]/.test(answer.replyText);
        const text = (block ?? (fromReply ? answer.replyText : answer.tail)).trim();
        // How it was found (for betaR's log when the answer cannot be read).
        lastHow = `${block != null ? 'code block' : fromReply ? 'reply text' : 'text after the marker'}; replies on page: ${document.querySelectorAll(ASSISTANT).length}, code blocks: ${answer.pres.length}, marker found: ${document.body.innerText.includes(marker)}`;
        if (text) return text;
      }
    }
    throw new Error('ChatGPT had not finished answering after 10 minutes.');
  }

  /**
   * Sends the result to the extension. After the extension is reloaded (or
   * updated) this window belongs to the old copy and can no longer reach it:
   * that is not an error, the chat is simply no longer wanted.
   */
  function report(result) {
    try {
      if (!chrome.runtime?.id) return;
      chrome.runtime.sendMessage(result).catch(() => undefined);
    } catch {
      // Extension context invalidated.
    }
  }

  window.__romvaAsk = (message, requestId) => {
    ask(message).then(
      (answer) => report({ type: 'chatgpt-answer', requestId, answer, how: lastHow }),
      (error) =>
        report({
          type: 'chatgpt-error',
          requestId,
          error: error?.message ?? String(error),
          unavailable: error instanceof Unavailable,
        }),
    );
    return true;
  };
})();
