/*
 * easyRoute - address lookup using OpenStreetMap Nominatim (free, no API key).
 *
 * Tries the queries from AddressNormalizer one after another (most specific first) and stops at the
 * first one that finds something. Requests are spaced >= 1.1 s apart to respect Nominatim's usage policy.
 * Results are cleaned up so an elderly reader sees "what" and "where" instead of a raw OSM string.
 */
(function (root) {
  'use strict';

  var ENDPOINT = 'https://nominatim.openstreetmap.org/search';
  var MIN_GAP_MS = 1100;
  var MAX_RESULTS = 5;
  var ACCEPT_LANGUAGE = { en: 'en', zh: 'zh-CN,en', ms: 'ms,en' };

  // Bus stops and the like crowd out the real destination (e.g. "Hospital X" -> the stop named after it).
  var NOISE_TYPES = ['bus_stop', 'stop', 'platform', 'stop_position', 'tram_stop'];
  // A search for "Orchard Road" should show the road before the whole district it sits in.
  var BROAD_TYPES = ['administrative'];
  // Results of these kinds are roads/areas: a typed house number that is missing from them is worth a warning.
  var ADDRESS_CATEGORIES = ['highway', 'place', 'boundary'];

  var lastRequestAt = 0;
  var cache = new Map();

  function GeocodeError(code) {
    this.name = 'GeocodeError';
    this.code = code;
    this.message = code;
  }
  GeocodeError.prototype = Object.create(Error.prototype);

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function request(query, lang, position, signal) {
    var params = new URLSearchParams({
      q: query.q,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '10',
      dedupe: '1',
      countrycodes: query.countrycodes,
      'accept-language': ACCEPT_LANGUAGE[lang] || 'en'
    });
    if (position) {
      // Only a coarse area (~11 km grid) is sent, and only to nudge nearby matches to the top.
      var lat = Math.round(position.lat * 10) / 10;
      var lon = Math.round(position.lon * 10) / 10;
      params.set('viewbox', [lon - 0.5, lat + 0.5, lon + 0.5, lat - 0.5].join(','));
    }
    var url = ENDPOINT + '?' + params.toString();
    if (cache.has(url)) return Promise.resolve(cache.get(url));

    var wait = lastRequestAt + MIN_GAP_MS - Date.now();
    return (wait > 0 ? sleep(wait) : Promise.resolve()).then(function () {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      lastRequestAt = Date.now();
      return fetch(url, { signal: signal });
    }).catch(function (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new GeocodeError('network');
    }).then(function (res) {
      if (res.status === 429 || res.status === 403 || res.status === 503) throw new GeocodeError('busy');
      if (!res.ok) throw new GeocodeError('network');
      return res.json();
    }).then(function (data) {
      cache.set(url, data);
      return data;
    });
  }

  function distanceKm(a, b) {
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLon = (b.lon - a.lon) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function uniqueParts(parts) {
    var seen = {};
    return parts.filter(function (p) {
      if (!p) return false;
      var k = String(p).toLowerCase();
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  /** Make a short headline and a "where is it" line from a Nominatim result. */
  function describe(r) {
    var a = r.address || {};
    var road = a.road || a.pedestrian || a.footway || a.path || '';
    var street = [a.house_number, road].filter(Boolean).join(' ');
    var title = r.name || street || String(r.display_name || '').split(',')[0];
    var locality = a.suburb || a.neighbourhood || a.quarter || a.city_district || '';
    var town = a.city || a.town || a.village || a.municipality || a.county || '';
    var parts = [title === street ? '' : street, locality, town, a.state, a.postcode];
    if (!locality && !town) {
      // Postcode and other area results carry the town only in display_name ("83000, Batu Pahat, Johor, Malaysia").
      var fromDisplay = String(r.display_name || '').split(',').slice(1).map(function (p) { return p.trim(); })
        .filter(function (p) { return p && p !== a.country && p !== a.state; });
      parts = [title === street ? '' : street].concat(fromDisplay, [a.state, a.postcode]);
    }
    var subtitle = uniqueParts(parts)
      .filter(function (p) { return p.toLowerCase() !== String(title).toLowerCase(); }).join(', ');
    return { title: title, subtitle: subtitle };
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Postcodes in the same area start alike (Batu Pahat is 830xx; OSM may say 83050 where a resident says 83000).
  // Malaysia: first 3 of 5 digits. Singapore: first 2 of 6 digits (the sector).
  function sameDistrict(typed, found) {
    var keep = typed.length === 6 ? 2 : 3;
    return found.split(/[;,\s]+/).some(function (f) {
      return f.length === typed.length && f.slice(0, keep) === typed.slice(0, keep);
    });
  }

  /**
   * Loosened searches (street / area level) happily return look-alike places, e.g. "Jalan Maju 6" in
   * Batu Pahat -> "Jalan Anggerik" in a different Taman Maju 20 km away. Only keep a loose result
   * if it is genuinely what the user typed: same postcode (if they gave one) and a road or place
   * name that appears in their text. Exact-level queries are trusted as returned.
   */
  function isRelevant(r, plan, query) {
    if (query.level === 'exact') return true;
    var a = r.address || {};
    var typedPostcode = plan.info.postcode;
    if (typedPostcode && a.postcode && r.type !== 'postcode' &&
        !sameDistrict(typedPostcode, String(a.postcode))) return false;
    if (query.level === 'area' && typedPostcode && r.type === 'postcode') {
      return a.postcode === typedPostcode;
    }
    var typed = ' ' + norm(plan.info.text) + ' ';
    return [r.name, a.road].some(function (n) {
      n = norm(n);
      return n && typed.indexOf(' ' + n + ' ') !== -1;
    });
  }

  function toPlaces(data, plan, query, position) {
    var rows = (Array.isArray(data) ? data : []).filter(function (r) {
      var cc = r.address && r.address.country_code;
      return r && r.lat && r.lon && (cc === 'my' || cc === 'sg');
    });

    var meaningful = rows.filter(function (r) { return NOISE_TYPES.indexOf(r.type) === -1; });
    if (meaningful.length) rows = meaningful;
    rows = rows.filter(function (r) { return isRelevant(r, plan, query); });

    // Stable re-order: specific places first, whole-district boundaries last.
    rows = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (x, y) {
      var px = BROAD_TYPES.indexOf(x.r.type) !== -1 ? 1 : 0;
      var py = BROAD_TYPES.indexOf(y.r.type) !== -1 ? 1 : 0;
      return px - py || x.i - y.i;
    }).map(function (x) { return x.r; });

    var typedNumber = plan.info.houseNumber ? plan.info.houseNumber.toLowerCase() : null;
    var seen = {};
    var places = [];
    rows.forEach(function (r) {
      var d = describe(r);
      var key = (d.title + '|' + d.subtitle).toLowerCase();
      if (seen[key]) return;
      seen[key] = true;

      var a = r.address || {};
      var lat = parseFloat(r.lat);
      var lon = parseFloat(r.lon);
      var bb = (r.boundingbox || []).map(parseFloat);
      var foundNumber = a.house_number ? String(a.house_number).toLowerCase() : null;
      var addressLike = ADDRESS_CATEGORIES.indexOf(r.category) !== -1;
      var approximate = query.level !== 'exact' ||
        !!(typedNumber && addressLike && foundNumber !== typedNumber);

      places.push({
        id: String(r.place_id),
        lat: lat,
        lon: lon,
        bbox: bb.length === 4 && bb.every(isFinite) ? bb : null,   // [south, north, west, east]
        title: d.title,
        subtitle: d.subtitle,
        country: a.country_code,
        approximate: approximate,
        distanceKm: position ? distanceKm(position, { lat: lat, lon: lon }) : null
      });
    });
    return places.slice(0, MAX_RESULTS);
  }

  /**
   * @param {string} raw        what the user typed
   * @param {object} opts       { lang, position:{lat,lon}|null, signal, onRetry(attemptIndex) }
   * @returns {Promise<{places:Array, plan:object|null}>}
   */
  function search(raw, opts) {
    opts = opts || {};
    var plan = root.AddressNormalizer.buildQueries(raw);
    if (!plan) return Promise.resolve({ places: [], plan: null });

    function attempt(i) {
      if (i >= plan.queries.length) return Promise.resolve({ places: [], plan: plan });
      if (i > 0 && opts.onRetry) opts.onRetry(i);
      var query = plan.queries[i];
      return request(query, opts.lang, opts.position, opts.signal).then(function (data) {
        var places = toPlaces(data, plan, query, opts.position);
        return places.length ? { places: places, plan: plan, query: query } : attempt(i + 1);
      });
    }
    return attempt(0);
  }

  root.Geocoder = { search: search, GeocodeError: GeocodeError, _toPlaces: toPlaces };   // _toPlaces: for tests
})(typeof self !== 'undefined' ? self : this);
