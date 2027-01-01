import { getJson } from '../fetch.js';

const MINUTE = 60_000;
const round = (n, digits) => Number(n.toFixed(digits));

// Rows instead of objects: with 5,000 aircraft the repeated keys would be most
// of the download. Order: lon, lat, heading, callsign, altitude m, speed km/h, country
export function parseAircraft({ time, states }) {
  const rows = states.filter((s) => !s[8] && s[5] !== null && s[6] !== null).map((s) => [
    round(s[5], 3), round(s[6], 3), Math.round(s[10] ?? 0), s[1]?.trim() || null,
    s[7] === null ? null : Math.round(s[7]), s[9] === null ? null : Math.round(s[9] * 3.6), s[2],
  ]);
  return {
    metrics: { airborne: rows.length, tracked: states.length },
    data: { asOf: time * 1000, aircraft: rows },
  };
}

// Order: lon, lat, heading, speed in knots, MMSI number
export function parseShips({ features }, now = Date.now()) {
  const rows = features
    .filter((f) => now - f.properties.timestampExternal < 15 * MINUTE)
    .map(({ geometry, properties: p }) => [
      ...geometry.coordinates.map((n) => round(n, 4)),
      // 511 and 360 are how ships say "heading unknown" and "course unknown".
      Math.round(p.heading < 360 ? p.heading : p.cog < 360 ? p.cog : 0),
      // 102.3 means "speed not available".
      p.sog < 102.3 ? p.sog : null, p.mmsi,
    ]);
  return { metrics: { ships: rows.length, moving: rows.filter((r) => r[3] > 0.5).length }, data: { ships: rows } };
}

// Order: lon, lat, speed km/h, train number
export function parseTrains(list, now = Date.now()) {
  const rows = list.filter((t) => now - Date.parse(t.timestamp) < 15 * MINUTE)
    .map((t) => [...t.location.coordinates.map((n) => round(n, 4)), t.speed, t.trainNumber]);
  return { metrics: { trains: rows.length }, data: { trains: rows } };
}

export function parseLaunches({ results }) {
  return {
    metrics: {},
    data: {
      launches: results.map((l) => ({
        name: l.name, time: Date.parse(l.net), status: l.status?.name ?? null,
        provider: l.lsp_name ?? null, place: l.location ?? null,
      })),
    },
  };
}

export const aircraft = {
  id: 'aircraft', name: 'Aircraft', place: 'Worldwide',
  publisher: 'The OpenSky Network', home: 'https://opensky-network.org/',
  // Visitors without an account get a limited number of worldwide calls a day.
  every: 15 * MINUTE,
  collect: async () => parseAircraft(await getJson('https://opensky-network.org/api/states/all', { timeout: 60_000 })),
};

export const ships = {
  id: 'ships', name: 'Ships', place: 'Baltic Sea',
  publisher: 'Fintraffic / digitraffic.fi', home: 'https://www.digitraffic.fi/en/marine-traffic/',
  every: 2 * MINUTE,
  collect: async () => parseShips(await getJson('https://meri.digitraffic.fi/api/ais/v1/locations')),
};

export const trains = {
  id: 'trains', name: 'Trains', place: 'Finland',
  publisher: 'Fintraffic / digitraffic.fi', home: 'https://www.digitraffic.fi/en/railway-traffic/',
  every: MINUTE,
  collect: async () => parseTrains(await getJson('https://rata.digitraffic.fi/api/v1/train-locations/latest/')),
};

export const spaceStation = {
  id: 'iss', name: 'Space station', place: 'Low Earth orbit',
  publisher: 'Where the ISS at?', home: 'https://wheretheiss.at/',
  every: 20_000,
  async collect() {
    const s = await getJson('https://api.wheretheiss.at/v1/satellites/25544');
    return {
      metrics: {},
      data: { lat: s.latitude, lon: s.longitude, altitude: s.altitude, speed: s.velocity },
    };
  },
};

export const launches = {
  id: 'launches', name: 'Rocket launches', place: 'Worldwide',
  publisher: 'The Space Devs', home: 'https://thespacedevs.com/',
  every: 30 * MINUTE,
  collect: async () => parseLaunches(
    await getJson('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=5&mode=list')
  ),
};
