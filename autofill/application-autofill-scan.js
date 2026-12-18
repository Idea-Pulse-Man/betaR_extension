/**
 * Application Autofill: reads a job application form into a list of questions.
 *
 * It finds each question's own wording (never a placeholder like "Select", an option like "No",
 * or an internal field name), groups choices into one question (radios, checkboxes, Yes/No
 * buttons), leaves out what isn't a question (spam traps, reCAPTCHA, the site's own "autofill
 * from resume" uploader, hidden helper fields), and marks agreements and voluntary EEO questions.
 *
 * Uses no extension APIs, so tests run it on saved application pages.
 * Tuned on Greenhouse, Ashby, Lever, Workable, Rippling and JazzHR; Workday / SmartRecruiters /
 * Breezy / Paylocity get detect+root hints so the launcher and Copy form work on those hosts.
 */
(function () {
  if (window.JobStrikeFormScan) return;

  const CONTROL = "input, textarea, select, [role='combobox'], [role='radio'], [role='checkbox'], button";
  const SKIP_TYPES = new Set(["hidden", "search", "submit", "button", "reset", "image"]);
  /** Words that are a control's hint, not a question. */
  const GENERIC = /^(select|select\.{0,3}|select an option.?|select one(\s+required)?|search|textbox|type here\.{0,3}|start typing\.{0,3}|type to add( skills)?|choose|choose file|attach|upload|question|option|please select|-+\s*no answer\s*-+|drop file here( or select file)?|no items\.?)$/i;
  /** File-type help under a drop zone (Workday "Autofill with Resume"), not the field's name. */
  const FILE_FORMAT_HELP = /upload either\b|file types?\b|\b\d+\s*MB\s*max\b|\.(pdf|docx?|txt|html)\b.*\.(pdf|docx?|txt|html)\b/i;
  const PLACEHOLDER_OPTION = /^(select|choose|please select|--|-+\s*no answer|no answer$|none selected)/i;

  /**
   * A plain list with no empty first choice shows its first choice before anyone picks (Skillsoft,
   * 2026-12-02: Gender "Decline To Self Identify", "Are you a current employee of Skillsoft?" Yes). That
   * isn't an answer: the list counts as empty until a choice is picked (a change: you, betaR or altv) or
   * the page itself marks one as chosen (selected in its HTML).
   */
  const pickedLists = new WeakSet();
  const notePicked = (event) => {
    const target = event.composedPath?.()[0] || event.target;
    if (target?.tagName === "SELECT") pickedLists.add(target);
  };
  document.addEventListener("change", notePicked, true);
  document.addEventListener("input", notePicked, true);
  function untouchedFirst(select) {
    if (select?.tagName !== "SELECT" || select.multiple || select.selectedIndex !== 0 || select.options.length < 2) return false;
    if (pickedLists.has(select)) return false;
    return ![...select.options].some((option) => option.defaultSelected);
  }
  const LABELISH = "label, legend, [class*='label' i], [class*='question' i], [id$='-label'], [id$='_label'], h3, h4, h5";
  /** What a label's own words leave out: the controls, options and screen-reader extras inside it. */
  const NOT_LABEL_TEXT = "input, textarea, select, button, fieldset, [role='radiogroup'], [role='group'], [role='listbox'], [role='option'], [role='combobox'], [role='radio'], [role='checkbox'], ul, ol, svg, style, script, [data-testid='screen-reader-only'], .visually-hidden, [aria-live]";
  /** Spam traps, captchas and helper fields that must never be filled. */
  const HONEYPOT_WORDING = /for robots only|robots only|if you(?:'|’| a)re (?:a )?human|leave (?:this|it) (?:field )?(?:blank|empty)/i;
  const IGNORED_NAME = /^(hp_|honeypot|hpot)|honeypot|g-recaptcha|h-captcha|cf-turnstile|^resumator-(xml|resumetext)-value$/i;
  /**
   * Terms / self-certify checkboxes only — not interrogative Yes/No like "Do you consent to …?".
   * "I agree / I consent / I certify …", privacy/terms/SMS opt-ins.
   */
  const AGREEMENT =
    /\b(i (agree|acknowledge|consent|certify|attest)|agree to|privacy (notice|policy)|terms (of|and)|sms|text messages?)\b/i;
  /**
   * A tick box that speaks to "you" or says "by proceeding" (JobDiva's Quick Apply, the user 2026-12-10: "By
   * proceeding, you acknowledge and consent to Akraya Inc. collecting and processing your personal data…" —
   * "you must check all check box"): an agreement too.
   */
  const AGREEMENT_BOX =
    /\b(you (hereby )?(agree|acknowledge|consent|accept|certify|attest|confirm|understand|authori[sz]e)|by (proceeding|submitting|continuing|checking|clicking|ticking|applying|selecting)|acknowledge and (agree|consent|accept)|consent to\b[^.]{0,60}\b(collect|process|stor|retain|us(e|ing))\w*|(personal|my) (data|information)\b[^.]{0,40}\b(collect|process)\w*|privacy (laws?|statement)|data protection)\b/i;
  /** "Do you / Are you / Have you …?" — never mark as agreement even if the word consent appears. */
  const AGREEMENT_QUESTION = /^(do|are|have|will|would|can|could|is|were|was|did)\b/i;
  const SIGNATURE = /\b(signature|e-?sign|sign here)\b/i;

  /**
   * Per-ATS hints: where the form is, the box around one question, and its label inside.
   * Everything else is the general method below.
   */
  const ATS = [
    {
      name: "ashby",
      detect: (doc) => /ashbyhq\.com$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector(".ashby-application-form-field-entry")),
      root: "#form, .ashby-application-form-container, main",
      container: ".ashby-application-form-field-entry, [data-field-path]",
      label: ".ashby-application-form-question-title, :scope > label, :scope legend",
    },
    {
      name: "lever",
      detect: (doc) => /lever\.co$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector(".application-question, [data-qa='input-resume']")),
      root: "#application-form, form",
      container: ".application-question, li.application-question",
      label: ".application-label",
    },
    {
      name: "greenhouse",
      detect: (doc) => /greenhouse\.io$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector("#application-form .field-wrapper, #application_form")),
      root: "#application-form, #application_form, form",
      container: ".file-upload",
      label: ".upload-label",
    },
    {
      name: "jazzhr",
      detect: (doc) => /applytojob\.com$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector("[name^='resumator-']")),
      root: "form#resumator-application-form, form[action*='apply'], form",
      container: ".form-group",
      label: ":scope > label, :scope > .control-label, :scope label.control-label",
    },
    {
      name: "workable",
      detect: (doc) => /workable\.com$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector("[data-ui='application-form'], fieldset[data-ui^='QA_']")),
      // Prefer the real apply form. jobs.workable.com also mounts a Hotjar Feedback <form>
      // ("How was your experience…?") that would win with a bare "form" root.
      root: "[data-ui='application-form'], form",
      container: "",
      label: "",
    },
    {
      name: "rippling",
      detect: (doc) => /rippling\.com$/i.test(doc.location?.hostname || "") || Boolean(doc.querySelector("[data-testid='select-controller'], [data-testid='input-resume']")),
      root: "form",
      container: "",
      label: "",
    },
    {
      name: "workday",
      detect: (doc) =>
        /myworkdayjobs\.com$|\.workday\.com$/i.test(doc.location?.hostname || "") ||
        Boolean(
          doc.querySelector(
            '[data-automation-id="applyFlowPage"], [data-automation-id="applyFlowMyInfoPage"], [data-automation-id^="formField-"]',
          ),
        ),
      root: '[data-automation-id="applyFlowPage"], [data-automation-id="applyFlowMyInfoPage"], [data-automation-id="applyFlow"], form',
      container: "",
      label: "",
    },
    {
      name: "smartrecruiters",
      detect: (doc) =>
        /smartrecruiters\.com$/i.test(doc.location?.hostname || "") ||
        Boolean(
          doc.querySelector(
            '[data-automation="job-application-form"], [data-automation="apply-form"], spl-application-form, [class*="ApplicationForm" i]',
          ),
        ),
      root: '[data-automation="job-application-form"], [data-automation="apply-form"], spl-application-form, #application-form, form[data-automation*="application" i], [class*="ApplicationForm" i], form',
      container: "",
      label: "",
    },
    {
      name: "breezy",
      detect: (doc) =>
        /breezy\.hr$/i.test(doc.location?.hostname || "") ||
        Boolean(doc.querySelector("form.application-form, .candidate-form, [data-testid='application-form'], [ng-controller='PositionApplyViewCtrl'], body[class*='breezy-portal']")),
      root: "form.application-form, .candidate-form, form",
      container: "",
      label: "",
    },
    {
      name: "paylocity",
      detect: (doc) =>
        /paylocity\.com$/i.test(doc.location?.hostname || "") ||
        Boolean(doc.querySelector("#applicant-tracking, .job-preview form, form[action*='recruiting' i]")),
      root: "#applicant-tracking, .job-preview, form",
      container: "",
      label: "",
    },
  ];

  /** Hosts that almost always mean an ATS apply or careers flow. */
  const APPLY_HOST =
    /myworkdayjobs\.com$|\.workday\.com$|smartrecruiters\.com$|breezy\.hr$|paylocity\.com$|icims\.com$|taleo\.net$|workable\.com$|ashbyhq\.com$|lever\.co$|greenhouse\.io$|applytojob\.com$|rippling\.com$|jobvite\.com$|oraclecloud\.com$|clearcompany\.com$|hrmdirect\.com$|jobs\.gem\.com$/i;
  const APPLY_PATH = /\/(apply|application|applications|job-application|candidate)\b/i;

  /** Text with invisible characters (zero-width spaces some sites put in labels) removed. */
  const textOf = (node) => String(node?.textContent || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();

  /**
   * Text that is never a question: AngularJS validation messages hidden until submit ("A phone number
   * is required", Breezy), hidden "*" marks, and Breezy's per-entry "Delete" link.
   */
  const NOT_A_LABEL = ".ng-hide, .error-container, [ng-show*='$error'], .del-pos";

  /**
   * A field's help text, the grey line under its label (Ashby: "State of mailing address. Please use
   * abbreviation. Example: FL"): its aria-describedby, else Ashby's description element. "" when none.
   */
  function helpText(el) {
    const ids = String(el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)).filter(Boolean).map((node) => textOf(node)).join(" ");
    if (described.trim()) return described.slice(0, 300);
    const entry = el.closest(".ashby-application-form-field-entry, [data-field-path]");
    const ashby = entry?.querySelector(".ashby-application-form-question-description, [class*='description' i]");
    return ashby ? textOf(ashby).slice(0, 300) : "";
  }

  /** A label's own words, without the controls and extras it may wrap. */
  function ownText(el) {
    if (!el) return "";
    if (el.matches?.(NOT_A_LABEL) || el.closest?.(NOT_A_LABEL)) return "";
    // Read the text in place, skipping the controls and extras: no copy of the element. (A copy of a
    // number or date box whose value is "undefined" made Chrome log "The specified value 'undefined'
    // cannot be parsed" on the extensions page — Ashby, Blackpoint Cyber, 2026-11-30.)
    const skip = `${NOT_LABEL_TEXT}, ${NOT_A_LABEL}`;
    const parts = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.nodeType === Node.ELEMENT_NODE && node !== el && node.matches?.(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) parts.push(node.nodeValue);
    }
    return textOf({ textContent: parts.join("") });
  }

  /** "*First name", "Phone ✱", "Address (Optional)" → the words, and what the marks said. */
  function tidy(raw) {
    let text = String(raw || "").replace(/\s+/g, " ").trim();
    const optional = /\((optional)\)/i.test(text);
    const required = /(^\*|\*$|✱|\*\s*\(|\s\*\s)/.test(text);
    text = text
      .replace(/\((optional|required)\)/gi, " ")
      .replace(/[✱]/g, " ")
      .replace(/^\s*\*+\s*/, "")
      .replace(/\s*\*+\s*$/, "")
      .replace(/\s+\*\s+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/\s*:\s*$/, "")
      .trim();
    return { text, required, optional };
  }

  const usable = (text, { allowFileHelp = false } = {}) =>
    Boolean(text) && !GENERIC.test(text.trim()) && text.length <= 600 && (allowFileHelp || !FILE_FORMAT_HELP.test(text));

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const view = el.ownerDocument.defaultView;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  /** Native radios and checkboxes are often hidden behind a styled box or their label. */
  function choiceVisible(el) {
    if (isVisible(el)) return true;
    const doc = el.ownerDocument;
    const id = el.getAttribute("id");
    const label = (id && doc.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest("label");
    return Boolean(label && isVisible(label)) || Boolean(el.parentElement && isVisible(el.parentElement));
  }

  function ignored(el, profile) {
    if (el.closest("#betar-application-autofill, #jobmach-application-autofill, #jobstrike-application-autofill")) return true;
    // select2 (JFrog, 2026-12-02): the list is the hidden <select> just before its drawn box, read and filled
    // as a plain list. The drawn box is labelled by the choice it shows ("Asian"), never the question.
    const select2 = el.closest?.(".select2-container");
    if (select2 && select2.previousElementSibling?.tagName === "SELECT") return true;
    // Workable / jobs.workable.com site chrome: Hotjar Feedback tab ("How was your experience…?"),
    // not the job application. Its <form class="hj-survey-…"> must never be filled.
    if (el.closest("[class*='hj-survey' i]") || /feedback\s*[-–—]\s*show survey/i.test(el.getAttribute("aria-label") || "")) {
      return true;
    }
    // Workday chrome: progress, footer, SMS legal link, charm delete control.
    if (
      el.closest(
        '[data-automation-id="progressBar"], [data-automation-id="pageFooter"], [data-automation-id="backToJobPosting"], [data-automation-id="jobTitleHeading"], [data-automation-id="DELETE_charm"]',
      )
    ) {
      return true;
    }
    const automation = el.getAttribute("data-automation-id") || "";
    if (/^(promptIcon|phone-sms-opt-in|phone-terms-and-condition-link)$/i.test(automation)) return true;
    const tag = el.tagName;
    const type = (el.getAttribute("type") || "").toLowerCase();
    // An Ant Design select's box (Dayforce) is input[type=search][role=combobox]: a list, not a site search.
    const antList = type === "search" && el.getAttribute("role") === "combobox" && Boolean(el.closest(".ant-select"));
    if (tag === "INPUT" && SKIP_TYPES.has(type) && !antList) return true;
    if (el.disabled) return true;
    // Site chrome: locale / "Select Language" pickers (SentinelOne header/footer), not the job form.
    const ariaLabel = el.getAttribute("aria-label") || "";
    const idName = `${el.getAttribute("id") || ""} ${el.getAttribute("name") || ""}`;
    if (
      /^select language$/i.test(ariaLabel.trim()) ||
      /language-selector/i.test(idName) ||
      (tag === "SELECT" && /^language$/i.test((el.getAttribute("name") || "").trim()) && /^(en|en-us|de|es|fr|it|ja|ko|nl|tw|zh)/i.test(el.value || el.options?.[0]?.value || ""))
    ) {
      return true;
    }
    // Spam traps worded for people: "Enter website. This input is for robots only, do not enter if you're human."
    const said = [el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...[...(el.labels || [])].map((label) => label.textContent)].join(" ");
    if (HONEYPOT_WORDING.test(said)) return true;
    const name = `${el.getAttribute("name") || ""} ${el.getAttribute("id") || ""}`;
    if (IGNORED_NAME.test(name.trim()) || name.split(/\s+/).some((part) => IGNORED_NAME.test(part))) return true;
    // A select2 list's own <select> is hidden from screen readers (its drawn box is skipped instead, above).
    const select2List = tag === "SELECT" && el.classList?.contains("select2-hidden-accessible");
    if (el.getAttribute("aria-hidden") === "true" && type !== "file" && !select2List) return true;
    // ITI flag/search list belongs to the phone field. Greenhouse's react-select dial
    // (.phone-input__country #country) stays visible so Autofill can set "United States +1".
    if (el.closest(".iti__country-container, .iti__dropdown-content, [data-testid='phone_number-code']")) return true;
    // Workday: hidden value mirror beside a listbox button (visible once site CSS is stripped).
    if (el.matches?.("input.css-77hcv") || (tag === "INPUT" && type === "text" && el.classList?.contains("css-77hcv"))) return true;
    if (type === "file") {
      // The site's own "autofill from your resume" uploader is not the application's resume.
      if (el.closest("[class*='autofill' i]") || el.parentElement?.querySelector(":scope > [class*='autofill' i]")) return true;
      return false;
    }
    if (type === "radio" || type === "checkbox") return !choiceVisible(el);
    if (el.getAttribute("role") === "radio" || el.getAttribute("role") === "checkbox") return !isVisible(el);
    if (tag === "SELECT") return !isVisible(el) && !isVisible(el.parentElement);
    void profile;
    return !isVisible(el);
  }

  function labelledBy(el) {
    const ids = String(el?.getAttribute?.("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    if (!ids.length) return "";
    const doc = el.ownerDocument;
    const nodes = ids.map((id) => doc.getElementById(id)).filter(Boolean);
    const labels = nodes.filter((node) => /label$/i.test(node.id));
    return (labels.length ? labels : nodes).map(ownText).filter(Boolean).join(" ");
  }

  /** The one element aria-labelledby names as the label (so its "required" mark can be read). */
  function labelledByElement(el) {
    const ids = String(el?.getAttribute?.("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    const nodes = ids.map((id) => el.ownerDocument.getElementById(id)).filter(Boolean);
    const labels = nodes.filter((node) => /label$/i.test(node.id));
    return labels.length === 1 ? labels[0] : nodes.length === 1 ? nodes[0] : null;
  }

  function forLabel(el) {
    const id = el.getAttribute("id");
    if (!id) return "";
    const label = el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`);
    return ownText(label);
  }

  /** The words before a field: the nearest label-like text, or text block, with no other control in between. */
  function nearbyText(anchor, members, controls, root) {
    const own = (node) => node === anchor || anchor.contains(node) || members.includes(node) || members.some((member) => member.contains(node));
    const nextControlAfter = (node) => controls.find((control) => node.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
    let node = anchor;
    for (let depth = 0; depth < 7 && node && node !== root; depth += 1) {
      const parent = node.parentElement;
      if (!parent) break;
      const before = [...parent.querySelectorAll(LABELISH)].filter(
        (el) => !el.contains(anchor) && !members.some((member) => el.contains(member) || member.contains(el)) && el.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      for (let i = before.length - 1; i >= 0; i -= 1) {
        const text = ownText(before[i]);
        if (!usable(text)) continue;
        const next = nextControlAfter(before[i]);
        if (next && !own(next)) break;
        return text;
      }
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.matches(CONTROL) || sibling.querySelector(CONTROL)) break;
        const text = ownText(sibling);
        if (usable(text) && text.length <= 600) return text;
      }
      node = parent;
    }
    return "";
  }

  function humanName(name) {
    const value = String(name || "");
    if (!value || /[[\]]|\d{3,}|[0-9a-f]{8}-|^[a-z0-9_-]{8,}$/i.test(value) && !/[a-z]{3,}[_-][a-z]{3,}/i.test(value)) return "";
    return value.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  }

  /** The box's label element for this question (Ashby title, Lever card label, JazzHR group label). */
  function profileLabel(anchor, profile, members) {
    if (!profile?.container) return null;
    const box = anchor.closest(profile.container);
    if (!box) return null;
    for (const label of box.querySelectorAll(profile.label)) {
      // An option's own label inside the box is not the question.
      if (members.some((member) => label.contains(member)) && members.length > 1) continue;
      if (usable(ownText(label))) return label;
    }
    return null;
  }

  const labelElementFor = (el) => {
    const id = el.getAttribute("id");
    return id ? el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
  };

  /** Marked required on the label itself (Ashby's _required_ class, Lever's span.required). */
  const markedRequired = (el) =>
    Boolean(
      el &&
        (/required/i.test(el.getAttribute("class") || "") ||
          el.querySelector("[class*='required' i]") ||
          // Rippling: a lone "*" right after the label.
          /^\*$/.test(textOf(el.nextElementSibling))),
    );

  /**
   * A box's own <label>: one pointing at it (for=id), else a label right above the box or above its
   * wrapper (two levels up at most) — never a label shared by a whole group further up.
   */
  function ownLabelAbove(control) {
    const doc = control.ownerDocument;
    if (control.id) {
      const pointing = doc.querySelector(`label[for="${CSS.escape(control.id)}"]`);
      if (pointing) return pointing;
    }
    let node = control;
    for (let depth = 0; depth < 2 && node; depth += 1) {
      const before = node.previousElementSibling;
      if (before?.tagName === "LABEL" && !before.querySelector("input, select, textarea")) return before;
      node = node.parentElement;
    }
    return null;
  }

  /**
   * A question's wording, best source first: { text, required }. Each try is either text or
   * [element], whose own words count and whose "required" mark is read too.
   */
  function questionFor({ anchor, members, profile, controls, root, group }) {
    const control = members[0] || anchor;
    const tries = [];
    if (!group) {
      const type = (control.getAttribute("type") || "").toLowerCase();
      if (profile?.name === "breezy") {
        tries.push(breezyEntryLabel(control));
        // SMS consent: the checkbox's own sentence, not the phone question above it.
        const consent = control.closest("li.consent-form");
        if (consent) tries.push(ownText(consent));
        // Desired Salary: currency, amount, pay period under one heading.
        if (control.matches("select[name='salaryCurrency']")) tries.push("Desired salary currency");
        if (control.matches("select") && control.previousElementSibling?.matches("input[name='cSalary']")) tries.push("Desired salary period");
      }
      // Several boxes under one label ("Address": street, city, state, postal): each says what it is.
      const box = profile?.container ? control.closest(profile.container) : null;
      const placeholder = control.getAttribute("placeholder") || "";
      // A box with a label of its own in such a group (Ashby's Education entry: "School" above
      // "Search schools…", "Degree" above "e.g. Bachelor of Science", 2026-11-30): that label first.
      if (box && box.querySelectorAll("input[type='text'], input:not([type])").length > 1) {
        const own = ownLabelAbove(control);
        if (own) tries.push([own]);
      }
      if (box && usable(placeholder) && box.querySelectorAll("input[type='text'], input:not([type])").length > 1) tries.push(placeholder);
      if (type === "file") {
        const upload = control.closest(".file-upload, [class*='file-upload']");
        tries.push([upload?.querySelector(".upload-label, [class*='label']")]);
      }
      tries.push([profileLabel(control, profile, members)]);
      tries.push([labelElementFor(control)]);
      tries.push([labelledByElement(control)]);
      tries.push(labelledBy(control));
      if (type === "file") {
        tries.push([labelledByElement(control.closest("label"))]);
        tries.push(labelledBy(control.closest("label")));
      }
      // Workday questionnaire: question text lives in fieldset > legend > richText.
      const fieldset = control.closest("fieldset");
      if (fieldset) {
        tries.push([fieldset.querySelector(":scope > legend")]);
        tries.push([fieldset.querySelector('[data-automation-id="richText"], legend [data-automation-id="richText"]')]);
      }
      // Workday My Experience: section h4 (Skills / Work Experience) beats "Type to Add Skills".
      const section = control.closest("[role='group'][aria-labelledby]");
      const sectionId = section?.getAttribute("aria-labelledby") || "";
      if (sectionId) tries.push([control.ownerDocument.getElementById(sectionId)]);
      tries.push(control.getAttribute("aria-label") || "");
      tries.push([control.closest("label")]);
      if (type === "file") {
        // Workday Autofill-with-Resume: prefer step / resumeUpload id over the instructional blurb.
        const formField = control.closest('[data-automation-id^="formField-"]');
        const resumeBox = control.closest('[data-automation-id*="resume" i], [data-automation-id*="cover" i]');
        const fieldId = formField?.getAttribute("data-automation-id") || "";
        const named = `${control.getAttribute("name") || ""} ${control.id || ""} ${fieldId} ${control.getAttribute("data-automation-id") || ""} ${resumeBox?.getAttribute("data-automation-id") || ""}`;
        if (/cover/i.test(named) && !/recover/i.test(named)) tries.push("Cover letter");
        else if (/resume|résumé|\bcv\b/i.test(named)) tries.push("Resume/CV");
        const step = workdayStepLabel(control.ownerDocument);
        if (/cover/i.test(step) && !/resume|résumé|\bcv\b/i.test(step)) tries.push(step);
        else if (/resume|résumé|\bcv\b/i.test(step)) tries.push(step);
      }
      tries.push(nearbyText(control, members, controls, root));
      tries.push(placeholder);
      tries.push(humanName(control.getAttribute("name")));
      if (type === "file") {
        const accept = `${control.getAttribute("accept") || ""}`;
        const looksResumeAccept = /\.docx?\b|\.pdf\b|msword|officedocument|application\/pdf/i.test(accept);
        if (looksResumeAccept || !accept) tries.push("Resume/CV");
      }
    } else {
      // Breezy SMS consent: one checkbox whose sentence is the question.
      const consent = profile?.name === "breezy" ? anchor.closest("li.consent-form") : null;
      if (consent) tries.push(ownText(consent));
      tries.push([labelledByElement(anchor)]);
      tries.push(labelledBy(anchor));
      tries.push([profileLabel(anchor, profile, members)]);
      const fieldset = anchor.closest("fieldset");
      if (fieldset && members.every((member) => fieldset.contains(member))) {
        tries.push([fieldset.querySelector(":scope > legend")]);
        // Ashby puts the question in a title label at the top of the fieldset.
        const title = fieldset.querySelector(":scope > label, :scope > [class*='question-title' i]");
        if (title && !members.some((member) => title.contains(member))) tries.push([title]);
      }
      tries.push(nearbyText(anchor, members, controls, root));
      tries.push(anchor.getAttribute("aria-label") || "");
    }
    for (const entry of tries) {
      const el = Array.isArray(entry) ? entry[0] : null;
      const text = (el ? ownText(el) : String(entry || "")).trim();
      if (usable(text)) return { text, required: markedRequired(el) };
    }
    return { text: "", required: false };
  }

  function optionLabel(el) {
    // A choice made of buttons (Ashby's Yes/No): the button's own words.
    if (el.tagName === "BUTTON") {
      const own = tidy(textOf(el)).text;
      if (own) return own;
    }
    if (el.getAttribute("role") === "radio" || el.getAttribute("role") === "checkbox") {
      // A styled option's own words; its aria-labelledby often names the question first.
      const ids = String(el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      const last = ids.length ? ownText(el.ownerDocument.getElementById(ids[ids.length - 1])) : "";
      return tidy(ownText(el) || last || el.getAttribute("aria-label") || textOf(el)).text;
    }
    const tried = [forLabel(el), ownText(el.closest("label")), el.getAttribute("aria-label") || ""];
    const next = el.nextElementSibling;
    if (next && !next.matches(CONTROL)) tried.push(ownText(next));
    tried.push(el.getAttribute("value") || "");
    for (const raw of tried) {
      const text = tidy(raw).text;
      if (text && !/^(on|true|false)$/i.test(text)) return text;
    }
    return "Option";
  }

  function isYesNoList(options) {
    if (!Array.isArray(options) || options.length < 2 || options.length > 4) return false;
    const norm = options.map((option) => option.trim().toLowerCase());
    const yes = /^(yes|y|true)$/;
    const no = /^(no|n|false)$/;
    return norm.some((option) => yes.test(option)) && norm.some((option) => no.test(option)) && norm.every((option) => yes.test(option) || no.test(option) || /prefer not|decline/.test(option));
  }

  function looksLikeYesNo(text) {
    // "Are/were you…", "Do/did you…" (Greenhouse often joins verbs with a slash).
    return /^(do|did|does|are|is|was|were|have|has|had|can|could|will|would|should)(\/[a-z]+)?\s+(you|we|they|i)\b/i.test(
      String(text || "").trim(),
    );
  }

  /** Voluntary self-identification, and which profile answer it is. */
  function eeoOf(text) {
    const t = String(text || "");
    if (/\b(hispanic|latino|latina|latinx)\b/i.test(t)) return "hispanicLatino";
    // Misspelt too: "I identify my ethincity as" (an Ashby form, 2026-12-01), "Vetaran Status" (altv).
    if (/\b(race|racial|ethnicity|ethnic|ethincity|ethnicty|etnicity)\b/i.test(t)) return "race";
    if (/\bvet[aei]r[aei]ns?\b|\bveteran\b/i.test(t)) return "veteran";
    if (/\bdisabilit(y|ies)\b|\bdisabled\b/i.test(t)) return "disability";
    // "Is the gender you identify with the same as the biological sex registered at birth?" — not the gender
    // itself: the transgender question asked the other way round (2026-11-30).
    if (/same as (the |your )?(biological )?sex|(sex|gender) (you were )?(registered|assigned|recorded|observed|given) at birth/i.test(t)) return "sameAsBirth";
    if (/\bgender\b/i.test(t) && !/\bpronoun/i.test(t)) return "gender";
    if (/\bsexual orientation\b|\blgbtq\+?\b/i.test(t)) return "sexualOrientation";
    if (/\btransgender\b/i.test(t)) return "transgender";
    return "";
  }

  function selectOptions(select) {
    return [...select.options].map((option) => textOf(option)).filter((label) => label && !PLACEHOLDER_OPTION.test(label));
  }

  /** Choices stamped by Copy form sample / capture (Workday listboxes only show options when open). */
  function sampleChoices(el) {
    try {
      const raw = el?.getAttribute?.("data-sample-choices");
      const list = raw ? JSON.parse(raw) : null;
      return Array.isArray(list)
        ? list
            .map((item) => String(item).replace(/\s+/g, " ").trim())
            .filter((item) => item && !/^(no items\.?|loading\.?|select one)$/i.test(item))
        : [];
    } catch (_error) {
      return [];
    }
  }

  /** Workday (and similar) listbox trigger: a button that opens a role=listbox menu. */
  function isListboxButton(el) {
    return el?.tagName === "BUTTON" && (el.getAttribute("aria-haspopup") || "").toLowerCase() === "listbox";
  }

  /** Workday multiSelect search box inside data-automation-id=multiSelectContainer. */
  function isWorkdayMultiSelect(el) {
    return (
      el?.tagName === "INPUT" &&
      Boolean(
        el.closest('[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]') ||
          /^(selectinput|multiselect)$/i.test(el.getAttribute("data-uxi-widget-type") || ""),
      )
    );
  }

  function currentChoice(members) {
    return members
      .filter((member) => member.checked || member.getAttribute("aria-checked") === "true" || member.getAttribute("aria-pressed") === "true")
      .map(optionLabel)
      .join(", ");
  }

  /** The text box sharing a row with an Ant Design select (a phone number beside its code list), or null. */
  function antPartner(el) {
    const box = el.closest(".ant-select");
    let node = box?.parentElement;
    for (let depth = 0; node && depth < 3; depth += 1, node = node.parentElement) {
      const boxes = [...node.querySelectorAll("input:not([type='hidden']):not([role='combobox']), textarea")].filter((input) => !box.contains(input));
      if (boxes.length === 1) return boxes[0];
      if (boxes.length > 1) return null;
    }
    return null;
  }

  /** The choices an Ant Design select shows as chosen (never its placeholder). */
  const antChosen = (ant) =>
    [...ant.querySelectorAll(".ant-select-selection-item")]
      .map((item) => String(item.getAttribute("title") || item.querySelector(".ant-select-selection-item-content")?.textContent || item.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);

  const comboShell = (el) => el?.parentElement?.closest(".select-shell, .select__container, [data-testid='select-controller'], .select") || null;
  const MULTI_LABEL = ".select__multi-value__label, [class*='multi-value__label' i], [class*='multiValue' i] [class*='label' i]";

  /** A dropdown that takes several choices (react-select shows each as a chip). */
  function isMultiCombo(el) {
    // Ant Design (Dayforce): several choices = .ant-select-multiple.
    const ant = el?.closest?.(".ant-select");
    if (ant) return ant.classList.contains("ant-select-multiple");
    const shell = comboShell(el);
    if (!shell) return false;
    if (shell.querySelector(".select__value-container--is-multi, [class*='value-container--is-multi' i]")) return true;
    const list = el.ownerDocument.getElementById(el.getAttribute("aria-controls") || "");
    return list?.getAttribute("aria-multiselectable") === "true";
  }

  /** The choices a multi-choice dropdown shows as picked. */
  function comboValues(el) {
    const pills = workdayPills(el);
    if (pills) return pills;
    const ant = el?.closest?.(".ant-select");
    if (ant) return antChosen(ant);
    const shell = comboShell(el);
    return shell ? [...shell.querySelectorAll(MULTI_LABEL)].map(textOf).filter(Boolean) : [];
  }

  /**
   * A Workday search picker's choices: the pills (selectedItem) inside it. The text in its search box
   * is only what was typed to search, never a choice.
   */
  function workdayPills(el) {
    const picker = el?.tagName === "INPUT" ? el.closest('[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]') : null;
    if (!picker) return null;
    return [...picker.querySelectorAll('[data-automation-id="selectedItem"]')]
      .map((pill) => pill.querySelector('[data-automation-id="promptOption"]')?.getAttribute("data-automation-label") || textOf(pill).replace(/,\s*press delete to clear value\.?$/i, ""))
      .map((label) => String(label || "").trim())
      .filter(Boolean);
  }

  /** What a styled dropdown shows as chosen ("" when nothing is; several choices joined with ", "). */
  function comboValue(el) {
    const pills = workdayPills(el);
    if (pills) return pills.join(", ");
    // Ant Design (Dayforce): the chosen item's title; its search box is empty, or what was typed.
    const ant = el?.closest?.(".ant-select");
    if (ant) return antChosen(ant).join(", ");
    const shell = comboShell(el);
    if (isMultiCombo(el)) return comboValues(el).join(", ");
    const single = shell?.querySelector(".select__single-value, [class*='singleValue' i], [class*='single-value' i]");
    if (single && textOf(single)) return textOf(single);
    // Greenhouse (react-select): text typed to search isn't a choice.
    if (shell?.querySelector(".select__value-container")) return "";
    if (el.tagName === "INPUT") return String(el.value || "").trim();
    const shown = textOf(el);
    return shown && !GENERIC.test(shown) ? shown : "";
  }

  function largestForm(doc) {
    const forms = [...doc.querySelectorAll("form")].filter((form) => !form.matches("[class*='hj-survey' i]") && !form.closest("[class*='hj-survey' i]"));
    const size = (form) => form.querySelectorAll("input, select, textarea, [role='combobox'], [role='radio'], [role='checkbox']").length;
    return forms.sort((a, b) => size(b) - size(a))[0] || null;
  }

  function formControlCount(root) {
    if (!root) return 0;
    return root.querySelectorAll(
      "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']), textarea, select, [role='combobox'], [role='radio'], [role='checkbox']",
    ).length;
  }

  /**
   * Whether this document looks like a job application page (for showing the Autofill launcher
   * even when labels are not readable yet). Known ATS, apply hosts/paths, or a form with controls.
   */
  /** Company careers pages that host Greenhouse's board in #grnhse_iframe (cross-origin). */
  function hasGreenhouseEmbed(doc) {
    if (!doc?.querySelector) return false;
    if (doc.querySelector("#grnhse_iframe, iframe[src*='greenhouse.io/embed']")) return true;
    const href = doc.location?.href || "";
    const hinted = Boolean(doc.querySelector("#grnhse_app")) || /[?&]gh_jid=\d+/i.test(href) || /greenhouse\.io\/embed\/job_app/i.test(href);
    // Only a hint (gh_jid in the address, the board's empty holder): a page with its own application form
    // (JFrog, the user 2026-12-02: its own form sent to Greenhouse, "?gh_jid=…" in the address) is the
    // application itself, read and filled here.
    return hinted && !ownApplicationForm(doc);
  }

  /** The page holds an application form of its own: a Resume upload and an email box. */
  function ownApplicationForm(doc) {
    const root = doc.body || doc.documentElement;
    if (!root?.querySelector) return false;
    return Boolean(root.querySelector("input[type='file']") && root.querySelector("input[type='email'], input[name*='email' i], input[autocomplete='email']"));
  }

  function looksLikeApplicationDoc(doc) {
    if (!doc?.documentElement) return false;
    if (ATS.some((item) => item.detect(doc))) return true;
    // Cato Networks-style pages: apply form lives in a Greenhouse iframe the top frame can't read.
    if (hasGreenhouseEmbed(doc)) return true;
    const host = doc.location?.hostname || "";
    const path = `${doc.location?.pathname || ""} ${doc.location?.href || ""}`;
    if (APPLY_HOST.test(host) && formControlCount(doc.body || doc.documentElement) >= 1) return true;
    if (APPLY_PATH.test(path) && formControlCount(largestForm(doc) || doc.body) >= 1) return true;
    return formControlCount(largestForm(doc)) >= 2;
  }

  /** True if any of the docs (top frame + same-origin iframes) looks like an application. */
  function looksLikeApplication(docs) {
    const list = Array.isArray(docs) ? docs : [docs || document];
    return list.some((doc) => looksLikeApplicationDoc(doc));
  }

  function rootOf(doc, profile) {
    if (profile?.root) {
      for (const selector of profile.root.split(",")) {
        const nodes = [...doc.querySelectorAll(selector.trim())];
        for (const found of nodes) {
          // Skip Hotjar / site-Feedback forms that sit ahead of the real application form.
          if (found.matches?.("[class*='hj-survey' i]") || found.closest?.("[class*='hj-survey' i]")) continue;
          if (found.querySelector("input, textarea, select, [role='combobox'], [role='radio'], [role='checkbox'], [data-automation-id^='formField-']")) return found;
        }
      }
    }
    return largestForm(doc) || doc.body || doc.documentElement;
  }

  /** Breezy: a Work History or Education entry (li.experience under ng-repeat). */
  function breezyEntry(control) {
    const item = control.closest?.("li.experience[ng-repeat]");
    if (!item) return null;
    const education = /education/i.test(item.getAttribute("ng-repeat") || "");
    const siblings = [...item.parentElement.children].filter((li) => li.matches("li.experience[ng-repeat]"));
    return { item, section: `${education ? "Education" : "Work Experience"} ${siblings.indexOf(item) + 1}` };
  }

  /** Breezy entry field: "Company", "Title", "Summary", "School", "Field of Study", or its date label. */
  function breezyEntryLabel(control) {
    const entry = breezyEntry(control);
    if (!entry) return "";
    if ((control.getAttribute("type") || "").toLowerCase() === "date") {
      // Breezy's date boxes say placeholder="Company"; the words are in the span before them.
      for (let node = control.previousElementSibling; node; node = node.previousElementSibling) {
        if (node.matches(".date-label") && !node.matches(".del-pos")) return textOf(node);
        if (node.matches(CONTROL)) break;
      }
      return "";
    }
    return String(control.getAttribute("placeholder") || "").trim();
  }

  function sectionOf(control) {
    const breezy = breezyEntry(control);
    if (breezy) return breezy.section;
    const match = String(control.getAttribute("id") || "").match(/^(school|degree|discipline|start-(?:month|year)|end-(?:month|year))--(\d+)$/i);
    if (match) return `Education ${Number(match[2]) + 1}`;
    // Greenhouse's Employment block (Zuora, 2026-12-02): company-name-0, title-0, start-date-month-0,
    // start-date-year-0, end-date-month-0, end-date-year-0, current-role-0_1.
    const job = String(control.getAttribute("id") || control.getAttribute("name") || "").match(/^(company-name|title|start-date-(?:month|year)|end-date-(?:month|year)|current-role)-(\d+)(?:_\d+)?$/i);
    if (job) return `Employment ${Number(job[2]) + 1}`;

    // Workday My Experience: "Work Experience 1" / "Education 2" panel headers.
    const panelHeading = (text) => {
      const value = String(text || "").replace(/\s+/g, " ").trim();
      return /^(work experience|education)\s*\d+\b/i.test(value) ? value : "";
    };
    // Greenhouse's "Employment" block (the user, 2026-12-02): a heading with no number. It counts only when it is
    // the nearest heading before the field (a later "Voluntary Self-Identification" ends it).
    const plainJobHeading = (el) => /^h[1-6]$/i.test(el.tagName || "") || el.getAttribute?.("role") === "heading" || el.tagName === "LEGEND";
    const JOB_SECTION = /^(employment|employment history|work experience|work history|professional experience)$/i;
    let otherHeadingSeen = false;
    let node = control;
    for (let depth = 0; depth < 14 && node; depth += 1, node = node.parentElement) {
      // Only a heading before the field, the nearest first: on a flat form, a "Work Experience 1" further
      // down is not the section of the boxes above it (2026-12-01).
      for (const child of [...(node.children || [])].reverse()) {
        if (child === control || child.contains(control)) continue;
        if (child.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING) continue;
        const fromChild = panelHeading(ownText(child)) || panelHeading(textOf(child.querySelector?.("h4, h5, [role='heading']")));
        if (fromChild) return fromChild;
        if (!otherHeadingSeen && plainJobHeading(child)) {
          const words = String(textOf(child) || "").replace(/\s+/g, " ").trim();
          if (JOB_SECTION.test(words)) return "Employment";
          otherHeadingSeen = true;
        }
      }
      const prev = node.previousElementSibling;
      if (prev) {
        const fromPrev = panelHeading(ownText(prev)) || panelHeading(textOf(prev.querySelector?.("h4, h5, [role='heading']")));
        if (fromPrev) return fromPrev;
      }
    }
    const group = control.closest?.("[role='group'][aria-labelledby]");
    const labelId = group?.getAttribute("aria-labelledby") || "";
    if (labelId) {
      const label = textOf(control.ownerDocument.getElementById(labelId));
      if (label) return label.replace(/\s+/g, " ").trim();
    }
    return "";
  }

  /** Rippling MM / DD / YYYY: three spinbuttons under one question ("When can you start…?"). */
  function ripplingDateParts(el) {
    const token = `${el.getAttribute("data-input") || ""} ${el.getAttribute("data-testid") || ""}`;
    if (!/\b(month|day|year)\b/i.test(token) && !/input-(month|day|year)/i.test(token)) return null;
    let node = el;
    for (let depth = 0; depth < 8 && node; depth += 1, node = node.parentElement) {
      const month = node.querySelector("[data-testid='input-month'], [data-input='month']");
      const day = node.querySelector("[data-testid='input-day'], [data-input='day']");
      const year = node.querySelector("[data-testid='input-year'], [data-input='year']");
      if (month && day && year && node.contains(el)) return [month, day, year];
    }
    return null;
  }

  /** The question above a Rippling field, skipping the "/" between date parts. */
  function labelBefore(node) {
    let current = node;
    for (let depth = 0; depth < 6 && current; depth += 1, current = current.parentElement) {
      for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.matches?.(CONTROL) || sibling.querySelector?.(CONTROL)) break;
        const value = tidy(ownText(sibling) || textOf(sibling)).text;
        if (!usable(value) || /^[/.\-|]+$/.test(value) || /^(month|day|year|mm|dd|yyyy)$/i.test(value)) continue;
        return value;
      }
    }
    return "";
  }

  function buttonGroup(button) {
    const box = button.parentElement;
    if (!box) return null;
    const buttons = [...box.querySelectorAll(":scope > button")];
    if (buttons.length < 2 || buttons.length > 4) return null;
    const labels = buttons.map((item) => textOf(item));
    const pressable = buttons.every((item) => item.hasAttribute("aria-pressed") || item.hasAttribute("data-option"));
    if (!pressable || !isYesNoList(labels)) return null;
    return { box, buttons, labels };
  }

  /**
   * The questions on this page (and its same-origin frames). `tag` marks each question's controls
   * with data-betar-q so the dialog can highlight and fill them; `limit` stops early.
   */
  function scan(options = {}) {
    const docs = options.docs || [document];
    const tag = options.tag !== false;
    const limit = options.limit || Infinity;
    const questions = [];
    let index = 0;
    for (const doc of docs) {
      // Company host + Greenhouse iframe: the real form is cross-origin. Scanning this document
      // only picks up site chrome (language selectors, search). Skip — Autofill opens the embed URL.
      const host = doc.location?.hostname || "";
      if (hasGreenhouseEmbed(doc) && !/greenhouse\.io$/i.test(host)) continue;
      const profile = ATS.find((item) => item.detect(doc)) || null;
      const root = rootOf(doc, profile);
      const controls = [...root.querySelectorAll(CONTROL)].filter((el) => !ignored(el, profile));
      const claimed = new Set();
      const claim = (nodes) => nodes.forEach((node) => claimed.add(node));
      const add = (question, nodes) => {
        // The page's own controls, not the application's (job-board filters, language pickers, job alerts).
        if (!question.required && siteChrome(tidy(question.question).text || "", question.element)) return;
        index += 1;
        const id = `q${index}`;
        if (tag) nodes.forEach((node) => node.setAttribute("data-betar-q", id));
        const tidyText = tidy(question.question);
        const required = question.required || tidyText.required;
        const kindText = `${tidyText.text} ${(question.options || []).join(" ")}`;
        const choice = /group|buttons/.test(question.element);
        const agreementLabel = tidyText.text || "";
        const agreement =
          (!AGREEMENT_QUESTION.test(agreementLabel) &&
            choice &&
            AGREEMENT.test(kindText) &&
            (question.element !== "radio group" || /\b(sms|text messages?|privacy|terms|agree|consent)\b/i.test(kindText))) ||
          (!AGREEMENT_QUESTION.test(agreementLabel) && /checkbox/.test(question.element) && AGREEMENT_BOX.test(kindText)) ||
          (question.element === "text" && SIGNATURE.test(tidyText.text));
        const eeo = agreement ? "" : eeoOf(tidyText.text);
        // One tick box with no question over it ("Current role" in Greenhouse's Employment block): its own words.
        const lone = !tidyText.text && /checkbox/.test(question.element) && (question.options || []).length === 1 ? String(question.options[0]).trim() : "";
        questions.push({
          id,
          question: tidyText.text || lone || "Question",
          required: Boolean(required && !tidyText.optional),
          element: question.element,
          answerStyle: question.answerStyle,
          options: question.options || [],
          maxLength: question.maxLength ?? null,
          placeholder: question.placeholder || "",
          answer: "",
          currentValue: question.currentValue || "",
          ...(question.multiple ? { multiple: true } : {}),
          ...(question.rich ? { rich: true } : {}),
          ...(question.accept ? { accept: question.accept } : {}),
          // The grey line under the label (read by helpText, but never kept until 2026-12-17).
          ...(question.help ? { help: question.help } : {}),
          kind: agreement ? "agreement" : eeo ? "eeo" : "question",
          eeo: eeo || "",
          section: question.section || "",
          ats: profile?.name || "",
        });
      };
      const required = (nodes) => nodes.some((node) => node.required || node.getAttribute("aria-required") === "true" || node.closest("[aria-required='true']"));

      for (const el of controls) {
        if (questions.length >= limit) break;
        if (claimed.has(el)) continue;
        const tagName = el.tagName;
        const role = (el.getAttribute("role") || "").toLowerCase();
        const type = (el.getAttribute("type") || "").toLowerCase();

        // Yes/No buttons (Ashby), or Workday listbox buttons (Country / State / Phone Device Type).
        if (tagName === "BUTTON") {
          if (isListboxButton(el)) {
            const shell = el.closest(".css-12zup1l, [class*='select' i]") || el.parentElement;
            const partners = shell ? [...shell.querySelectorAll("input")].filter((node) => node !== el) : [];
            claim([el, ...partners]);
            const found = questionFor({ anchor: el, members: [el], profile, controls, root, group: false });
            const text = found.text;
            const recorded = sampleChoices(el);
            const multiple = el.getAttribute("data-sample-multi") === "true";
            const yesNo = !multiple && (isYesNoList(recorded) || (recorded.length === 0 && looksLikeYesNo(text)));
            const longList = recorded.length > 60;
            add(
              {
                question: text,
                required: found.required || required([el, ...partners]) || /required/i.test(el.getAttribute("aria-label") || ""),
                element: "dropdown",
                multiple,
                answerStyle: yesNo
                  ? "Yes or No"
                  : longList
                    ? "search, then one option label"
                    : multiple
                      ? "one or more option labels"
                      : "one option label",
                options: yesNo ? (isYesNoList(recorded) ? recorded : ["Yes", "No"]) : longList ? [] : recorded,
                currentValue: comboValue(el),
                help: helpText(el),
                section: sectionOf(el),
              },
              [el, ...partners],
            );
            continue;
          }
          const group = buttonGroup(el);
          if (!group) continue;
          const partners = [...group.box.querySelectorAll("input")];
          claim([...group.buttons, ...partners]);
          const anchor = group.box;
          const found = questionFor({ anchor, members: group.buttons, profile, controls, root, group: true });
          const text = found.text;
          add(
            {
              question: text,
              required: found.required || required([...group.buttons, ...partners]),
              element: "yes/no buttons",
              answerStyle: "Yes or No",
              options: group.labels,
              currentValue: currentChoice(group.buttons),
            },
            [...group.buttons, ...partners],
          );
          continue;
        }

        // Radios and checkboxes: styled ones (role) or native, grouped by their question.
        const isChoice = type === "radio" || type === "checkbox" || role === "radio" || role === "checkbox";
        if (isChoice) {
          const kind = type === "radio" || role === "radio" ? "radio" : "checkbox";
          const groupBox =
            el.closest(kind === "radio" ? "[role='radiogroup']" : "[role='group']") ||
            el.closest("fieldset") ||
            (profile?.container ? el.closest(profile.container) : null);
          const sameKind = (node) => {
            const nodeType = (node.getAttribute("type") || "").toLowerCase();
            const nodeRole = (node.getAttribute("role") || "").toLowerCase();
            return kind === "radio" ? nodeType === "radio" || nodeRole === "radio" : nodeType === "checkbox" || nodeRole === "checkbox";
          };
          let members;
          if (groupBox) {
            members = controls.filter((node) => groupBox.contains(node) && sameKind(node));
          } else {
            const name = el.getAttribute("name") || "";
            const stem = name.replace(/-\d+$/, "");
            members = controls.filter((node) => sameKind(node) && node.getAttribute("name") && (node.getAttribute("name") === name || (stem !== name && node.getAttribute("name").replace(/-\d+$/, "") === stem)));
            if (!members.length) members = [el];
          }
          // A styled option wraps its native input: count each option once.
          const options = members.filter((node) => !members.some((other) => other !== node && other.contains(node)));
          claim(members);
          const anchor = groupBox || options[0].parentElement || options[0];
          const labels = options.map(optionLabel);
          const yesNo = isYesNoList(labels);
          const found = questionFor({ anchor, members: options, profile, controls, root, group: true });
          const text = found.text;
          add(
            {
              question: text,
              required: found.required || required(members) || Boolean(groupBox?.getAttribute("aria-required") === "true"),
              element: kind === "radio" ? "radio group" : "checkbox group",
              answerStyle: yesNo ? "Yes or No" : kind === "radio" || (options.length === 2 && yesNo) ? "one option label" : "option labels",
              options: labels,
              currentValue: currentChoice(options),
            },
            members,
          );
          continue;
        }

        // Dropdowns: native, styled combobox, or Workday multiSelect search.
        if (tagName === "SELECT" || role === "combobox" || isWorkdayMultiSelect(el)) {
          const shell =
            el.closest(
              ".select-shell, .select__container, [data-testid='select-controller'], .select, [data-automation-id='multiSelectContainer'], [data-uxi-widget-type='multiselect']",
            ) || (tagName === "SELECT" ? null : el.parentElement);
          // A plain <select> has no partners: its parent may hold other questions (Breezy: currency, amount, period).
          const partners = shell ? [...shell.querySelectorAll("input, select, button")].filter((node) => node !== el) : [];
          claim([el, ...partners]);
          const found = questionFor({ anchor: el, members: [el], profile, controls, root, group: false });
          let text = found.text;
          // An Ant Design list with no label of its own (Dayforce's "us +1" before Mobile Phone Number):
          // named after the box beside it, "Mobile Phone Number country code".
          if (!text && el.closest(".ant-select")) {
            const partner = antPartner(el);
            const beside = partner ? questionFor({ anchor: partner, members: [partner], profile, controls, root, group: false }).text : "";
            if (beside) text = `${beside} country code`;
          }
          const recorded = sampleChoices(el);
          const options = tagName === "SELECT" ? selectOptions(el) : recorded;
          const readonly = el.hasAttribute("readonly") || tagName !== "INPUT";
          const workdayMulti = isWorkdayMultiSelect(el);
          // Word boundaries: "capacity" must not match /city/.
          const search =
            workdayMulti ||
            (!readonly &&
              tagName === "INPUT" &&
              (/\blocation\b|\bcity\b|\bschool\b/i.test(text) ||
                /search|start typing/i.test(el.getAttribute("placeholder") || "")));
          const multiple =
            tagName === "SELECT"
              ? el.multiple
              : el.getAttribute("data-sample-multi") === "true" || (!search && isMultiCombo(el));
          const yesNo = !search && !multiple && (isYesNoList(options) || (options.length === 0 && looksLikeYesNo(text)));
          const longList = options.length > 60;
          add(
            {
              question: text,
              required: found.required || required([el, ...partners]),
              element: "dropdown",
              multiple: Boolean(multiple && !yesNo),
              answerStyle: yesNo
                ? "Yes or No"
                : search || longList
                  ? "search, then one option label"
                  : multiple
                    ? "one or more option labels"
                    : "one option label",
              options: yesNo ? (isYesNoList(options) ? options : ["Yes", "No"]) : longList ? [] : options,
              currentValue:
                tagName === "SELECT"
                  ? // Breezy's pay period starts on "Hourly" by itself: not an answer.
                    PLACEHOLDER_OPTION.test(textOf(el.selectedOptions?.[0])) || (el.matches("select[ng-model$='salary.period']") && el.classList.contains("ng-pristine")) || untouchedFirst(el)
                    ? ""
                    : textOf(el.selectedOptions?.[0])
                  : comboValue(el),
              // The grey line under the label ("Please confirm the US state you are based", Ashby 2026-12-17).
              help: helpText(el),
              section: sectionOf(el),
            },
            [el, ...partners],
          );
          continue;
        }

        if (tagName === "INPUT" || tagName === "TEXTAREA") {
          const dateParts = tagName === "INPUT" ? ripplingDateParts(el) : null;
          if (dateParts) {
            claim(dateParts);
            const field = el.closest("[data-testid='field']") || dateParts[0];
            const question = labelBefore(field) || "Start date";
            add(
              {
                question,
                required: required(dateParts),
                element: "date",
                answerStyle: "date",
                currentValue: "",
                section: sectionOf(el),
              },
              dateParts,
            );
            continue;
          }
          claim([el]);
          const found = questionFor({ anchor: el, members: [el], profile, controls, root, group: false });
          const text = found.text;
          // The words without marks, for telling an email or phone box (the marks still count for required).
          const words = tidy(text).text;
          const auto = (el.getAttribute("autocomplete") || "").toLowerCase();
          const element =
            type === "file"
              ? "file"
              : tagName === "TEXTAREA"
                ? "long text"
                : type === "number"
                  ? "number"
                  : type === "date"
                    ? "date"
                    : type === "password"
                      ? "password"
                      : "text";
          const fieldName = `${el.getAttribute("name") || ""} ${el.id || ""}`;
          const answerStyle =
            element === "file"
              ? "leave empty"
              : type === "password" ||
                  auto === "new-password" ||
                  auto === "current-password" ||
                  // Not "a link to your portfolio and the password to access it" (a text box).
                  (/\bpassword\b/i.test(words) && !/portfolio|portofolio|protfolio|protfilio|porfolio|\blink\b|\burl\b|website|access it/i.test(words)) ||
                  /(^|[-_[])password/i.test(fieldName)
                ? "password"
                : type === "email" || auto === "email" || auto === "username" || /^e-?mail\b/i.test(words) || /(^|[-_[])email/i.test(fieldName)
                  ? "email"
                  : type === "tel" ||
                      auto === "tel" ||
                      (/^phone(\s*number)?$/i.test(words) && !/device|type|extension|country|code/i.test(words)) ||
                      /(^|[-_[])phone(number|[-_]?num)?$/i.test(fieldName)
                    ? "phone"
                    : auto === "given-name"
                      ? "first name"
                      : auto === "family-name"
                        ? "last name"
                        : auto === "name" ||
                            /^(full |legal |your )?name$/i.test(words) ||
                            /_systemfield_name\b/i.test(fieldName)
                          ? "full name"
                          : type === "url" ||
                              (/linkedin|github|portfolio|website|url/i.test(words) &&
                                // A link field, not a question that mentions LinkedIn ("How do you find engineers who aren't active on LinkedIn?").
                                String(words).length <= 60 &&
                                !/^(how|what|why|when|which|where|who|describe|tell|explain)\b/i.test(String(words).trim()))
                            ? "url"
                            : element === "number"
                              ? "number"
                              : element === "date"
                                ? "date"
                                : "free text";
          add(
            {
              question: text,
              required: found.required || required([el]),
              element,
              answerStyle,
              maxLength: el.maxLength > 0 && el.maxLength < 100000 ? el.maxLength : null,
              placeholder: el.getAttribute("placeholder") || "",
              help: helpText(el),
              // An upload's file types: one that takes images only is a photo box (altv).
              accept: type === "file" ? String(el.getAttribute("accept") || "").slice(0, 200) : "",
              currentValue: type === "file" ? "" : String(el.value || ""),
              section: sectionOf(el),
            },
            [el],
          );
        }
      }

      // Rich-text editors (altv): a box under a text toolbar, contenteditable or an editor in its own
      // frame (iCIMS, Taleo, Breezy…): a cover letter, "Paste your resume", or a question. Long text.
      for (const editor of richEditors(doc, root)) {
        if (questions.length >= limit) break;
        if (claimed.has(editor.key)) continue;
        claim([editor.key]);
        const label = editorLabel(editor.key) || questionFor({ anchor: editor.key, members: [editor.key], profile, controls, root, group: false });
        add(
          {
            question: label.text,
            required: label.required || editor.key.getAttribute("aria-required") === "true" || Boolean(editor.key.closest("[aria-required='true']")),
            element: "long text",
            answerStyle: "free text",
            rich: true,
            currentValue: textOf(editor.body),
            section: sectionOf(editor.key),
          },
          [editor.key],
        );
      }
    }
    linkFollowUps(questions);
    return questions;
  }

  /**
   * A control of the page itself, not a question of the application (the forms survey, 2026-12-01):
   * a job board's filters (Rippling "All departments", Greenhouse "Department" / "Office", iCIMS
   * "Start your job search here"), a language picker, a job alert, "Current openings at …".
   */
  const SITE_CHROME =
    /^(all (departments|job types|locations|offices|teams|categories|countries|levels|workplace types)|display language|select language|choose language|start your job search here|search( for)? (jobs|openings|positions|careers|roles)|search by keyword|keywords?|current openings( at .*)?|open (positions|roles|jobs)( at .*)?|join .{1,40}|create a job alert.*|job alert.*|filter by .*|sort by .*|subscribe .*|distance|date posted|search job titles?|search by (location|title|keyword))$/i;
  function siteChrome(label) {
    const text = String(label || "").trim();
    return Boolean(text) && SITE_CHROME.test(text);
  }

  const EDITABLE = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

  /**
   * The form's rich-text editors: { key (the box, or its frame), body (where the text goes) }. Not one
   * inside another editor, a list or Autofill's own window; not a one-line box (a tag or search input).
   */
  function richEditors(doc, root) {
    const out = [];
    const scope = root || doc;
    for (const el of scope.querySelectorAll(EDITABLE)) {
      if (!isVisible(el) || el.parentElement?.closest(EDITABLE)) continue;
      if (el.closest("#betar-application-autofill, #jobmach-application-autofill, #jobstrike-application-autofill, [role='combobox'], [role='listbox'], [role='textbox'][aria-multiline='false']")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < 28 || rect.width < 140) continue;
      out.push({ key: el, body: el });
    }
    for (const frame of scope.querySelectorAll("iframe")) {
      let inner = null;
      try {
        inner = frame.contentDocument; // an editor's own frame is the page's (about:blank): readable
      } catch {
        inner = null;
      }
      if (!inner?.body || !isVisible(frame)) continue;
      if (inner.designMode === "on" || inner.body.isContentEditable) out.push({ key: frame, body: inner.body });
    }
    return out;
  }

  /**
   * An editor's question (altv's editorLabel): its own label ("Cover Letter *"), found around it — not
   * its toolbar's buttons (B I U), which are its nearest text. { text, required } or null.
   */
  function editorLabel(key) {
    const doc = key.ownerDocument;
    const named = (key.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => doc.getElementById(id))
      .filter(Boolean);
    if (named.length) {
      const text = named.map((node) => ownText(node)).join(" ").trim();
      if (usable(text)) return { text, required: named.some((node) => markedRequired(node)) };
    }
    const aria = (key.getAttribute("aria-label") || "").trim();
    if (usable(aria) && !/^(rich text|editor|text editor|editing area)/i.test(aria)) return { text: aria, required: false };
    let node = key;
    for (let depth = 0; depth < 5 && node.parentElement && node.parentElement !== doc.body; depth += 1) {
      node = node.parentElement;
      const label = [...node.querySelectorAll("label, legend, [class*='label' i], [class*='question' i], h2, h3, h4, h5, h6")].find(
        (candidate) => !candidate.contains(key) && !candidate.closest("[role='toolbar'], [class*='toolbar' i]") && usable(ownText(candidate)),
      );
      if (label) return { text: ownText(label), required: markedRequired(label) };
    }
    return null;
  }

  /** "Please explain your answer to the previous question.", "If yes, please describe…": refers to an earlier answer. */
  const FOLLOW_UP =
    /\b(previous question|question above|above question|answer above|explain (your|the) (answer|response|choice|selection)|if (yes|no|so|not)\b|if you (answered|selected|chose|checked|said)|please (explain|elaborate|specify)\W*$)/i;
  const CHOICE_ELEMENTS = new Set(["dropdown", "radio group", "checkbox group", "yes/no buttons"]);

  /**
   * Links each follow-up to the question it is about: the nearest choice question just before it
   * (at most two back), else the one right before. Sets followsUp (its id) and about (its words).
   */
  function linkFollowUps(questions) {
    questions.forEach((question, index) => {
      if (question.kind !== "question" || !/text/.test(question.element) || !FOLLOW_UP.test(question.question) || index === 0) return;
      const before = questions.slice(Math.max(0, index - 2), index).reverse();
      const parent = before.find((item) => CHOICE_ELEMENTS.has(item.element) && item.kind === "question") || questions[index - 1];
      if (!parent || parent.kind === "agreement") return;
      question.followsUp = parent.id;
      question.about = parent.question;
    });
  }

  /**
   * The form as a sample file, for adding a new ATS: typed values, hidden tokens, scripts and
   * styles are left out, and very long lists are cut to their first 10 entries.
   */
  function captureFormSample(doc = document) {
    const profile = ATS.find((item) => item.detect(doc)) || null;
    const root = rootOf(doc, profile);
    const out = [];
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const quote = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const VOID = new Set(["input", "br", "img", "hr", "meta", "link", "source", "area", "col", "wbr"]);
    const SKIP = new Set(["script", "style", "noscript", "svg", "link", "meta"]);
    const walk = (node) => {
      if (node.nodeType === 3) return void out.push(esc(node.nodeValue));
      if (
        node.nodeType !== 1 ||
        node.id === "betar-application-autofill" ||
        node.id === "jobmach-application-autofill" ||
        node.id === "jobstrike-application-autofill"
      ) {
        return;
      }
      const tagName = node.tagName.toLowerCase();
      if (SKIP.has(tagName) || node.matches(".select__menu")) return;
      let attrs = "";
      for (const attr of node.attributes) {
        const typed = attr.name === "value" && (tagName === "textarea" || (tagName === "input" && !/^(radio|checkbox|submit|button)$/i.test(node.type)));
        if (typed || attr.name === "style" || attr.name.startsWith("on") || attr.name === "data-betar-q") continue;
        attrs += ` ${attr.name}="${quote(attr.value)}"`;
      }
      out.push(`<${tagName}${attrs}>`);
      if (VOID.has(tagName)) return;
      if (node.shadowRoot) {
        out.push('<template shadowrootmode="open">');
        node.shadowRoot.childNodes.forEach(walk);
        out.push("</template>");
      }
      let kids = tagName === "textarea" ? [] : [...(tagName === "template" ? node.content.childNodes : node.childNodes)];
      if (node.matches("select, [role='listbox'], ul, ol") && node.children.length > 25) {
        const total = node.children.length;
        [...node.children].slice(0, 10).forEach(walk);
        out.push(`<!-- ${total - 10} more entries left out -->`);
        kids = [];
      }
      kids.forEach(walk);
      out.push(`</${tagName}>`);
    };
    walk(root);
    return `<!-- ${doc.location?.href || ""} -->\n${out.join("")}`;
  }

  /**
   * Workday posting API for this page. The questionnaire, when Workday includes one, is in that JSON.
   * Apply-step URLs drop everything from "/apply" onward so the request stays the job itself.
   */
  function workdayJobApiUrl(href) {
    let url;
    try {
      url = new URL(href);
    } catch (_error) {
      return "";
    }
    const tenant = url.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
    if (!tenant) return "";
    const parts = url.pathname.split("/").filter(Boolean);
    const jobAt = parts.findIndex((part) => part.toLowerCase() === "job");
    if (jobAt < 1) return "";
    const site = parts[jobAt - 1];
    if (!site || /^[a-z]{2}(?:-[a-z]{2})?$/i.test(site)) return "";
    let slug = parts.slice(jobAt + 1);
    const applyAt = slug.findIndex((part) => /^apply/i.test(part));
    if (applyAt >= 0) slug = slug.slice(0, applyAt);
    if (!slug.length) return "";
    const encoded = slug.map((part) => encodeURIComponent(decodeURIComponent(part))).join("/");
    return `${url.origin}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}/job/${encoded}`;
  }

  /** The step Workday is showing (progress or page title), or "". */
  function workdayStepLabel(doc) {
    const active = doc.querySelector?.('[data-automation-id="progressBarActiveStep"]');
    // DraftKings / many tenants: the step name is a label that is not "current step N of M".
    if (active) {
      const name = [...active.querySelectorAll("label")]
        .map((el) => String(el.textContent || "").replace(/\s+/g, " ").trim())
        .find((text) => text && !/^current step\b|^step \d+ of \d+/i.test(text));
      if (name) return name.slice(0, 80);
    }
    const el = doc.querySelector?.(
      '[data-automation-id="progressBar"] [aria-current="step"], [data-automation-id="pageHeaderTitleText"], [data-automation-id="pageHeaderTitle"], h3.css-1ylcaf3, [data-automation-id="applyFlowAutoFillPage"] h3',
    );
    return String(el?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function packageQuestionText(item) {
    if (!item || typeof item !== "object") return "";
    for (const key of ["body", "question", "label", "prompt", "text"]) {
      const value = item[key];
      if (typeof value === "string" && value.trim().length > 2) return value.replace(/\s+/g, " ").trim();
      const nested = value && typeof value === "object" ? value.descriptor || value.text || value.label : "";
      if (typeof nested === "string" && nested.trim().length > 2) return nested.replace(/\s+/g, " ").trim();
    }
    return "";
  }

  function packageOptionText(item) {
    if (typeof item === "string") return item.replace(/\s+/g, " ").trim();
    if (!item || typeof item !== "object") return "";
    return String(item.answerText || item.answer || item.label || item.descriptor || item.text || "").replace(/\s+/g, " ").trim();
  }

  /**
   * Application questions from a Workday job JSON. Only arrays named like "questions" count,
   * so the job description is not treated as a questionnaire. Empty when Workday sent none.
   */
  function workdayQuestionsFromPackage(data) {
    const found = [];
    const seen = new Set();
    const addAll = (items) => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        if (found.length >= 80) return;
        const text = packageQuestionText(item);
        const key = text.toLowerCase();
        if (!text || seen.has(key)) continue;
        const options = [];
        for (const name of ["possibleAnswers", "answers", "options", "answerOptions"]) {
          if (!Array.isArray(item[name])) continue;
          for (const option of item[name]) {
            const label = packageOptionText(option);
            if (label && !options.includes(label)) options.push(label);
          }
        }
        const type = String(item.type?.descriptor || item.type || item.questionType || "").toLowerCase();
        let element = "text";
        if (/text\s*area|long text|paragraph/.test(type)) element = "long text";
        else if (/checkbox|multi(?:ple)?[\s-]+select/.test(type)) element = "checkbox group";
        else if (options.length) element = "dropdown";
        seen.add(key);
        found.push({
          id: `pkg${found.length + 1}`,
          question: text.slice(0, 500),
          required: Boolean(item.required ?? item.isRequired),
          element,
          answerStyle: "",
          options: options.slice(0, 30),
          maxLength: null,
          placeholder: "",
          answer: "",
          currentValue: "",
          kind: "question",
        });
      }
    };
    const walk = (node, key) => {
      if (!node || typeof node !== "object" || found.length >= 80) return;
      if (Array.isArray(node)) {
        if (/questions?$/i.test(String(key || "")) && node.some((item) => packageQuestionText(item))) addAll(node);
        else node.forEach((item) => walk(item, key));
        return;
      }
      for (const [name, value] of Object.entries(node)) walk(value, name);
    };
    walk(data, "");
    return found;
  }

  window.JobStrikeFormScan = {
    scan,
    captureFormSample,
    looksLikeApplication,
    looksLikeApplicationDoc,
    hasGreenhouseEmbed,
    isYesNoList,
    tidy,
    ownText,
    optionLabel,
    comboValue,
    comboValues,
    isMultiCombo,
    untouchedFirst,
    isVisible,
    workdayJobApiUrl,
    workdayStepLabel,
    workdayQuestionsFromPackage,
  };
})();
