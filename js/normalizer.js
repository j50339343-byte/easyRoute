/*
 * easyRoute - address normaliser for Malaysia & Singapore.
 *
 * Turns whatever an elderly user types ("blk 123 amk ave 6 #05-123", "12 jln ampang kl",
 * "sg buloh", "680153", "ttsh") into an ordered list of search queries, from most specific
 * to most forgiving, plus a guess at which country is meant.
 *
 * Pure functions, no DOM and no network, so it runs in the browser and under `node --test`.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AddressNormalizer = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- vocabulary

  // Short forms -> full words (Malay + English street vocabulary used in MY and SG).
  var WORDS = {
    jln: 'Jalan', jl: 'Jalan', tmn: 'Taman', kg: 'Kampung', kpg: 'Kampung',
    lor: 'Lorong', lrg: 'Lorong', pers: 'Persiaran', psn: 'Persiaran',
    lbh: 'Lebuh', lbhrya: 'Lebuhraya', bdr: 'Bandar', bkt: 'Bukit', bt: 'Bukit',
    kompl: 'Kompleks', kmplx: 'Kompleks', bgn: 'Bangunan', sek: 'Sekolah',
    hosp: 'Hospital', hsp: 'Hospital',
    rd: 'Road', ave: 'Avenue', av: 'Avenue', blvd: 'Boulevard', hwy: 'Highway',
    pkwy: 'Parkway', expy: 'Expressway', cres: 'Crescent', cl: 'Close', ct: 'Court',
    pl: 'Place', ter: 'Terrace', terr: 'Terrace', gdn: 'Gardens', gdns: 'Gardens',
    hts: 'Heights', ctr: 'Centre', cntr: 'Centre', ctre: 'Centre', cntre: 'Centre',
    pk: 'Park', stn: 'Station', mkt: 'Market', sch: 'School', univ: 'University',
    nth: 'North', sth: 'South', upp: 'Upper', lwr: 'Lower', ln: 'Lane'
  };

  // Common place short forms. `hint` says which country the short form implies.
  var PLACE_ALIASES = {
    kl: { text: 'Kuala Lumpur', hint: 'my' },
    pj: { text: 'Petaling Jaya', hint: 'my' },
    jb: { text: 'Johor Bahru', hint: 'my' },
    amk: { text: 'Ang Mo Kio', hint: 'sg' },
    cck: { text: 'Choa Chu Kang', hint: 'sg' },
    tpy: { text: 'Toa Payoh', hint: 'sg' },
    wdl: { text: 'Woodlands', hint: 'sg' }
  };

  // Whole-input landmark short forms (hospitals, airports...), keyed by lowercase letters/digits only.
  var LANDMARKS = {
    ttsh: { text: 'Tan Tock Seng Hospital', hint: 'sg' },
    sgh: { text: 'Singapore General Hospital', hint: 'sg' },
    nuh: { text: 'National University Hospital', hint: 'sg' },
    kkh: { text: "KK Women's and Children's Hospital", hint: 'sg' },
    cgh: { text: 'Changi General Hospital', hint: 'sg' },
    ktph: { text: 'Khoo Teck Puat Hospital', hint: 'sg' },
    skh: { text: 'Sengkang General Hospital', hint: 'sg' },
    ntfgh: { text: 'Ng Teng Fong General Hospital', hint: 'sg' },
    mbs: { text: 'Marina Bay Sands', hint: 'sg' },
    changiairport: { text: 'Changi Airport', hint: 'sg' },
    hkl: { text: 'Hospital Kuala Lumpur', hint: 'my' },
    ummc: { text: 'Pusat Perubatan Universiti Malaya', hint: 'my' },
    ppum: { text: 'Pusat Perubatan Universiti Malaya', hint: 'my' },
    klia: { text: 'Kuala Lumpur International Airport', hint: 'my' },
    klia2: { text: 'klia2', hint: 'my' }
  };

  // Words that point to a country when they appear in the text.
  var SG_PLACES = [
    'ang mo kio', 'bishan', 'bedok', 'bukit batok', 'bukit merah', 'bukit panjang', 'bukit timah',
    'buona vista', 'changi', 'choa chu kang', 'clementi', 'geylang', 'hougang', 'jurong', 'kallang',
    'marine parade', 'pasir ris', 'punggol', 'queenstown', 'sembawang', 'sengkang', 'serangoon',
    'tampines', 'toa payoh', 'woodlands', 'yishun', 'novena', 'tanjong pagar', 'paya lebar',
    'chinatown', 'sentosa', 'harbourfront', 'boon lay', 'little india', 'hdb'
  ];
  var MY_PLACES = [
    'kuala lumpur', 'selangor', 'penang', 'pulau pinang', 'johor', 'melaka', 'malacca', 'perak',
    'ipoh', 'kedah', 'perlis', 'kelantan', 'terengganu', 'pahang', 'negeri sembilan', 'sabah',
    'sarawak', 'putrajaya', 'labuan', 'petaling jaya', 'shah alam', 'subang', 'klang', 'cheras',
    'ampang', 'kepong', 'setapak', 'bangsar', 'damansara', 'puchong', 'kajang', 'seremban',
    'kuching', 'kota kinabalu', 'george town', 'johor bahru', 'bukit bintang', 'klcc',
    'mont kiara', 'sri hartamas', 'cyberjaya', 'taman tun dr ismail'
  ];

  var STREET_WORDS = [
    'jalan', 'lorong', 'lebuh', 'lebuhraya', 'persiaran', 'taman', 'kampung', 'bandar', 'bukit',
    'road', 'street', 'avenue', 'drive', 'lane', 'crescent', 'close', 'boulevard', 'highway',
    'parkway', 'expressway', 'terrace'
  ];

  // Malay-order street types (the type comes first: "Jalan Maju 6"). Used to split street from town.
  var MALAY_ROAD_WORDS = ['jalan', 'lorong', 'lebuh', 'lebuhraya', 'persiaran'];
  // A street name stops when one of these starts the next part of the address.
  var AREA_STOP_WORDS = ['jalan', 'lorong', 'lebuh', 'lebuhraya', 'persiaran', 'taman', 'kampung', 'bandar'];
  var MY_STATES = ['johor', 'selangor', 'perak', 'kedah', 'kelantan', 'terengganu', 'pahang', 'perlis',
    'penang', 'melaka', 'malacca', 'sabah', 'sarawak', 'putrajaya', 'labuan'];

  var MAX_QUERIES = 7;   // the geocoder allows ~1 request/second, so this is ~8 s worst case

  var DROP_WORDS = ['near', 'nr', 'opp', 'opposite', 'beside', 'behind', 'dekat', 'depan',
    'berhampiran', 'sebelah'];

  // Unit / floor / lot details never help a route search and often stop the search matching.
  var UNIT_PATTERNS = [
    /#\s*\d{1,3}\s*[-–]\s*\d{1,5}[a-z]?/gi,
    /#\s*[a-z]?\d+[a-z]?/gi,
    /\b(?:unit|suite|level|lvl|floor|flr|tingkat|tkt|lot)\.?\s*(?:no\.?\s*)?[a-z]?\d+[a-z0-9\-\/]*/gi,
    /\b\d{1,2}(?:st|nd|rd|th)\s+(?:floor|flr)\b/gi
  ];

  function phraseRegex(list) {
    return new RegExp('\\b(?:' + list.join('|') + ')\\b', 'i');
  }
  var SG_RE = phraseRegex(SG_PLACES);
  var MY_RE = phraseRegex(MY_PLACES);

  // ------------------------------------------------------------------- helpers

  var KEEP_UPPER = ['ss', 'pju', 'usj', 'bp'];   // Malaysian section codes: "Jalan SS 2/24"

  function capitalise(word) {
    if (KEEP_UPPER.indexOf(word.toLowerCase()) !== -1) return word.toUpperCase();
    // Only touch words typed entirely in lower case ("ampang" -> "Ampang"); keep "KL", "SS2", "d'Seri".
    if (/^[a-z][a-z'’]*$/.test(word)) {
      return word.charAt(0).toUpperCase() + word.slice(1);
    }
    return word;
  }

  function tidy(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*,\s*/g, ', ')
      .replace(/(?:,\s*){2,}/g, ', ')
      .replace(/^[\s,]+|[\s,]+$/g, '')
      .trim();
  }

  function expandSegment(segment, hints) {
    var tokens = segment.split(' ').filter(Boolean);
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var bare = tokens[i].replace(/\.+$/, '');
      var low = bare.toLowerCase();
      var next = tokens[i + 1];
      var nextIsNumberOrEnd = next === undefined || /^\d/.test(next);

      if (!bare) continue;
      if (DROP_WORDS.indexOf(low) !== -1) continue;
      if (low === 'hdb') { hints.sg = true; continue; }
      if (low === 'blk') { hints.sg = true; continue; }
      if (low === 'no' && next !== undefined && /^\d/.test(next)) continue;

      if (Object.prototype.hasOwnProperty.call(PLACE_ALIASES, low)) {
        hints[PLACE_ALIASES[low].hint] = true;
        out.push(PLACE_ALIASES[low].text);
        continue;
      }
      // "St" is Street after a name ("Bedok North St 3") but Saint at the start ("St Andrew's Road").
      if (low === 'st') { out.push(i > 0 && nextIsNumberOrEnd ? 'Street' : 'Saint'); continue; }
      // "Dr" is Drive after a name ("Tampines Dr 1") but Doctor otherwise ("Dr Tan Clinic").
      if (low === 'dr') { out.push(i > 0 && nextIsNumberOrEnd ? 'Drive' : 'Dr'); continue; }
      // "Sg" before a name is Sungai ("Sg Buloh").
      if (low === 'sg' && next !== undefined && !/^\d/.test(next)) { out.push('Sungai'); continue; }

      if (Object.prototype.hasOwnProperty.call(WORDS, low)) { out.push(WORDS[low]); continue; }
      out.push(capitalise(bare));
    }
    return out.join(' ');
  }

  // ------------------------------------------------------------------ analysis

  /**
   * Break raw user input into its useful parts.
   * Returns null when there is nothing to search for.
   */
  function analyse(raw) {
    var s = String(raw || '')
      .normalize('NFKC')
      .replace(/[‘’]/g, "'")
      .replace(/[;|]/g, ',')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return null;

    var hints = { my: false, sg: false };

    // Whole-input landmark short forms: "ttsh", "hkl", "mbs".
    var key = s.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (Object.prototype.hasOwnProperty.call(LANDMARKS, key)) {
      var lm = LANDMARKS[key];
      hints[lm.hint] = true;
      return {
        original: raw, text: lm.text, houseNumber: null, postcode: null,
        country: lm.hint, display: lm.text
      };
    }

    s = s.replace(/\b([a-z]{2,6})\.(?=[a-z])/gi, '$1 ');   // "Jln.Ampang" -> "Jln Ampang"
    UNIT_PATTERNS.forEach(function (re) { s = s.replace(re, ' '); });
    s = s.replace(/\bno\.?\s*(?=\d)/gi, '');               // "No. 12" -> "12"

    // Singapore block numbers: "Blk 123 ..." (front) or "... Block 501" (back) -> house number up front.
    s = s.replace(/^\s*(blk|block|blok)\.?\s*(\d+[a-z]?)\b[\s,]*/i, function (m, word, num) {
      if (/^blk$/i.test(word)) hints.sg = true;
      return num + ' ';
    });
    s = s.replace(/[\s,]+(blk|block|blok)\.?\s*(\d+[a-z]?)\s*$/i, function (m, word, num) {
      if (/^blk$/i.test(word)) hints.sg = true;
      return ' __BLK__' + num;
    });
    if (/__BLK__/.test(s)) {
      var blockNum = s.match(/__BLK__(\S+)/)[1];
      s = s.replace(/\s*__BLK__\S+/, '');
      if (!/^\d/.test(s)) s = blockNum + ' ' + s;
    }

    // Postcodes: S680153 / S(680153) / 680153 (Singapore, 6 digits) and 47500 (Malaysia, 5 digits).
    s = s.replace(/\bs\s*\(?\s*(\d{6})\s*\)?/gi, ' $1 ');

    // Country words.
    s = s.replace(/\b(?:singapore|singapura|s'pore|spore)\b/gi, function () { hints.sg = true; return ' '; });
    s = s.replace(/\bmalaysia\b/gi, function () { hints.my = true; return ' '; });
    s = s.replace(/,?\s*\bsg\s*$/i, function () { hints.sg = true; return ''; });

    var postcode = null;
    s = s.replace(/\b(\d{5,6})\b/, function (m, digits) {
      postcode = digits;
      if (digits.length === 6) hints.sg = true; else hints.my = true;
      return ' ';
    });

    // Expand short forms segment by segment (commas separate segments).
    var segments = s.split(',').map(function (seg) { return tidy(expandSegment(tidy(seg), hints)); })
      .filter(Boolean);
    var text = segments.join(', ');

    var lower = text.toLowerCase();
    if (SG_RE.test(lower)) hints.sg = true;
    if (MY_RE.test(lower)) hints.my = true;

    var houseNumber = null;
    var hn = text.match(/^(\d{1,4}[A-Za-z]?)[\s,]+(?=[A-Za-z])/);
    if (hn) houseNumber = hn[1];

    if (!text && !postcode) return null;

    var country = null;
    if (hints.sg && !hints.my) country = 'sg';
    else if (hints.my && !hints.sg) country = 'my';

    return {
      original: raw,
      text: text,
      houseNumber: houseNumber,
      postcode: postcode,
      country: country,
      display: tidy(text + (postcode ? ' ' + postcode : ''))
    };
  }

  /**
   * Split "Jalan Maju 6, Taman Maju Batu Pahat Johor" into the street ("Jalan Maju 6") and the words after it.
   * Returns null unless the street's end is clear (a comma, a number such as "6", or a following
   * Taman/Kampung/Jalan), so we never guess where a town name starts.
   */
  function splitStreet(text) {
    var segs = text.split(',').map(tidy).filter(Boolean);
    for (var s = 0; s < segs.length; s++) {
      var toks = segs[s].split(' ').filter(Boolean);
      var start = -1;
      for (var i = 0; i < toks.length; i++) {
        if (MALAY_ROAD_WORDS.indexOf(toks[i].toLowerCase()) !== -1) { start = i; break; }
      }
      if (start === -1) continue;
      var end = toks.length;
      for (var j = start + 1; j < toks.length; j++) {
        if (AREA_STOP_WORDS.indexOf(toks[j].toLowerCase()) !== -1) { end = j; break; }
        if (/\d/.test(toks[j])) { end = j + 1; break; }
      }
      var rest = toks.slice(end);
      segs.slice(s + 1).forEach(function (seg) { rest = rest.concat(seg.split(' ').filter(Boolean)); });
      if (!rest.length) return null;
      return { before: toks.slice(0, start).join(' '), street: toks.slice(start, end).join(' '), rest: rest };
    }
    return null;
  }

  /** Drop a trailing state ("... Batu Pahat Johor" -> "... Batu Pahat"), keeping at least one word. */
  function withoutState(tokens) {
    var t = tokens.slice();
    var last2 = t.slice(-2).join(' ').toLowerCase();
    if (t.length > 2 && (last2 === 'pulau pinang' || last2 === 'negeri sembilan')) return t.slice(0, -2);
    if (t.length > 1 && MY_STATES.indexOf(t[t.length - 1].toLowerCase()) !== -1) return t.slice(0, -1);
    return t;
  }

  // Malaysian postcodes start with 2 digits that identify the state (83xxx = Johor, 50xxx-60xxx = Kuala Lumpur).
  var POSTCODE_STATES = [
    [1, 2, 'Perlis'], [5, 9, 'Kedah'], [10, 14, 'Penang'], [15, 18, 'Kelantan'], [20, 24, 'Terengganu'],
    [25, 28, 'Pahang'], [30, 36, 'Perak'], [39, 39, 'Pahang'], [40, 48, 'Selangor'], [50, 60, 'Kuala Lumpur'],
    [62, 62, 'Putrajaya'], [63, 63, 'Selangor'], [68, 68, 'Selangor'], [69, 69, 'Pahang'],
    [70, 73, 'Negeri Sembilan'], [75, 78, 'Melaka'], [79, 86, 'Johor'], [87, 87, 'Labuan'],
    [88, 91, 'Sabah'], [93, 98, 'Sarawak']
  ];
  var STATE_WORDS = {
    'Perlis': /\bperlis\b/, 'Kedah': /\bkedah\b/, 'Penang': /\b(penang|pulau pinang)\b/,
    'Kelantan': /\bkelantan\b/, 'Terengganu': /\bterengganu\b/, 'Pahang': /\bpahang\b/,
    'Perak': /\bperak\b/, 'Selangor': /\bselangor\b/, 'Kuala Lumpur': /\b(kuala lumpur|kl)\b/,
    'Putrajaya': /\bputrajaya\b/, 'Negeri Sembilan': /\bnegeri sembilan\b/,
    'Melaka': /\b(melaka|malacca)\b/, 'Johor': /\bjohor\b/, 'Labuan': /\blabuan\b/,
    'Sabah': /\bsabah\b/, 'Sarawak': /\bsarawak\b/
  };

  function stateForPostcode(postcode) {
    if (!postcode || postcode.length !== 5) return null;
    var n = parseInt(postcode.slice(0, 2), 10);
    for (var i = 0; i < POSTCODE_STATES.length; i++) {
      if (n >= POSTCODE_STATES[i][0] && n <= POSTCODE_STATES[i][1]) return POSTCODE_STATES[i][2];
    }
    return null;
  }

  /**
   * The text to hand to Google Maps. Google's own address parser needs help: with the house number
   * not followed by a comma, or without the state, "5 Jalan Maju 6, Taman Maju 83000" is read as
   * "6, 5, Jln Maju" (house 6!). So: comma after the house number, street and area as separate
   * parts, then postcode, state (worked out from the postcode when not typed) and country.
   */
  function googleQuery(info) {
    var parts = info.text.indexOf(',') === -1 ? splitStreet(info.text) : null;
    var segs;
    if (parts) {
      segs = [parts.before, parts.street, parts.rest.join(' ')];
    } else {
      segs = info.text.replace(/^(\d{1,4}[A-Za-z]?)\s+(?=[A-Za-z])/, '$1, ').split(',');
    }
    segs = segs.map(tidy).filter(Boolean);
    if (info.postcode) segs.push(info.postcode);

    if (info.country === 'my') {
      var state = stateForPostcode(info.postcode);
      if (state && !STATE_WORDS[state].test(info.text.toLowerCase())) segs.push(state);
      segs.push('Malaysia');
    } else if (info.country === 'sg') {
      segs.push('Singapore');
    }
    return segs.join(', ');
  }

  // ------------------------------------------------------------- query builder

  /**
   * Build an ordered list of search queries, most specific first.
   * level: 'exact' (what the user typed), 'street' (dropped house number / leading name),
   *        'area' (only the town / postcode was kept).
   */
  function buildQueries(raw) {
    var info = analyse(raw);
    if (!info) return null;

    var constrained = info.country || 'my,sg';
    var list = [];
    function add(q, level, countrycodes) {
      q = tidy(q);
      if (!q) return;
      var cc = countrycodes || constrained;
      for (var i = 0; i < list.length; i++) {
        if (list[i].q.toLowerCase() === q.toLowerCase() && list[i].countrycodes === cc) return;
      }
      list.push({ q: q, level: level, countrycodes: cc });
    }

    var text = info.text;
    var withPostcode = tidy(text + (info.postcode ? ' ' + info.postcode : ''));
    var sgPostcode = info.postcode && info.postcode.length === 6;

    add(withPostcode, 'exact');
    if (sgPostcode) add(info.postcode, 'exact');           // a 6-digit SG postcode pins down one building
    if (info.postcode) add(text, 'exact');

    // Street + town, without the neighbourhood ("Taman Maju") that otherwise makes the search match the
    // neighbourhood and ignore the street. Often the right street is in the map even if the house isn't.
    var parts = splitStreet(text);
    if (parts) {
      var tail = withoutState(parts.rest);
      var town2 = tail.slice(-2).join(' ');
      var town1 = tail.slice(-1).join(' ');
      if (town2) {
        if (info.houseNumber) add(info.houseNumber + ' ' + parts.street + ' ' + town2, 'street');
        add(parts.street + ' ' + town2, 'street');
      }
      if (town1 && town1 !== town2) add(parts.street + ' ' + town1, 'street');
    }

    // When street + town was split above, those queries replace these looser ones (which keep the
    // neighbourhood words and tend to match look-alike streets elsewhere).
    if (!parts) {
      if (info.houseNumber) {
        add(text.replace(/^\d{1,4}[A-Za-z]?[\s,]+/, ''), 'street');
      }

      // From the first street-type word onwards ("Klinik Ali Jalan Ampang KL" -> "Jalan Ampang Kuala Lumpur").
      var tokens = text.replace(/,/g, ' ').split(' ').filter(Boolean);
      for (var i = 1; i < tokens.length; i++) {
        if (STREET_WORDS.indexOf(tokens[i].toLowerCase()) !== -1) {
          // Keep a house number sitting right before the street ("Klinik Ali 12 Jalan Ampang").
          if (/^\d{1,4}[A-Za-z]?$/.test(tokens[i - 1])) add(tokens.slice(i - 1).join(' '), 'street');
          add(tokens.slice(i).join(' '), 'street');
          break;
        }
      }
    }

    var segs = text.split(',').map(tidy).filter(Boolean);
    if (segs.length >= 3) add(segs.slice(1).join(', '), 'street');
    if (segs.length >= 3) add(segs.slice(-2).join(', '), 'area');
    if (info.postcode && !sgPostcode) add(info.postcode, 'area');

    // Last resort: the user may have mis-guessed the country, so retry across both.
    if (info.country) add(withPostcode, 'exact', 'my,sg');

    return {
      info: info,
      country: info.country,
      display: info.display,
      googleQuery: googleQuery(info),
      queries: list.slice(0, MAX_QUERIES)
    };
  }

  return { analyse: analyse, buildQueries: buildQueries, googleQuery: googleQuery, stateForPostcode: stateForPostcode };
});
