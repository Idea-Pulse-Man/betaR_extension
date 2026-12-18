/**
 * Application Autofill: writes an answer into one question's controls so the site keeps it, then
 * reads the control back. Works with the questions application-autofill-scan.js finds (their
 * controls carry data-betar-q).
 *
 * Sites built with React ignore a value set the plain way, so text goes through the browser's own
 * value setter followed by the events a person's typing makes; choices are clicked the way a person
 * clicks them. Every fill reports filled, skipped (nothing to do) or needs (with the reason), from
 * what the control shows afterwards, never from what was attempted.
 *
 * Uses no extension APIs, so tests run it on saved application pages.
 */
(function () {
  if (window.JobStrikeFormFill) return;

  const scanApi = () => window.JobStrikeFormScan || {};
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const norm = (value) =>
    String(value ?? "")
      .replace(/[​-‍﻿]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const rawText = (node) => String(node?.textContent || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
  const YES = /^(yes|y|true)\b/;
  const NO = /^(no|n|false)\b/;
  const DECLINE = /decline|prefer not|don.?t wish|do not wish|not to (say|answer|disclose)|choose not/;

  /** How well a choice's words fit the answer: 0 (not at all) to 6 (the same). */
  function score(label, wanted) {
    const a = norm(label);
    const b = norm(wanted);
    if (!a || !b) return 0;
    if (a === b) return 6;
    if ((YES.test(b) && YES.test(a)) || (NO.test(b) && NO.test(a))) return 5;
    if (DECLINE.test(b) && DECLINE.test(a)) return 5;
    if (a.startsWith(`${b} `) || a.startsWith(`${b},`) || a.startsWith(`${b} (`) || a.startsWith(`${b} -`)) return 4;
    if (b.startsWith(`${a} `) || b.startsWith(`${a},`)) return 3;
    if (b.length > 2 && a.includes(b)) return 3;
    if (a.length > 3 && b.includes(a)) return 2;
    return 0;
  }

  /**
   * The best fitting choice, or -1. A plain Yes/No answer never matches a long sentence by accident.
   * Two that fit as well: the shorter one ("United States of America" before "United States Minor
   * Outlying Islands" for "United States").
   */
  function bestMatch(labels, wanted) {
    let best = -1;
    let bestScore = 1;
    labels.forEach((label, index) => {
      const value = score(label, wanted);
      if (value > bestScore || (value === bestScore && best >= 0 && norm(label).length < norm(labels[best]).length)) {
        best = index;
        bestScore = value;
      }
    });
    return best;
  }

  /** The answer, or else one of its other wordings ("I am not a protected veteran" for "Not a protected veteran"). */
  function matchIndex(labels, wanted, alternatives = []) {
    for (const candidate of [wanted, ...(alternatives || [])]) {
      const index = bestMatch(labels, candidate);
      if (index >= 0) return index;
    }
    return -1;
  }

  function nodesFor(question, docs) {
    const nodes = [];
    for (const doc of docs) doc.querySelectorAll(`[data-betar-q="${CSS.escape(question.id)}"]`).forEach((node) => nodes.push(node));
    return nodes;
  }

  /** The browser's own setter: React's tracker then sees the change when the input event comes. */
  function setValue(el, value) {
    const view = el.ownerDocument.defaultView || window;
    const proto = el.tagName === "TEXTAREA" ? view.HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? view.HTMLSelectElement.prototype : view.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
  }

  function typed(el, value) {
    const view = el.ownerDocument.defaultView || window;
    el.dispatchEvent(new view.InputEvent("input", { bubbles: true, cancelable: true, data: value, inputType: "insertText" }));
  }

  function changed(el) {
    const view = el.ownerDocument.defaultView || window;
    el.dispatchEvent(new view.Event("change", { bubbles: true }));
  }

  function leave(el) {
    const view = el.ownerDocument.defaultView || window;
    el.dispatchEvent(new view.FocusEvent("focusout", { bubbles: true }));
    el.dispatchEvent(new view.FocusEvent("blur"));
  }

  /** A person's click, with the pointer and mouse events menus and buttons listen to. */
  function press(el) {
    const view = el.ownerDocument.defaultView || window;
    const init = { bubbles: true, cancelable: true, view, button: 0 };
    el.dispatchEvent(new view.PointerEvent("pointerdown", init));
    el.dispatchEvent(new view.MouseEvent("mousedown", init));
    el.dispatchEvent(new view.PointerEvent("pointerup", init));
    el.dispatchEvent(new view.MouseEvent("mouseup", init));
    el.dispatchEvent(new view.MouseEvent("click", init));
  }

  /**
   * Greenhouse react-select opens on mousedown of the control, then a following click toggles it
   * shut again — so a full press() leaves the menu closed. A bare mousedown opens and stays open.
   */
  function mouseDown(el) {
    const view = el.ownerDocument.defaultView || window;
    el.dispatchEvent(new view.MouseEvent("mousedown", { bubbles: true, cancelable: true, view, button: 0 }));
  }

  function key(el, name, extras = {}) {
    const view = el.ownerDocument.defaultView || window;
    el.dispatchEvent(new view.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name, ...extras }));
  }

  async function until(check, timeout = 2500, step = 80) {
    const end = Date.now() + timeout;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > end) return null;
      await wait(step);
    }
  }

  const result = (status, reason = "") => ({ status, reason });
  /**
   * "No choice matches": with the list's own choices, so betaR can answer again from them (the user,
   * 2026-12-02: "if it has select option, get the value, and answer about there").
   */
  const noMatch = (wanted, list) => ({
    ...result("needs", `no choice matches "${wanted}"`),
    choices: [...new Set((list || []).map((item) => String(typeof item === "string" ? item : rawText(item)).trim()).filter(Boolean))].slice(0, 120),
  });
  const empty = (value) => value == null || (Array.isArray(value) ? value.every((item) => !String(item).trim()) : !String(value).trim());
  const first = (value) => (Array.isArray(value) ? String(value[0] ?? "") : String(value ?? ""));

  /** "07/20/2026", "2026-07-20", "July 20, 2026" → what a date box takes (YYYY-MM-DD). */
  function isoDate(value) {
    const text = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const us = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
    // A month and year (resume dates): the 1st of that month.
    const ym = text.match(/^(\d{4})-(\d{1,2})$/);
    if (ym) return `${ym[1]}-${ym[2].padStart(2, "0")}-01`;
    const my = text.match(/^(\d{1,2})\/(\d{4})$/);
    if (my) return `${my[2]}-${my[1].padStart(2, "0")}-01`;
    if (/^\d{4}$/.test(text)) return `${text}-01-01`;
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return "";
    // Local date parts: toISOString() would move "Jan 2020" to Dec 31 east of UTC.
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  }

  /** Last 10 digits of a US number, or the digits as typed when it isn't a US number. */
  function phoneDigits(value) {
    const digits = String(value ?? "").replace(/\D/g, "");
    return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  }

  /** The field kept this phone even if it changed the punctuation (`(941) 275-6172` → `941-275-6172`). */
  function samePhone(got, want) {
    const a = phoneDigits(got);
    const b = phoneDigits(want);
    return Boolean(a) && a === b && a.length >= 10;
  }

  /** Rippling's national box (country code is a separate control) keeps `XXX-XXX-XXXX`. */
  function ripplingPhone(el, value) {
    if (!el?.matches?.("[data-testid='input-phone_number'], [data-input='phone_number']")) return value;
    const national = phoneDigits(value);
    if (national.length !== 10) return value;
    return `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`;
  }

  /**
   * A country-code picker beside this phone box ("🇺🇸 ˅ +1" in JobDiva's Quick Apply, the user 2026-12-10: "+1 +1
   * (213) 555-0100"): a "+1" shown next to the box, a dial-code list, or a flag button. The box then wants
   * the number without the country code.
   */
  function codePickerBeside(el) {
    const shown = (node) => {
      const box = node.getBoundingClientRect?.();
      return !box || box.width > 0 || box.height > 0;
    };
    let node = el?.parentElement;
    for (let depth = 0; depth < 4 && node; depth += 1, node = node.parentElement) {
      // Never past the box around the whole form: one question's own surroundings only.
      if (node.querySelectorAll("input:not([type=hidden]), textarea").length > 3) break;
      for (const other of node.querySelectorAll("select, button, [role=combobox], [role=button], span, div")) {
        if (other === el || other.contains(el) || !shown(other)) continue;
        if (other.tagName === "SELECT") {
          if (/\+\s?\d{1,4}\b/.test(other.options[other.selectedIndex]?.text || "")) return true;
          continue;
        }
        if (/^\+\s?\d{1,4}$/.test(String(other.innerText ?? other.textContent ?? "").trim())) return true;
        const named = `${other.getAttribute("aria-label") || ""} ${typeof other.className === "string" ? other.className : ""}`;
        if (/country[\s_-]?code|dial[\s_-]?code|calling[\s_-]?code|\bflag\b|iti__|phone[\s_-]?country/i.test(named)) return true;
      }
    }
    return false;
  }

  /** Prefer profile helper: separate country → `(XXX) XXX-XXXX`; else `+1 (XXX) XXX-XXXX`. */
  function atsPhone(value, questions, el) {
    const api = typeof window !== "undefined" ? window.JobStrikeProfileAnswers : null;
    const digits = String(value ?? "").replace(/\D/g, "");
    const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    const local = national.length === 10 ? `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}` : "";
    // The box has its own country code beside it: the number only, never "+1" a second time.
    if (local && el && codePickerBeside(el)) return local;
    if (api?.formatPhone) return api.formatPhone(value, questions) || String(value ?? "");
    if (!local) return String(value ?? "");
    const separate = Boolean(api?.hasSeparatePhoneCountryCode?.(questions));
    return separate ? local : `+1 ${local}`;
  }

  /**
   * A row of one-character boxes for one answer (a ZIP code or a code in 5 boxes: Dropbox, the user 2026-12-02):
   * 2–10 text boxes side by side in one container, each taking one character (maxlength 1) or narrow, as
   * many as the answer has characters. [] when the box is not one of them.
   */
  function charBoxes(el, text) {
    const sel = "input:not([type]), input[type=text], input[type=tel], input[type=number], input[type=password]";
    for (let node = el.parentElement, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
      const boxes = [...node.querySelectorAll(sel)].filter((box) => !box.disabled && box.type !== "hidden");
      if (boxes.length < 2) continue;
      if (boxes.length > 10) return [];
      // Narrow boxes count only without labels of their own (never "Years" and "Months" side by side).
      const ownLabel = (box) => Boolean((box.id && box.ownerDocument.querySelector(`label[for="${CSS.escape(box.id)}"]`)) || box.closest("label"));
      const tiny = boxes.every((box) => box.maxLength === 1) || boxes.every((box) => (box.getBoundingClientRect?.().width || 999) < 90 && !ownLabel(box));
      return tiny && boxes.length === text.length && boxes.includes(el) ? boxes : [];
    }
    return [];
  }

  async function fillText(el, value, options) {
    const current = String(el.value || "").trim();
    let text = Array.isArray(value) ? value.join(", ") : String(value);
    const row = text.length >= 2 && text.length <= 10 ? charBoxes(el, text) : [];
    if (row.length) {
      // One character a box, in order; the row is filled once, from whichever of its boxes is filled first.
      if (row.every((box, i) => String(box.value) === text[i])) return result("skipped", "already this answer");
      if (row.some((box) => String(box.value).trim()) && !options.replace) return result("skipped", "already filled");
      for (let i = 0; i < row.length; i += 1) {
        const box = row[i];
        box.focus?.();
        setValue(box, text[i]);
        typed(box, text[i]);
        changed(box);
        await wait(20);
      }
      leave(row[row.length - 1]);
      await wait(30);
      return row.every((box, i) => String(box.value) === text[i]) ? result("filled") : result("needs", "the site didn't keep the text");
    }
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "date") {
      text = isoDate(text);
      if (!text) return result("needs", `"${first(value)}" isn't a date`);
    }
    const phone = options.answerStyle === "phone" || options.phone;
    if (type === "number") {
      // A phone in a number box (JFrog, 2026-12-02): its digits only, without the +1 ("2133492206").
      let digits = phone ? text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") : text.replace(/[^\d.-]/g, "");
      if (!digits) return result("needs", `"${text}" isn't a number`);
      text = digits;
    } else if (phone) text = ripplingPhone(el, atsPhone(text, options.questions, el) || text);
    const max = el.maxLength > 0 && el.maxLength < 100000 ? el.maxLength : null;
    if (max) text = text.slice(0, max);
    if (current && !options.replace) return result("skipped", current === text ? "already this answer" : "already filled");
    el.focus?.();
    setValue(el, "");
    typed(el, "");
    setValue(el, text);
    typed(el, text);
    changed(el);
    leave(el);
    await wait(30);
    if (String(el.value) === text) return result("filled");
    if ((options.answerStyle === "phone" || options.phone) && samePhone(el.value, text)) return result("filled");
    return result("needs", "the site didn't keep the text");
  }

  const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  /**
   * A rich-text editor (altv's putRich): everything in it selected, then the text put in as the
   * editor's own typing does (insertHTML, line by line; plain-text editors insertText), so the
   * editor keeps it. A box already holding text is kept unless `replace`.
   */
  async function fillRich(key, value, options = {}) {
    let doc = key.ownerDocument;
    let body = key;
    if (key.tagName === "IFRAME") {
      try {
        doc = key.contentDocument;
        body = doc?.body || null;
      } catch {
        body = null;
      }
    }
    if (!body || !doc) return result("needs", "the text editor could not be reached");
    const text = Array.isArray(value) ? value.join(", ") : String(value);
    const flat = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const current = flat(body.innerText);
    if (current && !options.replace) return result("skipped", current === flat(text) ? "already this answer" : "already filled");
    const view = doc.defaultView || window;
    body.focus?.();
    const selection = doc.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(body);
    selection?.removeAllRanges();
    selection?.addRange(range);
    let ok = false;
    try {
      ok = key.getAttribute?.("contenteditable") === "plaintext-only" ? doc.execCommand("insertText", false, text) : doc.execCommand("insertHTML", false, text.split("\n").map(escapeHtml).join("<br>"));
    } catch {
      ok = false;
    }
    if (!ok || !flat(body.innerText)) body.innerHTML = text.split("\n").map(escapeHtml).join("<br>");
    body.dispatchEvent(new view.InputEvent("input", { bubbles: true, inputType: "insertText" }));
    body.dispatchEvent(new view.Event("change", { bubbles: true }));
    body.blur?.();
    await wait(60);
    const now = flat(body.innerText);
    return now && now.includes(flat(text).slice(0, 40)) ? result("filled") : result("needs", "the text editor didn't keep the text");
  }

  /**
   * A sign-up password: always replaced (Chrome's saved-password text may show in the box without
   * the page knowing), typed key by key like a person, then checked again once the page settles
   * (Workday clears a box it didn't see typed into). One retry.
   */
  async function fillPassword(el, value) {
    const text = first(value);
    if (!text) return result("needs", "no password in your profile");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      el.focus?.();
      await typeChars(el, text);
      changed(el);
      leave(el);
      await wait(600);
      if (String(el.value) === text) return result("filled");
    }
    return result("needs", "the site didn't keep the password: type it yourself");
  }

  async function fillSelect(select, value, options) {
    const choices = [...select.options].filter((option) => !/^(select|choose|please select|--|-+\s*no answer|no answer$)/i.test(rawText(option)));
    const index = matchIndex(choices.map((option) => rawText(option)), first(value), options.alternatives);
    const option = index >= 0 ? choices[index] : null;
    const current = select.selectedOptions?.[0];
    // The list's own first choice, never picked (Skillsoft): not an answer, so it is replaced.
    const firstUnpicked = Boolean(scanApi().untouchedFirst?.(select));
    if (option && current === option) {
      // Already showing the answer only because it comes first: picked now, so the page has it too.
      if (firstUnpicked) {
        typed(select, option.value);
        changed(select);
        leave(select);
      }
      return result("skipped", "already this answer");
    }
    // A real choice already showing is kept (as the scan reports it), except Breezy's untouched pay period.
    const untouchedDefault = (select.matches("select[ng-model$='salary.period']") && select.classList.contains("ng-pristine")) || firstUnpicked;
    if (current && !options.replace && choices.includes(current) && !untouchedDefault) return result("skipped", "already filled");
    if (!option) return noMatch(first(value), choices);
    setValue(select, option.value);
    option.selected = true;
    typed(select, option.value);
    changed(select);
    leave(select);
    await wait(30);
    return select.selectedOptions?.[0] === option ? result("filled") : result("needs", "the site didn't keep the choice");
  }

  const isChecked = (el) =>
    el.checked === true ||
    el.getAttribute("aria-checked") === "true" ||
    el.getAttribute("aria-pressed") === "true" ||
    Boolean(el.querySelector?.("input:checked"));

  /** What to click for an option: the styled box, or a hidden native input's label. */
  function clickTarget(el) {
    if (el.tagName !== "INPUT") return el;
    const visible = scanApi().isVisible?.(el);
    if (visible) return el;
    const doc = el.ownerDocument;
    const id = el.getAttribute("id");
    return (id && doc.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest("label") || el;
  }

  /** Workable (and similar): if the chip itself didn't take the click, press its inner label. */
  function pressChoice(el) {
    press(clickTarget(el));
    if (isChecked(el)) return;
    if (el.getAttribute("data-ui") === "option" || el.closest("[data-ui='option']")) {
      const label = el.querySelector("label") || el.querySelector("span");
      if (label) press(label);
    }
  }

  async function fillChoices(question, nodes, value, settings = {}) {
    const options = nodes.filter((node) => {
      const type = (node.getAttribute("type") || "").toLowerCase();
      const role = (node.getAttribute("role") || "").toLowerCase();
      if (!(type === "radio" || type === "checkbox" || role === "radio" || role === "checkbox")) return false;
      return !nodes.some((other) => other !== node && other.contains(node));
    });
    if (!options.length) return result("needs", "no choices found on the page");
    const labels = options.map((node) => scanApi().optionLabel?.(node) || rawText(node));
    const single = question.element === "radio group" || question.answerStyle === "Yes or No";
    const wanted = (Array.isArray(value) ? value : [value]).map(String).filter((item) => item.trim());
    const picks = new Set();
    // Agree / accept / confirm: a lone checkbox is ticked for Yes (label is the statement, not "Yes").
    const yesLike = wanted.some((answer) => YES.test(norm(answer)) || /\b(agree|accept|confirm|acknowledge)\b/i.test(answer));
    if (
      (settings.agreement || question.kind === "agreement" || yesLike) &&
      options.length === 1 &&
      (options[0].getAttribute("type") === "checkbox" || options[0].getAttribute("role") === "checkbox")
    ) {
      picks.add(0);
    } else {
      for (const answer of single ? wanted.slice(0, 1) : wanted) {
        const index = matchIndex(labels, answer, wanted.length === 1 ? settings.alternatives : []);
        if (index < 0) return noMatch(answer, labels);
        picks.add(index);
      }
    }
    let clicked = false;
    for (let index = 0; index < options.length; index += 1) {
      const should = picks.has(index);
      if (isChecked(options[index]) === should) continue;
      // A radio is unset by choosing another; only checkboxes are clicked off.
      if (!should && single && !(options[index].getAttribute("type") === "checkbox" || options[index].getAttribute("role") === "checkbox")) continue;
      pressChoice(options[index]);
      clicked = true;
      await wait(40);
    }
    if (!clicked) return result("skipped", "already this answer");
    await wait(60);
    // The chosen options are on; for checkboxes the others are off too.
    const right = options.every((node, index) => (picks.has(index) ? isChecked(node) : single || !isChecked(node)));
    return right ? result("filled") : result("needs", "the site didn't take the choice");
  }

  async function fillButtons(nodes, value, settings = {}) {
    const buttons = nodes.filter((node) => node.tagName === "BUTTON");
    const index = matchIndex(buttons.map((button) => rawText(button)), first(value), settings.alternatives);
    if (index < 0) return result("needs", `no button matches "${first(value)}"`);
    const button = buttons[index];
    const partner = nodes.find((node) => node.tagName === "INPUT" && node.type === "checkbox");
    const pressed = () => button.getAttribute("aria-pressed") === "true" || /\b(active|selected|pressed|checked)\b/i.test(button.className);
    if (pressed()) return result("skipped", "already this answer");
    press(button);
    const ok = await until(() => pressed() || (partner && partner.checked === YES.test(norm(rawText(button)))), 800, 50);
    return ok ? result("filled") : result("needs", "the site didn't take the click");
  }

  /** Whether an upload field takes this file (its accept list: ".pdf", "application/pdf", "image/*"). */
  function accepts(input, name, type) {
    const list = String(input.getAttribute("accept") || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (!list.length) return true;
    const ext = (name.match(/\.[a-z0-9]+$/i)?.[0] || "").toLowerCase();
    const mime = String(type || "").toLowerCase().split(";")[0];
    return list.some((item) => item === ext || item === mime || (item.endsWith("/*") && mime.startsWith(item.slice(0, -1))));
  }

  // As altv does (altv/apply-fill.js): a site's upload set-up can come late (Ashby: "… failed to upload",
  // then "Missing entry for required field: Resume"). The file is attached once the page has settled,
  // and given again while the site shows an upload error under it: every 4 s, 8 tries at most.
  const SETTLE_MS = 3000;
  const UPLOAD_TRIES = 8;
  const RETRY_UPLOAD_MS = 4000;
  const UPLOAD_ERROR =
    /cannot read propert|is not a function|is undefined|upload(ing)? failed|failed to (upload|attach)|(could not|couldn't|unable to) (be )?(upload|attach)|error (uploading|attaching)/i;
  const watched = new WeakSet();

  const pageSettled = (view) => view.performance.now() > SETTLE_MS && (view.document.readyState === "complete" || view.performance.now() > 8000);

  function putFile(input, file, name) {
    const view = input.ownerDocument.defaultView || window;
    const raw = view.atob(file.base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    const transfer = new view.DataTransfer();
    transfer.items.add(new view.File([bytes], name, { type: file.contentType || "application/pdf" }));
    input.files = transfer.files;
    input.dispatchEvent(new view.Event("input", { bubbles: true }));
    changed(input);
  }

  /** The field around a file box: the largest ancestor (up to 6 up) holding only this one file box. */
  function fileField(input) {
    let field = input.parentElement;
    for (let depth = 0; depth < 6 && field?.parentElement && field.parentElement !== input.ownerDocument.body; depth += 1) {
      if (field.parentElement.querySelectorAll("input[type=file]").length > 1) break;
      // Just this question's block: not the whole form around it (other questions' fields).
      if (field.parentElement.querySelectorAll("input:not([type=file]), textarea, select").length > 0) break;
      field = field.parentElement;
    }
    return field || input;
  }

  /**
   * A second try of the same file: React (Ashby) ignores a "change" whose value looks the same as before
   * ("C:\fakepath\<the same name>"), so the box is emptied first (a change it sees), then given the file.
   */
  async function putFileAgain(input, file, name) {
    const view = input.ownerDocument.defaultView || window;
    input.files = new view.DataTransfer().files;
    changed(input);
    await wait(400);
    putFile(input, file, name);
  }

  /** How many "<file> failed to upload" messages the page shows now (Ashby's corner toasts), counted once each. */
  function failedToasts(doc, name) {
    const stem = String(name || "").toLowerCase().slice(0, 24);
    if (!stem) return 0;
    const SELECTOR = '[role="alert"], [class*="toast" i], [class*="notification" i]';
    const says = (el) => {
      const words = String(el.innerText || "").toLowerCase();
      return words.includes(stem) && UPLOAD_ERROR.test(words);
    };
    // A message inside another matching one (a toast's wrapper and the toast) counts once: the inner one.
    return Array.from(doc.querySelectorAll(SELECTOR)).filter((el) => says(el) && !Array.from(el.querySelectorAll(SELECTOR)).some(says)).length;
  }

  /** The upload error in this file box's own field (not a neighbouring file box's). */
  function fieldError(input) {
    let node = input.parentElement;
    for (let depth = 0; depth < 5 && node && node !== input.ownerDocument.body; depth += 1) {
      if (node.querySelectorAll("input[type=file]").length > 1) break;
      if (UPLOAD_ERROR.test(node.innerText || "")) return true;
      node = node.parentElement;
    }
    return false;
  }

  /**
   * Watches the field: when the site says this upload failed — a new "<file> failed to upload" message, an
   * error in the field, or a new empty file box in its place — the file is given again (8 tries at most,
   * 4 s apart). A message from an earlier try that stays on screen does not count again.
   */
  function retryWhileFailing(input, file, name, seenBefore) {
    let field = fileField(input);
    if (watched.has(field)) return;
    watched.add(field);
    const doc = input.ownerDocument;
    // The field's label (its first line, "Resume"): Ashby rebuilds the field after a failed upload.
    const label = String(field.innerText || "").split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 40) || "";
    const refind = () =>
      Array.from(doc.querySelectorAll("input[type=file]")).find((box) => {
        const around = fileField(box);
        return label && String(around.innerText || "").trim().startsWith(label) && !/autofill from/i.test(around.innerText || "");
      }) || null;
    let seen = seenBefore;
    let tries = 1;
    let busy = false;
    let missing = 0;
    const timer = setInterval(() => tick().catch(() => undefined), RETRY_UPLOAD_MS);
    const tick = async () => {
      if (busy) return;
      let box = (field.isConnected ? field.querySelector("input[type=file]") : null) || (input.isConnected ? input : null);
      if (!box) {
        box = refind();
        if (box) field = fileField(box);
      }
      // The site may take a moment to put its new upload box in: a few checks are waited out.
      if (!box && (missing += 1) <= 4) return;
      if (!box || tries >= UPLOAD_TRIES) {
        clearInterval(timer);
        watched.delete(field);
        return;
      }
      // Only an error in the field itself, as altv (a corner toast can be about an upload this page
      // replaced, and giving the file again would interrupt the one still going).
      void seen;
      if (!fieldError(box)) return;
      busy = true;
      try {
        await putFileAgain(box, file, name);
      } finally {
        busy = false;
      }
      input = box;
      tries += 1;
    };
  }

  /**
   * File boxes given a file on this page, and their fields ("Resume|<file>"): never given it again
   * (as altv's `attached`). Ashby's upload box empties itself once it has the file; attaching again
   * then interrupted the upload still going ("… failed to upload", Taptap Send, Optro).
   */
  const attachedBoxes = new WeakSet();
  const attachedFields = new Set();

  /** Attaches a file as if chosen in the file picker; then checks the field kept it. */
  async function fillFile(input, file, options) {
    const name = file.fileName || "resume.pdf";
    if (!accepts(input, name, file.contentType)) return result("needs", `the site takes only ${input.getAttribute("accept")}`);
    const current = input.files?.[0]?.name;
    if (current && !options.replace) return result("skipped", current === name ? "already this answer" : "already attached");
    const field = fileField(input);
    const fieldKey = `${String(field.innerText || "").split("\n").map((line) => line.trim()).find(Boolean) || ""}|${name}`;
    const shown = String(field.innerText || "").includes(name);
    if (!options.replace && (attachedBoxes.has(input) || attachedFields.has(fieldKey) || shown)) return result("skipped", "already this answer");
    const view = input.ownerDocument.defaultView || window;
    for (let i = 0; i < 40 && !pageSettled(view); i += 1) await wait(250);
    const before = failedToasts(input.ownerDocument, name);
    putFile(input, file, name);
    attachedBoxes.add(input);
    attachedFields.add(fieldKey);
    retryWhileFailing(input, file, name, before);
    await wait(60);
    return input.files?.[0]?.name === name ? result("filled") : result("needs", "the site didn't keep the file");
  }

  /**
   * A menu that belongs to ANOTHER list: inside another react-select / antd / Ashby field, or named by
   * another box's aria-controls / aria-owns. Never read as this list's choices (Verkada, the user
   * 2026-12-03: the visa sponsorship list "had" Male / Female / veteran choices from the Gender and
   * Veteran menus still open, so "No" matched nothing and it went to Needs you).
   */
  const FIELD_SHELL = ".select-shell, .select__container, .ant-select, [data-testid='select-controller'], .ashby-application-form-field-entry";
  function foreignList(list, el) {
    if (!list || !el) return false;
    const shell = list.closest(FIELD_SHELL);
    if (shell && !shell.contains(el)) return true;
    const id = list.id;
    if (!id) return false;
    const doc = el.ownerDocument;
    return [...doc.querySelectorAll("[aria-controls], [aria-owns]")].some(
      (box) => box !== el && !box.contains(el) && !el.contains(box) && [box.getAttribute("aria-controls"), box.getAttribute("aria-owns")].includes(id),
    );
  }

  /** Collect visible option nodes from list roots (never the phone country list). */
  function optionsFromLists(lists, el) {
    const seen = new Set();
    const out = [];
    for (const list of lists) {
      if (!list || list.closest(".iti, .iti__dropdown-content")) continue;
      const options = list.querySelectorAll(
        "[role='option'], [class*='option' i], [class*='suggestion' i], li[data-value], button[data-value]",
      );
      for (const option of options) {
        if (seen.has(option) || option.closest(".iti, .iti__dropdown-content")) continue;
        // Workday: chosen pills and the gear menu (Change Email…) are never choices.
        if (option.closest('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"], [data-automation-id="utilityMenuOption"]')) continue;
        if (option === el || option.contains(el)) continue;
        if (scanApi().isVisible && !scanApi().isVisible(option)) continue;
        const label = rawText(option);
        if (!label || label.length > 200) continue;
        seen.add(option);
        out.push(option);
      }
    }
    return out;
  }

  /** Workday's search picker (multiSelectContainer) around a search box, or null. */
  function workdayPicker(el) {
    return el?.tagName === "INPUT" ? el.closest('[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]') : null;
  }

  /** The prompt a Workday picker opened: tied to it by data-associated-widget (its id). */
  function workdayPrompt(el) {
    const picker = workdayPicker(el);
    if (!picker?.id) return null;
    return [...el.ownerDocument.querySelectorAll('[data-automation-id="responsiveMonikerPrompt"]')].find((prompt) => prompt.getAttribute("data-associated-widget") === picker.id) || null;
  }

  /** A Workday prompt row that opens a sub-list (a category, with "›") rather than being a choice. */
  const workdayCategory = (row) =>
    row.querySelector('[data-uxi-multiselectlistitem-hassidecharm="true"]') !== null || row.getAttribute("data-uxi-multiselectlistitem-hassidecharm") === "true";

  // ---------------------------------------------------------------- Ant Design (antd) Select: Dayforce
  // The box opens on mousedown (a click alone does nothing). Its choices sit in a pop-up
  // (.ant-select-dropdown) that draws only the ~10 rows in view (rc-virtual-list) and draws
  // the rest as it scrolls. Its role=listbox (#<id>_list) is a hidden copy holding the values
  // (0, 1, 2…), never the names, so it is never read.

  const antSelect = (el) => el?.closest?.(".ant-select") || null;

  /** The open pop-up of this antd select, or null. */
  function antDropdown(el) {
    const doc = el.ownerDocument;
    const id = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
    const own = id ? doc.getElementById(id)?.closest(".ant-select-dropdown") : null;
    const list = own || [...doc.querySelectorAll(".ant-select-dropdown")].find((node) => scanApi().isVisible?.(node) !== false) || null;
    if (!list || list.classList.contains("ant-select-dropdown-hidden")) return null;
    return scanApi().isVisible?.(list) === false ? null : list;
  }

  const antLabel = (option) => String(option.getAttribute("title") || rawText(option)).replace(/\s+/g, " ").trim();

  /** The rows drawn now (choices that can be picked). */
  function antRows(el) {
    const list = antDropdown(el);
    return list ? [...list.querySelectorAll(".ant-select-item-option:not(.ant-select-item-option-disabled)")] : [];
  }

  const antOpen = (el) => el.getAttribute("aria-expanded") === "true" && Boolean(antDropdown(el));

  async function openAnt(el) {
    if (antOpen(el)) return true;
    el.focus?.();
    const selector = antSelect(el)?.querySelector(".ant-select-selector") || el;
    mouseDown(selector);
    if (await until(() => antOpen(el), 800, 40)) return true;
    key(el, "ArrowDown");
    return Boolean(await until(() => antOpen(el), 600, 40));
  }

  function closeAnt(el) {
    if (!antOpen(el)) return;
    key(el, "Escape");
    if (antOpen(el)) mouseDown(antSelect(el)?.querySelector(".ant-select-selector") || el);
  }

  /** Scrolls the pop-up's list to `top` and waits for its rows to be drawn there. */
  async function antScroll(holder, top) {
    const view = holder.ownerDocument.defaultView || window;
    holder.scrollTop = top;
    holder.dispatchEvent(new view.Event("scroll"));
    await wait(60);
  }

  /** Every choice of an open antd select, in order: the list is scrolled through to the end. */
  async function antAllLabels(el) {
    const labels = [];
    const seen = new Set();
    const take = () => {
      for (const row of antRows(el)) {
        const label = antLabel(row);
        if (label && !seen.has(label)) {
          seen.add(label);
          labels.push(label);
        }
      }
    };
    take();
    const holder = antDropdown(el)?.querySelector(".rc-virtual-list-holder");
    if (!holder || holder.scrollHeight <= holder.clientHeight + 1) return labels;
    await antScroll(holder, 0);
    for (let steps = 0; steps < 400; steps += 1) {
      take();
      if (holder.scrollTop + holder.clientHeight >= holder.scrollHeight - 1) break;
      await antScroll(holder, holder.scrollTop + Math.max(40, Math.floor(holder.clientHeight * 0.7)));
    }
    take();
    await antScroll(holder, 0);
    return labels;
  }

  /** The drawn row with this label, scrolling the list until it shows (null when it never does). */
  async function antRowFor(el, label, at, count) {
    const find = () => antRows(el).find((row) => antLabel(row) === label) || null;
    let row = find();
    if (row) return row;
    const holder = antDropdown(el)?.querySelector(".rc-virtual-list-holder");
    if (!holder) return null;
    if (count > 0) {
      await antScroll(holder, Math.max(0, (at / count) * holder.scrollHeight - holder.clientHeight / 2));
      row = find();
      if (row) return row;
    }
    await antScroll(holder, 0);
    for (let steps = 0; steps < 400; steps += 1) {
      row = find();
      if (row) return row;
      if (holder.scrollTop + holder.clientHeight >= holder.scrollHeight - 1) return null;
      await antScroll(holder, holder.scrollTop + Math.max(40, Math.floor(holder.clientHeight * 0.7)));
    }
    return null;
  }

  /** What an antd select shows as chosen ("" when nothing is). */
  function antValue(el) {
    const box = antSelect(el);
    if (!box) return "";
    const items = [...box.querySelectorAll(".ant-select-selection-item")].map(
      (item) => String(item.getAttribute("title") || item.querySelector(".ant-select-selection-item-content")?.textContent || item.textContent || "").trim(),
    );
    return items.filter(Boolean).join(", ");
  }

  /** The choices of an antd select, read by opening it (the dialog lists them; ChatGPT picks from them). */
  async function antChoices(el) {
    if (!(await openAnt(el))) return [];
    await until(() => antRows(el).length > 0, 1500, 60);
    const labels = await antAllLabels(el);
    closeAnt(el);
    return labels;
  }

  async function fillAnt(question, el, value, options) {
    const wantedList = (Array.isArray(value) ? value : [value]).map(String).map((item) => item.trim()).filter(Boolean);
    const multiple = Boolean(antSelect(el)?.classList.contains("ant-select-multiple"));
    const alternatives = wantedList.length === 1 ? options.alternatives || [] : [];
    const current = antValue(el);
    const fits = (shown, wanted) => Boolean(shown) && [wanted, ...alternatives].some((candidate) => score(shown, candidate) >= 3);
    const shownList = () => antValue(el).split(/,\s*/).filter(Boolean);
    const missing = wantedList.filter((wanted) => !shownList().some((shown) => fits(shown, wanted)));
    if (!missing.length) return result("skipped", "already this answer");
    if (current && !options.replace && (!multiple || shownList().length)) return result("skipped", "already filled");
    for (const wanted of multiple ? missing : missing.slice(0, 1)) {
      if (!(await openAnt(el))) {
        closeAnt(el);
        return result("needs", "the list didn't open");
      }
      await until(() => antRows(el).length > 0, 2500, 60);
      const labels = await antAllLabels(el);
      if (!labels.length) {
        closeAnt(el);
        return result("needs", "the list didn't open");
      }
      const index = matchIndex(labels, wanted, alternatives);
      if (index < 0) {
        closeAnt(el);
        return noMatch(wanted, labels);
      }
      const label = labels[index];
      const row = await antRowFor(el, label, index, labels.length);
      if (!row) {
        closeAnt(el);
        return result("needs", `"${label}" couldn't be reached in the list`);
      }
      press(row);
      if (!(await until(() => shownList().some((shown) => score(shown, label) >= 3), 1200, 40))) {
        closeAnt(el);
        return result("needs", "the site didn't keep the choice");
      }
    }
    closeAnt(el);
    leave(el);
    return result("filled");
  }

  /** The open menu of a styled dropdown and its choices (never the phone country list). */
  function menuOptions(el) {
    if (antSelect(el)) return antRows(el);
    // A Workday picker: only its own prompt's rows (never the pills already chosen, here or elsewhere).
    if (workdayPicker(el)) {
      const prompt = workdayPrompt(el);
      if (!prompt) return [];
      return [...prompt.querySelectorAll("[role='option']")].filter(
        (row) => row.getAttribute("data-automation-id") !== "selectedItem" && rawText(row) && scanApi().isVisible?.(row) !== false,
      );
    }
    const doc = el.ownerDocument;
    const owned = [];
    for (const attr of ["aria-controls", "aria-owns"]) {
      const id = el.getAttribute(attr);
      const list = id ? doc.getElementById(id) : null;
      if (list) owned.push(list);
    }
    // This combobox's own listbox wins (Greenhouse Yes/No) so another open menu can't pollute.
    const fromOwned = optionsFromLists(owned, el);
    if (fromOwned.length) return fromOwned;
    const lists = [...owned];
    const shell = el.closest(
      ".select-shell, .select__container, [data-testid='select-controller'], .select, [class*='select' i], .ashby-application-form-field-entry, [class*='autocomplete' i], [class*='inputContainer' i]",
    );
    if (shell) lists.push(shell);
    // Ashby / portals: listbox often renders under body, not inside the field.
    doc.querySelectorAll("[role='listbox'], [class*='autocomplete' i][class*='menu' i], [class*='suggestion' i]").forEach((list) => {
      if (scanApi().isVisible?.(list) !== false && !foreignList(list, el)) lists.push(list);
    });
    return optionsFromLists(lists, el);
  }

  /**
   * A react-select's arrow button, never the × beside it: a list showing an answer has one, and × empties
   * the answer (Muck Rack, 2026-12-02: re-picking "I acknowledge/accept" cleared it, and "Where do you
   * currently live?" with it).
   */
  function flyoutButton(shell) {
    if (!shell) return null;
    const clears = (button) => /clear|remove|delete/i.test(`${button.getAttribute("aria-label") || ""} ${button.className || ""}`) || Boolean(button.closest("[class*='clear' i]"));
    return shell.querySelector('button[aria-label="Toggle flyout"]') || [...shell.querySelectorAll(".select__indicators button")].find((button) => !clears(button)) || null;
  }

  /** Ashby location chevron, or Greenhouse's "Toggle flyout" on the react-select indicators. */
  function comboToggle(el) {
    const shell = el.closest(".select-shell, .select__container, [data-testid='select-controller'], .select");
    const flyout = flyoutButton(shell);
    if (flyout) return flyout;
    const box =
      el.closest("._inputContainer_d7ago_28, [class*='inputContainer' i], .ashby-application-form-field-entry") ||
      el.parentElement;
    return (
      box?.querySelector("button._toggleButton_d7ago_32, button[class*='toggle' i], [class*='toggleButton' i]") ||
      null
    );
  }

  /** Open when its choices show, or when it says so and the list it names is there (not a stale "expanded"). */
  const menuOpen = (el) => {
    if (menuOptions(el).length > 0) return true;
    if (el.getAttribute("aria-expanded") !== "true") return false;
    const named = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
    return named ? Boolean(el.ownerDocument.getElementById(named)) : true;
  };

  /**
   * Open a styled dropdown. Greenhouse opens on mousedown (a full click closes it again); its
   * chevron is aria-label="Toggle flyout". Other ATS (Rippling, Workable, Workday) need a full
   * press — mousedown-first on those can toggle the menu shut again.
   */
  async function openCombo(el) {
    const control = controlOf(el);
    const shell = el.closest(".select-shell");
    el.focus?.();
    if (menuOpen(el)) return true;
    if (shell) {
      // Greenhouse react-select: mousedown opens; click would toggle shut.
      mouseDown(control);
      if (control !== el) mouseDown(el);
      if (await until(() => menuOpen(el), 350, 40)) return true;
      const flyout = flyoutButton(shell);
      if (flyout) {
        press(flyout);
        if (await until(() => menuOpen(el), 500, 40)) return true;
      }
      key(el, "ArrowDown", { altKey: true });
      if (await until(() => menuOpen(el), 500, 40)) return true;
    }
    // Rippling / Workable / Ashby / Workday listbox buttons.
    press(control);
    if (control !== el) press(el);
    const toggle = comboToggle(el);
    if (toggle && !shell) press(toggle);
    if (await until(() => menuOpen(el), 600, 40)) return true;
    key(el, "ArrowDown", { altKey: true });
    if (await until(() => menuOpen(el), 500, 40)) return true;
    key(el, "ArrowDown");
    return Boolean(await until(() => menuOpen(el), 500, 40));
  }

  /** Open a search combobox the way a person does (field + Ashby/Greenhouse toggle when present). */
  async function openSearchCombo(el) {
    await openCombo(el);
  }

  /** The site marks the field wrong ("This field is required"): aria-invalid on it, or an error line under it. */
  function invalidShown(el) {
    if (el.getAttribute?.("aria-invalid") === "true") return true;
    const box = el.closest?.(".field, .select, [class*='field'], [class*='question']");
    return Boolean(box && /\b(this field is required|is required|required field)\b/i.test(box.querySelector?.("[class*='error'], [role='alert'], [aria-live]")?.textContent || ""));
  }

  /**
   * Commit a menu choice. Greenhouse ignores synthetic clicks on options; filtering to the label
   * then Enter commits (a bare Enter would take the focused "Yes"). Click still works on shims
   * and many other ATS menus.
   */
  async function pickOption(el, option, wanted, shown) {
    const label = rawText(option);
    const kept = () => showsChoice(shown(), label, wanted);
    press(option);
    // A slow page shows the choice late (the user, 2026-12-02: "Yes" shown, yet "the site didn't keep the
    // choice"): more time before the other ways, which could undo it.
    if (await until(kept, 1500, 40)) return true;
    // Workday: a click on the row's label, then Enter on the highlighted row; never typing into its search box.
    if (workdayPicker(el)) {
      const inner = option.querySelector('[data-automation-id="promptOption"]');
      if (inner) {
        press(inner);
        if (await until(kept, 700, 40)) return true;
      }
      key(el, "Enter");
      return Boolean(await until(kept, 900, 40));
    }
    const typeable = el.tagName === "INPUT" && !el.readOnly;
    if (typeable) {
      setValue(el, label);
      typed(el, label);
      await until(() => {
        const list = menuOptions(el);
        return list.length && list.some((node) => score(rawText(node), label) >= 3) ? list : null;
      }, 800, 40);
      key(el, "Enter");
      if (await until(kept, 900, 40)) return true;
    }
    // Non-typeable menus: move highlight onto the choice, then Enter.
    const choices = menuOptions(el);
    const index = choices.indexOf(option);
    if (index >= 0) {
      for (let i = 0; i <= index; i += 1) key(el, "ArrowDown");
      key(el, "Enter");
      if (await until(kept, 900, 40)) return true;
    }
    key(el, "Enter");
    if (await until(kept, 400, 40)) return true;
    return Boolean(await until(kept, 1500, 100));
  }

  /**
   * Type one character at a time so React autocomplete (Ashby location) runs its search on each
   * keystroke, not only on a single bulk value set.
   */
  async function typeChars(el, text) {
    setValue(el, "");
    typed(el, "");
    const view = el.ownerDocument.defaultView || window;
    let built = "";
    for (const ch of String(text)) {
      built += ch;
      typeKey(el, view, built, ch);
      await wait(18);
    }
  }

  /** One key as a person types it: keydown, the box's new text, input, keyup. */
  function typeKey(el, view, built, ch) {
    el.dispatchEvent(new view.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: ch, keyCode: ch.charCodeAt(0) }));
    setValue(el, built);
    typed(el, ch);
    el.dispatchEvent(new view.KeyboardEvent("keyup", { bubbles: true, cancelable: true, key: ch, keyCode: ch.charCodeAt(0) }));
  }

  // A search box is typed slowly, as a person types, so the list the site shows after each key can be read
  // (the user, 2026-12-17: "type slowly, so you can get the info for selecting: you write CA, you can see
  // California USA"). The keys after the first SLOW_KEYS go in quickly.
  const SLOW_KEY_MS = 300;
  const SLOW_KEYS = 16;

  /**
   * Types a search box's words a key at a time, a moment apart, and reads the site's list after each key.
   * Once the list holds a choice that fits (`fits(list)` gives its index, -1 for none), typing stops there:
   * resolves to { choices, index, typed }. When the whole text went in without one, null (the caller then
   * waits for the site's last search as before).
   */
  async function typeWatching(el, text, fits) {
    setValue(el, "");
    typed(el, "");
    const view = el.ownerDocument.defaultView || window;
    let built = "";
    let count = 0;
    for (const ch of String(text)) {
      built += ch;
      count += 1;
      typeKey(el, view, built, ch);
      if (count > SLOW_KEYS || !ch.trim()) {
        await wait(18);
        continue;
      }
      await wait(SLOW_KEY_MS);
      // The site still looking it up ("Loading…"): a little longer, then its list is read.
      await until(() => !searching(el), 1500, 60);
      const list = menuOptions(el);
      if (!list.length) continue;
      const index = fits(list);
      if (index >= 0) return { choices: list, index, typed: built };
    }
    return null;
  }

  /**
   * Rippling Location is a places box (`aria-autocomplete=list`) that only counts a chosen
   * suggestion. Type the place, pick a match when the list opens, and keep the typed text when
   * the page has no list (a saved form).
   */
  async function fillPlace(el, value, options) {
    const wanted = first(value);
    const current = String(el.value || "").trim();
    if (current && !options.replace && score(current, wanted) >= 3) return result("skipped", "already this answer");
    el.focus?.();
    const placeIndex = (choices) => {
      const index = matchIndex(choices.map(rawText), wanted, options.alternatives);
      if (index >= 0) return index;
      return choices.findIndex((option) => {
        const label = norm(rawText(option));
        return [wanted, ...(options.alternatives || [])].some((candidate) => {
          const c = norm(candidate);
          return c.length > 2 && (label.startsWith(c) || label.includes(`${c},`) || label.includes(`, ${c}`));
        });
      });
    };
    // Typed slowly: the place is picked as soon as the site's list shows it.
    const early = await typeWatching(el, wanted, placeIndex);
    const choices =
      early?.choices ||
      (await until(() => {
        if (searching(el)) return null;
        const list = menuOptions(el);
        return list.length ? list : null;
      }, 2500, 120));
    if (choices) {
      const index = early ? early.index : placeIndex(choices);
      if (index >= 0) {
        const shown = () => String(el.value || "").trim();
        const ok = await pickOption(el, choices[index], wanted, shown);
        if (menuOptions(el).length) key(el, "Escape");
        leave(el);
        return ok ? result("filled") : result("needs", "the site didn't keep the place");
      }
      key(el, "Escape");
      leave(el);
      return result("needs", `no place found for "${wanted}"`);
    }
    const kept = String(el.value || "").trim();
    leave(el);
    return kept && (norm(kept) === norm(wanted) || score(kept, wanted) >= 2)
      ? result("filled")
      : result("needs", "the site didn't keep the place");
  }

  /**
   * Lever's "Current location" (retrieveLocations.js): a plain box whose list comes from a search run on
   * each keydown, and only a press on one of its rows (.dropdown-location) counts — it also fills the hidden
   * selectedLocation. Leaving the box while its list is open empties it. So the city is typed key by key
   * ("Millbrae"), the list waited for, and its row ("Millbrae, CA, USA") pressed, as the user does
   * (2026-12-10: "millbrae style need").
   */
  const leverPlaceBox = (el) =>
    Boolean(el?.matches?.("input.location-input") && el.parentElement?.querySelector(".dropdown-results"));

  async function fillLeverPlace(el, value, options) {
    const wanted = first(value).trim();
    const field = el.parentElement;
    const doc = el.ownerDocument;
    const view = doc.defaultView || window;
    const picked = () => String(field.querySelector("#selected-location, input[name='selectedLocation']")?.value || "").trim();
    const current = String(el.value || "").trim();
    if (current && picked() && !options.replace) return result("skipped", score(current, wanted) >= 3 ? "already this answer" : "already filled");
    const shownNow = (node) => Boolean(node) && view.getComputedStyle(node).display !== "none" && node.getClientRects().length > 0;
    // Lever still reading the Resume: its answer would overwrite the hidden selectedLocation (never kept as
    // yours), so the place is picked once the read is done (up to 25 s).
    await until(() => ![...doc.querySelectorAll(".resume-upload-working")].some(shownNow), 25000, 200);
    const city = wanted.split(",")[0].trim();
    const tries = [city, wanted, ...(options.alternatives || [])].map((t) => String(t || "").trim()).filter((t, i, all) => t && all.indexOf(t) === i).slice(0, 3);
    for (const text of tries) {
      el.focus?.();
      await typeChars(el, text);
      // Lever searches 0.5 s after the last key; the rows of an earlier search are gone by then.
      await wait(700);
      const rows = await until(() => {
        if (shownNow(field.querySelector(".dropdown-loading-results"))) return null;
        const list = [...field.querySelectorAll(".dropdown-results .dropdown-location")].filter((row) => rawText(row));
        return list.length ? list : null;
      }, 8000, 120);
      if (!rows) continue;
      const labels = rows.map(rawText);
      let index = matchIndex(labels, wanted, options.alternatives || []);
      if (index < 0) {
        // The city's own row ("Millbrae, CA, USA"), never a street named after it.
        const c = norm(city);
        index = labels.findIndex((label) => c.length > 2 && new RegExp(`^${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(,|$)`).test(norm(label)));
      }
      if (index < 0) continue;
      press(rows[index]);
      await wait(200);
      if (picked() && String(el.value || "").trim()) {
        // "change" marks the box as yours for Lever (parseResume.js): a Resume read finishing later keeps it.
        changed(el);
        leave(el);
        return result("filled");
      }
    }
    // Nothing fitting on offer: nothing half typed is left behind.
    setValue(el, "");
    typed(el, "");
    key(el, "Escape");
    leave(el);
    return result("needs", `no place found for "${wanted}"`);
  }

  /** "2 weeks", "11/19/2026", "immediately" → YYYY-MM-DD. "" when it isn't a date. */
  function startDateIso(value) {
    const raw = first(value).trim();
    if (!raw) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const us = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
    const now = new Date();
    const when = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (/^(immediately|asap|right away|available immediately|now)$/i.test(raw)) {
      /* today */
    } else {
      const rel = raw.match(/^(\d+)\s*(day|week|month)s?$/i);
      if (!rel) {
        if (!/[a-z]/i.test(raw) || !/\d{4}/.test(raw)) return "";
        const parsed = new Date(raw);
        if (Number.isNaN(parsed.getTime())) return "";
        return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
      }
      const count = Number(rel[1]);
      const unit = rel[2].toLowerCase();
      if (unit.startsWith("day")) when.setDate(when.getDate() + count);
      else if (unit.startsWith("week")) when.setDate(when.getDate() + count * 7);
      else when.setMonth(when.getMonth() + count);
    }
    return `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
  }

  /** Rippling month / day / year spinbuttons. */
  async function fillDateParts(month, day, year, value) {
    const iso = startDateIso(value);
    if (!iso) return result("needs", `"${first(value)}" isn't a date`);
    const [y, m, d] = iso.split("-");
    const write = async (el, text) => {
      el.focus?.();
      setValue(el, "");
      typed(el, "");
      setValue(el, text);
      typed(el, text);
      changed(el);
      leave(el);
      await wait(20);
    };
    await write(month, String(Number(m)));
    await write(day, String(Number(d)));
    await write(year, y);
    const kept = (el, want) => {
      const got = String(el.value || "").replace(/\D/g, "").replace(/^0+/, "") || "0";
      return got === String(Number(want));
    };
    return kept(month, m) && kept(day, d) && kept(year, y)
      ? result("filled")
      : result("needs", "the site didn't keep the date");
  }

  /**
   * The dropdown shows the chosen choice: in its words, or shortened to the end of them (Greenhouse's
   * phone country shows "+1" for "United States +1").
   */
  const showsChoice = (shown, label, wanted) => {
    const text = norm(shown);
    return score(shown, label) >= 3 || score(shown, wanted) >= 3 || (text.length >= 2 && norm(label).endsWith(text));
  };

  const controlOf = (el) => el.closest(".select__control") || el.closest(".select-shell, .select__container, [data-testid='select-controller']")?.querySelector(".select__control") || el;

  /** The site is still looking up what was typed ("Loading..."). */
  function searching(el) {
    const shell = el.closest(".select-shell, .select__container, [data-testid='select-controller'], .select") || el.parentElement;
    const doc = el.ownerDocument;
    const list = doc.getElementById(el.getAttribute("aria-controls") || "");
    return Boolean(
      shell?.querySelector(".select__menu-notice--loading, [class*='loading-indicator' i], [class*='menu-notice--loading' i]") ||
        list?.querySelector("[class*='loading' i]") ||
        el.getAttribute("aria-busy") === "true" ||
        workdayPrompt(el)?.getAttribute("aria-busy") === "true",
    );
  }

  /**
   * A search box (location, school): opens it the way a click does (the site only searches while
   * it's open), types the text, then waits while the site looks it up. The first wording that
   * finds a match wins; the next is tried when nothing fits ("Austin, Texas", then "Austin").
   */
  async function searchCombo(el, wanted, alternatives, searches = null) {
    // What is typed: the answer's own search words when it has them (a school: "Berkeley"), else its wordings.
    const tries = (searches && searches.length ? searches : [wanted, ...alternatives])
      .map((text) => String(text || "").trim())
      .filter((text, index, all) => text && all.indexOf(text) === index);
    // Never a school's Extension, summer session or a City College for the school itself (altv's
    // schoolOption: UC Berkeley, never "UC Berkeley Extension" or "Berkeley City College").
    const offTarget = (label, text) => /\b(extension|summer (session|sessions|program)|city college)\b/i.test(label) && !/\b(extension|summer|city college)\b/i.test(`${wanted} ${text}`);
    /** The choice that fits the answer in a list the site shows for `text` typed, or -1. */
    const fitIndex = (choices, text) => {
      const labels = choices.map((option) => (offTarget(rawText(option), text) ? "" : rawText(option)));
      const index = matchIndex(labels, wanted, alternatives);
      if (index >= 0) return index;
      // Prefer the first suggestion when the typed city is a prefix of it (Ashby "Austin, TX, USA").
      return choices.findIndex((option) => {
        if (offTarget(rawText(option), text)) return false;
        const label = norm(rawText(option));
        // Typed search words (a school's "Berkeley") are not answers: only the answer's own wordings count here.
        return [wanted, ...(searches && searches.length ? [] : [text]), ...(alternatives || [])].some((candidate) => {
          const c = norm(candidate);
          return c && (label.startsWith(c) || label.includes(`, ${c}`) || label.includes(`${c},`));
        });
      });
    };
    let last = null;
    for (const text of tries.slice(0, 4)) {
      await openSearchCombo(el);
      await wait(80);
      if (workdayPicker(el)) {
        // Workday searches when Enter is pressed (typing alone keeps the category list).
        await typeChars(el, text);
        await wait(150);
        key(el, "Enter");
      } else {
        // Typed slowly, reading the list after each key: "C" or "Ca" already shows "California, USA".
        const early = await typeWatching(el, text, (list) => fitIndex(list, text));
        if (early) return { choices: early.choices, index: early.index, text };
      }
      // Let "Loading..." show, then wait it out (Ashby location can be slow on remote browsers).
      await wait(300);
      // A Workday picker that has stopped loading and shows nothing found nothing: no point waiting.
      let emptySince = 0;
      const workdayFoundNothing = () => {
        if (!workdayPicker(el) || searching(el) || !workdayPrompt(el) || menuOptions(el).length) {
          emptySince = 0;
          return false;
        }
        emptySince = emptySince || Date.now();
        return Date.now() - emptySince > 1200;
      };
      let choices = await until(() => {
        if (workdayFoundNothing()) return "none";
        if (searching(el)) return null;
        const list = menuOptions(el);
        return list.length ? list : null;
      }, 14000, 120);
      if (choices === "none") {
        last = { choices: null, text };
        continue;
      }
      // No list yet: ArrowDown often opens / highlights the first Ashby suggestion.
      if (!choices) {
        key(el, "ArrowDown");
        await wait(200);
        choices = await until(() => {
          if (searching(el)) return null;
          const list = menuOptions(el);
          return list.length ? list : null;
        }, 4000, 100);
      }
      if (!choices) {
        last = { choices: null, text };
        continue;
      }
      const index = fitIndex(choices, text);
      if (index >= 0) return { choices, index, text };
      last = { choices, index: -1, text };
    }
    return last || { choices: null, text: wanted };
  }

  /**
   * Workday pickers whose choices sit in categories ("How did you hear" › "Job Board" › LinkedIn):
   * opens the full list, then each category's sub-list in turn, until one has the answer.
   * Returns { choices, index, text } like searchCombo, or null.
   */
  async function workdayCategories(el, wanted, alternatives) {
    const reopen = async () => {
      key(el, "Escape");
      setValue(el, "");
      typed(el, "");
      await wait(150);
      await openSearchCombo(el);
      return waitForChoices(el, 2500, 8000);
    };
    let rows = await reopen();
    if (!rows) return null;
    const categories = rows.filter(workdayCategory).map(rawText);
    for (const name of categories.slice(0, 15)) {
      const row = (menuOptions(el) || []).find((item) => rawText(item) === name);
      if (!row) {
        rows = await reopen();
        continue;
      }
      press(row.querySelector('[data-automation-id="promptOption"]') || row);
      await wait(250);
      const inside = await waitForChoices(el, 2500, 8000);
      if (inside) {
        const index = matchIndex(inside.map(rawText), wanted, alternatives);
        if (index >= 0 && !workdayCategory(inside[index])) return { choices: inside, index, text: `${name} › ${wanted}` };
      }
      rows = await reopen();
      if (!rows) return null;
    }
    return null;
  }

  /**
   * The open menu's choices. Some lists load after opening ("Loading...", e.g. Greenhouse's Degree
   * takes a few seconds): those are waited for up to `max` ms; otherwise `quiet` ms is enough.
   */
  async function waitForChoices(el, quiet = 2500, max = 8000) {
    const start = Date.now();
    for (;;) {
      const list = menuOptions(el);
      const loading = searching(el);
      if (list.length && !loading) return list;
      const elapsed = Date.now() - start;
      if (elapsed > max || (elapsed > quiet && !loading)) return list.length ? list : null;
      await wait(80);
    }
  }

  /** A dropdown that takes several choices: picks each wanted one not yet shown as picked. */
  async function fillMulti(question, el, value, options) {
    const wantedList = (Array.isArray(value) ? value : [value]).map(String).map((item) => item.trim()).filter(Boolean);
    const alternatives = wantedList.length === 1 ? options.alternatives || [] : [];
    const picked = () => scanApi().comboValues?.(el) || [];
    const has = (wanted, list = picked()) => list.some((label) => [wanted, ...alternatives].some((candidate) => score(label, candidate) >= 3));
    const before = picked();
    const missing = wantedList.filter((wanted) => !has(wanted, before));
    if (!missing.length) return result("skipped", "already this answer");
    if (before.length && !options.replace) return result("skipped", "already filled");
    for (const wanted of missing) {
      if (!(await openCombo(el))) {
        key(el, "Escape");
        return result("needs", "the list didn't open");
      }
      const choices = await waitForChoices(el);
      if (!choices) {
        key(el, "Escape");
        return result("needs", "the list didn't open");
      }
      const index = matchIndex(choices.map(rawText), wanted, alternatives);
      if (index < 0) {
        key(el, "Escape");
        return noMatch(wanted, choices);
      }
      const label = rawText(choices[index]);
      const ok = await pickOption(el, choices[index], wanted, () => picked().find((shown) => score(shown, label) >= 3) || "");
      if (!ok) {
        key(el, "Escape");
        return result("needs", "the site didn't keep the choice");
      }
    }
    if (menuOptions(el).length) key(el, "Escape");
    leave(el);
    return result("filled");
  }

  async function fillCombo(question, el, value, options) {
    if (antSelect(el)) return fillAnt(question, el, value, options);
    if (question.multiple || scanApi().isMultiCombo?.(el)) return fillMulti(question, el, value, options);
    const wanted = first(value);
    const shown = () => scanApi().comboValue?.(el) || "";
    const current = shown();
    if (current && [wanted, ...(options.alternatives || [])].some((candidate) => score(current, candidate) >= 3)) {
      // The right answer, still marked "This field is required" by a check the site made before it was in:
      // the field is touched again so the site checks it anew.
      if (invalidShown(el)) {
        el.focus?.();
        await wait(60);
        leave(el);
        await wait(300);
        // Still "This field is required" over the right choice (Muck Rack's "GDPR Acknowledgement: I
        // acknowledge/accept", the user 2026-12-02): the site never took it. The choice is picked again.
        if (invalidShown(el) && (await openCombo(el))) {
          const choices = await waitForChoices(el);
          const index = choices ? matchIndex(choices.map(rawText), wanted, options.alternatives || []) : -1;
          if (index >= 0) await pickOption(el, choices[index], wanted, shown);
          if (menuOptions(el).length) key(el, "Escape");
          leave(el);
        }
      }
      return result("skipped", "already this answer");
    }
    if (current && !options.replace) return result("skipped", "already filled");
    const typeable = el.tagName === "INPUT" && !el.readOnly;
    const search = question.answerStyle.startsWith("search");
    // An age group: the list as it is (nothing typed), and the group holding the age ("25-34" for 34).
    if (typeof options.age === "number") {
      if (search && typeable) await openSearchCombo(el);
      else await openCombo(el);
      const all = await until(() => {
        if (searching(el)) return null;
        const list = menuOptions(el);
        return list.length ? list : null;
      }, 4000, 120);
      const label = all && window.BetarRules?.ageBracket?.(all.map(rawText), options.age);
      const index = label ? all.findIndex((option) => rawText(option) === label) : -1;
      if (index >= 0) {
        const ok = await pickOption(el, all[index], label, shown);
        if (menuOptions(el).length) key(el, "Escape");
        leave(el);
        if (ok) return result("filled");
      } else {
        key(el, "Escape");
      }
    }
    if (search && typeable) {
      let found = await searchCombo(el, wanted, options.alternatives || [], options.searches);
      // Workday "How did you hear": the answer may sit inside a category ("Job Board" › LinkedIn).
      if (workdayPicker(el) && (!found.choices || found.index < 0)) found = (await workdayCategories(el, wanted, options.alternatives || [])) || found;
      // Nothing typed found it (Ashby's "How did you first hear about Helius?": no "Jobright AI", no
      // "Indeed"): the list as it is, nothing typed, and the best of its own options ("Job Board").
      if (!workdayPicker(el) && (!found.choices || found.index < 0)) {
        await typeChars(el, "");
        await openSearchCombo(el);
        const all = await until(() => {
          if (searching(el)) return null;
          const list = menuOptions(el);
          return list.length ? list : null;
        }, 3000, 120);
        if (all) {
          const index = matchIndex(all.map(rawText), wanted, options.alternatives || []);
          // None fits: the list's own choices go back with "no choice matches", so betaR answers from them
          // (a Yes / No list asked for a country, 2026-12-02).
          found = index >= 0 ? { choices: all, index, text: "" } : { choices: all, index: -1, text: "" };
        }
      }
      const giveUp = () => {
        key(el, "Escape");
        // Leave no search text behind in a Workday picker.
        if (workdayPicker(el)) {
          setValue(el, "");
          typed(el, "");
        }
        leave(el);
      };
      if (!found.choices) {
        giveUp();
        // A Workday picker isn't a place search: its search just found no such choice.
        return result("needs", workdayPicker(el) ? `no choice matches "${wanted}"` : `no place found for "${found.text}"`);
      }
      if (found.index < 0) {
        giveUp();
        return noMatch(wanted, found.choices);
      }
      const ok = await pickOption(el, found.choices[found.index], wanted, shown);
      if (menuOptions(el).length) key(el, "Escape");
      leave(el);
      return ok ? result("filled") : result("needs", "the site didn't keep the choice");
    }
    if (!(await openCombo(el))) {
      key(el, "Escape");
      return result("needs", "the list didn't open");
    }
    let choices = await waitForChoices(el);
    // A long list may need typing to show the right choice.
    if (choices && matchIndex(choices.map(rawText), wanted, options.alternatives) < 0 && typeable && !search) {
      const all = choices;
      // Typed slowly: the list after each key is read, and typing stops once it shows the answer.
      const early = await typeWatching(el, wanted, (list) => matchIndex(list.map(rawText), wanted, options.alternatives));
      const narrowed =
        early?.choices ||
        (await until(() => {
          const list = menuOptions(el);
          return list.length && bestMatch(list.map(rawText), wanted) >= 0 ? list : null;
        }, 2500));
      // Typing found nothing better: the full list stands, and says what's missing.
      choices = narrowed || all;
      if (!narrowed) {
        setValue(el, "");
        typed(el, "");
      }
    }
    if (!choices) {
      key(el, "Escape");
      return result("needs", "the list didn't open");
    }
    const index = matchIndex(choices.map(rawText), wanted, options.alternatives);
    if (index < 0) {
      key(el, "Escape");
      return noMatch(wanted, choices);
    }
    const ok = await pickOption(el, choices[index], wanted, shown);
    if (menuOptions(el).length) key(el, "Escape");
    leave(el);
    return ok ? result("filled") : result("needs", "the site didn't keep the choice");
  }

  /**
   * Fills one question. options.docs: the documents to look in; options.replace: overwrite what's
   * already there; options.alternatives: other wordings of the answer, tried when it isn't a choice. Resolves to { status: "filled" | "skipped" | "needs", reason }.
   */
  async function fill(question, value, options = {}) {
    const docs = options.docs || [document];
    // An upload: options.file = { base64, contentType, fileName } (the job's tailored resume or cover letter).
    if (question.element === "file") {
      if (!options.file) return result("needs", options.fileReason || "attach it yourself");
      const input = nodesFor(question, docs).find((node) => node.tagName === "INPUT" && node.type === "file");
      return input ? fillFile(input, options.file, options) : result("needs", "no upload field found");
    }
    if (empty(value)) return result("skipped", "no answer");
    const nodes = nodesFor(question, docs);
    if (!nodes.length) return result("needs", "the field is gone from the page (scan again)");
    try {
      switch (question.element) {
        case "password": {
          const input = nodes.find((node) => node.tagName === "INPUT");
          return input ? await fillPassword(input, value) : result("needs", "no password box found");
        }
        case "text":
        case "long text":
        case "number":
        case "date": {
          const inputs = nodes.filter((node) => node.tagName === "INPUT" || node.tagName === "TEXTAREA");
          const month = inputs.find((node) => /month/i.test(`${node.getAttribute("data-input") || ""} ${node.getAttribute("data-testid") || ""}`));
          const day = inputs.find((node) => /day/i.test(`${node.getAttribute("data-input") || ""} ${node.getAttribute("data-testid") || ""}`));
          const year = inputs.find((node) => /year/i.test(`${node.getAttribute("data-input") || ""} ${node.getAttribute("data-testid") || ""}`));
          if (month && day && year) return await fillDateParts(month, day, year, value);
          const input = inputs.find((node) => node.tagName === "INPUT" || node.tagName === "TEXTAREA");
          // A rich-text editor (contenteditable, or an editor in its own frame): altv's putRich.
          const editor = !input && nodes.find((node) => node.tagName === "IFRAME" || node.isContentEditable);
          if (editor) return await fillRich(editor, value, options);
          if (input?.closest?.("[data-testid='location']")) return await fillPlace(input, value, options);
          if (leverPlaceBox(input)) return await fillLeverPlace(input, value, options);
          const textOptions =
            question.answerStyle === "phone"
              ? { ...options, phone: true, answerStyle: "phone", questions: options.questions }
              : options;
          return input ? await fillText(input, value, textOptions) : result("needs", "no text box found");
        }
        case "dropdown": {
          const select = nodes.find((node) => node.tagName === "SELECT");
          const combo = nodes.find((node) => node.getAttribute("role") === "combobox");
          // Workday: Country / State are button[aria-haspopup=listbox], not role=combobox.
          const listbox = nodes.find(
            (node) => node.tagName === "BUTTON" && (node.getAttribute("aria-haspopup") || "").toLowerCase() === "listbox",
          );
          const workdaySearch = nodes.find(
            (node) =>
              node.tagName === "INPUT" &&
              Boolean(
                node.closest('[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]') ||
                  /^(selectinput|multiselect)$/i.test(node.getAttribute("data-uxi-widget-type") || ""),
              ),
          );
          if (combo) return await fillCombo(question, combo, value, options);
          if (listbox) return await fillCombo(question, listbox, value, options);
          if (workdaySearch) return await fillCombo(question, workdaySearch, value, options);
          if (select) return await fillSelect(select, value, options);
          return result("needs", "no list found");
        }
        case "radio group":
        case "checkbox group":
          return await fillChoices(question, nodes, value, options);
        case "yes/no buttons":
          return await fillButtons(nodes, value, options);
        default:
          return result("needs", "this kind of field isn't filled yet");
      }
    } catch (error) {
      return result("needs", `couldn't fill: ${error?.message || error}`);
    }
  }

  window.JobStrikeFormFill = { fill, score, bestMatch, matchIndex, press, isAnt: (el) => Boolean(antSelect(el)), antChoices, antValue, invalidShown, flyoutButton, foreignList };
})();
