'use strict';
// The change over the last 24 hours, for prices whose source gives none (Robinhood Stock Tokens, tokens priced by the
// route service). The site keeps one price per asset about every 10 minutes and compares with the price it saw
// 24 hours earlier (closest one between 22 and 26 hours ago). Right after a first deployment there is no history yet:
// the change is then unknown (null) and nothing is shown, rather than a made-up number.
const KEEP_MS = 8 * 86_400_000;
const STEP_MS = 10 * 60_000;
const DAY = 86_400_000;

function makeHistory(db, { now = () => Date.now() } = {}) {
  const ins = db.prepare('INSERT OR IGNORE INTO price_history (asset, at, usd) VALUES (?, ?, ?)');
  const last = db.prepare('SELECT at FROM price_history WHERE asset = ? ORDER BY at DESC LIMIT 1');
  const near = db.prepare('SELECT usd, at FROM price_history WHERE asset = ? AND at BETWEEN ? AND ? ORDER BY ABS(at - ?) LIMIT 1');
  const prune = db.prepare('DELETE FROM price_history WHERE at < ?');
  const lastSeen = new Map();
  let lastPrune = 0;

  // remember a price (at most one per asset every 10 minutes)
  function record(asset, usd) {
    if (!asset || !(usd > 0) || !Number.isFinite(usd)) return;
    const t = now();
    const seen = lastSeen.get(asset) ?? (last.get(asset) || {}).at ?? 0;
    if (t - seen < STEP_MS) return;
    ins.run(String(asset).slice(0, 120), t, usd);
    lastSeen.set(asset, t);
    if (t - lastPrune > 3_600_000) {
      lastPrune = t;
      prune.run(t - KEEP_MS);
    }
  }
  // percent change against the price seen about 24 hours ago, or null when there is none
  function change24h(asset, usd) {
    if (!asset || !(usd > 0)) return null;
    const t = now();
    const target = t - DAY;
    const r = near.get(asset, target - 2 * 3_600_000, target + 2 * 3_600_000, target);
    if (!r || !(r.usd > 0)) return null;
    return ((usd - r.usd) / r.usd) * 100;
  }
  function recordMany(entries) {
    db.exec('BEGIN');
    try {
      for (const [a, u] of entries) record(a, u);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { record, recordMany, change24h };
}

module.exports = { makeHistory };
