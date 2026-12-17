'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildQueries } = require('../js/normalizer.js');
const { Geocoder } = require('../js/geocoder.js');

const row = (name, road, postcode, extra) => Object.assign({
  place_id: Math.random(), lat: '1.85', lon: '102.93', category: 'highway', type: 'residential',
  name: name, display_name: name + ', Malaysia',
  address: { road: road, postcode: postcode, country_code: 'my', country: 'Malaysia' }
}, extra);

const level = (plan, l) => plan.queries.find((q) => q.level === l);

test('loose fallback must not return look-alike streets in another town (Batu Pahat case)', () => {
  const plan = buildQueries('5, jalan maju 6, taman maju 83000 batu pahat johor');
  // What OpenStreetMap really returned for the "street" fallback: other roads in a different Taman Maju, postcode 86400.
  const data = [
    row('Jalan Anggerik', 'Jalan Anggerik', '86400'),
    row('Jalan Mawar', 'Jalan Mawar', '86400'),
    row('Jalan Kluang', 'Jalan Kluang', '86400')
  ];
  assert.deepEqual(Geocoder._toPlaces(data, plan, level(plan, 'street'), null), []);
});

test('the right street is kept when OSM has a neighbouring postcode (83050 vs typed 83000)', () => {
  const plan = buildQueries('5, jalan maju 6, taman maju 83000 batu pahat johor');
  const data = [row('Jalan Maju 6', 'Jalan Maju 6', '83050')];
  const places = Geocoder._toPlaces(data, plan, level(plan, 'street'), null);
  assert.equal(places.length, 1);
  assert.equal(places[0].approximate, true);   // street found, but not house number 5
});

test('multi-postcode values such as "50050;50450" are handled', () => {
  const plan = buildQueries('12 Jalan Ampang, 50450 Kuala Lumpur');
  const data = [row('Jalan Ampang', 'Jalan Ampang', '50050;50450')];
  assert.equal(Geocoder._toPlaces(data, plan, level(plan, 'street'), null).length, 1);
});

test('a street result is kept when name and postcode match what was typed', () => {
  const plan = buildQueries('12 Jalan Ampang, 50450 Kuala Lumpur');
  const data = [row('Jalan Ampang', 'Jalan Ampang', '50450')];
  assert.equal(Geocoder._toPlaces(data, plan, level(plan, 'street'), null).length, 1);
});

test('a street result with the right name but a different postcode is rejected on fallback', () => {
  const plan = buildQueries('12 Jalan Ampang, 50450 Kuala Lumpur');
  const data = [row('Jalan Ampang', 'Jalan Ampang', '68000')];
  assert.equal(Geocoder._toPlaces(data, plan, level(plan, 'street'), null).length, 0);
});

test('postcode-only area result is accepted when the postcode matches, and flagged approximate', () => {
  const plan = buildQueries('5, jalan maju 6, taman maju 83000 batu pahat johor');
  const data = [row('83000', undefined, '83000', { category: 'place', type: 'postcode', name: '83000' })];
  const places = Geocoder._toPlaces(data, plan, level(plan, 'area'), null);
  assert.equal(places.length, 1);
  assert.equal(places[0].approximate, true);
});

test('exact-level results are trusted even when the OSM name differs (alternate/Malay names)', () => {
  const plan = buildQueries('Petronas Twin Towers');
  const data = [row('Menara Berkembar Petronas', 'Persiaran Petronas', '50088', { category: 'office', type: 'office' })];
  assert.equal(Geocoder._toPlaces(data, plan, level(plan, 'exact'), null).length, 1);
});

test('missing house number on a road result is flagged approximate; a POI is not', () => {
  const plan = buildQueries('12 Jalan Ampang Kuala Lumpur');
  const road = Geocoder._toPlaces([row('Jalan Ampang', 'Jalan Ampang', '50450')], plan, level(plan, 'exact'), null);
  assert.equal(road[0].approximate, true);
  const poi = Geocoder._toPlaces([row('Klinik Ampang', 'Jalan Ampang', '50450', { category: 'amenity', type: 'clinic' })],
    plan, level(plan, 'exact'), null);
  assert.equal(poi[0].approximate, false);
});

test('bus stops are pushed out when a real place is returned', () => {
  const plan = buildQueries('Hospital Kuala Lumpur');
  const data = [
    row('Hospital Kuala Lumpur', 'Jalan Pahang', '50586', { category: 'highway', type: 'bus_stop' }),
    row('Hospital Kuala Lumpur', 'Jalan Pahang', '50586', { category: 'amenity', type: 'hospital', place_id: 2 })
  ];
  const places = Geocoder._toPlaces(data, plan, level(plan, 'exact'), null);
  assert.equal(places.length, 1);
});
