'use strict';
// Runs in the web page itself (MAIN world). It only offers a standard EIP-1193 provider and announces it with
// EIP-6963 ("Fort Wallet" in the dApp's wallet list). It holds no key and no secret: every request goes to the
// extension, which decides, asks the user and signs in its own pages.
(() => {
  if (window.fortwallet && window.fortwallet.isFortWallet) return;
  const pending = new Map();
  let nextId = 0;
  const listeners = new Map();
  let chainId = null;
  let accounts = [];

  const emit = (event, value) => {
    for (const fn of listeners.get(event) || []) {
      try {
        fn(value);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.target !== 'fortwallet-inpage') return;
    const d = e.data;
    if (d.event) {
      if (d.event === 'chainChanged') chainId = d.value;
      if (d.event === 'accountsChanged') accounts = d.value;
      emit(d.event, d.value);
      return;
    }
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if (d.error) {
      const err = new Error(d.error.message || 'Request failed');
      err.code = d.error.code ?? -32603;
      if (d.error.data !== undefined) err.data = d.error.data;
      p.reject(err);
    } else {
      if (p.method === 'eth_chainId') chainId = d.result;
      if (p.method === 'eth_accounts' || p.method === 'eth_requestAccounts') accounts = d.result;
      p.resolve(d.result);
    }
  });

  function request(args) {
    if (!args || typeof args !== 'object' || typeof args.method !== 'string')
      return Promise.reject(Object.assign(new Error('Invalid request'), { code: -32600 }));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method: args.method });
      let params;
      try {
        params = args.params === undefined ? [] : JSON.parse(JSON.stringify(args.params));
      } catch {
        pending.delete(id);
        reject(Object.assign(new Error('Invalid params'), { code: -32602 }));
        return;
      }
      window.postMessage({ target: 'fortwallet-content', id, method: args.method, params }, window.location.origin);
    });
  }

  const provider = {
    isFortWallet: true,
    request,
    on(event, fn) {
      if (typeof fn === 'function') {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
      }
      return provider;
    },
    removeListener(event, fn) {
      const s = listeners.get(event);
      if (s) s.delete(fn);
      return provider;
    },
    off(event, fn) {
      return provider.removeListener(event, fn);
    },
    // older dApps
    enable() {
      return request({ method: 'eth_requestAccounts' });
    },
    isConnected() {
      return true;
    },
    get chainId() {
      return chainId;
    },
    get selectedAddress() {
      return accounts[0] || null;
    },
    send(a, b) {
      if (typeof a === 'string') return request({ method: a, params: b });
      if (typeof b === 'function') {
        request(a).then(
          (r) => b(null, { id: a.id, jsonrpc: '2.0', result: r }),
          (e) => b(e, null)
        );
        return undefined;
      }
      return request(a);
    },
    sendAsync(payload, cb) {
      request(payload).then(
        (r) => cb(null, { id: payload.id, jsonrpc: '2.0', result: r }),
        (e) => cb(e, null)
      );
    },
  };
  // The wallet's own functions are locked (a page cannot swap request() for something else), but the object stays open
  // for the extra flags some dApps set on it (Uniswap sets autoRefreshOnNetworkChange; a frozen object broke the page).
  for (const k of Object.keys(provider)) {
    const d = Object.getOwnPropertyDescriptor(provider, k);
    if ('value' in d) d.writable = false;
    d.configurable = false;
    Object.defineProperty(provider, k, d);
  }
  Object.defineProperty(window, 'fortwallet', { value: provider, writable: false, configurable: false });
  // Never replace another wallet: window.ethereum is set only when no wallet took it.
  if (!window.ethereum) {
    try {
      Object.defineProperty(window, 'ethereum', { value: provider, writable: true, configurable: true });
    } catch {
      /* another wallet locked it */
    }
  }

  // EIP-6963: dApps list every installed wallet by name
  const ICON =
    'data:image/svg+xml;base64,' +
    btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#14181D"/><path d="M22 16H34V26H44V16H56V26H66V16H78V60C78 74 66 83 50 90C34 83 22 74 22 60Z" fill="none" stroke="#E8EAED" stroke-width="5"/></svg>'
    );
  const info = Object.freeze({
    uuid: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    name: 'Fort Wallet',
    icon: ICON,
    rdns: 'app.fortwallet',
  });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  // know the connected account and network from the start, like other wallets (no window opens for these)
  request({ method: 'eth_accounts' }).catch(() => {});
  request({ method: 'eth_chainId' }).catch(() => {});
})();
