/* Suivi d'historique de l'app LG Lite. Chargé tôt, avant toute redirection du client. */
(function () {
  if (window.__popcornWebosHistory) return;
  window.__popcornWebosHistory = true;

  var SESSION_KEY = 'popcorn_webos_from_launcher';
  var INDEX_KEY = 'popcorn_webos_history_index';
  var WINDOW_NAME = 'popcorn-webos-launcher';
  var HANDOFF = 'popcorn-webos-client';

  function readSession(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function writeSession(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) {}
  }

  try {
    if (window.parent !== window || window.name === WINDOW_NAME || (window.name && window.name.indexOf(HANDOFF) !== -1)) {
      writeSession(SESSION_KEY, '1');
    }
  } catch (e) {}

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

  function stamp(idx, replace) {
    var next = cloneState(history.state);
    next.popcornWebosIdx = idx;
    try {
      if (replace) history.replaceState(next, '', location.href);
      else history.pushState(next, '', location.href);
    } catch (e) {}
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
    if (window.name === WINDOW_NAME && stored === 0) {
      current = 1;
    } else if (navType === 'back_forward' && stored > 0) {
      current = stored;
    } else {
      current = stored + 1;
    }
    stamp(current, true);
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

  window.addEventListener('popstate', function () {
    var idx = stateIndex();
    if (idx != null) writeSession(INDEX_KEY, String(idx));
  });

  window.__popcornWebosEmbedded = window.parent !== window;
  window.__popcornReturnToLauncher = function (clientUrl) {
    if (window.parent === window) return false;
    try {
      window.parent.postMessage({
        source: HANDOFF,
        clientUrl: clientUrl || location.origin,
        configure: true
      }, '*');
      return true;
    } catch (e) {
      return false;
    }
  };
  window.__popcornShowLauncher = function () {
    if (window.parent === window) return false;
    try {
      window.parent.postMessage({ source: HANDOFF, action: 'show-launcher' }, '*');
      return true;
    } catch (e) {
      return false;
    }
  };
})();
