import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const KEEP_MS = 7 * 24 * 3600_000;

// Keeps the newest answer of every source, plus a week of history for each
// number. A restart can then show data at once without calling every API again.
export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS latest (
      source TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS samples (
      source TEXT NOT NULL, metric TEXT NOT NULL, t INTEGER NOT NULL, v REAL NOT NULL,
      PRIMARY KEY (source, metric, t)
    ) WITHOUT ROWID;
  `);

  const putLatest = db.prepare('INSERT OR REPLACE INTO latest VALUES (?, ?, ?)');
  const getLatest = db.prepare('SELECT updated_at AS updatedAt, payload FROM latest WHERE source = ?');
  const putSample = db.prepare('INSERT OR REPLACE INTO samples VALUES (?, ?, ?, ?)');
  const prune = db.prepare('DELETE FROM samples WHERE source = ? AND t < ?');
  const getSamples = db.prepare(
    'SELECT t, v FROM samples WHERE source = ? AND metric = ? AND t >= ? ORDER BY t'
  );

  return {
    save(source, { metrics, data }, now = Date.now()) {
      db.exec('BEGIN');
      try {
        putLatest.run(source, now, JSON.stringify({ metrics, data }));
        for (const [name, value] of Object.entries(metrics)) {
          if (Number.isFinite(value)) putSample.run(source, name, now, value);
        }
        prune.run(source, now - KEEP_MS);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    load(source) {
      const row = getLatest.get(source);
      return row ? { updatedAt: row.updatedAt, ...JSON.parse(row.payload) } : null;
    },
    history(source, metric, { since = 0, points = 120 } = {}) {
      return thin(getSamples.all(source, metric, since).map(({ t, v }) => [t, v]), points);
    },
    close: () => db.close(),
  };
}

// Averages neighbouring samples so a week of data still fits a small chart.
export function thin(samples, points) {
  if (samples.length <= points) return samples;
  const out = [];
  for (let i = 0; i < points; i++) {
    const part = samples.slice(
      Math.floor((i * samples.length) / points),
      Math.floor(((i + 1) * samples.length) / points)
    );
    out.push([part.at(-1)[0], part.reduce((sum, [, v]) => sum + v, 0) / part.length]);
  }
  return out;
}
