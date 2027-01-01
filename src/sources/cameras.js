import { getJson, getText } from '../fetch.js';

const HOUR = 3600_000;

// Each camera becomes { id, name, lat, lon, img }. Only the address of the
// picture is kept: browsers load pictures straight from the road agency.
function cameraSource({ id, city, country, publisher, home, every = 6 * HOUR, load, parse }) {
  return {
    id: `cameras-${id}`,
    kind: 'cameras',
    name: 'Traffic cameras',
    place: country ? `${city}, ${country}` : city,
    publisher, home, every,
    async collect() {
      const cameras = parse(await load()).filter(isUsable);
      if (!cameras.length) throw new Error('The list had no working cameras');
      return { metrics: { cameras: cameras.length }, data: { city, cameras } };
    },
  };
}

export function isUsable({ lat, lon, img }) {
  return Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0) && /^https:\/\//.test(img ?? '');
}

export function parseLondon(places) {
  return places.map((place) => {
    const extra = Object.fromEntries(place.additionalProperties.map(({ key, value }) => [key, value]));
    return {
      id: place.id, name: place.commonName, lat: place.lat, lon: place.lon,
      img: extra.available === 'true' ? extra.imageUrl : null,
    };
  });
}

export function parseNewYork(cameras) {
  return cameras.filter((c) => String(c.isOnline) === 'true').map((c) => ({
    id: c.id, name: c.name, lat: c.latitude, lon: c.longitude, img: c.imageUrl,
  }));
}

// Station names look like "kt51_Inkoo": a road number, then the place.
export function parseFinland({ features }) {
  return features.filter((f) => f.properties.collectionStatus === 'GATHERING').map(({ geometry, properties }) => {
    const preset = properties.presets.find((p) => p.inCollection);
    const [road, ...place] = properties.name.split('_');
    return {
      id: properties.id, name: place.length ? `${place.join(' ')}, road ${road.replace(/\D/g, '')}` : road,
      lon: geometry.coordinates[0], lat: geometry.coordinates[1],
      img: preset ? `https://weathercam.digitraffic.fi/${preset.id}.jpg` : null,
    };
  });
}

export function parseSingapore({ items }) {
  return items[0].cameras.map((c) => ({
    id: c.camera_id, name: `Camera ${c.camera_id}`,
    lat: c.location.latitude, lon: c.location.longitude, img: c.image,
  }));
}

export function parseHongKong(text) {
  const [head, ...rows] = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    .map((line) => line.split('\t').map((cell) => cell.replace(/^"|"$/g, '').trim()));
  const cell = (row, name) => row[head.indexOf(name)];
  return rows.map((row) => ({
    id: cell(row, 'key'),
    // Descriptions end with the camera's own code in brackets.
    name: cell(row, 'description')?.replace(/\s*\[[^\]]*\]$/, ''),
    lat: Number(cell(row, 'latitude')), lon: Number(cell(row, 'longitude')), img: cell(row, 'url'),
  }));
}

export function parseNewZealand({ response }) {
  const isTrue = (value) => String(value) === 'true';
  return response.camera.filter((c) => !isTrue(c.offline) && !isTrue(c.underMaintenance)).map((c) => ({
    id: String(c.id), name: c.name, lat: Number(c.latitude), lon: Number(c.longitude),
    img: new URL(c.imageUrl, 'https://trafficnz.info').href,
  }));
}

export function parseCaltrans({ data }) {
  return data.filter(({ cctv }) => cctv.inService === 'true').map(({ cctv }) => ({
    id: String(cctv.index), name: cctv.location.locationName,
    lat: Number(cctv.location.latitude), lon: Number(cctv.location.longitude),
    img: cctv.imageData.static.currentImageURL,
  }));
}

export const cameraSources = [
  cameraSource({
    id: 'london', city: 'London', country: 'United Kingdom',
    publisher: 'Transport for London', home: 'https://tfl.gov.uk/info-for/open-data-users/',
    load: () => getJson('https://api.tfl.gov.uk/Place/Type/JamCam'), parse: parseLondon,
  }),
  cameraSource({
    id: 'new-york', city: 'New York', country: 'United States',
    publisher: 'NYC Department of Transportation', home: 'https://webcams.nyctmc.org/',
    load: () => getJson('https://webcams.nyctmc.org/api/cameras'), parse: parseNewYork,
  }),
  cameraSource({
    id: 'los-angeles', city: 'Los Angeles', country: 'United States',
    publisher: 'Caltrans', home: 'https://cwwp2.dot.ca.gov/',
    load: () => getJson('https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json'), parse: parseCaltrans,
  }),
  cameraSource({
    id: 'hong-kong', city: 'Hong Kong',
    publisher: 'Hong Kong Transport Department', home: 'https://data.gov.hk/en/',
    load: () => getText(
      'https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.csv',
      { encoding: 'utf-16le' }
    ),
    parse: parseHongKong,
  }),
  cameraSource({
    id: 'singapore', city: 'Singapore',
    publisher: 'Land Transport Authority', home: 'https://data.gov.sg/',
    // These picture addresses change with every new picture.
    every: 2 * 60_000,
    load: () => getJson('https://api.data.gov.sg/v1/transport/traffic-images'), parse: parseSingapore,
  }),
  cameraSource({
    id: 'finland', city: 'Finland',
    publisher: 'Fintraffic / digitraffic.fi', home: 'https://www.digitraffic.fi/en/',
    load: () => getJson('https://tie.digitraffic.fi/api/weathercam/v1/stations'), parse: parseFinland,
  }),
  cameraSource({
    id: 'new-zealand', city: 'New Zealand',
    publisher: 'NZ Transport Agency Waka Kotahi', home: 'https://trafficnz.info/',
    load: () => getJson('https://trafficnz.info/service/traffic/rest/4/cameras/all'), parse: parseNewZealand,
  }),
];
