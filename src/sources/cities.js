import { getJson } from '../fetch.js';
import { localToUtc } from '../time.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const AVERAGE_DAYS = 28;
const TEN_MINUTES_PER_DAY = 144;
const CHICAGO = 'https://data.cityofchicago.org/resource/spqx-js37.json';

// Chicago publishes red light violations as a total per camera per day, about
// two weeks later, not live. A four week average divided by the number of
// 10 minute periods in a day gives the typical figure.
export function parseRedLights(rows) {
  const days = rows.map((r) => ({
    date: r.violation_date.slice(0, 10), violations: Number(r.v), cameras: Number(r.c),
  })).sort((a, b) => a.date.localeCompare(b.date));
  const recent = days.slice(-AVERAGE_DAYS);
  if (!recent.length) throw new Error('The city sent no daily totals');
  const perDay = recent.reduce((sum, d) => sum + d.violations, 0) / recent.length;
  return { days, perDay, perTenMinutes: perDay / TEN_MINUTES_PER_DAY, averageDays: recent.length };
}

export const chicagoRedLights = {
  id: 'red-lights', name: 'Red light violations', place: 'Chicago, United States',
  publisher: 'City of Chicago',
  home: 'https://data.cityofchicago.org/Transportation/Red-Light-Camera-Violations/spqx-js37',
  every: 6 * 60 * MINUTE,
  async collect() {
    const query = (params) => getJson(`${CHICAGO}?${new URLSearchParams(params)}`, { timeout: 90_000 });
    const rows = await query({
      $select: 'violation_date,sum(violations) as v,count(distinct camera_id) as c',
      $group: 'violation_date', $order: 'violation_date DESC', $limit: 90,
    });
    const { days, averageDays, perDay, perTenMinutes } = parseRedLights(rows);
    const since = days.at(-averageDays).date;
    const top = await query({
      $select: 'intersection,sum(violations) as v', $where: `violation_date >= '${since}'`,
      $group: 'intersection', $order: 'v DESC', $limit: 8,
    });
    return {
      metrics: { perTenMinutes, perDay },
      data: {
        days, averageDays,
        intersections: top.map((r) => ({ name: r.intersection, violations: Number(r.v) })),
      },
    };
  },
};

export function parseBikes({ data }) {
  const open = data.stations.filter((s) => s.is_renting && s.is_installed);
  const sum = (key) => open.reduce((total, s) => total + (s[key] ?? 0), 0);
  return {
    metrics: {
      bikes: sum('num_bikes_available'), electric: sum('num_ebikes_available'), docks: sum('num_docks_available'),
      stations: open.length, empty: open.filter((s) => !s.num_bikes_available).length,
    },
    data: {},
  };
}

export const cityBikes = {
  id: 'bikes', name: 'Citi Bike', place: 'New York, United States',
  publisher: 'Citi Bike', home: 'https://citibikenyc.com/system-data',
  every: 2 * MINUTE,
  collect: async () => parseBikes(await getJson('https://gbfs.citibikenyc.com/gbfs/en/station_status.json')),
};

const LONDON_SEVERITY = ['Severe', 'Serious', 'Moderate', 'Minimal'];

export function parseRoads(list) {
  const rank = ({ severity }) => {
    const i = LONDON_SEVERITY.indexOf(severity);
    return i < 0 ? LONDON_SEVERITY.length : i;
  };
  const rows = [...list].sort((a, b) => rank(a) - rank(b));
  return {
    metrics: { disruptions: rows.length, serious: rows.filter((d) => rank(d) < 2).length },
    data: {
      disruptions: rows.slice(0, 5).map((d) => ({ severity: d.severity, category: d.category, road: roadName(d.comments) })),
    },
  };
}

// "[A40] WESTWAY (W14) (Westbound) at the junction of ..." keeps only the road.
export function roadName(comments) {
  const [, number, name] = /^\[([^\]]+)\]\s*([^(]*)/.exec(comments ?? '') ?? [];
  if (!number) return 'London road';
  return `${number} ${name.split(/ (?:at|between|from|near|-) /)[0].trim()}`.trim().slice(0, 60);
}

export const londonRoads = {
  id: 'london-roads', name: 'Road disruptions', place: 'London, United Kingdom',
  publisher: 'Transport for London', home: 'https://tfl.gov.uk/info-for/open-data-users/',
  every: 5 * MINUTE,
  collect: async () => parseRoads(await getJson('https://api.tfl.gov.uk/Road/all/Disruption')),
};

export function parseFireCalls(rows, now = Date.now()) {
  const calls = rows.filter((r) => r.datetime && r.type)
    .map((r) => ({ type: r.type, time: localToUtc(r.datetime, 'America/Los_Angeles') }))
    .sort((a, b) => b.time - a.time);
  return {
    metrics: { calls: calls.filter((c) => now - c.time < DAY).length },
    data: { calls: calls.slice(0, 6) },
  };
}

export const seattleFire = {
  id: 'seattle-fire', name: 'Fire and rescue calls', place: 'Seattle, United States',
  publisher: 'City of Seattle',
  home: 'https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj',
  every: 5 * MINUTE,
  // The feed also has street addresses. Medical calls can point at someone's
  // home, so addresses are never requested.
  collect: async () => parseFireCalls(await getJson(
    `https://data.seattle.gov/resource/kzjm-xkqj.json?${new URLSearchParams({
      $select: 'type,datetime', $order: 'datetime DESC', $limit: 800,
    })}`
  )),
};
