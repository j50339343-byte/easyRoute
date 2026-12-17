'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyse, buildQueries } = require('../js/normalizer.js');

const qs = (raw) => buildQueries(raw).queries.map((q) => q.q);

test('empty or blank input gives nothing to search', () => {
  assert.equal(analyse(''), null);
  assert.equal(analyse('   '), null);
  assert.equal(buildQueries(null), null);
});

test('Singapore HDB block with unit number: Blk stripped, Ave expanded, unit dropped', () => {
  const a = analyse('Blk 123 Ang Mo Kio Ave 6 #05-123');
  assert.equal(a.text, '123 Ang Mo Kio Avenue 6');
  assert.equal(a.houseNumber, '123');
  assert.equal(a.country, 'sg');
  assert.equal(qs('Blk 123 Ang Mo Kio Ave 6 #05-123')[0], '123 Ang Mo Kio Avenue 6');
});

test('Singapore trailing block number is moved to the front', () => {
  const a = analyse('bedok north st 3 blk 501');
  assert.equal(a.text, '501 Bedok North Street 3');
  assert.equal(a.country, 'sg');
});

test('Singapore abbreviations: amk, Bt, Dr', () => {
  assert.equal(analyse('10 amk ave 3').text, '10 Ang Mo Kio Avenue 3');
  assert.equal(analyse('Bt Merah Central').text, 'Bukit Merah Central');
  assert.equal(analyse('Tampines Dr 1').text, 'Tampines Drive 1');
});

test('Malaysian short forms: Jln, Tmn, KL', () => {
  const a = analyse('12 jln ampang kl');
  assert.equal(a.text, '12 Jalan Ampang Kuala Lumpur');
  assert.equal(a.country, 'my');
  assert.equal(analyse('tmn desa').text, 'Taman Desa');
});

test('Malaysian "No." prefix and comma style', () => {
  const a = analyse('No. 5, Jln SS 2/24, 47300 Petaling Jaya');
  assert.equal(a.text, '5, Jalan SS 2/24, Petaling Jaya');
  assert.equal(a.houseNumber, '5');
  assert.equal(a.postcode, '47300');
  assert.equal(a.country, 'my');
});

test('"Sg" means Sungai before a name but Singapore at the end', () => {
  assert.equal(analyse('sg buloh').text, 'Sungai Buloh');
  const end = analyse('Orchard Road sg');
  assert.equal(end.country, 'sg');
  assert.equal(end.text, 'Orchard Road');
});

test('"St" is Saint at the start and Street after a name', () => {
  assert.equal(analyse("st andrew's road").text, "Saint Andrew's Road");
  assert.equal(analyse('Bedok North St 3').text, 'Bedok North Street 3');
});

test('"Dr" stays a doctor in a clinic name', () => {
  assert.equal(analyse('Dr Tan Clinic').text, 'Dr Tan Clinic');
});

test('6-digit postcode means Singapore, searched on its own as well', () => {
  const plan = buildQueries('680153');
  assert.equal(plan.country, 'sg');
  assert.deepEqual(plan.queries.map((q) => q.q).slice(0, 1), ['680153']);
  assert.equal(plan.queries[0].countrycodes, 'sg');
});

test('S-prefixed and country-worded Singapore postcodes', () => {
  assert.equal(analyse('S(680153)').postcode, '680153');
  assert.equal(analyse('Singapore 680153').postcode, '680153');
});

test('5-digit postcode means Malaysia', () => {
  const a = analyse('47500 Subang Jaya');
  assert.equal(a.postcode, '47500');
  assert.equal(a.country, 'my');
});

test('landmark short forms', () => {
  assert.equal(analyse('TTSH').text, 'Tan Tock Seng Hospital');
  assert.equal(analyse('TTSH').country, 'sg');
  assert.equal(analyse('hkl').text, 'Hospital Kuala Lumpur');
  assert.equal(analyse('HKL').country, 'my');
});

test('street names that exist in both countries search both', () => {
  const plan = buildQueries('Jalan Besar');
  assert.equal(plan.country, null);
  assert.equal(plan.queries[0].countrycodes, 'my,sg');
});

test('unit, floor and lot details are removed', () => {
  assert.equal(analyse('Level 3, Unit 12-4, Jalan Ampang KL').text, 'Jalan Ampang Kuala Lumpur');
  assert.equal(analyse('lot 55 jln raja').text, 'Jalan Raja');
});

test('fallback queries: drop house number, then start from the street word', () => {
  const list = qs('Klinik Ali 12 Jln Ampang KL');
  assert.equal(list[0], 'Klinik Ali 12 Jalan Ampang Kuala Lumpur');
  assert.ok(list.includes('12 Jalan Ampang Kuala Lumpur'));
  assert.ok(list.includes('Jalan Ampang Kuala Lumpur'));
});

test('house-number fallback keeps the rest of the address', () => {
  const plan = buildQueries('12 jln ampang kl');
  const dropped = plan.queries.find((q) => q.level === 'street');
  assert.equal(dropped.q, 'Jalan Ampang Kuala Lumpur');
});

test('queries are most specific first and never duplicated', () => {
  const plan = buildQueries('Jalan Ampang');
  assert.equal(plan.queries[0].level, 'exact');
  const keys = plan.queries.map((q) => q.q + '|' + q.countrycodes);
  assert.equal(new Set(keys).size, keys.length);
});

test('a country-constrained search ends with a both-countries retry', () => {
  const plan = buildQueries('123 Ang Mo Kio Ave 6');
  assert.equal(plan.queries[0].countrycodes, 'sg');
  assert.equal(plan.queries[plan.queries.length - 1].countrycodes, 'my,sg');
});

test('at most seven queries are generated (the geocoder allows ~1 request/second)', () => {
  const plan = buildQueries('Klinik Dr Ali, 12 Jln Ampang, Taman Melawati, 53100 Kuala Lumpur, Malaysia');
  assert.ok(plan.queries.length <= 7);
});

test('street + town is tried without the neighbourhood and state (Batu Pahat case)', () => {
  const list = qs('5, jalan maju 6, taman maju 83000 batu pahat johor');
  assert.ok(list.includes('Jalan Maju 6 Batu Pahat'), list.join(' | '));
  assert.ok(list.includes('5 Jalan Maju 6 Batu Pahat'));
  // ...and it comes before the noisy "keep everything" fallbacks.
  assert.ok(list.indexOf('Jalan Maju 6 Batu Pahat') < list.indexOf('83000'));
});

test('street/town split works with commas too', () => {
  const list = qs('Jalan Ampang, Taman Melawati, 53100 Kuala Lumpur');
  assert.ok(list.includes('Jalan Ampang Kuala Lumpur'), list.join(' | '));
});

test('no street/town split is guessed when the street end is unclear', () => {
  // "Jalan Ampang Kuala Lumpur": no comma, number or Taman marks where the street ends.
  const list = qs('Jalan Ampang Kuala Lumpur');
  assert.ok(!list.includes('Jalan Ampang Lumpur'));
});

test('"near" style filler words are dropped', () => {
  assert.equal(analyse('near Tesco Cheras').text, 'Tesco Cheras');
});

// ---------------------------------------------------------------- text for Google Maps
const { googleQuery, stateForPostcode } = require('../js/normalizer.js');
const gq = (raw) => buildQueries(raw).googleQuery;

test('Google text: comma after house number, state worked out from the postcode', () => {
  // Without the state Google reads this as "6, 5, Jln Maju" (house 6). With it, it finds 5 Jalan Maju 6.
  assert.equal(gq('5, jalan maju 6, taman maju 83000'), '5, Jalan Maju 6, Taman Maju, 83000, Johor, Malaysia');
});

test('Google text: street and area are separated even when typed without commas', () => {
  assert.equal(gq('5 jln maju 6 taman maju 83000 batu pahat johor'),
    '5, Jalan Maju 6, Taman Maju Batu Pahat Johor, 83000, Malaysia');
});

test('Google text: the state is not added twice when typed', () => {
  assert.ok(!/Kuala Lumpur.*Kuala Lumpur/.test(gq('12 jln ampang kl 50450')), gq('12 jln ampang kl 50450'));
  assert.equal((gq('5 jln maju 6 taman maju 83000 batu pahat johor').match(/Johor/g) || []).length, 1);
});

test('Google text: Malaysia, Singapore and unclear countries', () => {
  assert.match(gq('Hospital Kuala Lumpur'), /, Malaysia$/);
  assert.match(gq('Blk 123 AMK Ave 6'), /, Singapore$/);
  assert.equal(gq('jalan besar'), 'Jalan Besar');         // unclear: no country appended
});

test('Malaysian section codes keep their capitals', () => {
  assert.match(gq('no 5 jln ss 2/24 47300 petaling jaya'), /Jalan SS 2\/24/);
});

test('postcode -> state', () => {
  const cases = { '83000': 'Johor', '50450': 'Kuala Lumpur', '47300': 'Selangor', '10200': 'Penang',
    '75000': 'Melaka', '88000': 'Sabah', '93000': 'Sarawak', '30000': 'Perak', '62000': 'Putrajaya' };
  Object.keys(cases).forEach((pc) => assert.equal(stateForPostcode(pc), cases[pc], pc));
  assert.equal(stateForPostcode('680153'), null);   // Singapore (6 digits)
  assert.equal(stateForPostcode(null), null);
});

test('only Malaysian addresses are classed as Malaysia (these skip OpenStreetMap)', () => {
  assert.equal(buildQueries('5, jalan maju 6, taman maju 83000').country, 'my');
  assert.equal(buildQueries('680153').country, 'sg');
  assert.equal(buildQueries('Blk 123 AMK Ave 6').country, 'sg');
  assert.equal(buildQueries('jalan besar').country, null);
});
