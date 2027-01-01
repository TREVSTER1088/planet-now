import { getJson } from '../fetch.js';

const MINUTE = 60_000;

export function parseQuakes({ features }) {
  const quakes = features.filter((f) => f.properties.mag !== null && f.properties.type === 'earthquake').map((f) => ({
    mag: f.properties.mag, place: f.properties.place, time: f.properties.time, url: f.properties.url,
    lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], depth: f.geometry.coordinates[2],
  })).sort((a, b) => b.mag - a.mag);
  return { metrics: { quakes: quakes.length, strongest: quakes[0]?.mag ?? null }, data: { quakes } };
}

// Storms and icebergs move, so the last position is the current one.
export function parseEvents({ events }) {
  const rows = events.flatMap((e) => {
    const last = e.geometry.at(-1);
    if (last?.type !== 'Point') return [];
    return [{
      title: e.title, category: e.categories[0]?.title ?? 'Event', time: Date.parse(last.date),
      lon: last.coordinates[0], lat: last.coordinates[1],
    }];
  });
  return { metrics: { events: rows.length }, data: { events: rows } };
}

const SEVERITIES = ['Extreme', 'Severe', 'Moderate', 'Minor'];

export function parseAlerts({ features }) {
  const alerts = features.map((f) => f.properties);
  const byEvent = new Map();
  for (const { event } of alerts) byEvent.set(event, (byEvent.get(event) ?? 0) + 1);
  return {
    metrics: { alerts: alerts.length },
    data: {
      severity: SEVERITIES.map((name) => ({ name, count: alerts.filter((a) => a.severity === name).length })),
      events: [...byEvent].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    },
  };
}

const CITIES = [
  ['Delhi', 28.61, 77.21], ['Beijing', 39.9, 116.41], ['Lagos', 6.52, 3.38], ['Cairo', 30.04, 31.24],
  ['Mexico City', 19.43, -99.13], ['Jakarta', -6.21, 106.85], ['São Paulo', -23.55, -46.63],
  ['Paris', 48.86, 2.35], ['New York', 40.71, -74.01], ['Tokyo', 35.68, 139.69],
  ['Johannesburg', -26.2, 28.05], ['Sydney', -33.87, 151.21],
];

export function parseAir(list, cities = CITIES) {
  const rows = list.map(({ current }, i) => ({
    city: cities[i][0], aqi: current.us_aqi, pm25: current.pm2_5,
  })).filter((r) => r.aqi !== null).sort((a, b) => b.aqi - a.aqi);
  return { metrics: {}, data: { cities: rows } };
}

export function parseSpaceWeather(kp, wind) {
  const readings = kp.slice(-24).map((r) => [Date.parse(`${r.time_tag}Z`), Number(r.Kp)]);
  return {
    metrics: { kp: readings.at(-1)?.[1] ?? null, windSpeed: Number(wind[0]?.proton_speed) || null },
    data: { kp: readings },
  };
}

export function parseCarbon({ data }) {
  const { actual, forecast, index } = data[0].intensity;
  return { metrics: { intensity: actual ?? forecast }, data: { index, measured: actual !== null } };
}

export const earthquakes = {
  id: 'earthquakes', name: 'Earthquakes', place: 'Worldwide',
  publisher: 'U.S. Geological Survey', home: 'https://earthquake.usgs.gov/',
  every: 2 * MINUTE,
  collect: async () => parseQuakes(
    await getJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson')
  ),
};

export const naturalEvents = {
  id: 'events', name: 'Storms, fires, volcanoes and ice', place: 'Worldwide',
  publisher: 'NASA EONET', home: 'https://eonet.gsfc.nasa.gov/',
  every: 30 * MINUTE,
  collect: async () => parseEvents(await getJson('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30')),
};

export const usWeatherAlerts = {
  id: 'alerts', name: 'Weather alerts', place: 'United States',
  publisher: 'National Weather Service', home: 'https://www.weather.gov/',
  every: 5 * MINUTE,
  collect: async () => parseAlerts(await getJson('https://api.weather.gov/alerts/active?status=actual')),
};

export const airQuality = {
  id: 'air', name: 'Air quality', place: `${CITIES.length} cities`,
  publisher: 'Open-Meteo / CAMS', home: 'https://open-meteo.com/',
  every: 30 * MINUTE,
  async collect() {
    const query = new URLSearchParams({
      latitude: CITIES.map((c) => c[1]).join(), longitude: CITIES.map((c) => c[2]).join(), current: 'us_aqi,pm2_5',
    });
    return parseAir(await getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${query}`));
  },
};

export const spaceWeather = {
  id: 'space-weather', name: 'Space weather', place: 'Earth and Sun',
  publisher: 'NOAA Space Weather Prediction Center', home: 'https://www.swpc.noaa.gov/',
  every: 10 * MINUTE,
  async collect() {
    const [kp, wind] = await Promise.all([
      getJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'),
      getJson('https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json'),
    ]);
    return parseSpaceWeather(kp, wind);
  },
};

export const ukCarbon = {
  id: 'carbon', name: 'Electricity carbon', place: 'Great Britain',
  publisher: 'National Energy System Operator', home: 'https://carbonintensity.org.uk/',
  every: 10 * MINUTE,
  collect: async () => parseCarbon(await getJson('https://api.carbonintensity.org.uk/intensity')),
};
