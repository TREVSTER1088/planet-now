import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isUsable, parseCaltrans, parseFinland, parseHongKong, parseLondon, parseNewYork, parseNewZealand, parseSingapore,
} from '../src/sources/cameras.js';

test('a camera needs a position and an https picture', () => {
  const camera = { lat: 51.5, lon: -0.1, img: 'https://example.org/1.jpg' };
  assert.equal(isUsable(camera), true);
  assert.equal(isUsable({ ...camera, lat: 0, lon: 0 }), false);
  assert.equal(isUsable({ ...camera, lat: NaN }), false);
  assert.equal(isUsable({ ...camera, img: 'http://example.org/1.jpg' }), false);
  assert.equal(isUsable({ ...camera, img: null }), false);
});

test('London: cameras marked as unavailable get no picture', () => {
  const place = (available) => ({
    id: 'JamCams_1', commonName: 'Brighton Road', lat: 51.4, lon: -0.1,
    additionalProperties: [
      { key: 'available', value: available }, { key: 'imageUrl', value: 'https://example.org/1.jpg' },
    ],
  });
  const [on, off] = parseLondon([place('true'), place('false')]);
  assert.deepEqual(on, { id: 'JamCams_1', name: 'Brighton Road', lat: 51.4, lon: -0.1, img: 'https://example.org/1.jpg' });
  assert.equal(off.img, null);
});

test('New York: offline cameras are left out', () => {
  const camera = { id: 'a', name: 'Broadway', latitude: 40.7, longitude: -74, imageUrl: 'https://example.org/a.jpg' };
  const cameras = parseNewYork([{ ...camera, isOnline: 'true' }, { ...camera, id: 'b', isOnline: 'false' }]);
  assert.deepEqual(cameras.map((c) => c.id), ['a']);
});

test('Finland: station names become readable and the active view is used', () => {
  const station = (collectionStatus) => ({
    geometry: { coordinates: [24, 60, 0] },
    properties: {
      id: 'C01', name: 'kt51_Inkoo', collectionStatus,
      presets: [{ id: 'C0100', inCollection: false }, { id: 'C0101', inCollection: true }],
    },
  });
  assert.deepEqual(parseFinland({ features: [station('GATHERING'), station('REMOVED_TEMPORARILY')] }), [{
    id: 'C01', name: 'Inkoo, road 51', lat: 60, lon: 24, img: 'https://weathercam.digitraffic.fi/C0101.jpg',
  }]);
});

test('Singapore', () => {
  const cameras = [{ camera_id: '1001', location: { latitude: 1.3, longitude: 103.9 }, image: 'https://example.org/s.jpg' }];
  assert.deepEqual(parseSingapore({ items: [{ cameras }] }), [
    { id: '1001', name: 'Camera 1001', lat: 1.3, lon: 103.9, img: 'https://example.org/s.jpg' },
  ]);
});

test('Hong Kong: tab separated, quoted, with a byte order mark', () => {
  const text = '\uFEFF"key"\t"description"\t"latitude"\t"longitude"\t"url"\r\n'
    + '"H429F"\t"Aberdeen Tunnel [H429F]"\t"22.25"\t"114.17"\t"https://example.org/h.jpg"\r\n';
  assert.deepEqual(parseHongKong(text), [
    { id: 'H429F', name: 'Aberdeen Tunnel', lat: 22.25, lon: 114.17, img: 'https://example.org/h.jpg' },
  ]);
});

test('New Zealand: relative picture addresses, no offline cameras', () => {
  const camera = { id: 7, name: 'SH1', latitude: '-36.8', longitude: '174.7', imageUrl: '/camera/7.jpg' };
  assert.deepEqual(parseNewZealand({ response: { camera: [
    { ...camera, offline: 'false', underMaintenance: 'false' },
    { ...camera, offline: 'true', underMaintenance: 'false' },
    { ...camera, offline: false, underMaintenance: true },
  ] } }), [{ id: '7', name: 'SH1', lat: -36.8, lon: 174.7, img: 'https://trafficnz.info/camera/7.jpg' }]);
});

test('Los Angeles: only cameras in service', () => {
  const entry = (inService) => ({ cctv: {
    index: 3, inService, location: { locationName: 'I-110', latitude: '33.8', longitude: '-118.3' },
    imageData: { static: { currentImageURL: 'https://example.org/l.jpg' } },
  } });
  assert.deepEqual(parseCaltrans({ data: [entry('true'), entry('false')] }), [
    { id: '3', name: 'I-110', lat: 33.8, lon: -118.3, img: 'https://example.org/l.jpg' },
  ]);
});
