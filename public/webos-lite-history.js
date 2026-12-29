/* Suivi d'historique de l'app LG Lite. Chargé tôt, avant toute redirection du client. */
(function () {
  if (window.__popcornWebosHistory) return;
  window.__popcornWebosHistory = true;

  var SESSION_KEY = 'popcorn_webos_from_launcher';
  var LAUNCHER_IDX_KEY = 'popcorn_webos_launcher_index';
  var INDEX_KEY = 'popcorn_webos_history_index';
  var RETURN_KEY = 'popcorn_webos_returning';
  var RETURN_STEPS = 'popcorn_webos_return_steps';
  var MARKER = 'popcorn_webos_lite';
  var LAUNCHER_IDX_PARAM = 'popcorn_webos_idx';
  var MAX_RETURN_STEPS = 40;
  var ERROR_TEXT = 'Impossible de revenir à l’écran d’adresse. Fermez l’application Popcornn, puis rouvrez-la.';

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

  function stripMarker() {
    try {
      var url = new URL(location.href);
      var changed = false;
      if (url.searchParams.get(MARKER) === '1') {
        writeSession(SESSION_KEY, '1');
        clearReturnFlags();
        var rawIdx = url.searchParams.get(LAUNCHER_IDX_PARAM);
        var launcherIdx = parseInt(rawIdx || '', 10);
        if (!isNaN(launcherIdx) && launcherIdx >= 0) writeSession(LAUNCHER_IDX_KEY, String(launcherIdx));
        url.searchParams.delete(MARKER);
        url.searchParams.delete(LAUNCHER_IDX_PARAM);
        changed = true;
      }
      if (url.hash === '#' + MARKER) {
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
  }

  stripMarker();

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

  function stamp(idx) {
    var next = cloneState(history.state);
    next.popcornWebosAbs = idx;
    try { history.replaceState(next, '', location.href); } catch (e) {}
    writeSession(INDEX_KEY, String(idx));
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

  function continueWalk() {
    if (readSession(RETURN_KEY) !== '1') return false;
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
    setTimeout(function () {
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
    if (idx != null) writeSession(INDEX_KEY, String(idx));
  });

  if (readSession(SESSION_KEY) !== '1') return;

  var current = stateIndex();
  if (current == null && navType() !== 'back_forward') {
    current = history.length - 1;
    if (current < 0) current = 0;
    stamp(current);
  } else if (current != null) {
    writeSession(INDEX_KEY, String(current));
  }

  var origPush = history.pushState;
  var origReplace = history.replaceState;
  history.pushState = function (state, title, url) {
    var result = origPush.call(history, state, title, url);
    var idx = history.length - 1;
    if (idx < 0) idx = 0;
    var next = cloneState(history.state);
    next.popcornWebosAbs = idx;
    try { origReplace.call(history, next, '', location.href); } catch (e) {}
    writeSession(INDEX_KEY, String(idx));
    return result;
  };
  history.replaceState = function (state, title, url) {
    var idx = stateIndex();
    var next = cloneState(state);
    if (idx != null) next.popcornWebosAbs = idx;
    var result = origReplace.call(history, next, title, url);
    if (idx != null) writeSession(INDEX_KEY, String(idx));
    return result;
  };

  function launcherIndex() {
    var raw = readSession(LAUNCHER_IDX_KEY);
    var idx = parseInt(raw || '', 10);
    return isNaN(idx) ? null : idx;
  }

  window.__popcornWebosFirstEntry = function () {
    var launcher = launcherIndex();
    var idx = stateIndex();
    if (launcher == null || idx == null) return false;
    return idx === launcher + 1;
  };

  window.__popcornReturnToLauncher = function () {
    var launcher = launcherIndex();
    var idx = stateIndex();
    if (launcher == null || idx == null || idx <= launcher) {
      return startWalk();
    }
    var delta = launcher - idx;
    try {
      history.go(delta);
    } catch (e) {
      return startWalk();
    }
    setTimeout(function () {
      if (location.protocol === 'http:' || location.protocol === 'https:') startWalk();
    }, 700);
    return true;
  };
})();
