/**
 * Canonical job URL for duplicate matching (JobStrike / lib/job-url.ts parity).
 * Host + path only (no query/hash/protocol/www), with ATS aliases so apply-link
 * variants still match. Greenhouse embed /embed/job_app?for=&token= maps to
 * /{for}/jobs/{token}.
 */
(function (global) {
  "use strict";

  function greenhouseSegment(value) {
    return String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "");
  }

  function greenhouseEmbedPath(path, searchParams) {
    if (path !== "/embed/job_app") return path;
    const board = greenhouseSegment(searchParams.get("for"));
    const token = greenhouseSegment(searchParams.get("token"));
    if (board && token) return `/${board}/jobs/${token}`;
    const parts = [];
    if (board) parts.push(`for=${board}`);
    if (token) parts.push(`token=${token}`);
    if (!parts.length) return path;
    return `${path}?${parts.join("&")}`;
  }

  const FLOW_SUFFIX =
    /^(?:apply|application|applications|applymanually|autofillwithresume|usemylastapplication|login|signin|sign-in|sign_in|register|candidate|confirmation|thank-?you)$/i;

  function stripFlowSuffix(path) {
    const parts = path.split("/").filter(Boolean);
    while (parts.length > 1 && FLOW_SUFFIX.test(parts[parts.length - 1])) parts.pop();
    return parts.length ? `/${parts.join("/")}` : "/";
  }

  function normalizeAtsHostPath(host, path, searchParams) {
    if (
      host === "job-boards.greenhouse.io" ||
      host === "boards.greenhouse.io" ||
      /^job-boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host) ||
      /^boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host)
    ) {
      host = "boards.greenhouse.io";
    } else if (host.endsWith(".greenhouse.io")) {
      host = host.replace(/^job-boards\./, "boards.");
    }

    if (host === "boards.greenhouse.io") {
      path = greenhouseEmbedPath(path, searchParams);
    }

    if (/^jobs(?:\.[a-z0-9-]+)?\.lever\.co$/.test(host)) {
      host = "jobs.lever.co";
    }

    if (host === "app.ashbyhq.com" || host === "jobs.ashbyhq.com") {
      host = "jobs.ashbyhq.com";
    }

    if (host.includes("myworkdayjobs.com") || host.endsWith("workday.com")) {
      path = path.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/, "");
      if (!path) path = "/";
    }

    path = stripFlowSuffix(path);
    return { host, path };
  }

  /** Canonical key used for duplicate matching. */
  function jobLinkKey(url) {
    const raw = String(url || "").trim();
    if (!raw) return "";
    try {
      const parsed = new URL(raw);
      let host = parsed.hostname.toLowerCase();
      if (host.startsWith("www.")) host = host.slice(4);

      let path = parsed.pathname || "";
      try {
        path = decodeURIComponent(path);
      } catch (_error) {
        /* keep encoded path */
      }
      path = path.toLowerCase();
      if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);

      ({ host, path } = normalizeAtsHostPath(host, path, parsed.searchParams));
      return `${host}${path}`;
    } catch (_error) {
      return raw.toLowerCase();
    }
  }

  function jobLinksMatch(a, b) {
    const left = jobLinkKey(a);
    const right = jobLinkKey(b);
    if (!left || !right) return false;
    return left === right;
  }

  /**
   * URL variant useful when calling external APIs that ignore query strings.
   * Greenhouse embed becomes the public job URL.
   */
  function comparableJobUrl(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    const canonical = jobLinkKey(raw);
    if (!canonical) return raw;
    try {
      const parsed = new URL(raw);
      let host = parsed.hostname.toLowerCase();
      if (host.startsWith("www.")) host = host.slice(4);
      let path = (parsed.pathname || "").toLowerCase();
      if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
      const embedHost =
        host === "job-boards.greenhouse.io" ||
        host === "boards.greenhouse.io" ||
        /^job-boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host) ||
        /^boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host);
      if (
        embedHost &&
        path === "/embed/job_app" &&
        canonical !== `boards.greenhouse.io${path}`
      ) {
        return `https://${canonical}`;
      }
    } catch (_error) {
      /* keep original */
    }
    return raw;
  }

  global.JobMachJobLink = { jobLinkKey, jobLinksMatch, comparableJobUrl };
})(typeof self !== "undefined" ? self : globalThis);
