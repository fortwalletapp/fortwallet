'use strict';
// Networks a user adds to their wallet, on top of the ones everybody has (lib/chains.js).
//   1. From our list (lib/networks.json): one click. Every entry was checked on 24 Dec 2026: the RPC answers with the
//      right chain id, and the exchange contract is the same in LI.FI's API and in LI.FI's own GitHub. Tokens can be bought.
//      A few are not covered by LI.FI (no `diamond`): there, the wallet calls the network's main exchange itself (lib/dex.js).
//   2. By hand: any EVM network, from its RPC address. Send, receive and hold; buying once the network has an exchange:
//      found by itself at a well-known address, or given by the user (its router's address).
const SafeRpc = require('./saferpc');
const Dex = require('./dex');
const Known = require('./known');
const { COIN_TOKEN } = require('../public/js/dexlib');
const CATALOG = require('./networks.json');
const { rootOf } = require('./wallets'); // the networks belong to the account, the tokens followed to each of its wallets

const MAX_ADDED = 40;
const MAX_CUSTOM = 10;
const MAX_EXCHANGES = 3;
const clean = (s, n) =>
  String(s || '')
    .replace(/[^\x20-\x7e\u00a0-\u024f]/g, '')
    .replace(/[<>"'`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);

function mountNetworks(app, { db, chains, needUser, fail, limiter, RPC, tradeOn, onChange, env = process.env, reservedIds = [] }) {
  const base = new Set([...chains.map((c) => c.id), ...reservedIds]);
  const catalog = new Map(
    CATALOG.filter((n) => !base.has(n.id)).map((n) => [
      n.id,
      { short: n.symbol, color: '#8A94A3', tokens: [], added: true, ...n, rpc: env[`RPC_${n.id}`] || n.rpc },
    ])
  );
  const q = {
    all: db.prepare('SELECT chain_id, custom FROM user_networks WHERE user_id = ? ORDER BY added_at, chain_id'),
    add: db.prepare(
      'INSERT INTO user_networks (user_id, chain_id, custom, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, chain_id) DO UPDATE SET custom = excluded.custom'
    ),
    del: db.prepare('DELETE FROM user_networks WHERE user_id = ? AND chain_id = ?'),
    watched: db.prepare('SELECT chain_id, token, symbol, decimals FROM watched_tokens WHERE user_id = ? ORDER BY rowid DESC LIMIT 200'),
    watch: db.prepare(
      'INSERT INTO watched_tokens (user_id, chain_id, token, symbol, decimals) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, token) DO UPDATE SET symbol = excluded.symbol, decimals = excluded.decimals'
    ),
    ex: db.prepare('SELECT router, data FROM user_exchanges WHERE user_id = ? AND chain_id = ? ORDER BY added_at, router'),
    exAdd: db.prepare(
      'INSERT INTO user_exchanges (user_id, chain_id, router, data, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, router) DO UPDATE SET data = excluded.data'
    ),
    exDel: db.prepare('DELETE FROM user_exchanges WHERE user_id = ? AND chain_id = ? AND router = ?'),
    exClear: db.prepare('DELETE FROM user_exchanges WHERE user_id = ? AND chain_id = ?'),
    watchedOn: db.prepare('SELECT token FROM watched_tokens WHERE user_id = ? AND chain_id = ? ORDER BY rowid DESC LIMIT 3'),
    unwatch: db.prepare('DELETE FROM watched_tokens WHERE user_id = ? AND chain_id = ? AND token = ?'),
  };
  const facts = (id) => {
    const k = Known[id];
    return k ? { icon: k.icon, priceId: k.priceId, nativeAlias: k.nativeAlias, tokens: k.tokens } : {};
  };
  const fromRow = (r) => {
    if (r.custom === null) return catalog.get(r.chain_id) || null;
    if (base.has(r.chain_id) || catalog.has(r.chain_id)) return base.has(r.chain_id) ? null : catalog.get(r.chain_id); // we support it ourselves now
    try {
      const c = JSON.parse(r.custom);
      return {
        id: r.chain_id,
        key: `custom-${r.chain_id}`,
        name: c.name,
        short: c.symbol,
        symbol: c.symbol,
        priceId: null,
        color: '#8A94A3',
        tokens: [],
        ...facts(r.chain_id),
        rpc: c.rpc,
        explorer: c.explorer || '',
        added: true,
        custom: true,
      };
    } catch {
      return null;
    }
  };
  // the networks this user added; [] for a visitor
  const added = (user) => (user ? q.all.all(rootOf(user)).map(fromRow).filter(Boolean) : []);
  const find = (user, id) => added(user).find((c) => c.id === Number(id)) || null;
  // the exchanges the wallet can call itself on this network: { dexes, hubs } or null
  const typed = (user, id) =>
    q.ex
      .all(rootOf(user), Number(id))
      .map((r) => {
        try {
          return { ...JSON.parse(r.data), router: r.router };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  function exchanges(user, c) {
    if (!c) return null;
    if (!c.custom) return Dex.LISTED[c.id] || null;
    const coin = COIN_TOKEN[c.id];
    const l = typed(user, c.id).map((d) => (coin ? { ...d, coin, coinIsToken: true } : d));
    return l.length
      ? {
          dexes: l,
          hubs: [
            ...new Set([...(c.tokens || []).map((x) => x.address.toLowerCase()), ...q.watchedOn.all(user.id, c.id).map((x) => x.token)]),
          ].slice(0, 4),
        }
      : null; // the tokens followed there may serve as a stop on the way
  }
  const view = (user, n) => ({
    id: n.id,
    name: n.name,
    symbol: n.symbol,
    icon: n.icon || null,
    explorer: n.explorer || '',
    custom: !!n.custom,
    buy: tradeOn() && (!n.custom || !!exchanges(user, n)),
    ...(n.custom ? { exchanges: typed(user, n.id).map((x) => ({ router: x.router, name: x.name, typed: !!x.byUser })) } : {}),
  });

  const limit = limiter(30, 10 * 60_000);
  const slow = (req, res, next) => {
    const k = `net:${rootOf(req.user)}`;
    if (!limit.check(k)) return fail(res, 429, 'Too many tries. Wait a few minutes.');
    limit.hit(k);
    return next();
  };

  app.get('/api/networks', needUser, (req, res) => {
    const mine = added(req.user);
    const on = new Set(mine.map((c) => c.id));
    res.json({
      builtIn: chains.map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, key: c.key })),
      added: mine.map((n) => ({ ...view(req.user, n), ...(n.custom ? { rpc: n.rpc } : {}) })),
      available: [...catalog.values()].filter((n) => !on.has(n.id)).map((n) => view(req.user, n)),
      trade: tradeOn(),
    });
  });

  // reads the chain id at an address the user typed, before anything is saved
  async function probe(url) {
    let id;
    try {
      id = Number(BigInt(await SafeRpc.call(url, 'eth_chainId', [], 8000)));
      await SafeRpc.call(url, 'eth_blockNumber', [], 8000);
    } catch (e) {
      throw Object.assign(
        new Error(
          e.user
            ? e.message
            : 'This network address did not answer like an EVM network. Check the address, or try another one for the same network.'
        ),
        { user: true }
      );
    }
    if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('This network gave an invalid chain id.'), { user: true });
    return id;
  }
  const known = (id) =>
    base.has(id)
      ? { state: 'builtin', name: (chains.find((c) => c.id === id) || {}).name }
      : catalog.has(id)
        ? { state: 'listed', name: catalog.get(id).name }
        : { state: 'unknown' };
  app.post('/api/networks/check', needUser, slow, async (req, res) => {
    try {
      const id = await probe((req.body || {}).rpc);
      res.json({ chainId: id, ...known(id) });
    } catch (e) {
      fail(res, 400, e.user ? e.message : 'This address could not be checked. Try again.');
    }
  });

  app.post('/api/networks', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const mine = added(req.user);
    if (b.rpc === undefined) {
      const id = Number(b.chainId);
      const n = catalog.get(id);
      if (base.has(id)) return res.json({ ok: true, chainId: id });
      if (!n) return fail(res, 400, 'This network is not on our list. Add it with its network address (RPC URL).');
      if (mine.length >= MAX_ADDED && !mine.some((c) => c.id === id))
        return fail(res, 400, `You can add up to ${MAX_ADDED} networks. Remove one first.`);
      q.add.run(rootOf(req.user), id, null, Date.now());
      onChange(req.user);
      return res.json({ ok: true, chainId: id, name: n.name });
    }
    let rpc;
    let explorer = '';
    try {
      rpc = SafeRpc.checkUrl(b.rpc);
    } catch (e) {
      return fail(res, 400, e.message);
    }
    const name = clean(b.name, 32);
    const symbol = clean(b.symbol, 10).replace(/[^A-Za-z0-9.$-]/g, '');
    if (name.length < 2) return fail(res, 400, 'Give this network a name (2 to 32 characters).');
    if (!symbol) return fail(res, 400, "Enter the symbol of the network's coin, for example ETH.");
    if (b.explorer) {
      let u;
      try {
        u = new URL(String(b.explorer));
      } catch {
        u = null;
      }
      if (!u || u.protocol !== 'https:' || u.username || u.href.length > 200)
        return fail(res, 400, 'The explorer address must start with https:// (or leave it empty).');
      explorer = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
    }
    let id;
    try {
      id = await probe(rpc);
    } catch (e) {
      return fail(res, 400, e.message);
    }
    if (b.chainId !== undefined && b.chainId !== '' && Number(b.chainId) !== id)
      return fail(res, 400, `This address belongs to chain ${id}, not ${String(b.chainId).slice(0, 20)}. Nothing was added.`);
    // a network we know keeps OUR address and name: nobody can plant a fake "Ethereum"
    if (base.has(id)) return fail(res, 400, `This is ${known(id).name || 'a network'}, which your wallet already has.`);
    if (catalog.has(id)) {
      q.add.run(rootOf(req.user), id, null, Date.now());
      onChange(req.user);
      return res.json({ ok: true, chainId: id, name: catalog.get(id).name, listed: true });
    }
    const lower = name.toLowerCase();
    if ([...chains, ...catalog.values()].some((c) => c.name.toLowerCase() === lower))
      return fail(res, 400, `${name} is the name of another network (this address is chain ${id}). Choose a different name.`);
    if (mine.filter((c) => c.custom && c.id !== id).length >= MAX_CUSTOM)
      return fail(res, 400, `You can add up to ${MAX_CUSTOM} networks by hand. Remove one first.`);
    q.add.run(rootOf(req.user), id, JSON.stringify({ name, symbol, rpc, explorer }), Date.now());
    onChange(req.user);
    // well-known exchanges have the same address on many networks: look there, so that buying works at once when it can
    const found = await Dex.discover({ id, name, symbol, rpc, custom: true }).catch(() => []);
    for (const d of found.slice(0, MAX_EXCHANGES)) q.exAdd.run(rootOf(req.user), id, d.router, JSON.stringify(d), Date.now());
    return res.json({ ok: true, chainId: id, name, exchanges: found.slice(0, MAX_EXCHANGES).map((d) => d.name) });
  });
  app.post('/api/networks/remove', needUser, (req, res) => {
    q.del.run(rootOf(req.user), Number((req.body || {}).chainId) || 0);
    q.exClear.run(rootOf(req.user), Number((req.body || {}).chainId) || 0);
    onChange(req.user);
    res.json({ ok: true });
  });

  // an exchange for a network added by hand: its router must look like a Uniswap V2 or V3 router, and say which factory it uses
  app.post('/api/networks/exchange', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const c = find(req.user, b.chainId);
    const router = String(b.router || '')
      .trim()
      .toLowerCase();
    if (!c || !c.custom) return fail(res, 400, 'Exchanges are added only on a network you added by hand.');
    if (!/^0x[0-9a-f]{40}$/.test(router)) return fail(res, 400, 'A router address starts with 0x and has 42 characters.');
    const mine = typed(req.user, c.id);
    if (mine.length >= MAX_EXCHANGES && !mine.some((x) => x.router.toLowerCase() === router))
      return fail(res, 400, `You can have up to ${MAX_EXCHANGES} exchanges on a network. Remove one first.`);
    let d;
    try {
      d = await Dex.inspect(c, router);
    } catch {
      return fail(res, 502, `${c.name} did not answer. Try again in a moment.`);
    }
    if (!d)
      return fail(
        res,
        400,
        'This address is not an exchange router the wallet can use (Uniswap V2 or V3 style). In the exchange\'s documentation, look for "Router", "Router02" or "SwapRouter".'
      );
    d.name = clean(b.name, 32) || 'Your exchange';
    d.byUser = true;
    q.exAdd.run(rootOf(req.user), c.id, d.router, JSON.stringify(d), Date.now());
    return res.json({
      ok: true,
      exchange: { router: d.router, name: d.name, type: d.kind === 'v2' ? 'Uniswap V2 style' : 'Uniswap V3 style' },
    });
  });
  app.post('/api/networks/exchange/remove', needUser, (req, res) => {
    const b = req.body || {};
    q.exDel.run(rootOf(req.user), Number(b.chainId) || 0, String(b.router || ''));
    res.json({ ok: true });
  });

  // ---- tokens added by hand (EVM): read from the contract itself, never from what the page says ----
  const { Interface, AbiCoder, toUtf8String } = require('ethers');
  const T = new Interface(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
  const text = (raw) => {
    // symbol() as a string, or as bytes32 (old tokens)
    try {
      return clean(AbiCoder.defaultAbiCoder().decode(['string'], raw)[0], 20);
    } catch {
      /* not a string */
    }
    try {
      return clean(toUtf8String(raw.slice(0, 66).replace(/(00)+$/, '')), 20);
    } catch {
      return '';
    }
  };
  const chainFor = (user, id) => chains.find((c) => c.id === Number(id)) || find(user, id);
  app.get('/api/tokens', needUser, (req, res) => {
    res.json({
      tokens: q.watched.all(req.user.id).map((t) => ({ chainId: t.chain_id, address: t.token, symbol: t.symbol, decimals: t.decimals })),
    });
  });
  app.post('/api/tokens', needUser, slow, async (req, res) => {
    const c = chainFor(req.user, (req.body || {}).chainId);
    const addr = String((req.body || {}).address || '')
      .trim()
      .toLowerCase();
    if (!c) return fail(res, 400, 'Choose one of your networks.');
    if (!req.user.address)
      return fail(res, 400, 'This wallet has no address on this network. Choose another wallet at the top of the page.');
    if (!/^0x[0-9a-f]{40}$/.test(addr)) return fail(res, 400, 'A token address starts with 0x and has 42 characters.');
    if (q.watched.all(req.user.id).length >= 200) return fail(res, 400, 'You already follow 200 tokens. Remove one first.');
    const read = (data) => RPC.call(c, 'eth_call', [{ to: addr, data }, 'latest'], 8000);
    try {
      await RPC.call(c, 'eth_blockNumber', [], 8000); // tells "no token here" from "the network is down"
    } catch {
      return fail(res, 502, `${c.name} did not answer. Try again in a moment.`);
    }
    let decimals;
    let symbol;
    try {
      decimals = Number(T.decodeFunctionResult('decimals', await read(T.encodeFunctionData('decimals')))[0]);
      T.decodeFunctionResult('balanceOf', await read(T.encodeFunctionData('balanceOf', [req.user.address])));
      symbol = text(await read('0x95d89b41')) || 'TOKEN';
    } catch {
      return fail(res, 404, `No token at this address on ${c.name}. Check the network and the address.`);
    }
    if (!(decimals >= 0 && decimals <= 36)) return fail(res, 400, 'This contract does not look like a token.');
    q.watch.run(req.user.id, c.id, addr, symbol, decimals);
    onChange(req.user);
    return res.json({ ok: true, token: { chainId: c.id, address: addr, symbol, decimals } });
  });
  app.post('/api/tokens/remove', needUser, (req, res) => {
    const b = req.body || {};
    q.unwatch.run(req.user.id, Number(b.chainId) || 0, String(b.address || ''));
    onChange(req.user);
    res.json({ ok: true });
  });

  return { added, find, catalog, exchanges };
}

module.exports = { mountNetworks, CATALOG };
