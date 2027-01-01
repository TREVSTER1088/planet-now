import { h } from './dom.js';

const WALL_SIZE = 8;
const REFRESH = 60_000;

// The time at the end makes the browser fetch a new picture instead of reusing its copy.
const fresh = (url) => `${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / 30_000)}`;

// These two send a normal picture that says "unavailable" when a camera is down. They also allow
// other sites to read their pixels, so the notice can be told apart from a real view.
const READABLE = new Set(['cwwp2.dot.ca.gov', 'tdcctv.data.one.gov.hk']);
const readable = (url) => READABLE.has(new URL(url).host);

export function picture(camera, { onload, onerror } = {}) {
  return h('img', {
    crossorigin: readable(camera.img) ? 'anonymous' : null,
    src: fresh(camera.img), alt: `Live picture: ${camera.name}, ${camera.city}`,
    referrerpolicy: 'no-referrer', decoding: 'async', onload, onerror,
  });
}

// A notice is mostly one flat, bright colour. A street never is, even in fog or at night.
export function isNotice(img) {
  if (!readable(img.src)) return false;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingEnabled = false;
  context.drawImage(img, 0, 0, 64, 48);
  const { data } = context.getImageData(0, 0, 64, 48);
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const colour = (data[i] >> 3 << 10) | (data[i + 1] >> 3 << 5) | (data[i + 2] >> 3);
    counts.set(colour, (counts.get(colour) ?? 0) + 1);
  }
  const [colour, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
  const bright = Math.max(colour >> 10, (colour >> 5) & 31) > 18;
  return bright && count > 64 * 48 * 0.4;
}

export function createWall() {
  const wall = document.getElementById('wall');
  const viewer = document.getElementById('viewer');
  const select = document.getElementById('camera-place');
  const cities = new Map(); // city -> cameras
  const broken = new Set();
  let shown = []; // [{ city, id }]
  let open = null;

  const find = ({ city, id }) => cities.get(city)?.find((camera) => camera.id === id);
  const usable = (city) => cities.get(city).filter((c) => !broken.has(key(c)) && !shown.some((x) => key(x) === key(c)));

  function pick(city) {
    const choice = usable(city);
    return choice[Math.floor(Math.random() * choice.length)];
  }

  function shuffle() {
    const places = select.value ? [select.value] : [...cities.keys()];
    shown = [];
    for (let i = 0; shown.length < WALL_SIZE && i < WALL_SIZE * 2; i += 1) {
      const camera = places.length && pick(places[i % places.length]);
      if (camera) shown.push({ city: camera.city, id: camera.id });
    }
    draw();
  }

  function replace(slot) {
    broken.add(key(shown[slot]));
    const camera = pick(shown[slot].city);
    if (!camera || broken.size > 200) return;
    shown[slot] = { city: camera.city, id: camera.id };
    wall.children[slot]?.replaceWith(tile(camera, slot));
  }

  function tile(camera, slot) {
    return h('button', { class: 'camera', type: 'button', onclick: () => view(camera) },
      picture(camera, {
        // The wall may have been reshuffled while this was loading.
        onload: ({ target }) => { if (target.isConnected && isNotice(target)) replace(slot); },
        onerror: ({ target }) => { if (target.isConnected) replace(slot); },
      }),
      h('strong', {}, camera.name), h('span', {}, camera.city));
  }

  function draw() {
    wall.replaceChildren(...shown.map((ref, slot) => tile(find(ref), slot)));
  }

  function view(camera) {
    open = camera;
    viewer.replaceChildren(
      h('div', { class: 'heading' }, h('h2', {}, camera.name), h('span', { class: 'soft' }, camera.city),
        h('button', { type: 'button', onclick: () => viewer.close() }, 'Close')),
      picture(camera));
    viewer.showModal();
  }
  viewer.addEventListener('close', () => { open = null; });
  viewer.addEventListener('click', (event) => { if (event.target === viewer) viewer.close(); });

  // Load the next picture before swapping it in, so the wall never flashes empty.
  function refresh(img, camera) {
    if (!img || !camera) return;
    const next = new Image();
    next.referrerPolicy = 'no-referrer';
    if (readable(camera.img)) next.crossOrigin = 'anonymous';
    next.onload = () => { img.src = next.src; };
    next.src = fresh(camera.img);
  }
  setInterval(() => {
    if (document.hidden) return;
    shown.forEach((ref, slot) => refresh(wall.children[slot]?.querySelector('img'), find(ref)));
    if (open) refresh(viewer.querySelector('img'), find(open));
  }, REFRESH);

  select.addEventListener('change', shuffle);
  document.getElementById('camera-more').addEventListener('click', shuffle);

  return {
    set(city, cameras) {
      const isNew = !cities.has(city);
      cities.set(city, cameras.map((camera) => ({ ...camera, city })));
      if (isNew) select.append(h('option', { value: city }, city));
      const gone = shown.some((ref) => !find(ref));
      // Fill the wall as places arrive, then leave it alone until someone asks for more.
      if (gone || (isNew && !select.value)) shuffle();
    },
    all: () => [...cities.values()].flat(),
    places: () => cities.size,
  };
}

const key = ({ city, id }) => `${city}/${id}`;
