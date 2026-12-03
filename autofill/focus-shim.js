/**
 * Focus in a window that isn't in front (betaR 2.6.8).
 *
 * When 2-3 applications run side by side, only one Chrome window has the focus. In the others, el.focus()
 * moves the cursor but the browser holds the focus / blur / focusin / focusout events back until the
 * window comes to the front. react-select (Greenhouse's lists) closes its menu and keeps a choice on
 * those events, so there betaR's lists stayed open, two menus showed at once and choices went to the
 * wrong list (the user, 2026-12-03: Gender open over a Yes/No list; "Yes" shown, still "This field is
 * required"; sponsorship ended up "Yes").
 *
 * While this page has no focus, focus() and blur() fire those events themselves, as they would in the
 * front window. With the focus (a person working in the window) nothing changes.
 *
 * Loaded twice, as focus-shim.js and its copy focus-shim-page.js (Chrome puts one file in a page only once):
 * in the page's own world (the site's own focus() calls, such as react-select's) and in
 * betaR's world (betaR's calls): each world has its own copy of HTMLElement.prototype.
 */
(function () {
  if (window.__betaRFocusShim) return;
  window.__betaRFocusShim = true;

  const proto = HTMLElement.prototype;
  const nativeFocus = proto.focus;
  const nativeBlur = proto.blur;

  /** The focused element, inside shadow roots too (betaR's own panel is one). */
  const activeIn = (doc) => {
    let active = doc.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };

  const fire = (el, type, related, bubbles) => {
    try {
      const View = el.ownerDocument?.defaultView?.FocusEvent || FocusEvent;
      el.dispatchEvent(new View(type, { bubbles, composed: true, relatedTarget: related || null }));
    } catch (_error) {
      /* a detached element */
    }
  };

  const unfocused = (doc) => {
    try {
      return Boolean(doc) && !doc.hasFocus();
    } catch (_error) {
      return false;
    }
  };

  proto.focus = function focus(...args) {
    const doc = this.ownerDocument;
    if (!unfocused(doc)) return nativeFocus.apply(this, args);
    const before = activeIn(doc);
    const out = nativeFocus.apply(this, args);
    if (activeIn(doc) === this && before !== this) {
      if (before && before !== doc.body && before.isConnected) {
        fire(before, "blur", this, false);
        fire(before, "focusout", this, true);
      }
      fire(this, "focus", before, false);
      fire(this, "focusin", before, true);
    }
    return out;
  };

  proto.blur = function blur() {
    const doc = this.ownerDocument;
    if (!unfocused(doc)) return nativeBlur.call(this);
    const was = activeIn(doc) === this;
    nativeBlur.call(this);
    if (was) {
      fire(this, "blur", null, false);
      fire(this, "focusout", null, true);
    }
  };
})();
