/**
 * Canonical job URL for duplicate matching (extension copy of lib/job-url.ts).
 * Compares host + path only (no query, hash, protocol, or www),
 * with ATS host/path aliases so common apply-link variants still match.
 * Greenhouse embed forms are the exception: /embed/job_app?for=&token=
 * is the same job as /{for}/jobs/{token}.
 */
(function (global) {
  function greenhouseSegment(value) {
    return String(value ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '');
  }

  function greenhouseEmbedPath(path, searchParams) {
    if (path !== '/embed/job_app') return path;
    const board = greenhouseSegment(searchParams.get('for'));
    const token = greenhouseSegment(searchParams.get('token'));
    if (board && token) return `/${board}/jobs/${token}`;
    const parts = [];
    if (board) parts.push(`for=${board}`);
    if (token) parts.push(`token=${token}`);
    if (!parts.length) return path;
    return `${path}?${parts.join('&')}`;
  }

  function normalizeAtsHostPath(host, path, searchParams) {
    // Greenhouse: boards.*, job-boards.*, and regional hosts (job-boards.eu.greenhouse.io).
    if (
      host === 'job-boards.greenhouse.io' ||
      host === 'boards.greenhouse.io' ||
      /^job-boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host) ||
      /^boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host)
    ) {
      host = 'boards.greenhouse.io';
    } else if (host.endsWith('.greenhouse.io')) {
      host = host.replace(/^job-boards\./, 'boards.');
    }

    if (host === 'boards.greenhouse.io') {
      path = greenhouseEmbedPath(path, searchParams);
    }

    // Lever regional hosts (jobs.eu.lever.co, jobs.lever.co) share the same path shape.
    if (/^jobs(?:\.[a-z0-9-]+)?\.lever\.co$/.test(host)) {
      host = 'jobs.lever.co';
    }

    // Ashby sometimes serves app.ashbyhq.com vs jobs.ashbyhq.com with same path.
    if (host === 'app.ashbyhq.com' || host === 'jobs.ashbyhq.com') {
      host = 'jobs.ashbyhq.com';
    }

    // Workday locale prefixes (/en-us/, /en-gb/, etc.) are often optional in apply links.
    if (host.includes('myworkdayjobs.com') || host.endsWith('workday.com')) {
      path = path.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/, '');
      if (!path) path = '/';
    }

    // Drop trailing apply / application / login steps so posting vs form URLs match on any ATS.
    path = stripFlowSuffix(path);

    return { host, path };
  }

  var FLOW_SUFFIX =
    /^(?:apply|application|applications|applymanually|autofillwithresume|usemylastapplication|login|signin|sign-in|sign_in|register|candidate|confirmation|thank-?you)$/i;

  function stripFlowSuffix(path) {
    var parts = path.split('/').filter(Boolean);
    while (parts.length > 1 && FLOW_SUFFIX.test(parts[parts.length - 1])) parts.pop();
    return parts.length ? '/' + parts.join('/') : '/';
  }

  function canonicalJobUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';

    try {
      const parsed = new URL(raw);
      let host = parsed.hostname.toLowerCase();
      if (host.startsWith('www.')) host = host.slice(4);

      let path = parsed.pathname || '';
      try {
        path = decodeURIComponent(path);
      } catch (_) {
        /* keep encoded path */
      }
      path = path.toLowerCase();
      if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

      ({ host, path } = normalizeAtsHostPath(host, path, parsed.searchParams));

      return `${host}${path}`;
    } catch (_) {
      return '';
    }
  }

  function jobLinksMatch(a, b) {
    const left = canonicalJobUrl(a);
    const right = canonicalJobUrl(b);
    if (!left || !right) return false;
    return left === right;
  }

  /**
   * URL sent to the duplicate API.
   * Greenhouse /embed/job_app?for=&token= becomes the public job URL so a
   * server that still ignores query strings can tell those jobs apart.
   */
  function comparableJobUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const canonical = canonicalJobUrl(raw);
    if (!canonical) return raw;
    try {
      const parsed = new URL(raw);
      let host = parsed.hostname.toLowerCase();
      if (host.startsWith('www.')) host = host.slice(4);
      let path = (parsed.pathname || '').toLowerCase();
      if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
      const embedHost =
        host === 'job-boards.greenhouse.io' ||
        host === 'boards.greenhouse.io' ||
        /^job-boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host) ||
        /^boards(?:\.[a-z0-9-]+)?\.greenhouse\.io$/.test(host);
      if (
        embedHost &&
        path === '/embed/job_app' &&
        canonical !== `boards.greenhouse.io${path}`
      ) {
        return `https://${canonical}`;
      }
    } catch (_) {
      /* keep the original link */
    }
    return raw;
  }

  /** Autofill bootstrap: ResumeDB open/copy links use `#js=<applicationId>`. */
  var AUTOFILL_PIN_HASH = /^#?js=(\d+)$/i;

  function readAutofillPin(href) {
    try {
      var hash = new URL(String(href || ''), 'https://example.com').hash || '';
      var match = AUTOFILL_PIN_HASH.exec(hash);
      if (!match) return null;
      var id = Number(match[1]);
      return Number.isFinite(id) && id > 0 ? id : null;
    } catch (_) {
      return null;
    }
  }

  function withAutofillPin(jobLink, applicationId) {
    var id = Number(applicationId);
    if (!Number.isFinite(id) || id <= 0) return String(jobLink || '').trim();
    try {
      var url = new URL(String(jobLink || '').trim());
      url.hash = '';
      return `${url.toString()}#js=${id}`;
    } catch (_) {
      var raw = String(jobLink || '').trim().replace(/#js=\d+$/i, '').replace(/#$/, '');
      return raw ? `${raw}#js=${id}` : '';
    }
  }

  /** Remove `#js=` from the address bar without reloading (Autofill claim). */
  function stripAutofillPinFromLocation() {
    if (typeof location === 'undefined' || typeof history === 'undefined') return false;
    if (!readAutofillPin(location.href)) return false;
    try {
      var next = new URL(location.href);
      next.hash = '';
      history.replaceState(history.state, '', `${next.pathname}${next.search}`);
      return true;
    } catch (_) {
      return false;
    }
  }

  global.SmartJobJobUrl = {
    canonicalJobUrl,
    jobLinksMatch,
    comparableJobUrl,
    readAutofillPin,
    withAutofillPin,
    stripAutofillPinFromLocation,
  };
})(typeof window !== 'undefined' ? window : self);
