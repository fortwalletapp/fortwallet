'use strict';
// The 3D town (views/world.js, public/js/world/): what anyone sees in its sky. The balloons are the tokens bought in Fort Wallet the most over the last seven days: which ones, never
// who bought them nor for how much. With too few of them, what people trade elsewhere fills the sky, and the page says it. The rest of the town comes from the pages that already exist.
const DAY = 86_400_000;
const SKY = 14; // balloons
const COINS = /^(0x0{40}|0x(e){40}|native|11111111111111111111111111111111|So11111111111111111111111111111111111111112)$/i;
const DOLLARS = /^(USDC|USDT|USDT0|USDG|DAI|USDC\.E|USDE|FDUSD|TUSD|PYUSD|USDS|USD1|WETH|WBNB|WPOL|WSOL)$/i;

function mountWorld(
  app,
  {
    db,
    fail,
    limiter,
    place,
    market = null,
    chainById,
    ours = () => null,
    costs = () => null /* what the doors ask and what is paid behind them: the boards of the town */,
    prices = async () => null,
    now = Date.now,
    keepMs = 60_000,
    waitMs = 5000,
  }
) {
  const lim = limiter(60, 60_000);
  let kept = { at: 0, v: null, ms: 0 };
  let busy = null;
  let late = false;
  const top = db.prepare(
    'SELECT out_chain c, out_token a, out_symbol s, COUNT(DISTINCT user_id) people, COUNT(*) n FROM trades WHERE at > ? AND at <= ? GROUP BY out_chain, out_token ORDER BY people DESC, n DESC, MAX(at) DESC LIMIT 60'
  );
  const within = (p, ms, or) => {
    let t;
    return Promise.race([
      Promise.resolve(p).catch(() => or),
      new Promise((ok) => {
        t = setTimeout(() => {
          late = true;
          ok(or);
        }, ms);
      }),
    ]).finally(() => clearTimeout(t));
  }; // a market that is slow to answer does not keep the balloons on the ground: they fly without it, and the town asks again a few seconds later
  const heads = async (l) => {
    const by = new Map();
    if (!market) return by;
    for (const x of l) by.set(x.c, [...(by.get(x.c) || []), x.a]);
    return new Map(await Promise.all([...by].map(async ([c, t]) => [c, await within(market.feeds.heads(c, t), waitMs, new Map())])));
  };
  async function make() {
    late = false;
    const out = [];
    const seen = new Set();
    const add = (x) => {
      const k = `${x.c}:${String(x.a).toLowerCase()}`;
      if (seen.has(k) || out.length >= SKY) return;
      seen.add(k);
      out.push({ ...x, net: market ? market.keyOf(x.c) : String(x.c) });
    };
    const coin = ours();
    const low = (x) => (x.c === 501 ? x.a : String(x.a).toLowerCase());
    const bought = top
      .all(now() - 7 * DAY, now())
      .filter((x) => !COINS.test(x.a) && !DOLLARS.test(x.s) && chainById(x.c))
      .slice(0, 24)
      .map((x) => ({ ...x, a: low(x) }));
    const l = [...(coin ? [{ c: coin.chainId, a: low({ c: coin.chainId, a: coin.address }), s: coin.symbol }] : []), ...bought];
    const hs = await heads(l);
    const head = (x) => {
      const m = hs.get(x.c);
      return (m && (m.get(x.a) || m.get(String(x.a).toLowerCase()))) || null;
    };
    const most = Math.max(1, ...bought.map((x) => x.people * 3 + x.n));
    for (const x of bought) {
      const h = head(x);
      if (market && !h) continue;
      add({
        c: x.c,
        a: x.a,
        s: h ? h.symbol : x.s,
        n: h ? h.name : '',
        usd: h ? h.usd : null,
        ch: h ? h.change.h24 : null,
        here: true,
        w: Math.round(((x.people * 3 + x.n) / most) * 100) / 100,
      });
    }
    if (market && out.length < 12) {
      const hot = await within(market.feeds.list(0, 'hot'), waitMs, []);
      hot
        .slice(0, 40)
        .forEach((x, i) =>
          add({
            c: x.c,
            a: x.a,
            s: x.s,
            n: x.n,
            usd: x.usd,
            ch: x.ch,
            here: false,
            w: Math.round(Math.max(0.12, 0.62 - i * 0.035) * 100) / 100,
          })
        );
    }
    const f = coin && head(l[0]);
    const px = await within(prices(), waitMs, null);
    return {
      at: now(),
      tokens: out,
      fort: coin
        ? {
            c: coin.chainId,
            a: coin.address,
            s: coin.symbol,
            net: market ? market.keyOf(coin.chainId) : String(coin.chainId),
            usd: f ? f.usd : null,
            ch: f ? f.change.h24 : null,
          }
        : null,
      mood: px || null,
      costs: costs(),
    };
  }
  const view = async () => {
    if (kept.v && now() - kept.at < kept.ms) return kept.v;
    busy =
      busy ||
      make()
        .then((v) => {
          kept = { at: now(), v, ms: v.tokens.length && !late ? keepMs : 6000 };
          return v;
        })
        .finally(() => {
          busy = null;
        });
    return kept.v ? kept.v : busy;
  };
  app.get('/api/world', async (req, res) => {
    const who = place(req);
    if (!lim.check(who)) return fail(res, 429, 'Too many requests. Wait a minute.');
    lim.hit(who);
    try {
      const v = await view();
      res.set('Cache-Control', 'public, max-age=20');
      return res.json(v);
    } catch {
      return fail(res, 502, 'The town is asleep. Try again in a moment.');
    }
  });
  return { view };
}
module.exports = { mountWorld };
