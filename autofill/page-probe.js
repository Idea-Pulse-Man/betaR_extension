/**
 * betaR — what the auto-apply loop needs to know about a job page, and its
 * hands for the page's own buttons. Put in the page (top frame) by the
 * background when needed. It fills no application questions itself (the
 * Autofill does); it only types the sign-in of a job-site account.
 *
 *   window.__betaRProbe.state()          → { sent, verify, password, signIn, captcha, cloudflare, form, fields,
 *                                            submit: { kind, label } | null, apply: label | null,
 *                                            account: { kind, button, exists, canSwitch, guest } | null,
 *                                            atsFrame: url | null, errors: [text], invalid, url, title, ready }
 *   window.__betaRProbe.press(kind)      → the Submit / Next button pressed ('submit' | 'next')
 *   window.__betaRProbe.pressApply()     → a job post's Apply button (Workday: "Apply Manually" first)
 *   window.__betaRProbe.fillAccount(email, password) → the sign-in / new-account boxes filled
 *   window.__betaRProbe.pressAccount(guest) → its Sign In / Create Account button (guest: "Continue as guest" when offered)
 *   window.__betaRProbe.switchToSignIn() → "Sign in" on a new-account form (the account exists already)
 *   window.__betaRProbe.fillEmailNext(email) → an email-first sign-in (iCIMS…): the email, then Next
 *   window.__betaRProbe.fillCode(code)   → an emailed code typed in (one box or one per character), then Verify / Submit
 *   state().code                         → an empty code box the page asks for (Greenhouse's security code, inside the form too)
 *
 * "Sent" is altv's rule (apply-fill.js submitted()): thank-you wording or a
 * confirmation address, and no application form left on the page; or the
 * Autofill's own confirmation check (application-autofill-confirm.js).
 */
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  if (window.__betaRProbe?.version === VERSION) return;

  const norm = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const pageText = (max = 8000) => norm(`${document.title} ${(document.body?.innerText || '').slice(0, max)}`);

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

  const passwordBoxes = () => Array.from(document.querySelectorAll('input[type=password]')).filter((el) => visible(el) && !isOurs(el));

  const SENT_WORDS = new RegExp(
    [
      /thank(s| you),? for (applying|your application|submitting|your interest)/,
      /application (has been |was )?(successfully )?(submitted|received|sent|completed?)/,
      /we('ve| have)? (successfully )?received your (application|submission)/,
      /your application (has been|was|is) (successfully )?(submitted|received|sent|on its way)/,
      /submission (has been |was )?(successfully )?received/,
      /successfully applied/,
      // Ashby (Juniper Square): "Your application to Juniper Square was successfully submitted."
      /your application (to|for|with) [^.!\n]{1,80}? (has been |was |is )?(successfully )?(submitted|received|sent)/,
      /(has been|was) successfully (submitted|received|sent)/,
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

  /**
   * The job is closed: the page says so and shows no form (betaR then marks it Expired on romva.space;
   * the user, 2026-11-30). Ashby: "Application submission is unavailable at this time, please try again
   * later"; Greenhouse "The job you are looking for is no longer open"; Lever "This job posting is no
   * longer available"; SmartRecruiters "Sorry, this job has expired"; Workday "The job posting you are
   * looking for is no longer available"…
   */
  const CLOSED_WORDS = new RegExp(
    [
      /application submission is (currently )?unavailable/,
      /no longer (accepting|taking|receiving) (applications|applicants|candidates|submissions)/,
      /(job|position|role|posting|opening|vacancy|requisition)( posting)? (you are looking for |you're looking for )?(is|has been) (no longer (open|available|active|posted|listed)|closed|filled|expired|removed|taken down)/,
      /(this|the) (job|position|role|posting|opening|vacancy)( posting)? (has )?(expired|closed|been filled)/,
      /(job|position|posting|opening) (is )?no longer (open|available|active)/,
      /we('re| are) no longer (hiring|recruiting) for this/,
      /(applications|hiring) (for this (job|role|position) )?(is|are|has) (now )?closed/,
      /this (job|role|position) (is )?(not|no longer) (available|open)/,
      /sorry,? (this|the) (job|position|posting) (has expired|is (closed|no longer available))/,
    ]
      .map((re) => re.source)
      .join('|'),
  );
  function closed() {
    const text = norm((document.body?.innerText || '').slice(0, 20000));
    if (!CLOSED_WORDS.test(text)) return null;
    const formLeft = Array.from(document.querySelectorAll('input[type=file], input[type=email], textarea')).some((el) => visible(el) && !inChrome(el) && !isOurs(el));
    if (formLeft) return null;
    return (text.match(CLOSED_WORDS)?.[0] || 'the job is closed').slice(0, 120);
  }

  /** The site wants something from the applicant's email: a code to type, or a link to open (Greenhouse's security code, a new account's email check). */
  const VERIFY_WORDS =
    /verify your (email|e-mail|account|identity)|verification (email|e-mail|link|code)|confirm your (email|e-mail)|check your (email|e-mail|inbox)|we('ve| have)? (just )?sent (you )?(an? )?(email|e-mail|code|link)|code (was )?sent to (your|the) (email|e-mail)|security code|enter the (\d+[- ])?(character |digit )?code|activate your account|one[- ]time (pass)?code/;

  /** The boxes an emailed code goes in: one box, or one per character (Greenhouse's security code: 8 boxes). */
  function codeBoxes() {
    return Array.from(document.querySelectorAll('input')).filter(
      (el) =>
        visible(el) &&
        !isOurs(el) &&
        el.type !== 'password' &&
        el.type !== 'hidden' &&
        el.type !== 'checkbox' &&
        el.type !== 'radio' &&
        (el.autocomplete === 'one-time-code' ||
          /\b(code|otp|pin|token|passcode|security)\b/i.test(
            `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''} ${el.getAttribute('data-automation-id') || ''}`.replace(/[_-]/g, ' '),
          )),
    );
  }

  function verify() {
    if (!VERIFY_WORDS.test(pageText(6000))) return false;
    return codeBoxes().length > 0 || (fields().length === 0 && passwordBoxes().length === 0);
  }

  /** An empty code box the page asks for (also inside a form, as Greenhouse does after Submit). */
  function codeWanted() {
    if (!VERIFY_WORDS.test(pageText(8000))) return false;
    const boxes = codeBoxes();
    return boxes.length > 0 && boxes.some((el) => !el.value);
  }

  /** Types the emailed code, then presses the page's Verify / Continue / Submit. */
  function fillCode(code) {
    const boxes = codeBoxes();
    if (!boxes.length || !code) return { filled: 0, pressed: false };
    const perCharacter = boxes.length > 1 && boxes.every((el) => Number(el.maxLength) === 1);
    if (perCharacter) {
      String(code)
        .split('')
        .slice(0, boxes.length)
        .forEach((ch, i) => {
          setValue(boxes[i], ch);
          boxes[i].dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ch }));
        });
    } else {
      setValue(boxes[0], String(code));
    }
    const verifyButton = buttons().find((el) => /^(verify|confirm|continue|submit|next|done|sign ?in|log ?in)\b/.test(label(el)) && label(el).length <= 40);
    const target = submitButton()?.el ?? verifyButton;
    if (target) setTimeout(() => realClick(target), 600);
    return { filled: perCharacter ? Math.min(boxes.length, String(code).length) : 1, pressed: Boolean(target) };
  }

  /**
   * A Cloudflare check that has not passed yet: its "Just a moment…" page before the site, or a
   * Turnstile box in the form whose token is still empty. It usually passes by itself in a few
   * seconds (or after one click by a person); auto apply waits for it, then goes on by itself.
   *   'page' → the whole page is the check (nothing to fill yet)
   *   'box'  → a box in the form (the form can be filled; Submit waits for it)
   *   null   → none, or it has passed
   */
  function cloudflare() {
    if (/^just a moment/i.test(document.title)) return 'page';
    if (document.querySelector('#challenge-form, #challenge-running, #challenge-stage, #cf-challenge-running')) return 'page';
    const head = norm((document.body?.innerText || '').slice(0, 2000));
    // JobDiva's own "Quick security check — Please confirm you're human to continue." over the job post (2026-12-18).
    if (fields().length < 2 && /verify you are (a )?human|checking (if the site connection is secure|your browser)|performing security verification|needs to review the security of your connection|quick security check|confirm you['’]?re (a )?human/.test(head)) {
      return 'page';
    }
    const tokens = Array.from(document.querySelectorAll('input[name="cf-turnstile-response"]'));
    if (tokens.length && tokens.every((input) => input.value)) return null; // passed ("Success!")
    const widget = Array.from(document.querySelectorAll('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, [data-sitekey][class*="turnstile" i]')).some(visible);
    return widget ? 'box' : null;
  }

  /** A captcha that wants a person: a challenge, or an "I'm not a robot" box (not the small invisible-reCAPTCHA badge). Cloudflare's: cloudflare(). */
  function captcha() {
    for (const frame of document.querySelectorAll('iframe')) {
      const src = String(frame.src || '');
      if (/challenges\.cloudflare\.com/i.test(src)) continue;
      if (!/recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha/i.test(src)) continue;
      if (frame.closest('.grecaptcha-badge')) continue;
      if (!visible(frame)) continue;
      const rect = frame.getBoundingClientRect();
      if (rect.width >= 60 && rect.height >= 60) return true;
    }
    return false;
  }

  /** A company page showing the application in a frame from the job site (iCIMS, an embedded Greenhouse…): its address. */
  const ATS_HOSTS =
    /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|myworkdayjobs\.com|myworkdaysite\.com|icims\.com|jobvite\.com|bamboohr\.com|applytojob\.com|breezy\.hr|recruitee\.com|teamtailor\.com|taleo\.net|successfactors\.(com|eu)|ultipro\.com|paylocity\.com|rippling\.com|dayforcehcm\.com|adp\.com|jazzhr\.com|pinpointhq\.com|personio\.(de|com)|dover\.(io|com)/i;

  function atsFrame() {
    for (const frame of document.querySelectorAll('iframe')) {
      const src = String(frame.src || '');
      if (!/^https?:/i.test(src) || !visible(frame)) continue;
      const rect = frame.getBoundingClientRect();
      if (rect.width < 300 || rect.height < 200) continue;
      let url;
      try {
        url = new URL(src);
      } catch {
        continue;
      }
      if (ATS_HOSTS.test(url.hostname) || /job_app|\/apply\b|\/embed\/job|in_iframe=1/i.test(url.pathname + url.search)) return url.href;
    }
    return null;
  }

  // ------------------------------------------------------------------ the page's buttons
  const BUTTON = 'button, input[type=submit], input[type=button], [role=button], a.button, a.btn, a[class*="button" i], a[class*="btn" i], [data-automation-id*="Button" i]';
  const SUBMIT_WORDS = /^(submit|submit (my |your |the )?application|submit & apply|submit and apply|send( my| your)? application|send|apply|apply now|complete( my| your)? application|finish( application)?|submit and finish|review and submit|submit application now)$/i;
  const NEXT_WORDS = /^(next|next step|next page|continue|save (and|&) continue|save (and|&) next|proceed|continue to (the )?next step|continue application|review|review application|go to review)$/i;
  const NEVER = /linkedin|indeed|google|glassdoor|seek|dice|ziprecruiter|facebook|github|\bback\b|previous|cancel|draft|save for later|sign ?in|log ?in|sign ?up|create account|upload|autofill|browse|add (another|more)|\bremove\b|\bdelete\b|\bedit\b|withdraw|share|refer/i;
  /**
   * A job post's Apply button. Some sites then ask how to apply: the choice without an account is
   * always taken — JobDiva's "Quick Apply (No Account)" (never "Sign Into My Account" or "Create an
   * Account + Apply"; the user, 2026-12-16), "Continue as guest"… — then Workday's "Apply Manually"
   * (never LinkedIn's or Indeed's own).
   */
  const NO_ACCOUNT = (words) =>
    words.length <= 40 &&
    /\bno account\b|without (an |a |creating an )?account|\bas (a )?guest\b|^guest\b/.test(words) &&
    /apply|continue|proceed|guest/.test(words) &&
    !/sign ?in|log ?in|create|register|sign ?up/.test(words);
  const APPLY_FIRST = /^apply manually$/i;
  const APPLY_WORDS =
    /^(apply|apply now|apply manually|apply (for|to) (this |the )?(job|position|role|opening)|apply (for this job )?online|apply on (the )?(company|employer'?s?) (site|website)|apply on company page|apply here|i'?m interested|start (your |my )?application|begin application|continue to (the )?application|go to (the )?application|submit (my |your )?(resume|cv))$/i;
  const SIGN_UP_WORDS = /^(create account|create an account|create my account|create your account|register|sign ?up|join|continue)$/i;
  const SIGN_IN_WORDS = /^(sign ?in|log ?in|login|continue|next)$/i;
  const GUEST_WORDS = /^(continue as (a )?guest|apply as (a )?guest|apply without (an )?account|guest|skip( sign ?in)?|no,? thanks)$/i;
  const isGuest = (words) => GUEST_WORDS.test(words) || NO_ACCOUNT(words);
  const SWITCH_WORDS = /^(sign ?in|log ?in|already have an account\??( sign ?in| log ?in)?|i already have an account)$/i;

  // An icon before or after the words ("✓ Apply Now" on JobDiva, "Next ›") is not part of the name.
  const label = (el) =>
    norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '')
      .replace(/^[^\p{L}\p{N}(]+/u, '')
      .replace(/[^\p{L}\p{N})?!.]+$/u, '')
      .trim();

  function buttons() {
    return Array.from(document.querySelectorAll(BUTTON)).filter(
      (el) => visible(el) && !isOurs(el) && !inChrome(el) && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[aria-hidden="true"]'),
    );
  }

  /** Buttons and links: what a person could press. */
  function clickables() {
    return buttons().concat(Array.from(document.querySelectorAll('a')).filter((el) => visible(el) && !isOurs(el) && !inChrome(el)));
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
      if (/next|continue|submit/i.test(automation) && !/sign|account|login/i.test(automation)) {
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

  /** An open pop-up (JobDiva's "You're almost there! How would you like to apply?"). */
  const inDialog = (el) => {
    const box = el.closest('[role=dialog], [role=alertdialog], dialog[open], [aria-modal="true"], .modal, [class*="modal" i], [class*="dialog" i]');
    return Boolean(box && box !== document.body && box !== document.documentElement);
  };

  /**
   * A job post with no form yet: its Apply button. A choice without an account first ("Quick Apply
   * (No Account)"), then "Apply Manually", then one in an open pop-up, then the page's own.
   */
  function applyButton() {
    const list = clickables().filter((el) => {
      const words = label(el);
      return words && words.length <= 40 && (APPLY_WORDS.test(words) || NO_ACCOUNT(words)) && !/linkedin|indeed|seek|glassdoor|easy apply/i.test(words);
    });
    return list.find((el) => NO_ACCOUNT(label(el))) ?? list.find((el) => APPLY_FIRST.test(label(el))) ?? list.find(inDialog) ?? list[0] ?? null;
  }

  // ------------------------------------------------------------------ job-site accounts
  function emailBox() {
    const candidates = Array.from(document.querySelectorAll('input')).filter((el) => visible(el) && !isOurs(el) && !['password', 'hidden', 'checkbox', 'radio'].includes(el.type));
    return (
      candidates.find((el) => el.type === 'email') ??
      candidates.find((el) => /e-?mail|user ?name|login|user ?id/i.test(`${el.name} ${el.id} ${el.autocomplete} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''} ${el.getAttribute('data-automation-id') || ''}`)) ??
      null
    );
  }

  /** The sign-in or new-account form on the page (a password box), with its button. */
  function accountForm() {
    const boxes = passwordBoxes();
    if (!boxes.length) return null;
    const all = clickables();
    const words = (el) => label(el);
    const guest = all.find((el) => isGuest(words(el))) ?? null;
    const signUpButton = all.find((el) => SIGN_UP_WORDS.test(words(el)) && words(el) !== 'continue') ?? null;
    const signInButton = all.find((el) => SIGN_IN_WORDS.test(words(el)) && !/^(continue|next)$/.test(words(el)) && (el.tagName === 'BUTTON' || el.type === 'submit' || el.getAttribute('role') === 'button')) ?? null;
    // Two password boxes (password + verify) is a new account; one is a sign-in, unless only "Create Account" is offered.
    const kind = boxes.length >= 2 || (signUpButton && !signInButton) ? 'signup' : 'signin';
    const continueButton = all.find((el) => /^(continue|next|submit)$/.test(words(el)) && (el.tagName === 'BUTTON' || el.type === 'submit' || el.getAttribute('role') === 'button')) ?? null;
    const button = kind === 'signup' ? signUpButton ?? continueButton : signInButton ?? continueButton;
    const switchLink = kind === 'signup' ? all.find((el) => el !== button && SWITCH_WORDS.test(words(el))) ?? null : null;
    // Only what the site says went wrong: the form's own "Already have an account? Sign in" is not it.
    const alerts = norm(errors().join(' '));
    return {
      kind,
      boxes,
      guest,
      button,
      switchLink,
      exists: /already (exists|registered|in use|associated|taken)|account (already )?exists|(email|e-mail)( address)? (is )?already (registered|in use|taken|exists|associated)|already an account/.test(alerts),
    };
  }

  /**
   * A sign-in that asks for the email first and the password on the next page (iCIMS…):
   * one email box, a Next / Continue button, and a page about signing in.
   */
  function emailFirst() {
    if (passwordBoxes().length) return null;
    const list = fields();
    const box = emailBox();
    if (!box || !list.includes(box) || list.length > 3) return null;
    const heading = norm(Array.from(document.querySelectorAll('h1, h2, h3, legend, [role=heading]')).filter(visible).map((el) => el.innerText).join(' '));
    const about = /\b(sign ?in|log ?in|create (an |your )?account|candidate (home|profile|account|login)|returning (user|candidate|applicant)|new (user|candidate|applicant))\b/;
    if (!about.test(heading) && !/(log ?in|sign ?in|account|auth|candidate|user)/i.test(location.pathname)) return null;
    const button = clickables().find(
      (el) => /^(next|continue|submit|sign ?in|log ?in|go)$/.test(label(el)) && (el.tagName === 'BUTTON' || el.type === 'submit' || el.getAttribute('role') === 'button'),
    );
    return button ? { box, button } : null;
  }

  /** Types a value the way a person would, so the site's own code (React, Workday) takes it. */
  function setValue(el, value) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }

  function fillAccount(email, password) {
    const form = accountForm();
    if (!form) return { ok: false };
    const box = emailBox();
    if (box && email && box.value !== email) setValue(box, email);
    for (const pw of form.boxes) if (pw.value !== password) setValue(pw, password);
    // A new account's "I agree" / privacy tick box.
    let ticked = 0;
    for (const check of document.querySelectorAll('input[type=checkbox], [role=checkbox]')) {
      if (isOurs(check)) continue;
      const on = check.checked ?? check.getAttribute('aria-checked') === 'true';
      if (on) continue;
      const near = norm(`${check.closest('label')?.innerText || ''} ${check.id ? document.querySelector(`label[for="${CSS.escape(check.id)}"]`)?.innerText || '' : ''} ${check.getAttribute('aria-label') || ''} ${check.getAttribute('data-automation-id') || ''} ${check.parentElement?.innerText || ''}`);
      if (/agree|accept|consent|terms|privacy|acknowledge|createaccountcheckbox/.test(near) && !/marketing|newsletter|news|offers|updates|text messages|sms/.test(near)) {
        realClick(check);
        ticked += 1;
      }
    }
    return { ok: true, email: Boolean(box), passwords: form.boxes.length, ticked };
  }

  // ------------------------------------------------------------------ pressing
  /** Workday puts a transparent "click_filter" over its buttons: that is what takes the click. */
  function clickTarget(el) {
    const filter = el.parentElement?.querySelector?.(':scope > [data-automation-id="click_filter"]');
    return filter && visible(filter) ? filter : el;
  }

  /** A press as a mouse makes it (some sites listen for the mouse going down, not only for the click). */
  function realClick(el) {
    const target = clickTarget(el);
    try {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    } catch {
      // older pages
    }
    const rect = target.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, button: 0 };
    try {
      target.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', isPrimary: true }));
      target.dispatchEvent(new MouseEvent('mousedown', at));
      target.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse', isPrimary: true }));
      target.dispatchEvent(new MouseEvent('mouseup', at));
    } catch {
      // no pointer events here
    }
    target.click();
    return true;
  }

  // ------------------------------------------------------------------ what is wrong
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

  // A page's pattern="…" that Chrome can't compile (it uses the 'v' flag, e.g. Lever's
  // email box with "[…{|}~-]") makes checkValidity() log a console error on every call —
  // not a throw, so try/catch can't hide it. Such boxes get a plain "required + empty" check.
  const badPatterns = new Map();
  function patternBroken(el) {
    const p = el.getAttribute && el.getAttribute('pattern');
    if (!p) return false;
    if (!badPatterns.has(p)) {
      let broken = false;
      try { new RegExp(`^(?:${p})$`, 'v'); } catch { broken = true; }
      badPatterns.set(p, broken);
    }
    return badPatterns.get(p);
  }

  function invalidCount() {
    return Array.from(document.querySelectorAll('input, select, textarea')).filter((el) => {
      if (!visible(el) || isOurs(el)) return false;
      try {
        if (el.getAttribute('aria-invalid') === 'true') return true;
        if (!el.willValidate) return false;
        if (patternBroken(el)) return el.required && !String(el.value || '').trim();
        return !el.checkValidity();
      } catch {
        return false;
      }
    }).length;
  }

  function state() {
    const list = fields();
    const text = pageText(5000);
    const passwords = passwordBoxes();
    const form = list.filter((el) => el.type !== 'password').some((el) => el.type === 'file' || el.tagName === 'TEXTAREA') || list.length - passwords.length >= 4;
    const button = submitButton();
    const account = accountForm();
    const apply = !form ? applyButton() : null;
    return {
      url: location.href,
      title: document.title,
      ready: document.readyState === 'complete',
      fields: list.length,
      form,
      password: passwords.length > 0,
      signIn: /\b(sign ?in|log ?in|sign ?up|create (an |your )?account|register)\b/.test(text),
      sent: sent(),
      closed: closed(),
      verify: verify(),
      code: codeWanted(),
      captcha: captcha(),
      cloudflare: cloudflare(),
      submit: button ? { kind: button.kind, label: button.words } : null,
      apply: apply ? label(apply) : null,
      account: account
        ? {
            kind: account.kind,
            button: account.button ? label(account.button) : null,
            guest: account.guest ? label(account.guest) : null,
            exists: account.exists,
            canSwitch: Boolean(account.switchLink),
            filled: Boolean(emailBox()?.value) && account.boxes.every((box) => box.value),
          }
        : null,
      atsFrame: !form ? atsFrame() : null,
      emailFirst: !form && !account ? Boolean(emailFirst()) : false,
      errors: errors(),
      invalid: invalidCount(),
    };
  }

  window.__betaRProbe = {
    version: VERSION,
    state,
    press: (kind) => {
      const button = submitButton();
      if (!button || (kind && button.kind !== kind)) return false;
      return realClick(button.el);
    },
    pressApply: () => {
      const button = applyButton();
      return button ? realClick(button) : false;
    },
    fillAccount,
    fillCode,
    pressAccount: (guest = false) => {
      const form = accountForm();
      const button = (guest && form?.guest) || form?.button;
      return button ? realClick(button) : false;
    },
    switchToSignIn: () => {
      const form = accountForm();
      return form?.switchLink ? realClick(form.switchLink) : false;
    },
    /** An email-first sign-in: the email typed, then Next. */
    fillEmailNext: (email) => {
      const step = emailFirst();
      if (!step || !email) return false;
      if (step.box.value !== email) setValue(step.box, email);
      setTimeout(() => realClick(step.button), 400);
      return true;
    },
  };
})();
