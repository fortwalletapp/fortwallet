'use strict';
// Shared by the background worker and the extension's own pages (popup, approval window).
// Security model: the wallet stays the user's Fort Wallet account. The extension keeps the SAME sealed keystore
// the website has (encrypted with the user's password), opens it only in its own pages, and keeps the opened key
// in memory-only session storage for a few minutes (like the website's 5-minute unlock). Websites never see a key.
/* global self */
const FW_BASE = '__BASE__'; // replaced at build: https://www.fortwallet.app (or a local server for tests)
const UNLOCK_MS = 5 * 60_000;
const FW_WINDOW = 'popup'; // the approval window's type; the browser test build uses 'normal' (its tool cannot see popups)
const FW = (() => {
  const enc = new TextEncoder();
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

  // the same login key as the website (PBKDF2-SHA256, 600k rounds): the password itself never leaves this device
  async function deriveAuth(email, password) {
    const salt = enc.encode('fortwallet-login-v1:' + email.trim().toLowerCase());
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, key, 256));
  }

  // wallet: which wallet of the account this is about ('main' or its reference). Nothing: the one in use
  async function api(method, path, body, wallet) {
    let r;
    try {
      r = await fetch(FW_BASE + path + (wallet ? `${path.includes('?') ? '&' : '?'}wallet=${wallet}` : ''), {
        method,
        credentials: 'include',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw Object.assign(new Error('Fort Wallet is unreachable. Check your connection.'), { status: 0 });
    }
    let j = {};
    try {
      j = await r.json();
    } catch {
      /* empty */
    }
    if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
    return j;
  }
  async function rpc(chainId, method, params = []) {
    const r = await fetch(`${FW_BASE}/api/rpc/${chainId}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (r.status === 401) throw Object.assign(new Error('Sign in to Fort Wallet again (open the extension).'), { code: 4100 });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message || 'Network error'), { code: j.error.code ?? -32603, data: j.error.data });
    return j.result;
  }

  const local = {
    get: async (k) => (await chrome.storage.local.get(k))[k],
    set: (k, v) => chrome.storage.local.set({ [k]: v }),
    remove: (k) => chrome.storage.local.remove(k),
  };
  const session = {
    get: async (k) => (await chrome.storage.session.get(k))[k],
    set: (k, v) => chrome.storage.session.set({ [k]: v }),
    remove: (k) => chrome.storage.session.remove(k),
  };

  // networks Fort Wallet supports (from the server), cached 10 minutes
  // (each user can add their own: `fresh` reads them again, for example when a site asks for one we do not know yet)
  async function chains(fresh) {
    const c = await session.get('chains');
    if (!fresh && c && Date.now() - c.at < 600_000) return c.v;
    const v = await api('GET', '/api/chains');
    await session.set('chains', { at: Date.now(), v });
    return v;
  }
  const NET_ICON = {
    robinhood: 'robinhood',
    'robinhood-testnet': 'robinhood',
    ethereum: 'ethereum',
    base: 'base',
    arbitrum: 'arbitrum-one',
    optimism: 'optimism',
    polygon: 'polygon',
    bsc: 'binance-smart-chain',
    solana: 'solana',
    bitcoin: 'bitcoin',
  };
  const netIcon = (c) =>
    c && NET_ICON[c.key]
      ? `img/net/${NET_ICON[c.key]}.svg`
      : c && /^[a-z0-9-]{1,40}$/.test(c.icon || '')
        ? `${FW_BASE}/img/crypto/networks/${c.icon}.svg`
        : null;
  const tokenLogo = (chainId, address, symbol) =>
    `${FW_BASE}/api/logo/${encodeURIComponent(chainId)}/${encodeURIComponent(address || 'native')}?s=${encodeURIComponent(
      String(symbol || '')
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 3)
    )}`;

  // ---- several wallets in one account (web/lib/wallets.js): its own ("Main", made from its 12 words), and those imported with their key on the website ----
  const low = (a) => String(a || '').toLowerCase();
  const nameOf = (w) => w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`);
  const MAIN = (a) => ({
    id: 'main',
    name: null,
    no: null,
    kind: 'main',
    address: a.address,
    solAddress: a.solAddress || null,
    btcAddress: a.btcAddress || null,
  });
  /** The account kept here: { email, main, keystore, wallets, wallet, address, solAddress, btcAddress }. wallet and the addresses: of the wallet in use. An imported one keeps its locked key in box. Before 0.7.0 there was one wallet. */
  async function account() {
    const a = await local.get('account');
    return a && !a.wallets ? { ...a, main: a.address, wallet: 'main', wallets: [MAIN(a)] } : a || null;
  }
  /** Reads again which wallets there are and which one is in use: both also change on the website. The locked keys are asked for only when a wallet is new here. null: another account is logged in on the website, this one is forgotten. */
  async function sync() {
    const a = await account();
    if (!a) return null;
    let r;
    try {
      r = await api('GET', '/api/wallets');
    } catch (e) {
      if (e.status === 404) return a;
      throw e;
    }
    if (low(r.wallets[0].address) !== low(a.main)) {
      await lock();
      await local.remove('account');
      await local.remove('sites');
      return null;
    }
    const had = new Map(a.wallets.map((w) => [w.id, w.box]));
    let { keystore } = a;
    if (r.wallets.some((w) => w.id !== 'main' && !had.get(w.id))) {
      const k = await api('GET', '/api/wallet/keystore?all=1');
      keystore = k.keystore;
      for (const w of k.wallets || []) had.set(w.id, w.box);
    }
    const wallets = r.wallets.map((w) => (w.id === 'main' ? w : { ...w, box: had.get(w.id) }));
    const now = wallets.find((w) => w.id === r.chosen) || wallets[0];
    const next = {
      email: a.email,
      main: a.main,
      keystore,
      wallet: now.id,
      address: now.address,
      solAddress: now.solAddress,
      btcAddress: now.btcAddress,
      wallets,
    };
    if (JSON.stringify(next) !== JSON.stringify(await local.get('account'))) await local.set('account', next); // the background worker sees it, and tells the sites it concerns
    return next;
  }
  const use = async (id) => {
    await api('POST', '/api/wallets/use', { id });
    return sync();
  };

  // the opened keys (of the addresses that websites can ask to sign): memory only (cleared when the browser closes), for UNLOCK_MS
  async function unlocked() {
    const u = await session.get('unlocked');
    if (!u || !u.keys || Date.now() > u.until) {
      if (u) await session.remove('unlocked');
      return null;
    }
    return u;
  }
  const lock = () => session.remove('unlocked');
  const keyOf = async (address) => {
    const u = await unlocked();
    return (u && u.keys[low(address)]) || null;
  };
  /** Opens the account's own wallet with the password, then the others with its 12 words (keybox.js), and keeps their keys for 5 minutes. -> { address: key } */
  async function unlock(password) {
    let a = await account();
    const open = (k) => self.ethers.Wallet.fromEncryptedJson(k, password).catch(() => null);
    let w = await open(a.keystore);
    if (!w) {
      // the password may have been changed on the website since: its new file
      const k = await api('GET', '/api/wallet/keystore?all=1').catch(() => null);
      if (!k || k.keystore === a.keystore || low(k.address) !== low(a.main) || !(w = await open(k.keystore)))
        throw new Error('Wrong password.');
      a = { ...a, keystore: k.keystore };
      await local.set('account', a);
    }
    if (low(w.address) !== low(a.main)) throw new Error('This password opened another wallet. Nothing was signed.');
    const keys = { [low(a.main)]: w.privateKey };
    const seed = w.mnemonic && w.mnemonic.computeSeed();
    if (seed)
      for (const x of a.wallets)
        if (x.box && x.address) {
          try {
            keys[low(x.address)] = (await self.FWBox.unlock(seed, { ...x, main: a.main }, { ethers: self.ethers })).privateKey;
          } catch {
            /* it does not open: it cannot sign, and says so */
          }
        }
    await session.set('unlocked', { keys, until: Date.now() + UNLOCK_MS });
    return keys;
  }

  const fmtUnits = (v, d, max = 6) => {
    const s = BigInt(v)
      .toString()
      .padStart(d + 1, '0');
    const w = s.slice(0, -d) || '0';
    let f = d ? s.slice(-d).slice(0, max).replace(/0+$/, '') : '';
    return `${w.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? '.' + f : ''}`;
  };
  const usd = (n) =>
    n === null || n === undefined || Number.isNaN(n)
      ? '—'
      : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n < 1 ? 4 : 2 });

  return {
    BASE: FW_BASE,
    WINDOW: FW_WINDOW,
    UNLOCK_MS,
    deriveAuth,
    api,
    rpc,
    local,
    session,
    chains,
    netIcon,
    tokenLogo,
    low,
    nameOf,
    account,
    sync,
    use,
    unlocked,
    unlock,
    keyOf,
    lock,
    fmtUnits,
    usd,
  };
})();
if (typeof self !== 'undefined') self.FW = FW;
