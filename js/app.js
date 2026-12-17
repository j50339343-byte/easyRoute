/* easyRoute - UI logic. Flow: type -> Find -> tap the right place -> Start navigation. */
(function () {
  'use strict';

  var STORE_KEY = 'easyroute.v1';
  var MAX_RECENTS = 5;
  var EXAMPLES = ['Blk 123 Ang Mo Kio Ave 6', '12 Jln Ampang KL', '680153', 'TTSH'];

  function $(id) { return document.getElementById(id); }

  // ------------------------------------------------------------- saved settings
  // Everything here is a convenience: if storage is blocked the app simply forgets between visits.
  function defaultLang() {
    var l = (navigator.language || 'en').toLowerCase();
    if (l.indexOf('zh') === 0) return 'zh';
    if (l.indexOf('ms') === 0 || l.indexOf('id') === 0) return 'ms';
    return 'en';
  }
  function load() {
    var base = { lang: defaultLang(), size: 1, mode: 'driving', recents: [] };
    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (saved.lang && window.I18N[saved.lang]) base.lang = saved.lang;
      if ([0, 1, 2].indexOf(saved.size) !== -1) base.size = saved.size;
      if (Array.isArray(saved.recents)) base.recents = saved.recents.filter(validPlace).slice(0, MAX_RECENTS);
    } catch (e) { /* ignore */ }
    return base;
  }
  function save() {
    // The travel mode is deliberately NOT saved: every visit starts on "Drive" (the usual choice here),
    // so an old tap on "Bus / Train" can never silently change tomorrow's directions.
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ lang: state.lang, size: state.size, recents: state.recents }));
    } catch (e) { /* ignore */ }
  }
  function validPlace(p) {
    // A saved place is either a map point (Singapore / unclear addresses) or an address text for Google (Malaysia).
    return p && typeof p.title === 'string' && (typeof p.query === 'string' || (isFinite(p.lat) && isFinite(p.lon)));
  }

  var state = load();
  var view = { name: 'idle', places: null, plan: null, chosen: null, searchText: '' };
  var controller = null;
  var position = null;
  var positionDenied = false;

  // ---------------------------------------------------------------------- text
  function t(key, vars) {
    var dict = window.I18N[state.lang] || window.I18N.en;
    var s = dict[key] !== undefined ? dict[key] : window.I18N.en[key] || key;
    if (vars) Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', vars[k]); });
    return s;
  }

  function applyLanguage() {
    document.documentElement.lang = t('htmlLang');
    document.title = t('title');
    document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) { el.placeholder = t(el.getAttribute('data-i18n-placeholder')); });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    document.querySelectorAll('[data-i18n-title]').forEach(function (el) { el.setAttribute('title', t(el.getAttribute('data-i18n-title'))); });
    document.querySelectorAll('[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === state.lang)); });
    renderView();
  }

  function applySize() {
    document.documentElement.setAttribute('data-size', String(state.size));
    document.querySelectorAll('[data-size]').forEach(function (b) {
      if (b.classList.contains('seg-btn')) b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-size')) === state.size));
    });
  }

  // ------------------------------------------------------------------- helpers
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function show(id, on) { $(id).hidden = !on; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function countryName(code) { return code === 'sg' ? t('countrySG') : code === 'my' ? t('countryMY') : ''; }

  function setStatus(message) {
    if (message) $('status-text').textContent = message;
    show('status', !!message);
  }
  function showError(message) {
    var box = $('error-box');
    box.textContent = message || '';
    box.hidden = !message;
  }
  function setInputError(message) {
    var box = $('input-error');
    box.textContent = message || '';
    box.hidden = !message;
    $('address').classList.toggle('invalid', !!message);
    if (message) $('address').setAttribute('aria-invalid', 'true'); else $('address').removeAttribute('aria-invalid');
  }

  function hideResultPanels() {
    ['results-card', 'empty-card', 'confirm-card', 'google-card', 'google-fallback-wrap'].forEach(function (id) { show(id, false); });
    showError('');
  }

  function focusHeading(id) {
    var h = $(id);
    if (h && h.scrollIntoView) h.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (h) h.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ location
  // Used only to put nearby matches first. Never required: search works if it is denied.
  function getPosition() {
    if (position) return Promise.resolve(position);
    if (positionDenied || !navigator.geolocation) return Promise.resolve(null);
    return new Promise(function (resolve) {
      navigator.geolocation.getCurrentPosition(function (p) {
        position = { lat: p.coords.latitude, lon: p.coords.longitude };
        resolve(position);
      }, function () {
        positionDenied = true;
        resolve(null);
      }, { timeout: 5000, maximumAge: 600000 });
    });
  }

  // -------------------------------------------------------------------- search
  // Malaysian addresses go straight to Google Maps: its Malaysian address data is far more complete than
  // OpenStreetMap's (house numbers, tamans, lots). Singapore and unclear addresses are looked up and
  // confirmed on a map first. This must run synchronously inside the click/submit handler, otherwise
  // browsers block the new tab as an unwanted pop-up.
  function startSearch(text) {
    var plan = window.AddressNormalizer.buildQueries(text);
    if (plan && plan.country === 'my') {
      goGoogle({ title: plan.googleQuery, subtitle: '', country: 'my', query: plan.googleQuery }, true);
      return Promise.resolve();
    }
    return runSearch(text);
  }

  function googleUrl(query) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(query) +
      '&travelmode=' + state.mode;
  }

  function goGoogle(entry, autoOpen) {
    if (controller) controller.abort();
    setStatus('');
    $('find-btn').disabled = false;
    view = { name: 'google', places: null, plan: null, chosen: null, searchText: '', google: entry, opened: null };
    if (autoOpen) {
      var win = null;
      try { win = window.open(googleUrl(entry.query), '_blank'); } catch (e) { win = null; }
      if (win) { try { win.opener = null; } catch (e) { /* ignore */ } }
      view.opened = !!win;
      rememberText(entry);
    }
    renderView();
    focusHeading('google-title');
  }

  function rememberText(entry) {
    state.recents = [entry].concat(state.recents.filter(function (p) { return p.query !== entry.query; }))
      .slice(0, MAX_RECENTS);
    save();
  }

  function runSearch(text) {
    if (controller) controller.abort();
    controller = new AbortController();
    var signal = controller.signal;

    view = { name: 'searching', places: null, plan: null, chosen: null, searchText: text };
    hideResultPanels();
    setStatus(t('searching'));
    $('find-btn').disabled = true;

    return getPosition().then(function (pos) {
      return window.Geocoder.search(text, {
        lang: state.lang,
        position: pos,
        signal: signal,
        onRetry: function () { setStatus(t('searchingMore')); }
      });
    }).then(function (out) {
      if (signal.aborted) return;
      setStatus('');
      view.plan = out.plan;
      if (out.places.length) {
        view.name = 'results';
        view.places = out.places;
      } else {
        view.name = 'empty';
      }
      renderView();
      focusHeading(view.name === 'results' ? 'results-title' : 'empty-title');
    }).catch(function (err) {
      if (signal.aborted || (err && err.name === 'AbortError')) return;
      setStatus('');
      view.name = 'error';
      view.errorCode = err && err.code === 'busy' ? 'busy' : 'network';
      renderView();
    }).then(function () {
      if (!signal.aborted) $('find-btn').disabled = false;
    });
  }

  // ----------------------------------------------------------------- rendering
  function renderView() {
    renderRecents();
    renderExamples();
    if (view.name === 'results') renderResults();
    else if (view.name === 'empty') renderEmpty();
    else if (view.name === 'confirm') renderConfirm();
    else if (view.name === 'google') renderGoogle();
    else if (view.name === 'error') showError(t(view.errorCode === 'busy' ? 'errorBusy' : 'errorNetwork'));
    updateModeButtons();
  }

  function renderExamples() {
    var box = $('chips');
    if (box.childElementCount === EXAMPLES.length) return;
    clear(box);
    EXAMPLES.forEach(function (text) {
      var b = el('button', 'chip', text);
      b.type = 'button';
      b.addEventListener('click', function () {
        $('address').value = text;
        setInputError('');
        startSearch(text);
      });
      box.appendChild(b);
    });
  }

  function placeButton(place, onClick) {
    var li = el('li');
    var b = el('button', 'place-btn');
    b.type = 'button';
    b.appendChild(el('span', 'place-title', place.title));
    if (place.subtitle) b.appendChild(el('span', 'place-sub', place.subtitle));
    var badges = el('span', 'badges');
    var cname = countryName(place.country);
    if (cname) badges.appendChild(el('span', 'badge ' + place.country, cname));
    if (place.distanceKm !== null && place.distanceKm !== undefined && isFinite(place.distanceKm)) {
      var km = place.distanceKm < 10 ? place.distanceKm.toFixed(1) : String(Math.round(place.distanceKm));
      badges.appendChild(el('span', 'badge', t('away', { km: km })));
    }
    if (badges.childElementCount) b.appendChild(badges);
    b.addEventListener('click', function () { onClick(place); });
    li.appendChild(b);
    return li;
  }

  function renderRecents() {
    var list = $('recent-list');
    clear(list);
    state.recents.forEach(function (p) {
      list.appendChild(placeButton(p, function (place) {
        if (place.query) goGoogle(place, false); else choose(place, false);
      }));
    });
    show('recent-card', state.recents.length > 0 && view.name !== 'confirm' && view.name !== 'google');
  }

  function renderGoogle() {
    var entry = view.google;
    hideResultPanels();
    show('recent-card', false);
    $('google-addr').textContent = entry.query;
    $('google-country').textContent = countryName(entry.country);
    $('google-note').textContent = view.opened === true ? t('googleOpened')
      : view.opened === false ? t('googleBlocked') : t('googleNote');
    show('google-card', true);
    updateNavLinks();
  }

  function renderResults() {
    hideResultPanels();
    var list = $('results-list');
    clear(list);
    view.places.forEach(function (p) { list.appendChild(placeButton(p, function (place) { choose(place, true); })); });
    $('searched-for').textContent = view.plan ? t('searchedFor', { text: view.plan.display }) : '';
    var anyApprox = view.places.some(function (p) { return p.approximate; });
    $('approx-warn').textContent = t('approxWarn');
    $('approx-warn').hidden = !anyApprox;
    show('results-card', true);
    renderFallbackLink();
    show('recent-card', false);
  }

  function renderEmpty() {
    hideResultPanels();
    $('empty-searched').textContent = view.plan ? t('searchedFor', { text: view.plan.display }) : '';
    show('empty-card', true);
    renderFallbackLink();
  }

  // Google Maps search by text for the whole address. Google's Malaysian address data is far more
  // complete than OpenStreetMap's, so this is the best route when we only found an approximation.
  function googleTextUrl() {
    var query = view.plan ? view.plan.googleQuery : view.searchText;
    return query ? googleUrl(query) : '';
  }

  function renderFallbackLink() {
    var url = googleTextUrl();
    if (!url) { show('google-fallback-wrap', false); return; }
    var text = view.plan ? view.plan.display : view.searchText;
    var needsHelp = view.name === 'empty' || (view.places || []).every(function (p) { return p.approximate; });
    var a = $('google-fallback');
    // Prominent button when we found nothing or only a close match; quiet link when results look exact.
    a.className = needsHelp ? 'btn btn-primary btn-xl' : '';
    a.textContent = needsHelp ? t('googleFullBtnWith', { text: text }) : t('googleFallback', { text: text });
    a.href = url;
    show('google-fallback-wrap', true);
  }

  function mapUrl(place) {
    var s, n, w, e;
    if (place.bbox) { s = place.bbox[0]; n = place.bbox[1]; w = place.bbox[2]; e = place.bbox[3]; }
    else { s = n = place.lat; w = e = place.lon; }
    // Pad the box and keep a minimum size so a single house still shows its street.
    var padLat = Math.max((n - s) * 0.25, 0.003);
    var padLon = Math.max((e - w) * 0.25, 0.004);
    var box = [w - padLon, s - padLat, e + padLon, n + padLat];
    // Postcodes, districts and long roads come with huge boxes; keep the window street-level (~2 km)
    // and centred on the pin so the marker is always easy to see.
    if (box[2] - box[0] > 0.02 || box[3] - box[1] > 0.014) {
      box = [place.lon - 0.01, place.lat - 0.007, place.lon + 0.01, place.lat + 0.007];
    }
    var bbox = box.map(function (x) { return x.toFixed(5); }).join(',');
    return 'https://www.openstreetmap.org/export/embed.html?bbox=' + bbox +
      '&layer=mapnik&marker=' + place.lat.toFixed(5) + ',' + place.lon.toFixed(5);
  }

  function renderConfirm() {
    var place = view.chosen;
    hideResultPanels();
    show('recent-card', false);
    $('chosen-title').textContent = place.title;
    var cname = countryName(place.country);
    var sub = place.subtitle || '';
    if (cname && sub.toLowerCase().indexOf(cname.toLowerCase()) === -1) sub = sub ? sub + ', ' + cname : cname;
    $('chosen-sub').textContent = sub;
    $('confirm-warn').textContent = t('approxWarn');
    $('confirm-warn').hidden = !place.approximate;
    var gt = googleTextUrl();
    $('go-google-text').hidden = !(place.approximate && gt);
    if (gt) $('go-google-text').href = gt;
    var src = mapUrl(place);
    if ($('map').getAttribute('src') !== src) $('map').setAttribute('src', src);   // avoid reloading on language change
    show('confirm-card', true);
    updateNavLinks();
  }

  function updateModeButtons() {
    document.querySelectorAll('.mode-btn').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === state.mode));
    });
  }

  function updateNavLinks() {
    if (view.name === 'google' && view.google) $('go-google-direct').href = googleUrl(view.google.query);
    var p = view.chosen;
    if (!p) return;
    var dest = p.lat.toFixed(6) + ',' + p.lon.toFixed(6);
    // dir_action=navigate starts turn-by-turn straight away (not offered by Google for public transport).
    $('go-google').href = 'https://www.google.com/maps/dir/?api=1&destination=' + dest + '&travelmode=' + state.mode +
      (state.mode === 'transit' ? '' : '&dir_action=navigate');
    $('go-waze').href = 'https://waze.com/ul?ll=' + dest + '&navigate=yes';
    $('go-waze').hidden = state.mode !== 'driving';     // Waze only does driving
    var gt = googleTextUrl();
    if (gt) $('go-google-text').href = gt;
  }

  // ------------------------------------------------------------------- choosing
  function choose(place, fromSearch) {
    view.chosen = place;
    view.name = 'confirm';
    if (fromSearch) rememberPlace(place);
    renderView();
    focusHeading('confirm-title');
  }

  function rememberPlace(place) {
    var entry = {
      title: place.title, subtitle: place.subtitle, country: place.country,
      lat: place.lat, lon: place.lon, bbox: place.bbox, approximate: false
    };
    state.recents = [entry].concat(state.recents.filter(function (p) {
      return !(Math.abs(p.lat - entry.lat) < 0.0002 && Math.abs(p.lon - entry.lon) < 0.0002);
    })).slice(0, MAX_RECENTS);
    save();
  }

  // -------------------------------------------------------------------- events
  $('search-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var text = $('address').value.trim();
    if (!text) {
      setInputError(t('emptyInput'));
      $('address').focus();
      return;
    }
    setInputError('');
    startSearch(text);
  });
  $('address').addEventListener('input', function () { if (!$('input-error').hidden) setInputError(''); });

  document.querySelectorAll('[data-lang]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.lang = b.getAttribute('data-lang');
      save();
      applyLanguage();
    });
  });
  document.querySelectorAll('.seg-btn[data-size]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.size = Number(b.getAttribute('data-size'));
      save();
      applySize();
    });
  });
  document.querySelectorAll('.mode-btn').forEach(function (b) {
    b.addEventListener('click', function () {
      state.mode = b.getAttribute('data-mode');
      save();
      updateModeButtons();
      updateNavLinks();
      if (view.name === 'results' || view.name === 'empty') renderFallbackLink();
    });
  });
  $('change-btn').addEventListener('click', function () {
    view.chosen = null;
    view.name = view.places ? 'results' : 'idle';
    $('map').removeAttribute('src');
    renderView();
    if (view.name === 'idle') { hideResultPanels(); $('address').focus(); }
  });
  $('google-back').addEventListener('click', function () {
    view = { name: 'idle', places: null, plan: null, chosen: null, searchText: '' };
    hideResultPanels();
    renderView();
    $('address').focus();
  });
  $('clear-recents').addEventListener('click', function () {
    state.recents = [];
    save();
    renderRecents();
    $('address').focus();
  });

  // --------------------------------------------------------------------- start
  applySize();
  applyLanguage();
})();
