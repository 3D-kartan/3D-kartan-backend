// public-admin/session-keepalive.js
//
// Keeps the admin session alive while somebody is really working on the page,
// and only then.
//
// Why: the form builder works in the browser for a long time without calling
// the server, so the session could end (idle limit) in the middle of the work
// and the next save would fail. Every request to GET /auth/me renews the idle
// time on the server.
//
// What it does NOT do:
//   - It does not ping when nothing has happened on the page since the last
//     ping, so a forgotten tab is not kept alive and ends by itself.
//   - It does not extend the maximum age of the session (SESSION_MAX_HOURS).
//     That is counted from login on the server. Instead the page is warned
//     shortly before it ends.
//   - It does not change anything on the server: it is a GET request.
//
// A request that answers 401 or 403 ends the keep-alive and calls onEnded.
// Network errors and server errors are ignored; the next round tries again.
(function (root) {
  "use strict";

  const ACTIVITY_EVENTS = ["click", "mousemove", "keydown", "touchstart", "scroll"];
  const MAX_INTERVAL_MS = 5 * 60 * 1000;
  const MIN_INTERVAL_MS = 30 * 1000;
  const WARN_BEFORE_END_MS = 5 * 60 * 1000;

  /**
   * @param {object} options
   * @param {string} options.url - GET endpoint that renews the session.
   * @param {(status: number) => void} options.onEnded - The session is over.
   * @param {(endsAt: Date) => void} [options.onEndingSoon] - Called once,
   *   shortly before the maximum age of the session ends it.
   * @returns {{stop: () => void}}
   */
  function startSessionKeepAlive({ url, onEnded, onEndingSoon }) {
    // The page was just opened by somebody, so the first round counts.
    let active = true;
    let stopped = false;
    let warned = false;
    let intervalMs = MAX_INTERVAL_MS;
    let timer = null;

    const markActive = () => {
      active = true;
    };

    ACTIVITY_EVENTS.forEach((name) =>
      root.addEventListener(name, markActive, { passive: true })
    );

    function stop() {
      stopped = true;
      if (timer !== null) root.clearTimeout(timer);
      ACTIVITY_EVENTS.forEach((name) => root.removeEventListener(name, markActive));
    }

    function learnFrom(info) {
      if (info && Number.isFinite(info.idleMinutes) && info.idleMinutes > 0) {
        // Several rounds per idle period, so one missed round does not end it.
        const wanted = (info.idleMinutes * 60 * 1000) / 3;
        intervalMs = Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, wanted));
      }

      const endsAt = new Date(info?.expiresAt);
      if (
        !warned &&
        onEndingSoon &&
        !Number.isNaN(endsAt.getTime()) &&
        endsAt.getTime() - Date.now() <= WARN_BEFORE_END_MS
      ) {
        warned = true;
        onEndingSoon(endsAt);
      }
    }

    async function round() {
      if (stopped) return;

      if (active) {
        active = false;

        try {
          const res = await root.fetch(url, {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            headers: { Accept: "application/json" }
          });

          if (res.status === 401 || res.status === 403) {
            stop();
            onEnded(res.status);
            return;
          }

          if (res.ok) {
            const body = await res.json().catch(() => null);
            learnFrom(body?.session);
          }
        } catch (_) {
          // Network problem: the user was active, so try again next round.
          active = true;
        }
      }

      if (!stopped) timer = root.setTimeout(round, intervalMs);
    }

    round();

    return { stop };
  }

  root.startSessionKeepAlive = startSessionKeepAlive;
})(typeof window !== "undefined" ? window : globalThis);
