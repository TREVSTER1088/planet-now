import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
import { h, link, moment, number, s } from './dom.js';
import { picture } from './cameras.js';

// Browsers only start workers from their own origin, so a tiny local one imports the real file.
maplibregl.setWorkerUrl(URL.createObjectURL(new Blob(
  ["import 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl-worker.mjs';"],
  { type: 'text/javascript' },
)));

const dark = matchMedia('(prefers-color-scheme: dark)');
const style = () => `https://tiles.openfreemap.org/styles/${dark.matches ? 'dark' : 'positron'}`;
const colour = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

const SHAPES = {
  arrow: 'M7 1L12 13L7 10L2 13Z',
  boat: 'M7 1C10 4 10.5 7 10.5 13H3.5C3.5 7 4 4 7 1Z',
  square: 'M3 3H11V11H3Z',
  diamond: 'M7 1L13 7L7 13L1 7Z',
  dot: 'M7 2A5 5 0 1 1 6.99 2Z',
  ring: 'M7 1A6 6 0 1 1 6.99 1ZM7 4A3 3 0 1 0 7.01 4Z',
};

// Rows from every camera source are merged into one layer; the others have one source each.
const LAYERS = [
  { id: 'cameras', name: 'Cameras', tone: 'blue', shape: 'dot', on: true },
  { id: 'aircraft', name: 'Aircraft', tone: 'aqua', shape: 'arrow', on: true },
  { id: 'ships', name: 'Ships', tone: 'aqua', shape: 'boat', on: true },
  { id: 'trains', name: 'Trains', tone: 'aqua', shape: 'square', on: true },
  { id: 'iss', name: 'Space station', tone: 'aqua', shape: 'ring', on: true },
  { id: 'earthquakes', name: 'Earthquakes', tone: 'orange', shape: 'dot', on: true },
  { id: 'events', name: 'Storms, fires, volcanoes, ice', tone: 'orange', shape: 'diamond', on: true },
];

const point = (lon, lat, properties) => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties,
});
const TO_POINTS = {
  aircraft: ({ aircraft }) => aircraft.map(([lon, lat, heading, callsign, altitude, speed, country]) =>
    point(lon, lat, { heading: heading ?? 0, callsign, altitude, speed, country })),
  ships: ({ ships }) => ships.map(([lon, lat, heading, knots, mmsi]) =>
    point(lon, lat, { heading: heading ?? 0, knots, mmsi })),
  trains: ({ trains }) => trains.map(([lon, lat, speed, train]) => point(lon, lat, { speed, train })),
  iss: (d) => [point(d.lon, d.lat, { altitude: d.altitude, speed: d.speed })],
  earthquakes: ({ quakes }) => quakes.map(({ lon, lat, ...rest }) => point(lon, lat, rest)),
  events: ({ events }) => events.map(({ lon, lat, ...rest }) => point(lon, lat, rest)),
};
const FACTS = {
  aircraft: (p) => [p.callsign || 'Aircraft', { Height: `${number(p.altitude)} m`, Speed: `${number(p.speed)} km/h`, Registered: p.country }],
  ships: (p) => [`Ship ${p.mmsi}`, { Speed: p.knots === undefined || p.knots === null ? 'Not reported' : `${number(p.knots, 1)} knots` }],
  trains: (p) => [`Train ${p.train}`, { Speed: `${number(p.speed)} km/h` }],
  iss: (p) => ['International Space Station', { Height: `${number(p.altitude)} km`, Speed: `${number(p.speed)} km/h` }],
  earthquakes: (p) => [p.place, { Magnitude: number(p.mag, 1), Depth: `${number(p.depth)} km`, Time: moment(p.time) }, p.url],
  events: (p) => [p.title, { Kind: p.category, Reported: moment(p.time) }],
};

export function createMap() {
  const state = new Map(LAYERS.map((l) => [l.id, { ...l, features: [], count: h('span', { class: 'count' }) }]));
  const panel = document.getElementById('selected');
  let map = null;

  document.getElementById('layers').append(...[...state.values()].map((layer) => h('label', {},
    h('input', {
      type: 'checkbox', checked: layer.on,
      onchange: (event) => { layer.on = event.target.checked; applyVisibility(); },
    }),
    s('svg', { viewBox: '0 0 14 14', 'aria-hidden': 'true' },
      s('path', { d: SHAPES[layer.shape], fill: `var(--${layer.tone})`, 'fill-rule': 'evenodd' })),
    layer.name, layer.count)));

  try {
    map = new maplibregl.Map({
      container: 'map', style: style(), center: [15, 28], zoom: 1.25, minZoom: 0.5, maxZoom: 17,
      cooperativeGestures: true, attributionControl: { compact: true },
    });
  } catch (err) {
    console.error(err);
    document.getElementById('map').replaceChildren(
      h('p', { class: 'map-message' }, 'The map needs WebGL, which this browser has turned off.'));
  }

  if (map) {
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.GlobeControl(), 'top-right');
    map.on('style.load', addLayers);
    // MapLibre skips its first size notice, so a map created before the page is laid out would stay small.
    map.once('load', () => map.resize());
    map.on('click', onClick);
    map.on('mousemove', (event) => { map.getCanvas().style.cursor = hit(event) ? 'pointer' : ''; });
    dark.addEventListener('change', () => map.setStyle(style(), { diff: false }));
  }

  function addLayers() {
    for (const layer of state.values()) {
      map.addSource(layer.id, {
        type: 'geojson', data: collection(layer),
        ...(layer.id === 'cameras' && { cluster: true, clusterRadius: 44, clusterMaxZoom: 12 }),
      });
    }
    for (const [tone, shape] of [['aqua', 'arrow'], ['aqua', 'boat'], ['aqua', 'square'], ['aqua', 'ring'], ['orange', 'diamond']]) {
      map.addImage(`planet-${shape}`, draw(SHAPES[shape], colour(tone), colour('page')), { pixelRatio: 3 });
    }
    const edge = { 'circle-stroke-color': colour('page'), 'circle-stroke-width': 1.5 };
    const symbol = (id, icon, size, turn) => map.addLayer({
      id, source: id, type: 'symbol',
      layout: {
        'icon-image': `planet-${icon}`, 'icon-size': size, 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        ...(turn && { 'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map' }),
      },
    });
    map.addLayer({
      id: 'earthquakes', source: 'earthquakes', type: 'circle',
      paint: {
        ...edge, 'circle-color': colour('orange'), 'circle-opacity': 0.75,
        'circle-radius': ['interpolate', ['exponential', 1.7], ['coalesce', ['get', 'mag'], 1], 1, 3, 4, 7, 7, 24],
      },
    });
    const zoomed = ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 1];
    symbol('aircraft', 'arrow', zoomed, true);
    symbol('ships', 'boat', zoomed, true);
    symbol('trains', 'square', zoomed);
    symbol('events', 'diamond', 0.9);
    map.addLayer({
      id: 'cameras', source: 'cameras', type: 'circle',
      paint: {
        ...edge, 'circle-color': colour('blue'),
        'circle-radius': ['case', ['has', 'point_count'], ['step', ['get', 'point_count'], 12, 50, 15, 500, 19], 5],
      },
    });
    map.addLayer({
      id: 'camera-counts', source: 'cameras', type: 'symbol', filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 11,
        'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': '#ffffff' },
    });
    symbol('iss', 'ring', 1.5);
    applyVisibility();
  }

  function applyVisibility() {
    if (!map) return;
    for (const { id, on } of state.values()) {
      for (const layer of id === 'cameras' ? ['cameras', 'camera-counts'] : [id]) {
        if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', on ? 'visible' : 'none');
      }
    }
  }

  function hit({ point: { x, y } }) {
    const layers = [...state.keys()].filter((id) => map.getLayer(id));
    if (!layers.length) return undefined;
    return map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], { layers })[0];
  }

  async function onClick(event) {
    const feature = hit(event);
    if (!feature) return close();
    const center = feature.geometry.coordinates;
    if (feature.properties.cluster) {
      const zoom = await map.getSource('cameras').getClusterExpansionZoom(feature.properties.cluster_id);
      map.easeTo({ center, zoom });
      return undefined;
    }
    return select(feature.source, feature.properties);
  }

  function close() { panel.hidden = true; }

  function select(id, properties) {
    const button = h('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: close }, '×');
    if (id === 'cameras') {
      panel.replaceChildren(h('h3', {}, properties.name), h('p', { class: 'soft' }, properties.city),
        picture(properties), button);
    } else {
      const [title, facts, url] = FACTS[id](properties);
      panel.replaceChildren(h('h3', {}, title), h('dl', {}, Object.entries(facts)
        .filter(([, value]) => value)
        .flatMap(([name, value]) => [h('dt', {}, name), h('dd', {}, value)])),
      ...(url ? [link(url, 'Full report')] : []), button);
    }
    panel.hidden = false;
  }

  function update(id, features) {
    const layer = state.get(id);
    layer.features = features;
    layer.count.textContent = number(features.length);
    map?.getSource(id)?.setData(collection(layer));
  }

  return {
    setCameras: (cameras) => update('cameras', cameras.map(({ lon, lat, ...rest }) => point(lon, lat, rest))),
    setData: (id, data) => { if (TO_POINTS[id]) update(id, TO_POINTS[id](data)); },
  };
}

const collection = ({ features }) => ({ type: 'FeatureCollection', features });

function draw(path, fill, edge) {
  const size = 48;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.scale(size / 16, size / 16);
  ctx.translate(1, 1);
  const shape = new Path2D(path);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.5;
  ctx.stroke(shape);
  ctx.fillStyle = fill;
  ctx.fill(shape, 'evenodd');
  return ctx.getImageData(0, 0, size, size);
}
