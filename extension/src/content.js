'use strict';
// Bridge between the page's provider (inpage.js) and the extension. The site's identity is THIS frame's own origin,
// never something the page writes in its message.
(() => {
  const origin = window.location.origin;
  let port = null;
  const toPage = (msg) => window.postMessage({ target: 'fortwallet-inpage', ...msg }, origin);
  function connect() {
    try {
      port = chrome.runtime.connect({ name: 'fw-site' });
      port.onMessage.addListener((m) => {
        if (m && m.event) toPage({ event: m.event, value: m.value });
      });
      port.onDisconnect.addListener(() => {
        port = null;
      });
    } catch {
      port = null;
    }
  }
  connect();
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.target !== 'fortwallet-content') return;
    const { id, method, params } = e.data;
    if (typeof id !== 'number' || typeof method !== 'string' || method.length > 64) return;
    if (!port) connect();
    try {
      chrome.runtime.sendMessage(
        { type: 'rpc', method, params: Array.isArray(params) || (params && typeof params === 'object') ? params : [] },
        (reply) => {
          const err = chrome.runtime.lastError;
          if (err || !reply) return toPage({ id, error: { code: -32603, message: 'Fort Wallet is not responding. Reload the page.' } });
          toPage({ id, ...reply });
        }
      );
    } catch {
      toPage({ id, error: { code: -32603, message: 'Fort Wallet was updated. Reload the page.' } });
    }
  });
})();
