'use strict';
// "Fort Trade": the pages where people look at tokens and trade them (/app/market, and /market for anyone). This file only answers questions: what is traded, a chart, the exchanges of
// everybody, those of the people who show theirs, the tokens one keeps an eye on. Buying and selling go through the same door as the rest of the wallet (public/js/trade.js): prepared by
// the server, checked and signed in the browser.
const { makeFeeds, NETS, FRAMES, TABS, okAddress, norm, clean } = require('./feeds');
const { makeChain } = require('./chain');
const { makeCrowd } = require('./crowd');
const { mountFaces } = require('./faces');
const { makeCoins } = require('./coins');
const { makeStory, curveAt } = require('./story');
const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 86_400_000;

function mountMarket(
  app,
  {
    db,
    needAccount,
    account = (req) => req.account || null,
    fail,
    limiter,
    place,
    chainById,
    call,
    perf,
    people,
    coinAt,
    stable,
    ours = () => null,
    launch = () => null /* lib/launch.js */,
    hint,
    key = '',
    tradeOn = () => false,
    position = async () => null,
    story: told = null /* what story.js needs besides: { goplus, lockers, coinUsd, key, rpc, solana, solTx } */,
    owners = async () => null /* what a public database says of who holds a token: lib/trap.js, lib/analysis.js */,
    now = () => Date.now(),
    noTimers = false,
    fetchImpl = fetch,
    feeds: given,
    ...more
  }
) {
  const coins = makeCoins({ fetchImpl, now, ...(more.coins || {}) });
  const chain = makeChain({ call, chainById, coinAt: coinAt || ((c) => coins(c.symbol)), stable, now, ...(more.chain || {}) });
  const feeds =
    given ||
    makeFeeds({
      chainById,
      key,
      chain,
      ours,
      hint,
      born: async (id, a) => (launch() ? launch().fresh(id, a) : null),
      fetchImpl,
      now,
      ...(more.bases || {}),
    });
  const crowd = makeCrowd({ db, perf, feeds, now, noTimers });
  people.onGone(crowd.gone);
  mountFaces(app, { db, fail });
  if (!noTimers) {
    setTimeout(() => feeds.warm(true).catch(() => {}), 8000).unref();
    setInterval(() => feeds.warm().catch(() => {}), 200_000).unref();
  }
  const story = told ? makeStory({ db, call, chainById, feeds, chain, launch, now, noTimers, fetchImpl, ...told }) : null;
  db.exec(
    'CREATE TABLE IF NOT EXISTS market_stars ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, token) ) WITHOUT ROWID;'
  );
  const q = {
    stars: db.prepare('SELECT chain_id c, token a FROM market_stars WHERE user_id = ? ORDER BY at DESC'),
    star: db.prepare('INSERT OR IGNORE INTO market_stars (user_id, chain_id, token, at) VALUES (?, ?, ?, ?)'),
    unstar: db.prepare('DELETE FROM market_stars WHERE user_id = ? AND chain_id = ? AND token = ?'),
    starred: db.prepare('SELECT 1 FROM market_stars WHERE user_id = ? AND chain_id = ? AND token = ?'),
  };
  const byKey = new Map(
    [4663, 501, 8453, 1, 56, 42161, 137, 10].filter((id) => NETS[id] && chainById(id)).map((id) => [chainById(id).key, id])
  );
  const keyOf = (id) => (chainById(id) || {}).key || String(id);
  /** the network and the token named in an address of ours, or null */
  const which = (net, token) => {
    const id = byKey.get(String(net || '')) || (NETS[net] && chainById(Number(net)) ? Number(net) : null);
    return id && okAddress(id, String(token || '')) ? { id, a: norm(id, String(token)) } : null;
  };
  const lim = { list: limiter(60, MIN), chart: limiter(60, MIN), live: limiter(240, MIN), look: limiter(60, MIN), write: limiter(60, MIN) };
  const pass = (k, req, res) => {
    const who = place(req);
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const root = (req) => {
    const a = account(req);
    return a ? a.id : null;
  };
  const dull = (res) => fail(res, 502, 'The market does not answer right now. Try again in a moment.');
  const page = (id, a) => `/market/${keyOf(id)}/${a}`;

  app.get('/api/market', (req, res) => {
    if (!pass('list', req, res)) return undefined;
    const id = root(req);
    return res.json({
      nets: [...byKey].map(([k, n]) => ({ id: n, key: k, name: chainById(n).name, short: chainById(n).short || chainById(n).symbol })),
      tabs: TABS,
      frames: Object.keys(FRAMES),
      trade: tradeOn(),
      me: id ? { stars: q.stars.all(id), open: people.isOpen(id), name: people.nameOf(id) } : null,
      launch: !!(launch() && launch().on().length),
      own: ((o) => (o && byKey.has(keyOf(o.chainId)) ? { net: keyOf(o.chainId), a: norm(o.chainId, o.address), s: o.symbol } : null))(
        ours()
      ),
    });
  });
  /** the tokens whose first seconds look like a bundle carry it (bundle.js), and the first ones of the list that nobody has read yet wait for their turn */
  const bundled = (l) => {
    if (!story) return l;
    const f = story.flags(l);
    story.scout(l.slice(0, 30));
    return f.size
      ? l.map((x) => {
          const y = f.get(`${x.c}|${x.a}`);
          return y && y.level === 'bundle' ? { ...x, bun: Math.round(y.share * 100) } : x;
        })
      : l;
  };
  /** the lists: hot, new, up, vol, and two of ours: what the people here trade, and what one keeps an eye on */
  app.get('/api/market/list', async (req, res) => {
    if (!pass('list', req, res)) return undefined;
    const tab = String(req.query.tab || 'hot');
    const net = req.query.net ? byKey.get(String(req.query.net)) : 0;
    if (net === undefined) return fail(res, 404, 'Unknown network.');
    try {
      if (tab === 'loved' || tab === 'stars' || tab === 'born') {
        const me = root(req);
        const src =
          tab === 'born'
            ? launch()
              ? launch()
                  .newest(60)
                  .map((d) => ({ c: d.chain_id, a: d.token }))
              : []
            : tab === 'loved'
              ? crowd.loved(now() - 7 * DAY)
              : me
                ? q.stars.all(me)
                : [];
        const l = src.filter((x) => (!net || x.c === net) && feeds.usable(x.c));
        const by = new Map();
        for (const x of l) by.set(x.c, [...(by.get(x.c) || []), x.a]);
        const hs = new Map(await Promise.all([...by].map(async ([c, t]) => [c, await feeds.heads(c, t).catch(() => new Map())])));
        return res.json({
          list: l
            .map((x) => {
              const h = (hs.get(x.c) || new Map()).get(x.a);
              return (
                h && { ...feeds.lineOf(h), a: x.a, ...(x.people ? { people: x.people } : {}), ...(tab === 'born' ? { pad: 'Fort' } : {}) }
              );
            })
            .filter(Boolean),
        });
      }
      if (!TABS.includes(tab)) return fail(res, 404, 'Unknown list.');
      const born = launch();
      const l = bundled(await feeds.list(net, tab));
      return res.json({
        list: born ? l.map((x) => (born.has(x.c, x.a) ? { ...x, pad: 'Fort' } : x)) : l,
        ...(feeds.soon && feeds.soon(net, tab) ? { more: true } : {}),
      });
    } catch {
      return dull(res);
    }
  });
  app.get('/api/market/find', async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    try {
      return res.json({ list: await feeds.find(String(req.query.q || '')) });
    } catch {
      return dull(res);
    }
  });
  app.get('/api/market/token/:net/:token', async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'This is not a token of a network that we have.');
    const me = root(req);
    const own = ours();
    try {
      const h = await feeds.head(t.id, t.a);
      const c = chainById(t.id);
      return res.json({
        head: h,
        net: { id: t.id, key: c.key, name: c.name, symbol: c.symbol, explorer: c.explorer || '' },
        address: t.a,
        own: !!own && own.chainId === t.id && norm(t.id, own.address) === t.a,
        starred: !!me && !!q.starred.get(me, t.id, t.a),
        live: chain.covers(t.id),
        crowd: crowd.token(t.id, t.a),
        page: page(t.id, t.a),
      });
    } catch {
      return dull(res);
    }
  });
  app.get('/api/market/candles/:net/:token', async (req, res) => {
    if (!pass('chart', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    const tf = String(req.query.tf || '15m');
    if (!t || !Object.hasOwn(FRAMES, tf)) return fail(res, 404, 'Unknown chart.');
    const b = Number(req.query.before);
    const before = Number.isInteger(b) && b > 1.5e9 && b < now() / 1000 + 60 ? b : 0;
    try {
      return res.json(await feeds.candles(t.id, t.a, tf, before));
    } catch {
      return dull(res);
    }
  });
  /** what changed since the last look: the price, the exchanges of everybody, those of the people here */
  app.get('/api/market/live/:net/:token', async (req, res) => {
    if (!pass('live', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    const since = Number(req.query.since) || 0;
    const from = Number(req.query.crowd) || 0;
    const [h, tape] = await Promise.all([feeds.head(t.id, t.a).catch(() => null), feeds.tape(t.id, t.a).catch(() => null)]);
    if (!h && !tape) return dull(res);
    const fresh = tape && tape[0] && now() - tape[0].at < 90 * SEC ? tape[0].px : null;
    return res.json({
      at: now(),
      usd: fresh || (h && h.usd) || null,
      head: h && { usd: h.usd, change: h.change, cap: h.cap, liq: h.liq, dry: h.dry, vol: h.vol, buys: h.buys, sells: h.sells, tx: h.tx },
      tape: (tape || []).filter((x) => x.at > since).slice(0, 60),
      crowd: crowd.newest() > from ? crowd.token(t.id, t.a).filter((x) => x.id > from) : [],
      top: crowd.newest(),
    });
  });
  /** who made it, what its maker did with their tokens, and whether it left its launchpad: lib/market/story.js */
  app.get('/api/market/story/:net/:token', async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    if (!story) return res.json({ dev: null, pad: null });
    try {
      return res.json({ ...(await story.of(t.id, t.a)), explorer: (chainById(t.id) || {}).explorer || '' });
    } catch {
      return dull(res);
    }
  });
  /** its first seconds: who bought, which wallets look like one person, what they still hold (lib/market/bundle.js). The first reading takes a few seconds: the page asks again */
  app.get('/api/market/opening/:net/:token', async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    const pad = launch();
    const d = pad && pad.row && pad.isFair ? pad.row(t.id, t.a) : null;
    if (d && pad.isFair(d)) {
      const f = pad.live.short(d);
      if (f && f.state === 2)
        return res.json({
          state: 'fair',
          n: f.people,
          sum: Number((Number(BigInt(f.sum) / 10n ** 12n) / 1e6).toPrecision(3)),
          link: `/launch/${keyOf(t.id)}/${norm(t.id, t.a)}`,
        });
    }
    /* a token that opened at one price has no first second */ if (!story) return res.json({ state: 'unread' });
    try {
      return res.json({ ...(await story.opening(t.id, t.a, 5000)), explorer: (chainById(t.id) || {}).explorer || '' });
    } catch {
      return res.json({ state: 'unread' });
    }
  });
  /** who holds it: how many people, and the ten largest, with what each of them is */
  app.get('/api/market/holders/:net/:token', async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    const h = await feeds.head(t.id, t.a).catch(() => null);
    const r = await owners(t.id, t.a, [
      ...(h && h.places ? h.places : h && h.pool ? [h.pool.at] : []),
      ...(t.id === 501 ? [curveAt(t.a)] : []),
    ]).catch(() => null);
    if (!r) return res.json({ list: [], count: null });
    return res.json({
      count: r.count,
      top: r.top,
      creator: r.creator,
      burned: r.burned,
      locked: r.locked,
      pool: r.pool,
      usd: h ? h.cap : null,
      explorer: (chainById(t.id) || {}).explorer || '',
      list: r.list
        .filter((x) => x.a && x.share > 0)
        .slice(0, 10)
        .map((x) => ({ a: x.a, share: x.share, kind: x.kind, tag: clean(x.tag, 28), contract: x.contract })),
    });
  });
  /** the purchases and sales of the people here, the newest first, with what the price did since */
  app.get('/api/market/feed', async (req, res) => {
    if (!pass('list', req, res)) return undefined;
    const me = root(req);
    const before = Number(req.query.before) > 0 ? Number(req.query.before) : undefined;
    const l = req.query.who === 'following' && me ? crowd.following(me, before) : crowd.feed(before);
    return res.json({ list: await since(l), top: crowd.newest() });
  });
  async function since(l) {
    const by = new Map();
    for (const x of l) by.set(x.c, [...(by.get(x.c) || []), x.a]);
    const hs = new Map(await Promise.all([...by].map(async ([c, t]) => [c, await feeds.heads(c, t).catch(() => new Map())])));
    return l.map((x) => {
      const h = (hs.get(x.c) || new Map()).get(x.a);
      return { ...x, net: keyOf(x.c), now: h ? h.usd : null };
    });
  }
  app.get('/api/market/u/:name', needAccount, async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const id = people.idOf(String(req.params.name));
    if (!id || !people.isOpen(id)) return res.json({ list: [] });
    return res.json({ list: await since(crowd.user(id)) });
  });
  /** one's own purchases and sales of this token, and what is held: for oneself only */
  app.get('/api/market/mine/:net/:token', needAccount, async (req, res) => {
    if (!pass('look', req, res)) return undefined;
    const t = which(req.params.net, req.params.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    const from = now() - 90 * DAY;
    const trades = perf
      .swapsOf(req.user.id, from)
      .filter((x) => x.chain === t.id)
      .flatMap((x) => {
        const d = x.d[t.a] ?? x.d[Object.keys(x.d).find((k) => norm(t.id, k) === t.a)];
        return d ? [{ at: x.at, buy: d > 0, n: Math.abs(d) }] : [];
      })
      .slice(-200);
    return res.json({ trades, position: await position(req.user, t.id, t.a).catch(() => null) });
  });
  app.post('/api/market/star', needAccount, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = req.body || {};
    const t = which(b.net, b.token);
    if (!t) return fail(res, 404, 'Unknown token.');
    const me = root(req);
    if (b.on === false) q.unstar.run(me, t.id, t.a);
    else {
      if (q.stars.all(me).length >= 200) return fail(res, 400, 'Your list is full. Remove a token first.');
      q.star.run(me, t.id, t.a, now());
    }
    return res.json({ ok: true, on: b.on !== false });
  });
  return {
    feeds,
    story,
    crowd,
    chain,
    which,
    page,
    keyOf,
    clean,
    admin: () => ({
      key: feeds.hasKey(),
      sources: feeds.sources(),
      pools: chain.size(),
      trades: db.prepare('SELECT COUNT(*) n FROM market_trades').get().n,
      people: db.prepare('SELECT COUNT(*) n FROM people_shares WHERE open = 1').get().n,
    }),
  };
}
module.exports = { mountMarket };
