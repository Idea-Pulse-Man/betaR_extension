/**
 * betaR — what the auto-apply loop needs to know about a job page, and its
 * hands for the page's own buttons. Put in the page (top frame) by the
 * background when needed; it fills nothing itself (the Autofill does).
 *
 *   window.__betaRProbe.state()        → { sent, password, signIn, captcha, form, fields,
 *                                          submit: { kind, label } | null, apply: label | null,
 *                                          errors: [text], invalid, url, title, ready }
 *   window.__betaRProbe.press(kind)    → the Submit / Next button pressed ('submit' | 'next'), true / false
 *   window.__betaRProbe.pressApply()   → the "Apply" button of a job post (no form yet) pressed
 *
 * "Sent" is altv's rule (apply-fill.js submitted()): thank-you wording or a
 * confirmation address, and no application form left on the page; or the
 * Autofill's own confirmation check (application-autofill-confirm.js).
 */
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  if (window.__betaRProbe?.version === VERSION) return;

  const norm = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

  function visible(el) {
    if (!el || el.disabled) return false;
    if (el.type === 'file') return true; // file inputs are often hidden behind a styled button
    if (el.getAttribute?.('aria-hidden') === 'true' && el.getAttribute('tabindex') === '-1') return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /** A box in the site's header, menu, footer or cookie banner: not the form. */
  function inChrome(el) {
    const outer = el.closest('header, nav, footer, [role=navigation], [role=search], [id*="cookie" i], [class*="cookie" i], [id*="onetrust" i]');
    if (!outer) return false;
    const form = el.closest('form');
    return !(form && form.contains(outer));
  }

  const isOurs = (el) => Boolean(el.closest('#betar-application-autofill, #jobmach-application-autofill, #jobstrike-application-autofill'));

  const FIELD = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=combobox]';

  function fields() {
    return Array.from(document.querySelectorAll(FIELD)).filter((el) => {
      if (!visible(el) || inChrome(el) || isOurs(el)) return false;
      const words = norm([el.type, el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label')].join(' '));
      return el.type !== 'search' && !/\bsearch\b|keyword/.test(words);
    });
  }

  const passwordShown = () => Array.from(document.querySelectorAll('input[type=password]')).some(visible);

  const SENT_WORDS = new RegExp(
    [
      /thank(s| you),? for (applying|your application|submitting|your interest)/,
      /application (has been |was )?(successfully )?(submitted|received|sent|completed?)/,
      /we('ve| have)? (successfully )?received your (application|submission)/,
      /your application (has been|was|is) (successfully )?(submitted|received|sent|on its way)/,
      /submission (has been |was )?(successfully )?received/,
      /successfully applied/,
      /you('ve| have) (successfully )?applied/,
    ]
      .map((re) => re.source)
      .join('|'),
  );

  function sent() {
    const text = norm((document.body?.innerText || '').slice(0, 20000));
    const said = SENT_WORDS.test(text);
    const byUrl = /\/(thanks|thank-you|thankyou|confirmation|submitted|success|application-submitted)(\/|\?|$)/i.test(location.pathname + location.search);
    // The form still showing (a Resume box, its email box): not sent yet. A newsletter box in the footer is not the form.
    const formLeft = Array.from(document.querySelectorAll('input[type=file], input[type=email]')).some((el) => visible(el) && !inChrome(el) && !isOurs(el));
    if ((said || byUrl) && !formLeft) return true;
    const confirm = globalThis.JobStrikeAutofillConfirm?.detect?.({ href: location.href, doc: document });
    return confirm?.level === 'auto';
  }

  /** A captcha that wants a person: a challenge, or an "I'm not a robot" box (not the small invisible-reCAPTCHA badge). */
  function captcha() {
    for (const frame of document.querySelectorAll('iframe')) {
      const src = String(frame.src || '');
      if (!/recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha/i.test(src)) continue;
      if (frame.closest('.grecaptcha-badge')) continue;
      if (!visible(frame)) continue;
      const rect = frame.getBoundingClientRect();
      if (rect.width >= 60 && rect.height >= 60) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ the page's buttons
  const BUTTON = 'button, input[type=submit], input[type=button], [role=button], a.button, a.btn, a[class*="button" i], a[class*="btn" i], [data-automation-id*="Button" i]';
  const SUBMIT_WORDS = /^(submit|submit (my |your |the )?application|submit & apply|submit and apply|send( my| your)? application|send|apply|apply now|complete( my| your)? application|finish( application)?|submit and finish|review and submit|submit application now)$/i;
  const NEXT_WORDS = /^(next|next step|next page|continue|save (and|&) continue|save (and|&) next|proceed|continue to (the )?next step|continue application|review|review application|go to review)$/i;
  const NEVER = /linkedin|indeed|google|glassdoor|seek|dice|ziprecruiter|facebook|github|\bback\b|previous|cancel|draft|save for later|sign ?in|log ?in|sign ?up|create account|upload|autofill|browse|add (another|more)|\bremove\b|\bdelete\b|\bedit\b|withdraw|share|refer/i;
  const APPLY_WORDS = /^(apply|apply now|apply for this (job|position|role)|apply to this (job|position|role)|apply on company site|i'?m interested|start (your |my )?application|begin application|easy apply)$/i;

  const label = (el) => norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/[›»→>]+$/, '').trim();

  function buttons() {
    return Array.from(document.querySelectorAll(BUTTON)).filter(
      (el) => visible(el) && !isOurs(el) && !inChrome(el) && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[aria-hidden="true"]'),
    );
  }

  /** The form's own Submit (else Next) button: in a form, a submit button, near the end of the page. */
  function submitButton() {
    let best = null;
    const list = buttons();
    list.forEach((el, index) => {
      const words = label(el);
      if (!words || words.length > 40 || NEVER.test(words)) return;
      let kind = null;
      let score = 0;
      if (SUBMIT_WORDS.test(words)) {
        kind = 'submit';
        score = 6;
      } else if (NEXT_WORDS.test(words)) {
        kind = 'next';
        score = 5;
      } else if (/^(submit|next|continue)\b/.test(words)) {
        kind = /^submit/.test(words) ? 'submit' : 'next';
        score = 3;
      }
      const automation = String(el.getAttribute('data-automation-id') || '');
      if (/next|continue|submit/i.test(automation)) {
        kind ??= /submit/i.test(automation) ? 'submit' : 'next';
        score += 3;
      }
      if (!kind) return;
      if (el.closest('form')) score += 2;
      if (el.type === 'submit') score += 2;
      score += index / Math.max(1, list.length); // later on the page: the form's end
      if (!best || score > best.score) best = { el, kind, score, words };
    });
    return best;
  }

  /** A job post with no form yet: its Apply button. */
  function applyButton() {
    return buttons()
      .concat(Array.from(document.querySelectorAll('a')).filter((el) => visible(el) && !isOurs(el) && !inChrome(el)))
      .find((el) => {
        const words = label(el);
        return words && words.length <= 40 && APPLY_WORDS.test(words) && !/linkedin|indeed|seek|glassdoor/i.test(words);
      });
  }

  /** What the site says is wrong with the form (after a Submit that did not go through). */
  function errors() {
    const found = [];
    const seen = new Set();
    const add = (text) => {
      const t = String(text || '').replace(/\s+/g, ' ').trim();
      if (t && t.length <= 200 && !seen.has(t)) {
        seen.add(t);
        found.push(t);
      }
    };
    for (const el of document.querySelectorAll('[role=alert], [aria-live="assertive"], .error, .errors, .field-error, .invalid-feedback, .error-message, [class*="error-message" i], [class*="errorMessage" i], [data-automation-id*="error" i]')) {
      if (visible(el) && !isOurs(el) && /\S/.test(el.innerText || '')) add(el.innerText);
      if (found.length >= 3) break;
    }
    return found;
  }

  function invalidCount() {
    return Array.from(document.querySelectorAll('input, select, textarea')).filter((el) => {
      if (!visible(el) || isOurs(el)) return false;
      try {
        return el.getAttribute('aria-invalid') === 'true' || (el.willValidate && !el.checkValidity());
      } catch {
        return false;
      }
    }).length;
  }

  function state() {
    const list = fields();
    const text = norm(`${document.title} ${(document.body?.innerText || '').slice(0, 5000)}`);
    const form = list.some((el) => el.type === 'file' || el.tagName === 'TEXTAREA') || list.length >= 4;
    const button = submitButton();
    return {
      url: location.href,
      title: document.title,
      ready: document.readyState === 'complete',
      fields: list.length,
      form,
      password: passwordShown(),
      signIn: /\b(sign ?in|log ?in|sign ?up|create (an |your )?account|register)\b/.test(text),
      sent: sent(),
      captcha: captcha(),
      submit: button ? { kind: button.kind, label: button.words } : null,
      apply: !form ? label(applyButton() || document.createElement('i')) || null : null,
      errors: errors(),
      invalid: invalidCount(),
    };
  }

  function pressElement(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
    } catch {
      // older pages
    }
    el.click();
    return true;
  }

  window.__betaRProbe = {
    version: VERSION,
    state,
    press: (kind) => {
      const button = submitButton();
      if (!button || (kind && button.kind !== kind)) return false;
      return pressElement(button.el);
    },
    pressApply: () => pressElement(applyButton()),
  };
})();
