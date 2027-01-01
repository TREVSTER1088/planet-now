import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBikes, parseFireCalls, parseRedLights, parseRoads, roadName } from '../src/sources/cities.js';
import { parseAircraft, parseLaunches, parseShips, parseTrains } from '../src/sources/movement.js';
import {
  parseAir, parseAlerts, parseCarbon, parseEvents, parseQuakes, parseSpaceWeather,
} from '../src/sources/planet.js';
import { localToUtc } from '../src/time.js';

const NOW = Date.parse('2026-12-31T12:00:00Z');
const MINUTE = 60_000;

test('red lights: averages the newest 28 days only, whatever order they come in', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    violation_date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().replace('Z', ''),
    v: i < 12 ? '99999' : '1440', c: '200',
  })).reverse();
  const result = parseRedLights(rows);
  assert.equal(result.averageDays, 28);
  assert.equal(result.perDay, 1440);
  assert.equal(result.perTenMinutes, 10);
  assert.deepEqual(result.days[0], { date: '2026-11-01', violations: 99999, cameras: 200 });
});

test('red lights: an empty answer is a failure, not zero', () => {
  assert.throws(() => parseRedLights([]), /no daily totals/);
});

test('bikes: closed stations do not count', () => {
  const station = { is_renting: 1, is_installed: 1, num_bikes_available: 5, num_ebikes_available: 2, num_docks_available: 9 };
  const { metrics } = parseBikes({ data: { stations: [
    station, { ...station, num_bikes_available: 0, num_ebikes_available: 0 }, { ...station, is_renting: 0 },
  ] } });
  assert.deepEqual(metrics, { bikes: 5, electric: 2, docks: 18, stations: 2, empty: 1 });
});

test('London roads: worst first, and the original list is untouched', () => {
  const list = ['Minimal', 'Something new', 'Severe', 'Serious'].map((severity) => ({ severity, category: 'Works', comments: '' }));
  const { metrics, data } = parseRoads(list);
  assert.deepEqual(metrics, { disruptions: 4, serious: 2 });
  assert.deepEqual(data.disruptions.map((d) => d.severity), ['Severe', 'Serious', 'Minimal', 'Something new']);
  assert.equal(list[0].severity, 'Minimal');
});

test('London road names', () => {
  assert.equal(roadName('[A40] WESTWAY (W14) (Westbound) at the junction of Wood Lane'), 'A40 WESTWAY');
  assert.equal(roadName('[A406] NORTH CIRCULAR ROAD at Hanger Lane'), 'A406 NORTH CIRCULAR ROAD');
  assert.equal(roadName('Works'), 'London road');
  assert.equal(roadName(undefined), 'London road');
});

test('fire calls: local Seattle times, last 24 hours, newest first', () => {
  const { metrics, data } = parseFireCalls([
    { type: 'Old', datetime: '2026-12-30T03:59:00.000' },
    { type: 'Aid', datetime: '2026-12-30T04:01:00.000' },
    { type: 'New', datetime: '2026-12-31T03:00:00.000' },
    { type: 'No time' },
  ], NOW);
  assert.equal(metrics.calls, 2);
  assert.deepEqual(data.calls.map((c) => c.type), ['New', 'Aid', 'Old']);
  assert.equal(data.calls[0].time, Date.parse('2026-12-31T11:00:00Z'));
});

test('local times follow daylight saving', () => {
  const zone = 'America/Los_Angeles';
  assert.equal(localToUtc('2026-01-15T12:00:00.000', zone), Date.parse('2026-01-15T20:00:00Z'));
  assert.equal(localToUtc('2026-07-15T12:00:00.000', zone), Date.parse('2026-07-15T19:00:00Z'));
});

test('aircraft: on the ground or without a position are left out, speed is km/h', () => {
  const state = (changes) => Object.assign(
    ['abc', 'BAW1  ', 'United Kingdom', 0, 0, -0.12345, 51.5, 10000.4, false, 100, 89.6], changes
  );
  const { metrics, data } = parseAircraft({ time: 1000, states: [
    state({}), state({ 8: true }), state({ 5: null }), state({ 1: '', 7: null, 9: null, 10: null }),
  ] });
  assert.deepEqual(metrics, { airborne: 2, tracked: 4 });
  assert.equal(data.asOf, 1_000_000);
  assert.deepEqual(data.aircraft, [
    [-0.123, 51.5, 90, 'BAW1', 10000, 360, 'United Kingdom'],
    [-0.123, 51.5, 0, null, null, null, 'United Kingdom'],
  ]);
});

test('ships: old positions are dropped and "unknown" codes are understood', () => {
  const ship = (changes) => ({
    geometry: { coordinates: [25, 60] },
    properties: { mmsi: 1, heading: 90, cog: 45, sog: 12, timestampExternal: NOW - MINUTE, ...changes },
  });
  const { metrics, data } = parseShips({ features: [
    ship({}), ship({ heading: 511 }), ship({ heading: 511, cog: 360, sog: 102.3 }),
    ship({ timestampExternal: NOW - 16 * MINUTE }),
  ] }, NOW);
  assert.deepEqual(metrics, { ships: 3, moving: 2 });
  assert.deepEqual(data.ships, [[25, 60, 90, 12, 1], [25, 60, 45, 12, 1], [25, 60, 0, null, 1]]);
});

test('trains: old positions are dropped', () => {
  const train = (minutes) => ({
    trainNumber: 27, speed: 120, timestamp: new Date(NOW - minutes * MINUTE).toISOString(),
    location: { coordinates: [24.94, 60.17] },
  });
  const { metrics, data } = parseTrains([train(1), train(20)], NOW);
  assert.equal(metrics.trains, 1);
  assert.deepEqual(data.trains, [[24.94, 60.17, 120, 27]]);
});

test('launches: missing details become null', () => {
  const { data } = parseLaunches({ results: [{ name: 'Falcon 9', net: '2027-01-02T00:00:00Z' }] });
  assert.deepEqual(data.launches, [
    { name: 'Falcon 9', time: Date.parse('2027-01-02T00:00:00Z'), status: null, provider: null, place: null },
  ]);
});

test('earthquakes: strongest first, without explosions or unmeasured ones', () => {
  const quake = (mag, type = 'earthquake') => ({
    properties: { mag, type, place: 'Somewhere', time: NOW, url: 'https://example.org' },
    geometry: { coordinates: [10, 20, 5] },
  });
  const { metrics, data } = parseQuakes({ features: [quake(2), quake(5), quake(null), quake(6, 'explosion')] });
  assert.deepEqual(metrics, { quakes: 2, strongest: 5 });
  assert.deepEqual(data.quakes.map((q) => q.mag), [5, 2]);
  assert.deepEqual([data.quakes[0].lon, data.quakes[0].lat, data.quakes[0].depth], [10, 20, 5]);
});

test('natural events: the newest position counts, areas are skipped', () => {
  const point = (lon, date) => ({ type: 'Point', coordinates: [lon, 1], date });
  const { data } = parseEvents({ events: [
    { title: 'Storm', categories: [{ title: 'Severe Storms' }], geometry: [point(1, '2026-12-30T00:00Z'), point(2, '2026-12-31T00:00Z')] },
    { title: 'Area', categories: [], geometry: [{ type: 'Polygon', coordinates: [] }] },
  ] });
  assert.deepEqual(data.events, [
    { title: 'Storm', category: 'Severe Storms', time: Date.parse('2026-12-31T00:00Z'), lon: 2, lat: 1 },
  ]);
});

test('weather alerts are counted by severity and by kind', () => {
  const alert = (severity, event) => ({ properties: { severity, event } });
  const { metrics, data } = parseAlerts({ features: [alert('Minor', 'Fog'), alert('Severe', 'Wind'), alert('Severe', 'Wind')] });
  assert.equal(metrics.alerts, 3);
  assert.deepEqual(data.severity.map((s) => s.count), [0, 2, 0, 1]);
  assert.deepEqual(data.events, [{ name: 'Wind', count: 2 }, { name: 'Fog', count: 1 }]);
});

test('air quality: worst city first, cities without a reading are left out', () => {
  const at = (us_aqi) => ({ current: { us_aqi, pm2_5: 1 } });
  const { data } = parseAir([at(20), at(150), at(null)], [['A'], ['B'], ['C']]);
  assert.deepEqual(data.cities.map((c) => c.city), ['B', 'A']);
});

test('space weather: times are UTC and only the last 24 readings are kept', () => {
  const kp = Array.from({ length: 30 }, (_, i) => ({ time_tag: '2026-12-31T00:00:00', Kp: String(i / 10) }));
  const { metrics, data } = parseSpaceWeather(kp, [{ proton_speed: '412' }]);
  assert.deepEqual(metrics, { kp: 2.9, windSpeed: 412 });
  assert.equal(data.kp.length, 24);
  assert.equal(data.kp[0][0], Date.parse('2026-12-31T00:00:00Z'));
});

test('carbon: falls back to the forecast until the measurement is in', () => {
  const answer = (actual) => parseCarbon({ data: [{ intensity: { actual, forecast: 120, index: 'low' } }] });
  assert.deepEqual(answer(null), { metrics: { intensity: 120 }, data: { index: 'low', measured: false } });
  assert.deepEqual(answer(100), { metrics: { intensity: 100 }, data: { index: 'low', measured: true } });
});
