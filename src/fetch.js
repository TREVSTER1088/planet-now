// Every request to an outside service goes through here, so timeouts and
// rate-limit handling are the same for all sources.

const USER_AGENT = 'planet-now/1.0 (public data dashboard)';

export class SourceError extends Error {
  constructor(message, retryAfterMs = 0) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

async function request(url, { timeout = 40_000, accept = 'application/json' } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw readable(err, timeout);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new SourceError(`Answered with HTTP ${res.status}`, retryAfter(res.headers));
  }
  try {
    return await res.arrayBuffer();
  } catch (err) {
    throw readable(err, timeout);
  }
}

function readable(err, timeout) {
  if (err.name === 'TimeoutError') return new SourceError(`No answer within ${timeout / 1000} s`);
  return new SourceError(`Could not connect (${err.cause?.code ?? err.message})`);
}

// Retry-After is either seconds or a date. OpenSky uses its own header.
export function retryAfter(headers, now = Date.now()) {
  const value = headers.get('retry-after') ?? headers.get('x-rate-limit-retry-after-seconds');
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return ms > 0 ? ms : 0;
}

export async function getJson(url, options) {
  const text = await getText(url, { accept: 'application/json', ...options });
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError('The answer was not valid JSON');
  }
}

export async function getText(url, { encoding = 'utf-8', ...options } = {}) {
  return new TextDecoder(encoding).decode(await request(url, { accept: '*/*', ...options }));
}
