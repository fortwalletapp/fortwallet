'use strict';
// What happens in Fort City at this moment, for its map (public/js/world/map.js). Only what everybody can already see: the purchases of those who chose to show them (lib/market/crowd.js),
// the tokens launched and the tokens locked, which are written on the networks, and how many times each section was used, all members together. Never a wallet, never an amount that somebody
// did not choose to show, never the vault, a backup or a private payment: nobody is told that somebody protects their money, nor when.
const DAY = 86_400_000;
const MOST = 14;

function mountLive(
  app,
  {
    db,
    fail,
    limiter,
    place,
    crowd = () => null,
    keyOf = String,
    launch = () => null,
    sales = () => null,
    facts = async () => null /* what a token is called */,
    riders = () => 0,
    now = () => Date.now(),
    keepMs = 12_000,
  }
) {
  const lim = limiter(60, 60_000);
  let kept = { at: 0, v: null };
  let busy = null;
  const ms = (t) => (t > 1e11 ? t : t * 1000);
  /** a table that a section makes when it is on: without the section, nothing is counted */
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const count = (t, sql, ...a) => {
    try {
      return has(t) ? db.prepare(sql).get(...a).n || 0 : 0;
    } catch {
      return 0;
    }
  };
  async function make() {
    const t = now();
    const l = [];
    const add = (x) => {
      if (Number.isFinite(x.at) && x.at <= t + 60_000 && t - x.at < 21 * DAY) l.push(x);
    };
    const c = crowd();
    for (const x of c ? c.feed(undefined, 10) : [])
      add({
        k: 'trade',
        at: ms(x.at),
        who: x.name || null,
        photo: x.photo || null,
        buy: x.buy,
        s: x.s,
        to: `/market/${keyOf(x.c)}/${x.a}`,
      });
    const shop = launch();
    for (const x of shop ? shop.newest(4) : [])
      add({
        k: 'launch',
        at: ms(x.made || x.at),
        s: x.symbol,
        name: x.name,
        to: x.token ? `/market/${keyOf(x.chain_id)}/${x.token}` : null,
      });
    if (has('locks'))
      for (const x of db.prepare('SELECT n, chain_id, token, until_at, made, at FROM locks ORDER BY n DESC LIMIT 4').all()) {
        const f = await Promise.race([
          Promise.resolve(facts(x.chain_id, x.token)).catch(() => null),
          new Promise((ok) => {
            setTimeout(ok, 1500, null);
          }),
        ]);
        add({ k: 'lock', at: ms(x.made || x.at), s: f && f.symbol ? f.symbol : null, until: ms(x.until_at), to: `/lock/${x.n}` });
      }
    const stall = sales();
    if (stall) {
      const r = stall.recent(4);
      const name = (x) =>
        Promise.race([
          Promise.resolve(facts(x.chain_id, x.token)).catch(() => null),
          new Promise((ok) => {
            setTimeout(ok, 1500, null);
          }),
        ]).then((f) => (f && f.symbol ? f.symbol : null));
      for (const x of r.opened) add({ k: 'sale', at: ms(x.made), s: await name(x), to: `/sale/${x.n}` });
      for (const x of r.bought) add({ k: 'sale', sold: true, at: ms(x.at), s: await name(x), to: `/sale/${x.n}` });
    }
    const day = t - DAY;
    const week = t - 7 * DAY;
    const counts = {
      trade: count('trades', 'SELECT COUNT(*) n FROM trades WHERE at > ?', day),
      launch: count('launches', "SELECT COUNT(*) n FROM launches WHERE state = 'on' AND hidden = 0 AND at > ?", week),
      lock: count('locks', 'SELECT COUNT(*) n FROM locks'),
      sale: stall ? stall.open() : 0,
      bet: count('bet_stakes', 'SELECT COUNT(*) n FROM bet_stakes WHERE at > ?', day),
      open: count('bets', "SELECT COUNT(*) n FROM bets WHERE state = 'open'"),
      post: count('x_pays', "SELECT COUNT(*) n FROM x_pays WHERE state IN ('sent', 'paid', 'held', 'done') AND at > ?", week),
    };
    return { at: t, events: l.sort((a, b) => b.at - a.at).slice(0, MOST), counts, riders: riders() };
  }
  const view = async () => {
    if (kept.v && now() - kept.at < keepMs) return kept.v;
    busy =
      busy ||
      make()
        .then((v) => {
          kept = { at: now(), v };
          return v;
        })
        .finally(() => {
          busy = null;
        });
    return busy;
  };
  app.get('/api/world/live', async (req, res) => {
    const who = place(req);
    if (!lim.check(who)) return fail(res, 429, 'Too many requests. Wait a minute.');
    lim.hit(who);
    try {
      const v = await view();
      res.set('Cache-Control', 'public, max-age=8');
      return res.json(v);
    } catch {
      return fail(res, 502, 'The town is asleep. Try again in a moment.');
    }
  });
  return { view };
}
module.exports = { mountLive };
