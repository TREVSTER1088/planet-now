import { h, number, s } from './dom.js';

const tip = document.getElementById('tip');

function showTip(event, text) {
  tip.textContent = text;
  tip.hidden = false;
  const { width, height } = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(event.clientX + 12, innerWidth - width - 8)}px`;
  tip.style.top = `${Math.max(event.clientY - height - 12, 8)}px`;
}
const hideTip = () => { tip.hidden = true; };

// Charts are drawn at the size of their box, and again whenever that changes.
function chart(className, label, draw) {
  const box = h('div', { class: className });
  let size = '';
  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || size === `${width}x${height}`) return;
    size = `${width}x${height}`;
    const svg = s('svg', { class: 'plot', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });
    draw(svg, width, height);
    svg.addEventListener('pointerleave', hideTip);
    box.replaceChildren(svg);
  }).observe(box);
  return box;
}

// points: [[time, value], ...]
export function line({ points, label, describe, className = 'spark' }) {
  return chart(className, label, (svg, width, height) => {
    const values = points.map((p) => p[1]);
    const low = Math.min(...values);
    const range = Math.max(...values) - low || 1;
    const start = points[0][0];
    const time = points.at(-1)[0] - start || 1;
    const x = (t) => 2 + ((t - start) / time) * (width - 4);
    const y = (v) => height - 4 - ((v - low) / range) * (height - 8);
    const dot = s('circle', { r: 4, class: 'col', visibility: 'hidden' });
    svg.append(
      s('path', { class: 'line', d: `M${points.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('L')}` }),
      dot,
      s('rect', { class: 'hit', width, height }),
    );
    svg.addEventListener('pointermove', (event) => {
      const at = event.clientX - svg.getBoundingClientRect().left;
      const near = points.reduce((a, b) => (Math.abs(x(b[0]) - at) < Math.abs(x(a[0]) - at) ? b : a));
      dot.setAttribute('cx', x(near[0]));
      dot.setAttribute('cy', y(near[1]));
      dot.setAttribute('visibility', 'visible');
      showTip(event, describe(near));
    });
    svg.addEventListener('pointerleave', () => dot.setAttribute('visibility', 'hidden'));
  });
}

// rows: [{ value, text, faded }], with optional gridlines at the given values.
export function columns({ rows, label, max, grid = [], className = 'spark' }) {
  return chart(className, label, (svg, width, height) => {
    const left = grid.length ? 38 : 0;
    const top = max ?? Math.max(1, ...rows.map((r) => r.value));
    const base = height - 1;
    const y = (v) => base - (v / top) * (base - (grid.length ? 8 : 1));
    for (const value of grid) {
      svg.append(
        s('line', { class: 'grid', x1: left, x2: width, y1: y(value), y2: y(value) }),
        s('text', { x: left - 6, y: y(value) + 4, 'text-anchor': 'end' }, number(value)),
      );
    }
    const step = (width - left) / rows.length;
    const thick = Math.max(1, Math.min(step - 2, 24));
    rows.forEach(({ value, text, faded }, i) => {
      const x = left + i * step;
      svg.append(s('rect', {
        class: 'hit', x, width: step, y: 0, height, onpointermove: (event) => showTip(event, text),
      }));
      const tall = base - y(value);
      if (tall <= 0) return;
      const r = Math.min(4, thick / 2, tall);
      const from = x + (step - thick) / 2;
      svg.append(s('path', {
        class: faded ? 'col faded' : 'col', 'pointer-events': 'none',
        d: `M${from},${base}v${r - tall}q0,${-r} ${r},${-r}h${thick - 2 * r}q${r},0 ${r},${r}v${tall - r}z`,
      }));
    });
    svg.append(s('line', { class: 'base', x1: left, x2: width, y1: base, y2: base }));
  });
}

export function bars({ rows, max }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return h('div', { class: 'bars' }, rows.flatMap(({ name, value, note }) => {
    const bar = h('div', { class: 'bar' });
    bar.style.width = `${Math.min(100, (value / top) * 100)}%`;
    return [
      h('div', {}, name),
      h('div', { class: 'track' }, bar),
      h('div', { class: 'end' }, number(value), note ? h('span', {}, ` ${note}`) : null),
    ];
  }));
}
