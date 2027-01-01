import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const compress = promisify(gzip);
const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self' https://unpkg.com",
    "worker-src blob: https://unpkg.com",
    "style-src 'self' https://unpkg.com",
    'font-src https://unpkg.com',
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://tiles.openfreemap.org",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export function createApp(scheduler, store) {
  const listeners = new Set();
  const broadcast = (event, body) => {
    for (const res of listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(body)}\n\n`);
  };
  scheduler.on('update', (state) => broadcast('update', state));
  // Proxies close quiet connections, so send something every 25 seconds.
  setInterval(() => broadcast('ping', Date.now()), 25_000).unref();

  return createServer(async (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      await route(req, res);
    } catch (err) {
      console.error(err);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    }
  });

  async function route(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('allow', 'GET, HEAD');
      return json(req, res, { error: 'Method not allowed' }, 405);
    }
    let url;
    let path;
    try {
      url = new URL(req.url, 'http://localhost');
      path = decodeURIComponent(url.pathname);
    } catch {
      return json(req, res, { error: 'Bad request' }, 400);
    }

    if (path === '/api/sources') return json(req, res, scheduler.summary());
    if (path === '/api/events') return stream(res);
    if (path === '/api/history') {
      const hours = Math.min(Math.max(Number(url.searchParams.get('hours')) || 24, 1), 168);
      return json(req, res, store.history(
        url.searchParams.get('source') ?? '',
        url.searchParams.get('metric') ?? '',
        { since: Date.now() - hours * 3600_000 }
      ));
    }
    if (path.startsWith('/api/data/')) {
      const state = scheduler.get(path.slice('/api/data/'.length));
      if (!state) return json(req, res, { error: 'Unknown source' }, 404);
      const { updatedAt, metrics, data } = state;
      return json(req, res, { updatedAt, metrics, data });
    }
    return file(req, res, path);
  }

  function stream(res) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write('retry: 3000\n\n');
    listeners.add(res);
    res.on('close', () => listeners.delete(res));
  }
}

async function file(req, res, path) {
  const full = join(PUBLIC_DIR, path === '/' ? 'index.html' : path);
  const type = TYPES[extname(full)];
  // join() resolves parent folders, so a path that escapes public/ no longer starts with it.
  const body = type && full.startsWith(PUBLIC_DIR + sep) ? await readFile(full).catch(() => null) : null;
  return body ? send(req, res, body, type) : json(req, res, { error: 'Not found' }, 404);
}

function json(req, res, body, status = 200) {
  return send(req, res, Buffer.from(JSON.stringify(body)), 'application/json; charset=utf-8', status);
}

async function send(req, res, body, type, status = 200) {
  const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
  const headers = { 'content-type': type, 'cache-control': 'no-cache', etag, vary: 'accept-encoding' };
  if (status === 200 && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers).end();
    return;
  }
  if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    body = await compress(body);
    headers['content-encoding'] = 'gzip';
  }
  headers['content-length'] = body.length;
  res.writeHead(status, headers).end(req.method === 'HEAD' ? undefined : body);
}
