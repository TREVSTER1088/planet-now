// Some city feeds send local times without an offset, such as
// "2026-12-31T21:59:00.000". This turns them into a UTC timestamp.
export function localToUtc(local, timeZone) {
  const asUtc = Date.parse(local.replace(/Z?$/, 'Z'));
  // The second pass corrects times close to a daylight saving change.
  const guess = asUtc - offset(asUtc, timeZone);
  return asUtc - offset(guess, timeZone);
}

function offset(t, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(t).map(({ type, value }) => [type, Number(value)])
  );
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wall - Math.floor(t / 1000) * 1000;
}
