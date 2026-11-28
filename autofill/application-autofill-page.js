/**
 * Application Autofill: tells the dialog when an application page is ready to be filled.
 *
 * Runs in the page's own world (manifest "world": "MAIN"), because only there can it see whether
 * React has taken over the form. Some sites (Greenhouse's job boards) send the form as plain HTML
 * first and let React take it over seconds later; anything filled before that is wiped. This marks
 * <html data-jobstrike-page="…">:
 *   loading  the page was sent to be taken over by React, and that hasn't happened yet
 *   live     React has taken over the form
 *   plain    nothing to wait for (a plain form, or one React builds in the browser)
 * It reads only; it never touches the form. The dialog (application-autofill.js) waits while it says
 * "loading", for at most 30 seconds.
 */
(function () {
  if (window.__jobstrikePageWatch) return;
  window.__jobstrikePageWatch = true;

  /** The page was rendered on the server for React to take over (Remix, React Router, Next.js). */
  const serverRendered = () =>
    Boolean(window.__remixContext || window.__reactRouterContext || window.__NEXT_DATA__ || document.getElementById("__NEXT_DATA__"));

  /** React has attached itself to the form's fields. */
  const reactLive = () => {
    const fields = document.querySelectorAll("form input:not([type=hidden]), form select, form textarea, input[role='combobox']");
    for (const field of fields) {
      for (const key of Object.keys(field)) if (key.startsWith("__react")) return true;
    }
    return false;
  };

  const started = Date.now();
  const tick = () => {
    // Looked up each time: run early, the page's <html> may not exist yet.
    const root = document.documentElement;
    const state = reactLive() ? "live" : serverRendered() ? "loading" : "plain";
    if (root && root.getAttribute("data-jobstrike-page") !== state) root.setAttribute("data-jobstrike-page", state);
    // Keep watching while it may still change: a page can turn out to be React's a little later.
    if (state === "live" || Date.now() - started > 60000) return;
    setTimeout(tick, 200);
  };
  tick();
})();
