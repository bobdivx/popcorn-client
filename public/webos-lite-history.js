/* Suivi d'historique de l'app LG Lite. Chargé tôt, avant toute redirection du client. */
(function () {
  if (window.__popcornWebosHistory) return;
  window.__popcornWebosHistory = true;

  var SESSION_KEY = 'popcorn_webos_from_launcher';
  var INDEX_KEY = 'popcorn_webos_history_index';
  var RETURN_KEY = 'popcorn_webos_returning';
  var RETURN_STEPS = 'popcorn_webos_return_steps';
  var MARKER = 'popcorn_webos_lite';
  var MAX_RETURN_STEPS = 40;

  function readSession(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function writeSession(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) {}
  }
  function clearSession(key) {
    try { sessionStorage.removeItem(key); } catch (e) {}
  }

  function stripMarker() {
    try {
      var url = new URL(location.href);
      var changed = false;
      if (url.searchParams.get(MARKER) === '1') {
        writeSession(SESSION_KEY, '1');
        url.searchParams.delete(MARKER);
        changed = true;
      }
      if (url.hash === '#' + MARKER) {
        writeSession(SESSION_KEY, '1');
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

  function continueReturn() {
    if (readSession(RETURN_KEY) !== '1') return false;
    var steps = parseInt(readSession(RETURN_STEPS) || '0', 10) || 0;
    steps += 1;
    writeSession(RETURN_STEPS, String(steps));
    if (steps > MAX_RETURN_STEPS) {
      clearSession(RETURN_KEY);
      clearSession(RETURN_STEPS);
      return false;
    }
    try { history.back(); } catch (e) {}
    return true;
  }

  window.__popcornWebosReturning = readSession(RETURN_KEY) === '1';
  if (continueReturn()) {
    window.__popcornWebosReturning = true;
  }

  window.addEventListener('popstate', function () {
    if (readSession(RETURN_KEY) === '1') continueReturn();
  });

  if (readSession(SESSION_KEY) !== '1') return;

  function stateIndex() {
    var state = history.state;
    if (state && typeof state.popcornWebosIdx === 'number') return state.popcornWebosIdx;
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
    next.popcornWebosIdx = idx;
    try { history.replaceState(next, '', location.href); } catch (e) {}
    writeSession(INDEX_KEY, String(idx));
  }

  var current = stateIndex();
  if (current == null) {
    var stored = parseInt(readSession(INDEX_KEY) || '0', 10);
    if (isNaN(stored) || stored < 0) stored = 0;
    var navType = '';
    try {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      navType = nav && nav.type ? nav.type : '';
    } catch (e2) {}
    if (navType === 'back_forward' && stored > 0) current = stored;
    else current = stored + 1;
    stamp(current);
  } else {
    writeSession(INDEX_KEY, String(current));
  }

  var origPush = history.pushState;
  var origReplace = history.replaceState;
  history.pushState = function (state, title, url) {
    var idx = (stateIndex() || parseInt(readSession(INDEX_KEY) || '1', 10) || 1) + 1;
    var next = cloneState(state);
    next.popcornWebosIdx = idx;
    var result = origPush.call(history, next, title, url);
    writeSession(INDEX_KEY, String(idx));
    return result;
  };
  history.replaceState = function (state, title, url) {
    var idx = stateIndex();
    if (idx == null) idx = parseInt(readSession(INDEX_KEY) || '1', 10) || 1;
    var next = cloneState(state);
    next.popcornWebosIdx = idx;
    var result = origReplace.call(history, next, title, url);
    writeSession(INDEX_KEY, String(idx));
    return result;
  };

  window.__popcornWebosFirstEntry = function () {
    var idx = stateIndex();
    if (idx == null) idx = parseInt(readSession(INDEX_KEY) || '0', 10) || 0;
    return idx === 1;
  };

  window.__popcornReturnToLauncher = function () {
    writeSession(RETURN_KEY, '1');
    writeSession(RETURN_STEPS, '0');
    window.__popcornWebosReturning = true;
    try {
      history.back();
    } catch (e) {
      clearSession(RETURN_KEY);
      clearSession(RETURN_STEPS);
      window.__popcornWebosReturning = false;
      return false;
    }
    setTimeout(function () {
      if (readSession(RETURN_KEY) === '1' && (location.protocol === 'http:' || location.protocol === 'https:')) {
        clearSession(RETURN_KEY);
        clearSession(RETURN_STEPS);
        window.__popcornWebosReturning = false;
      }
    }, 10000);
    return true;
  };
})();
