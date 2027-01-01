import { createWall } from './cameras.js';
import { bars, columns, line } from './charts.js';
import { ago, day, h, link, moment, number, s, span, tickTimes } from './dom.js';
import { createMap } from './map.js';

const HOUR = 3600_000;
const sources = new Map(); // id -> description from /api/sources
const results = new Map(); // id -> { updatedAt, metrics, data }
const wall = createWall();
const map = createMap();

const getJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
};
const history = (source, metric) =>
  getJson(`/api/history?${new URLSearchParams({ source, metric, hours: 24 })}`);

// ---- Key figures -----------------------------------------------------------

const FIGURES = {
  aircraft: {
    label: 'Aircraft in the air', tone: 'aqua',
    async draw({ metrics, data }) {
      return {
        value: number(metrics.airborne),
        detail: ['Worldwide, as of ', ago(data.asOf)],
        chart: trend(await history('aircraft', 'airborne'), 'aircraft'),
      };
    },
  },
  cameras: {
    label: 'Public cameras', tone: 'blue',
    draw: () => ({ value: number(wall.all().length), detail: [`Live pictures from ${wall.places()} places`] }),
  },
  earthquakes: {
    label: 'Earthquakes, last 24 h', tone: 'orange',
    draw({ data: { quakes } }) {
      const now = Date.now();
      const hours = Array.from({ length: 24 }, (_, i) => {
        const from = now - (24 - i) * HOUR;
        const value = quakes.filter((q) => q.time >= from && q.time < from + HOUR).length;
        return { value, text: `${value} between ${24 - i} and ${23 - i} hours ago` };
      });
      const top = quakes[0];
      return {
        value: number(quakes.length),
        detail: [top ? `Strongest ${number(top.mag, 1)}, ${top.place}` : 'None reported'],
        chart: columns({ rows: hours, label: 'Earthquakes each hour for the last 24 hours' }),
      };
    },
  },
  'red-lights': {
    label: 'Red lights run per 10 min', tone: 'red-tone',
    draw: ({ metrics, data }) => ({
      value: number(metrics.perTenMinutes, 1),
      detail: [`Chicago average, ${data.averageDays} days to ${day(data.days.at(-1).date)}`],
      chart: columns({
        rows: data.days.slice(-data.averageDays).map((d) => ({
          value: d.violations, text: `${day(d.date)}: ${number(d.violations)} that day`,
        })),
        label: 'Red light violations each day',
      }),
    }),
  },
  bikes: {
    label: 'Shared bikes ready to ride', tone: 'aqua',
    async draw({ metrics }) {
      return {
        value: number(metrics.bikes),
        detail: [`New York, ${number(metrics.electric)} of them electric`],
        chart: trend(await history('bikes', 'bikes'), 'bikes'),
      };
    },
  },
  'space-weather': {
    label: 'Magnetic storm index (Kp)', tone: 'orange',
    draw: ({ metrics, data }) => ({
      value: number(metrics.kp, 1),
      detail: [`${kpWord(metrics.kp)}, on a scale of 0 to 9`],
      chart: kpColumns(data.kp, 'spark'),
    }),
  },
};

function trend(points, noun) {
  if (points.length < 3) return h('p', { class: 'detail' }, 'Collecting history');
  return line({
    points, label: `Number of ${noun} over the last 24 hours`,
    describe: ([t, v]) => `${moment(t)}: ${number(v)}`,
  });
}

const kpWord = (kp) => {
  if (kp >= 5) return `Storm, level G${Math.min(5, Math.floor(kp) - 4)}`;
  return kp >= 4 ? 'Active' : kp >= 3 ? 'Unsettled' : 'Quiet';
};
const kpColumns = (kp, className) => columns({
  rows: kp.map(([t, value]) => ({ value, text: `${moment(t)}: Kp ${number(value, 1)}` })),
  max: 9, className, label: 'Kp index every three hours',
});

const figureEls = new Map(Object.entries(FIGURES).map(([id, { label, tone }]) => [id,
  h('div', { class: `figure ${tone}` }, h('p', { class: 'label' }, label), h('p', { class: 'value' }, '–'),
    h('p', { class: 'detail' }, 'Waiting for data'))]));
document.getElementById('figures').append(...figureEls.values());

async function drawFigure(id) {
  const { value, detail, chart } = await FIGURES[id].draw(results.get(id));
  const el = figureEls.get(id);
  el.replaceChildren(el.firstChild, h('p', { class: 'value' }, value), h('p', { class: 'detail' }, ...detail),
    ...(chart ? [chart] : []));
}

// ---- Red lights ------------------------------------------------------------

function drawRedLights({ metrics, data: { days, averageDays, intersections } }) {
  const first = days.length - averageDays;
  document.getElementById('red-body').replaceChildren(
    h('div', {},
      h('p', { class: 'big' }, number(metrics.perTenMinutes, 1)),
      h('p', {}, 'every 10 minutes, on average'),
      h('p', { class: 'soft' }, `Chicago publishes one total per camera per day, about two weeks late. This is the average over the ${averageDays} days to ${day(days.at(-1).date)}, not a live count.`)),
    h('div', { class: 'red-tone' },
      h('h3', {}, `Violations per day, last ${days.length} days on record`),
      columns({
        className: 'chart', grid: gridFor(Math.max(...days.map((d) => d.violations))),
        label: 'Red light violations per day',
        rows: days.map((d, i) => ({
          value: d.violations, faded: i < first,
          text: `${day(d.date)}: ${number(d.violations)} violations at ${number(d.cameras)} cameras`,
        })),
      }),
      h('p', { class: 'ends' }, h('span', {}, day(days[0].date)),
        h('span', {}, `Stronger colour: the ${averageDays} days in the average`), h('span', {}, day(days.at(-1).date))),
      h('details', {}, h('summary', {}, 'Show as a table'), h('div', { class: 'scroll' },
        table(['Day', 'Violations', 'Cameras reporting'],
          days.toReversed().map((d) => [day(d.date), d.violations, d.cameras]))))),
    h('div', {}, h('h3', {}, 'Busiest intersections'),
      table(['Intersection', 'Violations'], intersections.map((x) => [titleCase(x.name), x.violations])),
      foot('red-lights')));
}

function gridFor(max) {
  const step = [100, 200, 500, 1000, 2000, 5000].find((n) => max / n <= 4) ?? 10_000;
  return Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step);
}

const titleCase = (text) => text.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (_, gap, c) => gap + c.toUpperCase());

function table(heads, rows) {
  const cell = (tag) => (value, i) => h(tag, { class: i ? 'num' : undefined }, typeof value === 'number' ? number(value) : value);
  return h('table', {}, h('thead', {}, h('tr', {}, heads.map(cell('th')))),
    h('tbody', {}, rows.map((row) => h('tr', {}, row.map(cell('td'))))));
}

// ---- Small panels ----------------------------------------------------------

const AQI = [[50, 'Good'], [100, 'Moderate'], [150, 'Poor for sensitive groups'], [200, 'Unhealthy'], [300, 'Very unhealthy'], [Infinity, 'Hazardous']];
const lead = (figure, text) => h('p', { class: 'lead' }, h('b', {}, figure), text);

const PANELS = {
  air: ['Air quality', ({ data: { cities } }) => [
    h('p', { class: 'lead' }, 'US air quality index, worst first. Lower is cleaner.'),
    bars({ rows: cities.map(({ city, aqi }) => ({ name: city, value: aqi, note: AQI.find(([top]) => aqi <= top)[1] })) }),
  ]],
  launches: ['Next rocket launches', ({ data }) => [
    table(['Mission', 'Lifts off'], data.launches.filter((l) => l.time > Date.now()).map((l) => [
      h('span', {}, h('b', {}, l.name), h('br'), h('span', { class: 'soft' }, [l.provider, l.place].filter(Boolean).join(', '))),
      ago(l.time),
    ])),
  ]],
  'space-weather': ['Space weather', ({ metrics, data }) => [
    lead(number(metrics.windSpeed), 'km/s solar wind'),
    h('h3', {}, `Kp index: ${kpWord(metrics.kp).toLowerCase()}`),
    h('div', { class: 'orange' }, kpColumns(data.kp, 'chart')),
    h('p', { class: 'ends' }, h('span', {}, moment(data.kp[0][0])), h('span', {}, moment(data.kp.at(-1)[0]))),
  ]],
  alerts: ['Weather alerts in the United States', ({ metrics, data }) => [
    lead(number(metrics.alerts), 'in force now'),
    bars({ rows: data.severity.map(({ name, count }) => ({ name, value: count })) }),
    h('p', { class: 'note' }, `Most common: ${data.events.slice(0, 3).map((e) => `${e.name} (${e.count})`).join(', ')}.`),
  ]],
  'seattle-fire': ['Fire and rescue calls in Seattle', ({ metrics, data }) => [
    lead(number(metrics.calls), 'in the last 24 hours'),
    table(['Latest calls', 'Dispatched'], data.calls.map((c) => [c.type, ago(c.time)])),
  ]],
  'london-roads': ['Road disruptions in London', ({ metrics, data }) => [
    lead(number(metrics.disruptions), `now, ${number(metrics.serious)} serious or severe`),
    table(['Road', 'Severity'], data.disruptions.map((d) => [
      h('span', {}, d.road, h('br'), h('span', { class: 'soft' }, d.category)), d.severity,
    ])),
  ]],
  carbon: ['Electricity in Great Britain', ({ metrics, data }) => [
    lead(number(metrics.intensity), 'g of CO₂ per kWh'),
    h('p', {}, `Rated ${data.index} for this half hour${data.measured ? '' : ', from the forecast'}.`),
  ]],
  bikes: ['Citi Bike in New York', ({ metrics }) => [
    lead(number(metrics.docks), 'free docks'),
    h('p', {}, `${number(metrics.empty)} of ${number(metrics.stations)} stations have no bikes right now.`),
  ]],
};

const panelEls = new Map(Object.entries(PANELS).map(([id, [title]]) => [id,
  h('section', { class: 'panel blue' }, h('h2', {}, title), h('p', { class: 'soft' }, 'Waiting for data'))]));
document.getElementById('panels').append(...panelEls.values());

function drawPanel(id) {
  const el = panelEls.get(id);
  el.replaceChildren(el.firstChild, ...PANELS[id][1](results.get(id)), foot(id));
}

function foot(id) {
  const source = sources.get(id);
  return h('p', { class: 'note' }, link(source.home, source.publisher), ', updated ', ago(results.get(id).updatedAt));
}

// ---- Sources ---------------------------------------------------------------

const STATUS = {
  working: ['Working', () => s('circle', { cx: 6, cy: 6, r: 5, fill: 'var(--good)' })],
  failing: ['Retrying', () => s('path', { d: 'M6 0L12 11H0Z', fill: 'var(--warning)' })],
  waiting: ['Waiting', () => s('circle', { cx: 6, cy: 6, r: 4, fill: 'none', stroke: 'var(--soft)', 'stroke-width': 2 })],
};

function drawSources() {
  document.getElementById('sources').replaceChildren(...[...sources.values()].map((source) => {
    const [word, icon] = STATUS[source.error ? 'failing' : source.updatedAt ? 'working' : 'waiting'];
    return h('tr', {},
      h('td', { class: 'status', title: source.error }, s('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, icon()), word),
      h('td', {}, source.name), h('td', {}, source.place), h('td', {}, link(source.home, source.publisher)),
      h('td', {}, source.updatedAt ? ago(source.updatedAt) : 'Not yet'), h('td', {}, span(source.every)));
  }));
}

// ---- Updates ---------------------------------------------------------------

async function load(source) {
  const known = sources.get(source.id);
  sources.set(source.id, source);
  drawSources();
  const have = results.get(source.id)?.updatedAt;
  if (!source.updatedAt) {
    if (source.error && !known?.error) showFailure(source.id);
    return;
  }
  if (have === source.updatedAt) return;
  try {
    results.set(source.id, await getJson(`/api/data/${source.id}`));
    await draw(source);
  } catch (err) {
    console.error(source.id, err);
  }
}

async function draw({ id, kind }) {
  const result = results.get(id);
  if (kind === 'cameras') {
    wall.set(result.data.city, result.data.cameras);
    map.setCameras(wall.all());
    return drawFigure('cameras');
  }
  map.setData(id, result.data);
  if (PANELS[id]) drawPanel(id);
  if (id === 'red-lights') drawRedLights(result);
  return FIGURES[id] ? drawFigure(id) : undefined;
}

function showFailure(id) {
  const waiting = panelEls.get(id)?.lastChild ?? figureEls.get(id)?.lastChild;
  if (waiting) waiting.textContent = 'This source is not answering. Trying again soon.';
}

const connection = document.getElementById('connection');
const events = new EventSource('/api/events');
events.addEventListener('open', async () => {
  connection.textContent = 'Live';
  const list = await getJson('/api/sources');
  for (const source of list) sources.set(source.id, sources.get(source.id) ?? source);
  await Promise.all(list.map(load));
});
events.addEventListener('error', () => { connection.textContent = 'Reconnecting'; });
events.addEventListener('update', (event) => load(JSON.parse(event.data)));

const clock = document.getElementById('clock');
const tick = () => { clock.textContent = new Date().toISOString().slice(11, 19); };
tick();
setInterval(tick, 1000);
setInterval(tickTimes, 15_000);
