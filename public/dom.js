const SVG = 'http://www.w3.org/2000/svg';

// h('p', { class: 'note' }, 'text', child): strings always become text nodes, so
// nothing a data source sends can turn into markup.
export function h(tag, props = {}, ...children) {
  return build(document.createElement(tag), props, children);
}

export function s(tag, props = {}, ...children) {
  return build(document.createElementNS(SVG, tag), props, children);
}

function build(el, props, children) {
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return el;
}

export function link(url, text) {
  const safe = typeof url === 'string' && url.startsWith('https://');
  return safe ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', {}, text);
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
export const number = (value, digits = 0) => (Number.isFinite(value)
  ? (digits ? value.toFixed(digits) : whole.format(value))
  : 'n/a');

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
export const day = (value) => dayFormat.format(new Date(value));
export const moment = (value) => `${timeFormat.format(new Date(value))} UTC`;

export function span(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) {
    const rest = minutes % 60;
    return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
  }
  return `${Math.round(minutes / 1440)} days`;
}

const relative = (ms) => {
  const away = ms - Date.now();
  if (away > 0) return `in ${span(away)}`;
  return away > -45_000 ? 'just now' : `${span(-away)} ago`;
};

// A <time> that stays correct: tickTimes() rewrites every one on the page.
export const ago = (ms) => h('time', { datetime: new Date(ms).toISOString(), title: moment(ms) }, relative(ms));
export function tickTimes() {
  for (const el of document.querySelectorAll('time[datetime]')) {
    el.textContent = relative(Date.parse(el.dateTime));
  }
}
