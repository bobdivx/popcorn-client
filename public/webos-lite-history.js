/* Suivi d'historique de l'app LG Lite. Chargé tôt, avant toute redirection du client. */
(function () {
  if (window.__popcornWebosHistory) return;
  window.__popcornWebosHistory = true;

  var SESSION_KEY = 'popcorn_webos_from_launcher';
  var LAUNCHER_IDX_KEY = 'popcorn_webos_launcher_index';
  var INDEX_KEY = 'popcorn_webos_history_index';
  var LENGTH_KEY = 'popcorn_webos_history_length';
  var REPLACE_KEY = 'popcorn_webos_replacing';
  var ROOT_KEY = 'popcorn_webos_root_index';
  var RETURN_KEY = 'popcorn_webos_returning';
  var RETURN_STEPS = 'popcorn_webos_return_steps';
  var DEMO_EXIT_KEY = 'popcorn_webos_demo_exit';
  var MARKER = 'popcorn_webos_lite';
  var LAUNCHER_IDX_PARAM = 'popcorn_webos_idx';
  var MAX_RETURN_STEPS = 40;
  var JUMP_FALLBACK_MS = 4000;
  var ERROR_TEXT = 'Impossible de revenir à l’écran d’adresse. Fermez l’application Popcornn, puis rouvrez-la.';
  var fallbackTimer = null;

  function readSession(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function writeSession(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) {}
  }
  function clearSession(key) {
    try { sessionStorage.removeItem(key); } catch (e) {}
  }
  function clearReturnFlags() {
    clearSession(RETURN_KEY);
    clearSession(RETURN_STEPS);
    window.__popcornWebosReturning = false;
  }
  function cancelFallback() {
    if (fallbackTimer != null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function stripMarker() {
    var sawMarker = false;
    try {
      var url = new URL(location.href);
      var changed = false;
      if (url.searchParams.get(MARKER) === '1') {
        sawMarker = true;
        writeSession(SESSION_KEY, '1');
        clearReturnFlags();
        clearSession(INDEX_KEY);
        clearSession(LENGTH_KEY);
        clearSession(ROOT_KEY);
        var rawIdx = url.searchParams.get(LAUNCHER_IDX_PARAM);
        var launcherIdx = parseInt(rawIdx || '', 10);
        if (!isNaN(launcherIdx) && launcherIdx >= 0) writeSession(LAUNCHER_IDX_KEY, String(launcherIdx));
        url.searchParams.delete(MARKER);
        url.searchParams.delete(LAUNCHER_IDX_PARAM);
        changed = true;
      }
      if (url.hash === '#' + MARKER) {
        sawMarker = true;
        writeSession(SESSION_KEY, '1');
        clearReturnFlags();
        url.hash = '';
        changed = true;
      }
      if (changed) {
        var next = url.pathname + url.search + url.hash;
        history.replaceState(history.state, '', next);
      }
    } catch (e) {}
    return sawMarker;
  }

  var freshLaunch = stripMarker();
  var replacingOnLoad = readSession(REPLACE_KEY) === '1';
  clearSession(REPLACE_KEY);

  function onLandingScreen() {
    var path = (location.pathname || '/').replace(/\/+$/, '') || '/';
    return path === '/setup' || path.indexOf('/setup/') === 0 || path === '/login' || path.indexOf('/login/') === 0;
  }

  function finishDemoExit() {
    var target = readSession(DEMO_EXIT_KEY);
    if (!target) return false;
    clearSession(DEMO_EXIT_KEY);
    // La première entrée client est déjà l'écran d'arrivée : Retour doit viser le lanceur,
    // sans une redirection / → /setup qui rajoute une étape.
    if (onLandingScreen()) return false;
    writeSession(REPLACE_KEY, '1');
    try { location.replace(target); } catch (e) { location.href = target; }
    return true;
  }

  if (finishDemoExit()) return;
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) finishDemoExit();
  });

  function navType() {
    try {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      return nav && nav.type ? nav.type : '';
    } catch (e) {
      return '';
    }
  }

  function stateIndex() {
    var state = history.state;
    if (state && typeof state.popcornWebosAbs === 'number') return state.popcornWebosAbs;
    return null;
  }

  function cloneState(state) {
    var next = {};
    if (state && typeof state === 'object') {
      for (var key in state) {
        if (Object.prototype.hasOwnProperty.call(state, key)) next[key] = state[key];
      }
    }
    return next;
  }

  function saveSnapshot(idx) {
    if (typeof idx !== 'number' || idx < 0) return;
    writeSession(INDEX_KEY, String(idx));
    writeSession(LENGTH_KEY, String(history.length));
  }

  function stamp(idx) {
    var next = cloneState(history.state);
    next.popcornWebosAbs = idx;
    try { history.replaceState(next, '', location.href); } catch (e) {}
    saveSnapshot(idx);
  }

  function showReturnError() {
    function paint() {
      if (!document.body || document.getElementById('popcorn-webos-return-error')) return;
      var el = document.createElement('div');
      el.id = 'popcorn-webos-return-error';
      el.setAttribute('role', 'alert');
      el.textContent = ERROR_TEXT;
      el.style.cssText = 'position:fixed;left:24px;right:24px;bottom:24px;z-index:99999;padding:16px 20px;background:#2c2c2e;color:#fff;font:22px sans-serif;border-radius:12px;';
      document.body.appendChild(el);
    }
    if (document.body) paint();
    else document.addEventListener('DOMContentLoaded', paint);
  }

  function launcherIndex() {
    var raw = readSession(LAUNCHER_IDX_KEY);
    var idx = parseInt(raw || '', 10);
    return isNaN(idx) ? null : idx;
  }

  function continueWalk() {
    if (readSession(RETURN_KEY) !== '1') return false;
    var launcher = launcherIndex();
    var idx = stateIndex();
    if (launcher != null && idx != null && idx <= launcher) {
      clearReturnFlags();
      return false;
    }
    var steps = parseInt(readSession(RETURN_STEPS) || '0', 10) || 0;
    steps += 1;
    writeSession(RETURN_STEPS, String(steps));
    if (steps > MAX_RETURN_STEPS) {
      clearReturnFlags();
      showReturnError();
      return false;
    }
    try { history.back(); } catch (e) {}
    return true;
  }

  function startWalk() {
    writeSession(RETURN_KEY, '1');
    writeSession(RETURN_STEPS, '0');
    window.__popcornWebosReturning = true;
    try { history.back(); } catch (e) {
      clearReturnFlags();
      showReturnError();
      return false;
    }
    fallbackTimer = setTimeout(function () {
      fallbackTimer = null;
      if (readSession(RETURN_KEY) === '1' && (location.protocol === 'http:' || location.protocol === 'https:')) {
        clearReturnFlags();
        showReturnError();
      }
    }, 10000);
    return true;
  }

  window.__popcornWebosReturning = readSession(RETURN_KEY) === '1';
  if (window.__popcornWebosReturning && continueWalk()) {
    window.__popcornWebosReturning = true;
  }

  window.addEventListener('popstate', function () {
    if (readSession(RETURN_KEY) === '1') continueWalk();
    var idx = stateIndex();
    if (idx != null) saveSnapshot(idx);
  });
  window.addEventListener('pagehide', function () {
    cancelFallback();
    var idx = stateIndex();
    if (idx != null) saveSnapshot(idx);
  });
  window.addEventListener('beforeunload', cancelFallback);

  if (readSession(SESSION_KEY) !== '1') return;

  function resolveIndex() {
    var stamped = stateIndex();
    if (stamped != null) return stamped;
    var prevIdx = parseInt(readSession(INDEX_KEY) || '', 10);
    var prevLen = parseInt(readSession(LENGTH_KEY) || '', 10);
    var len = history.length;
    if (!freshLaunch && !isNaN(prevIdx) && !isNaN(prevLen)) {
      if (replacingOnLoad || (len === prevLen && len > prevIdx + 2)) return prevIdx;
      if (len === prevIdx + 2) return prevIdx + 1;
    }
    if (navType() === 'back_forward' && !isNaN(prevIdx)) return prevIdx;
    if (len < 1) return 0;
    return len - 1;
  }

  var current = resolveIndex();
  if (current == null) current = Math.max(0, history.length - 1);
  var launcher = launcherIndex();
  if (launcher != null && current < launcher) current = launcher;
  stamp(current);
  if (freshLaunch || readSession(ROOT_KEY) == null) writeSession(ROOT_KEY, String(current));

  var origPush = history.pushState;
  var origReplace = history.replaceState;
  history.pushState = function (state, title, url) {
    var prev = stateIndex();
    clearSession(REPLACE_KEY);
    var result = origPush.call(history, state, title, url);
    var idx = prev != null ? prev + 1 : history.length - 1;
    if (idx < 0) idx = 0;
    var next = cloneState(history.state);
    next.popcornWebosAbs = idx;
    try { origReplace.call(history, next, '', location.href); } catch (e) {}
    saveSnapshot(idx);
    return result;
  };
  history.replaceState = function (state, title, url) {
    var idx = stateIndex();
    var next = cloneState(state);
    if (idx != null) next.popcornWebosAbs = idx;
    var result = origReplace.call(history, next, title, url);
    if (idx != null) saveSnapshot(idx);
    return result;
  };

  window.__popcornMarkHistoryReplace = function () {
    var idx = stateIndex();
    if (idx != null) saveSnapshot(idx);
    writeSession(REPLACE_KEY, '1');
  };

  window.__popcornWebosFirstEntry = function () {
    var idx = stateIndex();
    var root = parseInt(readSession(ROOT_KEY) || '', 10);
    var launch = launcherIndex();
    if (idx == null) return false;
    if (!isNaN(root) && idx === root) return true;
    if (launch != null && idx === launch + 1) return true;
    return false;
  };

  /**
   * Sortie de démo en session LG Lite : revenir à la première entrée client,
   * puis la remplacer par l'accueil. Sinon Retour rouvre /demo puis le dashboard.
   */
  window.__popcornExitDemoToLanding = function (url) {
    var target = url || (location.origin + '/');
    var root = parseInt(readSession(ROOT_KEY) || '', 10);
    var idx = stateIndex();
    if (readSession(SESSION_KEY) === '1' && !isNaN(root) && idx != null && idx > root) {
      writeSession(DEMO_EXIT_KEY, target);
      try {
        history.go(root - idx);
        return true;
      } catch (e) {
        clearSession(DEMO_EXIT_KEY);
      }
    }
    writeSession(REPLACE_KEY, '1');
    try { location.replace(target); } catch (e2) { location.href = target; }
    return true;
  };

  window.__popcornReturnToLauncher = function () {
    var launch = launcherIndex();
    var idx = stateIndex();
    writeSession(RETURN_KEY, '1');
    window.__popcornWebosReturning = true;
    if (launch == null || idx == null || idx <= launch) {
      return startWalk();
    }
    var delta = launch - idx;
    if (delta >= 0) return startWalk();
    try {
      history.go(delta);
    } catch (e) {
      return startWalk();
    }
    cancelFallback();
    fallbackTimer = setTimeout(function () {
      fallbackTimer = null;
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
      var now = stateIndex();
      if (launch != null && now != null && now <= launch) {
        clearReturnFlags();
        return;
      }
      startWalk();
    }, JUMP_FALLBACK_MS);
    return true;
  };
})();
