'use strict';
// What this server asks Hyperliquid: the prices of every market (one open line for everybody), the candles that the bots read, and the orders that a bot signs with its own key.
//   - Hyperliquid counts what is asked from one address of the internet: 1200 points a minute, and the owner's other bot runs behind the same address. PERPS_WEIGHT (250) is our share.
//     The orders go first, then what the bots need, then the rest.
//   - An order is never sent twice by itself: when the answer is lost, the account is read again first (engine.js).
const zlib = require('node:zlib');
const P = require('../../public/js/perplib');
const { num, low } = P;
const MIN = 60_000;
class HlError extends Error {
  constructor(m, status = 0, unsure = false /* nobody knows whether the order was done */) {
    super(m);
    this.status = status;
    this.unsure = unsure;
  }
}
/** a reserve that fills up slowly. urgent: an order. It passes before the others */
function reserve(perMin, cap = Math.min(200, perMin)) {
  let n = cap;
  let at = Date.now();
  let hurry = 0;
  let used = 0;
  return {
    perMin,
    used: () => used,
    async take(w, urgent = false) {
      if (urgent) hurry += 1;
      try {
        for (;;) {
          const t = Date.now();
          n = Math.min(cap, n + ((t - at) / MIN) * perMin);
          at = t;
          if (urgent ? n >= Math.min(w, cap) : !hurry && n - w >= Math.min(40, Math.max(0, cap - w))) {
            n -= w;
            used += w;
            return;
          }
          await new Promise((r) => {
            setTimeout(r, urgent ? 30 : 150);
          });
        }
      } finally {
        if (urgent) hurry -= 1;
      }
    },
  };
}

function makeHl({
  url = P.MAIN,
  perMin = 250,
  fetchImpl = (...a) => fetch(...a),
  Socket = globalThis.WebSocket,
  now = () => Date.now(),
  noTimers = false,
  quiet = 3 * MIN,
  log = () => {},
} = {}) {
  const base = String(url).replace(/\/+$/, '');
  const main = !/testnet/.test(base);
  const pool = reserve(perMin);
  async function post(where, body, weight, tries) {
    const order = where === '/exchange';
    let last = null;
    for (let i = 0; i < tries; i += 1) {
      await pool.take(weight, order);
      let r;
      let t;
      try {
        r = await fetchImpl(base + where, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
        t = await r.text();
      } catch (e) {
        last = new HlError(`Hyperliquid does not answer (${e.message}).`, 0, order);
        await new Promise((ok) => {
          setTimeout(ok, 400 * 2 ** i);
        });
        continue;
      }
      if (r.status === 429 || r.status >= 500) {
        last = new HlError('Hyperliquid is busy. Wait a few seconds, then try again.', r.status, order && r.status !== 429);
        await new Promise((ok) => {
          setTimeout(ok, 800 * 2 ** i);
        });
        continue;
      }
      if (!r.ok) throw new HlError(`Hyperliquid refused: ${t.slice(0, 160)}`, r.status);
      try {
        return JSON.parse(t);
      } catch {
        throw new HlError('The answer of Hyperliquid could not be read.', r.status, order);
      }
    }
    throw last;
  }
  const info = (body, weight = 20) => post('/info', body, weight, 3);

  // ---- every market: a line that stays open while somebody needs it ----
  let meta = null;
  let ctx = null;
  let list = [];
  let byCoin = new Map();
  let at = 0;
  let wanted = 0;
  let ws = null;
  let wsAt = 0;
  let opened = 0;
  let metaAt = 0;
  let turn = null;
  function shape() {
    if (!meta || !ctx) return;
    try {
      list = P.markets([{ universe: meta }, ctx]);
      byCoin = new Map(list.map((m) => [m.coin, m]));
      at = now();
    } catch {
      /* a list and its numbers that do not go together: the next one */
    }
  }
  async function whole() {
    const r = await info({ type: 'metaAndAssetCtxs' });
    if (!r || !r[0] || !Array.isArray(r[0].universe) || !Array.isArray(r[1]))
      throw new HlError('The list of the markets could not be read.');
    meta = r[0].universe;
    ctx = r[1].map((x) => ({ ...x }));
    metaAt = now();
    shape();
  }
  function hang() {
    const s = ws;
    ws = null;
    if (s)
      try {
        s.close();
      } catch {
        /* closed already */
      }
  }
  function call() {
    if (!Socket || ws || now() - opened < 5000) return;
    opened = now();
    let s;
    try {
      s = new Socket(`${base.replace(/^http/, 'ws')}/ws`);
    } catch {
      return;
    }
    ws = s;
    let beat = null;
    const end = () => {
      clearInterval(beat);
      if (ws === s) ws = null;
    };
    s.addEventListener('open', () => {
      try {
        s.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'pac' } }));
      } catch {
        /* closed */
      }
      beat = setInterval(() => {
        try {
          s.send('{"method":"ping"}');
        } catch {
          /* closed */
        }
      }, 30_000);
      if (beat.unref) beat.unref();
    });
    s.addEventListener('close', end);
    s.addEventListener('error', end);
    s.addEventListener('message', (e) => {
      try {
        const j = JSON.parse(e.data);
        if (j.channel !== 'pac') return;
        const all = JSON.parse(zlib.inflateRawSync(Buffer.from(String(j.data), 'base64'), { maxOutputLength: 20_000_000 }).toString());
        const first = all.find((x) => x[0] === '');
        if (!first || !meta) return;
        const n = first[1];
        if (!ctx || n.length !== ctx.length || n.length !== meta.length) {
          metaAt = 0;
          return;
        }
        /* a new market: the list is read again */ n.forEach((x, i) => {
          if (x && typeof x === 'object') Object.assign(ctx[i], x);
        });
        wsAt = now();
        shape();
      } catch {
        /* a message that cannot be read: the next one */
      }
    });
  }
  /** the numbers of now. They are read again when they are older than maxAge, in milliseconds */
  async function markets(maxAge = 20_000) {
    wanted = now();
    if (!meta || now() - metaAt > 60 * MIN || (now() - at > maxAge && now() - wsAt > maxAge)) {
      turn =
        turn ||
        whole().finally(() => {
          turn = null;
        });
      if (!meta || now() - at > 5 * MIN) await turn;
      else await turn.catch(() => {});
    }
    if (!noTimers || Socket) call();
    return { list, byCoin, at };
  }
  const timer = noTimers
    ? null
    : setInterval(() => {
        if (ws && now() - wanted > quiet) hang();
        else if (now() - wanted <= quiet) markets().catch(() => {});
      }, 10_000);
  if (timer && timer.unref) timer.unref();

  // ---- the candles, kept for all the bots ----
  const kept =
    new Map(); /** the finished candles of a coin, the last one ended at `slot` (a time that a candle begins). null when the last one is not there yet: nothing is decided on late numbers */
  async function candles(coin, tf, step, slot, depth) {
    const k = `${coin}|${tf}`;
    let h = kept.get(k);
    const need = slot - step;
    const has = h && h.list.length ? h.list[h.list.length - 1].t : 0;
    if (!h || h.depth < depth || has < need) {
      const more =
        tf !== '1d' /* a day costs nothing to read again whole */ && h && h.depth >= depth && need - has <= 200 * step
          ? has + step
          : slot - depth * step;
      const r = await info(
        { type: 'candleSnapshot', req: { coin, interval: tf, startTime: more, endTime: slot - 1 } },
        20 + Math.ceil((slot - more) / step / 60)
      );
      if (!Array.isArray(r)) throw new HlError('The candles could not be read.');
      const got = r
        .map(P.candle)
        .filter((x) => x.c > 0 && x.t < slot && x.t >= more)
        .sort((a, b) => a.t - b.t);
      const old = h && more === has + step ? h.list : [];
      h = { depth: Math.max(depth, h ? h.depth : 0), list: [...old, ...got].slice(-Math.max(depth, h ? h.depth : 0)), used: now() };
      if (kept.size > 600) for (const [x, v] of kept) if (now() - v.used > 6 * 60 * MIN) kept.delete(x);
      kept.set(k, h);
    }
    h.used = now();
    const l = h.list.filter((x) => x.t < slot);
    return l.length && l[l.length - 1].t === need ? l.slice(-depth) : null;
  }

  // ---- an account ----
  const modes = new Map();
  /** whole: the dollars that wait on the spot side are read too, for whoever asks why there is no money */
  async function account(user, whole = false) {
    const r = await info({ type: 'clearinghouseState', user }, 2);
    let m = modes.get(user);
    if (!m || now() - m.at > 60 * MIN) {
      m = { at: now(), mode: await info({ type: 'userAbstraction', user }) };
      if (modes.size > 5000) modes.clear();
      modes.set(user, m);
    }
    const one = /unified|portfolio/i.test(String(m.mode || ''));
    return P.account(r, one || whole ? await info({ type: 'spotClearinghouseState', user }, 2) : null, m.mode);
  }
  const orders = async (user) => {
    const r = await info({ type: 'frontendOpenOrders', user });
    if (!Array.isArray(r)) throw new HlError('The orders could not be read.');
    return r.map(P.order);
  };
  const fills = async (user, since) => {
    const r = await info({ type: 'userFillsByTime', user, startTime: since });
    if (!Array.isArray(r)) throw new HlError('The trades could not be read.');
    return r.map(P.fill);
  };
  /** the most that this person lets us take of an order, in tenths of a hundredth of a percent */ const feeOf = async (user, builder) =>
    num(await info({ type: 'maxBuilderFee', user, builder }));
  const agents = async (user) => {
    const r = await info({ type: 'extraAgents', user });
    return (Array.isArray(r) ? r : []).map((a) => ({ name: String(a.name || ''), address: low(a.address), until: num(a.validUntil) }));
  };

  // ---- what a bot signs ----
  const nonces = new Map(); /** sends what is signed already. Never twice */
  async function submit(body) {
    const r = await post('/exchange', body, 1, 1);
    if (!r || r.status !== 'ok')
      throw new HlError(P.say(typeof (r && r.response) === 'string' ? r.response : JSON.stringify(r || null).slice(0, 200)));
    return r.response;
  }
  async function trade(wallet, action) {
    const who = low(wallet.address);
    const nonce = Math.max((nonces.get(who) || 0) + 1, now());
    nonces.set(who, nonce);
    return submit(
      await P.sign(wallet, P.trade(action, nonce, main, nonce + 30_000 /* stuck on the way, it is not done half a minute later */))
    );
  }
  const first = (r) => {
    try {
      return P.done(r);
    } catch (e) {
      throw new HlError(e.message, 0, !!e.unsure);
    }
  };
  async function market(wallet, a, buy, size, px, only, cloid, builder) {
    try {
      const d = first(await trade(wallet, P.Act.market(a, buy, size, px, only, cloid, builder)));
      return { size: d.size, px: d.px };
    } catch (e) {
      if (/Nobody was at this price/.test(e.message)) return { size: 0, px: 0 };
      throw e;
    }
  }
  async function trigger(wallet, a, buy, size, px, kind) {
    const d = first(await trade(wallet, P.Act.trigger(a, buy, size, px, kind)));
    return d.oid;
  }
  const cancel = async (wallet, a, oid) => {
    first(await trade(wallet, P.Act.cancel(a, oid)));
  };
  const leverage = async (wallet, a, lev) => {
    await trade(wallet, P.Act.leverage(a, lev));
  };
  return {
    url: base,
    main,
    info,
    markets,
    candles,
    account,
    orders,
    fills,
    feeOf,
    agents,
    submit,
    trade,
    market,
    trigger,
    cancel,
    leverage,
    pool,
    look: () => ({ list, byCoin, at }),
    live: () => !!ws && now() - wsAt < 30_000,
    stop() {
      clearInterval(timer);
      hang();
    },
    forget: (user) => modes.delete(user),
    log,
  };
}
module.exports = { makeHl, HlError, reserve };
