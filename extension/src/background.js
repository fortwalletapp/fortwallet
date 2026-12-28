'use strict';
// The extension's background worker. It answers websites (through content.js), keeps the list of connected sites,
// and opens the approval window for anything that needs the user: connecting, signing, sending. It never signs
// itself: signing happens in the approval window, after the user approves, with the key the user unlocked.
/* global importScripts, FW */
importScripts('common.js');

// read-only methods relayed to the network through Fort Wallet's server (the same list the website uses)
const READ = new Set([
  'eth_blockNumber',
  'eth_getBalance',
  'eth_getCode',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getTransactionCount',
  'eth_getBlockByNumber',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
]);
const NEEDS_USER = new Set(['eth_sendTransaction', 'personal_sign', 'eth_signTypedData_v4', 'eth_signTypedData_v3']);
const ports = new Map(); // origin -> Set(port)
const waiting = new Map(); // approval id -> { resolve, windowId }

const err = (code, message) => ({ error: { code, message } });
const hexId = (n) => '0x' + Number(n).toString(16);
async function sites() {
  return (await FW.local.get('sites')) || {};
}
const { low, account } = FW;
const isAddr = (x) => typeof x === 'string' && /^0x[0-9a-f]{40}$/i.test(x);
/** the addresses a site was given, the one it sees first; those that left the account since are gone. A site connected before 0.7.0 was given the main wallet */
const given = (acct, s) => {
  if (!acct || !s) return [];
  const have = new Set(acct.wallets.map((w) => low(w.address)).filter(Boolean));
  return (s.wallets || [low(acct.main)]).filter((a) => have.has(a));
};
/** The wallet in use changed, or one was removed. A site that was given the wallet in use sees it now; the others keep the one they know, as in other wallets; a site left without any is disconnected. */
async function follow() {
  const acct = await account();
  if (!acct) {
    for (const o of ports.keys()) broadcast(o, 'accountsChanged', []);
    return;
  }
  const all = await sites();
  const now = low(acct.address);
  let changed = false;
  for (const [o, s] of Object.entries(all)) {
    const was = s.wallets || [low(acct.main)];
    let l = given(acct, s);
    if (now && l.includes(now)) l = [now, ...l.filter((a) => a !== now)];
    if (s.wallets && l.join() === was.join()) continue;
    changed = true;
    if (!l.length) delete all[o];
    else s.wallets = l;
    if (l[0] !== was[0]) broadcast(o, 'accountsChanged', l.slice(0, 1));
  }
  if (changed) await FW.local.set('sites', all);
}
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.account) follow().catch(() => {});
});
async function evmChains(fresh) {
  try {
    return (await FW.chains(fresh)).chains;
  } catch {
    return [];
  }
}
async function defaultChain() {
  const d = await FW.local.get('defaultChain');
  const list = await evmChains();
  return list.find((c) => c.id === d) || list.find((c) => c.id === 1) || list[0] || { id: 1 };
}
async function chainFor(origin) {
  const s = (await sites())[origin];
  const list = await evmChains();
  return (s && list.find((c) => c.id === s.chainId)) || defaultChain();
}

function broadcast(origin, event, value) {
  for (const p of ports.get(origin) || []) {
    try {
      p.postMessage({ event, value });
    } catch {
      /* closed */
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'fw-site' || !port.sender || !port.sender.origin) return;
  const o = port.sender.origin;
  if (!ports.has(o)) ports.set(o, new Set());
  ports.get(o).add(port);
  port.onDisconnect.addListener(() => {
    const s = ports.get(o);
    if (s) {
      s.delete(port);
      if (!s.size) ports.delete(o);
    }
  });
});

// opens the approval window and waits for the user's answer (closing the window = "rejected")
async function ask(kind, origin, data) {
  if ([...waiting.values()].some((w) => w.origin === origin)) return err(-32002, 'Answer the request already open in Fort Wallet first.'); // no pile of windows to make the user click faster than they read
  const slot = `opening:${origin}`;
  waiting.set(slot, { resolve: () => {}, windowId: -1, origin });
  try {
    const id = crypto.randomUUID();
    await FW.session.set(`req:${id}`, { id, kind, origin, data, at: Date.now() });
    const w = await chrome.windows.create({
      url: chrome.runtime.getURL(`approve.html?id=${id}`),
      type: FW.WINDOW,
      width: 420,
      height: 680,
      focused: true,
    });
    return new Promise((resolve) => {
      waiting.set(id, { resolve, windowId: w.id, origin });
      waiting.delete(slot);
    });
  } catch (e) {
    waiting.delete(slot);
    throw e;
  }
}
chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, w] of waiting)
    if (w.windowId === windowId) {
      waiting.delete(id);
      FW.session.remove(`req:${id}`);
      w.resolve(err(4001, 'The user rejected the request.'));
    }
});

async function handle(origin, method, params) {
  const acct = await account();
  const list = given(acct, (await sites())[origin]);
  const connected = !!list.length;
  const me = list[0];
  switch (method) {
    case 'eth_chainId':
      return { result: hexId((await chainFor(origin)).id) };
    case 'net_version':
      return { result: String((await chainFor(origin)).id) };
    case 'eth_accounts':
      return { result: connected ? [me] : [] };
    case 'eth_coinbase':
      return { result: connected ? me : null };
    case 'wallet_getPermissions':
      return { result: connected ? [{ parentCapability: 'eth_accounts' }] : [] };
    case 'eth_requestAccounts':
    case 'wallet_requestPermissions': {
      // "wallet_requestPermissions" on a site already connected: this is how sites offer another wallet. With one wallet there is nothing to choose
      if (connected && (method === 'eth_requestAccounts' || acct.wallets.filter((w) => w.address).length < 2))
        return { result: method === 'eth_requestAccounts' ? [me] : [{ parentCapability: 'eth_accounts' }] };
      const r = await ask('connect', origin, connected ? { address: me } : {});
      if (r.error) return r;
      const now = await account();
      if (!now) return err(4100, 'Sign in to Fort Wallet first.');
      const who = low(r.result && r.result.address);
      if (!now.wallets.some((w) => low(w.address) === who) || !who) return err(4100, 'This wallet is not in your account any more.');
      const all = await sites();
      const c = connected && all[origin] ? { id: all[origin].chainId } : await defaultChain(); // the wallet chosen in the window comes first
      all[origin] = { chainId: c.id, at: Date.now(), wallets: [who, ...given(now, all[origin]).filter((a) => a !== who)] };
      await FW.local.set('sites', all);
      if (!connected) broadcast(origin, 'connect', { chainId: hexId(c.id) });
      if (who !== me) broadcast(origin, 'accountsChanged', [who]);
      return { result: method === 'eth_requestAccounts' ? [who] : [{ parentCapability: 'eth_accounts' }] };
    }
    case 'wallet_revokePermissions': {
      const all = await sites();
      delete all[origin];
      await FW.local.set('sites', all);
      broadcast(origin, 'accountsChanged', []);
      return { result: null };
    }
    case 'wallet_switchEthereumChain':
    case 'wallet_addEthereumChain': {
      const want = Number.parseInt(String((params && params[0] && params[0].chainId) || ''), 16);
      if (!Number.isSafeInteger(want) || want <= 0) return err(-32602, 'Invalid chain id.');
      let c = (await evmChains()).find((x) => x.id === want) || (await evmChains(true)).find((x) => x.id === want);
      // a network the user does not have yet: only "add" may offer it, only to a connected site, and only after the user agrees
      if (!c && method === 'wallet_addEthereumChain' && connected) {
        const w = params[0];
        const r = await ask('addchain', origin, {
          wanted: {
            id: want,
            name: String(w.chainName || '').slice(0, 60),
            symbol: String((w.nativeCurrency || {}).symbol || '').slice(0, 12),
            decimals: (w.nativeCurrency || {}).decimals,
            rpc: String((w.rpcUrls || [])[0] || '').slice(0, 300),
            explorer: String((w.blockExplorerUrls || [])[0] || '').slice(0, 200),
          },
        });
        if (r.error) return r;
        c = (await evmChains(true)).find((x) => x.id === want);
      }
      if (!c) return err(4902, 'This network is not in your Fort Wallet yet.');
      const all = await sites();
      if (all[origin]) {
        all[origin].chainId = c.id;
        await FW.local.set('sites', all);
      }
      broadcast(origin, 'chainChanged', hexId(c.id));
      return { result: null };
    }
    case 'eth_sign':
      return err(4200, 'eth_sign is refused by Fort Wallet: it can sign anything, including a transaction that empties your wallet.');
    default:
      break;
  }
  if (NEEDS_USER.has(method)) {
    if (!connected) return err(4100, 'Connect this site to Fort Wallet first.');
    const c = await chainFor(origin);
    const a = Array.isArray(params) ? params : [params]; // the wallet that the site names, if it was given that one; else the one it sees
    const named =
      method === 'eth_sendTransaction'
        ? (a[0] || {}).from
        : method === 'personal_sign'
          ? isAddr(a[0]) && a[1] && !isAddr(a[1])
            ? a[0]
            : a[1]
          : a.find(isAddr);
    return ask(method, origin, { params, chainId: c.id, address: list.includes(low(named)) ? low(named) : me });
  }
  if (READ.has(method)) {
    if (!acct) return err(4100, 'Sign in to Fort Wallet first.');
    try {
      return { result: await FW.rpc((await chainFor(origin)).id, method, Array.isArray(params) ? params : []) };
    } catch (e) {
      return err(e.code ?? -32603, e.message);
    }
  }
  return err(4200, `Fort Wallet does not support ${method}.`);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg !== 'object') return false;
  // from a website (content.js): the site is the sender's own origin
  if (msg.type === 'rpc' && sender.tab && sender.origin) {
    handle(sender.origin, String(msg.method), msg.params).then(reply, (e) => reply(err(-32603, e.message || 'Error')));
    return true;
  }
  // from our own pages only
  if (sender.id !== chrome.runtime.id || (sender.origin && sender.origin !== `chrome-extension://${chrome.runtime.id}`)) return false;
  if (msg.type === 'answer') {
    const w = waiting.get(msg.id);
    if (w) {
      waiting.delete(msg.id);
      FW.session.remove(`req:${msg.id}`);
      w.resolve(msg.reply);
      chrome.windows.remove(w.windowId).catch(() => {});
    }
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'keepalive') {
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'site-wallet') {
    broadcast(msg.origin, 'accountsChanged', [msg.address]);
    reply({ ok: true });
    return false;
  } // another wallet was chosen for this site, in the popup
  if (msg.type === 'site-removed') {
    broadcast(msg.origin, 'accountsChanged', []);
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'default-chain') {
    reply({ ok: true });
    return false;
  }
  return false;
});
