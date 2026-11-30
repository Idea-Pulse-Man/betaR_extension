/**
 * Detect ATS application-submit confirmation pages (not Submit clicks).
 * Tier A/B: Lever, Ashby, Greenhouse (hosted), Workday.
 * Returns { level: "auto"|"prompt"|"none", family, reason, message }.
 */
(function (global) {
  "use strict";

  function hostOf(href) {
    try {
      return new URL(String(href || "")).hostname.toLowerCase();
    } catch (_error) {
      return "";
    }
  }

  function pathOf(href) {
    try {
      return (new URL(String(href || "")).pathname || "").toLowerCase();
    } catch (_error) {
      return "";
    }
  }

  function familyFromHost(host) {
    if (!host) return "";
    if (/(^|\.)lever\.co$/.test(host)) return "lever";
    if (/(^|\.)ashbyhq\.com$/.test(host)) return "ashby";
    if (/(^|\.)greenhouse\.io$/.test(host)) return "greenhouse";
    if (/(^|\.)myworkdayjobs\.com$/.test(host) || /(^|\.)workday\.com$/.test(host)) return "workday";
    if (/(^|\.)workable\.com$/.test(host)) return "workable";
    if (/(^|\.)smartrecruiters\.com$/.test(host)) return "smartrecruiters";
    return "";
  }

  const FAMILY_PATTERNS = {
    lever: [
      { level: "auto", re: /\bThanks for applying!?\b/i, reason: "lever_thanks" },
      { level: "auto", re: /\bYour application has been submitted to\b/i, reason: "lever_submitted_to" },
      { level: "auto", re: /\bWe['’]ve received your application\b/i, reason: "lever_received" },
    ],
    ashby: [
      { level: "auto", re: /\bApplication Received\b/i, reason: "ashby_received" },
      { level: "auto", re: /\bApplication submitted\b/i, reason: "ashby_submitted" },
      // Juniper Square (2026-11-30): "Your application to Juniper Square was successfully submitted."
      { level: "auto", re: /\byour application to [^.!\n]{1,80}? was successfully submitted\b/i, reason: "ashby_successfully_submitted" },
      { level: "auto", re: /\bThank you for your application\b/i, reason: "ashby_thank_you" },
      { level: "prompt", re: /\bWe['’]ll be in touch soon\b|\bsomeone from our team will reach out\b/i, reason: "ashby_reach_out" },
    ],
    greenhouse: [
      { level: "auto", re: /\bApplication submitted!?\b/i, reason: "gh_submitted" },
      { level: "auto", re: /\bWe(?: have|['’]ve)\s+received your application\b/i, reason: "gh_received" },
      { level: "auto", re: /\bThanks? (?:so much )?for applying to\b/i, reason: "gh_thanks_for_applying" },
      { level: "prompt", re: /\bThank you for applying\b/i, reason: "gh_thank_you" },
    ],
    workday: [
      { level: "auto", re: /\bApplication complete\b/i, reason: "wd_complete" },
      { level: "auto", re: /\bYou have successfully (?:submitted|applied)\b/i, reason: "wd_success" },
      { level: "prompt", re: /\bThank you for considering a career\b/i, reason: "wd_considering" },
      { level: "prompt", re: /\bThank you for applying\b/i, reason: "wd_thank_you" },
    ],
    workable: [
      { level: "auto", re: /\bThank you for applying\b/i, reason: "workable_thank_you" },
      { level: "auto", re: /\bApplication (?:received|submitted)\b/i, reason: "workable_received" },
    ],
    smartrecruiters: [
      { level: "auto", re: /\bThank you for applying\b/i, reason: "sr_thank_you" },
      { level: "auto", re: /\bApplication (?:received|submitted)\b/i, reason: "sr_received" },
      { level: "prompt", re: /\bsuccessfully submitted\b/i, reason: "sr_success" },
    ],
  };

  /** Visible page text sample (keep small for speed). */
  function pageTextSample(doc, limit = 8000) {
    const root = doc?.body || doc?.documentElement;
    if (!root) return "";
    const raw = String(root.innerText || root.textContent || "").replace(/\s+/g, " ").trim();
    return raw.slice(0, limit);
  }

  /** Rough: still looks like an open application form (avoid mid-wizard false positives). */
  function looksLikeOpenForm(doc) {
    if (!doc?.querySelectorAll) return false;
    const inputs = doc.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea, select',
    );
    let visible = 0;
    for (const el of inputs) {
      if (visible >= 4) break;
      try {
        const style = doc.defaultView?.getComputedStyle?.(el);
        if (style && (style.display === "none" || style.visibility === "hidden")) continue;
        if (el.disabled || el.getAttribute("aria-hidden") === "true") continue;
        const rect = el.getBoundingClientRect?.();
        if (rect && (rect.width < 2 || rect.height < 2)) continue;
        visible += 1;
      } catch (_error) {
        visible += 1;
      }
    }
    return visible >= 4;
  }

  function matchPatterns(family, text) {
    const list = FAMILY_PATTERNS[family] || [];
    let best = null;
    for (const row of list) {
      if (!row.re.test(text)) continue;
      if (!best || (row.level === "auto" && best.level !== "auto")) best = row;
      else if (!best) best = row;
      if (best.level === "auto") break;
    }
    return best;
  }

  /**
   * @param {{ href?: string, text?: string, doc?: Document }} input
   * @returns {{ level: "auto"|"prompt"|"none", family: string, reason: string, message: string }}
   */
  function detect(input = {}) {
    const href = String(input.href || (typeof location !== "undefined" ? location.href : "") || "");
    const host = hostOf(href);
    const path = pathOf(href);
    const family = familyFromHost(host);
    if (!family) {
      return { level: "none", family: "", reason: "", message: "" };
    }

    const doc = input.doc || (typeof document !== "undefined" ? document : null);
    const text = String(input.text != null ? input.text : pageTextSample(doc) || "");

    // Lever success URL is very stable.
    if (family === "lever" && /\/thanks\/?$/.test(path)) {
      return {
        level: "auto",
        family,
        reason: "lever_thanks_url",
        message: "Lever confirmation page (/thanks)",
      };
    }

    const hit = matchPatterns(family, text);
    if (!hit) {
      return { level: "none", family, reason: "", message: "" };
    }

    // Still looks like a multi-field form → don't silent-auto (Workday mid-flow, etc.).
    if (hit.level === "auto" && looksLikeOpenForm(doc)) {
      return {
        level: "prompt",
        family,
        reason: `${hit.reason}_form_open`,
        message: `Possible ${family} confirmation, but the form still looks open`,
      };
    }

    const labels = {
      auto: `Submit confirmed (${family})`,
      prompt: `This may be a ${family} confirmation page`,
    };
    return {
      level: hit.level,
      family,
      reason: hit.reason,
      message: labels[hit.level] || hit.reason,
    };
  }

  const api = {
    detect,
    familyFromHost,
    pageTextSample,
    looksLikeOpenForm,
    FAMILY_PATTERNS,
  };

  global.JobStrikeAutofillConfirm = api;
  global.JobMachAutofillConfirm = api;
})(typeof self !== "undefined" ? self : globalThis);
