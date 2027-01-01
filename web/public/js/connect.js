'use strict';
// Connect an app: WalletConnect, so that a site opened on any device can ask this wallet for signatures. The messages between the
// site and this page are encrypted end to end and carried by WalletConnect's relay. Every request goes through Fort Check
// (fortrequest.js) and is answered only after a press on the button. The library is loaded on this page only.
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ICON = { ok: '✓', info: 'i', warn: '!', danger: '!!', block: '×' };
  const METHODS = ['eth_sendTransaction', 'personal_sign', 'eth_signTypedData', 'eth_signTypedData_v4', 'wallet_switchEthereumChain'];
  const M = window.FWWallets;
  let me;
  let family = [];
  let nets = [];
  let kit = null;
  const queue = [];
  let now = null;
  let cam = null;
  let waiting = null;
  const hostOf = (u) => {
    try {
      return new URL(u).host;
    } catch {
      return '';
    }
  };
  const clean = (s, n) =>
    String(s || '')
      .replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .slice(0, n);
  const ok = (id, result) => ({ id, jsonrpc: '2.0', result });
  const no = (id, code, message) => ({ id, jsonrpc: '2.0', error: { code, message } });
  // a site stays connected with the wallet it was connected with, whichever one is in use since (lib/wallets.js): its requests are shown, and signed, with that one
  const ownerOf = (s) => {
    const l = ((s.namespaces.eip155 || {}).accounts || []).map((a) => a.split(':')[2].toLowerCase());
    return family.find((w) => l.includes(w.address.toLowerCase())) || null;
  };
  const mine = (s) => !!ownerOf(s);
  const nameFact = (w) => (family.length > 1 ? [['Wallet', M.nameOf(w), !!w.name]] : []); // said only to who has several
  const say = (t, bad) => {
    $('#wc-say').textContent = bad ? '' : t;
    $('#wc-error').textContent = bad ? t : '';
  };

  // ---- who is asking: WalletConnect checks the site's address when it can ----
  function origin(ctx, meta) {
    const v = (ctx && ctx.verified) || {};
    const host = clean(hostOf(v.origin) || hostOf(meta.url), 80) || '?';
    const checks = [];
    if (v.isScam) checks.push({ level: 'block', title: 'Known scam site', detail: 'WalletConnect has this site on its list of scams.' });
    else if (v.validation === 'INVALID')
      checks.push({
        level: 'danger',
        title: 'This site is not who it says it is',
        detail: `It claims to be ${clean(hostOf(meta.url), 80)}, but the request comes from ${host}.`,
      });
    else if (v.validation === 'VALID')
      checks.push({
        level: 'ok',
        title: 'Address of the site confirmed',
        detail: `WalletConnect confirms that the request comes from ${host}.`,
      });
    else
      checks.push({
        level: 'warn',
        title: 'Address of the site not confirmed',
        detail: `The site says it is ${host}. WalletConnect could not confirm it: look at the address bar of the site.`,
      });
    return { host, checks };
  }
  function show(x) {
    // one question at a time
    now = x;
    const blocked = x.checks.some((k) => k.level === 'block');
    const risk = !blocked && x.checks.some((k) => k.level === 'danger');
    $('#wc-kind').textContent = x.kind;
    $('#wc-title').textContent = x.title;
    $('#wc-facts').replaceChildren(
      ...x.facts.map(([k, v, m]) => {
        const d = el('div');
        d.append(el('dt', '', k), el('dd', m ? 'mono' : '', v));
        if (m) d.lastChild.setAttribute('translate', 'no');
        return d;
      })
    );
    $('#wc-text').hidden = !x.text;
    $('#wc-text').textContent = x.text || '';
    $('#wc-raw-box').hidden = !x.raw;
    $('#wc-raw').textContent = x.raw || '';
    $('#wc-checks').replaceChildren(
      ...x.checks.map((k) => {
        const li = el('li', `ck-${k.level}`);
        const i = el('span', 'ck-icon', ICON[k.level]);
        i.setAttribute('aria-hidden', 'true');
        const b = el('div');
        b.append(el('strong', '', k.title));
        if (k.detail) b.append(el('p', 'small', k.detail));
        if (k.link) {
          const a = el('a', 'small', k.link[1]);
          a.href = k.link[0];
          a.target = '_blank';
          a.rel = 'noopener';
          b.append(a);
        }
        li.append(i, b);
        return li;
      })
    );
    $('#wc-risk-box').hidden = !risk;
    $('#wc-risk').checked = false;
    $('#wc-pass-box').hidden = !x.needsKey || blocked;
    $('#wc-yes').disabled = blocked;
    $('#wc-yes').textContent = blocked ? 'Blocked by Fort Check' : x.button;
    $('#wc-ask-error').textContent = '';
    $('#wc-ask').hidden = false;
    $('#wc-ask').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function next() {
    now = null;
    $('#wc-ask').hidden = true;
    const f = queue.shift();
    if (f)
      f().catch((e) => {
        say(e.message, true);
        next();
      });
  }
  const line = (f) => {
    queue.push(f);
    if (!now) {
      now = {};
      next();
    }
  };

  // ---- a site wants to connect ----
  async function proposal({ id, params, verifyContext }) {
    const meta = (params.proposer && params.proposer.metadata) || {};
    const o = origin(verifyContext, meta);
    clearTimeout(waiting);
    say('');
    let ns = null;
    try {
      ns = window.FWWC.buildApprovedNamespaces({
        proposal: params,
        supportedNamespaces: {
          eip155: {
            chains: nets.map((c) => `eip155:${c.id}`),
            methods: METHODS,
            events: ['chainChanged', 'accountsChanged'],
            accounts: nets.map((c) => `eip155:${c.id}:${me.address}`),
          },
        },
      });
      if (!ns.eip155) throw new Error('none');
    } catch {
      o.checks.push({
        level: 'block',
        title: 'This site needs a network your wallet does not have',
        detail: 'Add the network in "Networks and tokens", or choose an Ethereum-type network on the site, then try again.',
      });
    }
    o.checks.push({
      level: 'info',
      title: 'What this allows',
      detail:
        'The site sees your address and can ASK for signatures and transactions. Each request appears on this page: nothing happens without your approval.',
    });
    show({
      kind: 'Connection request',
      title: `Connect ${clean(meta.name, 40) || o.host}?`,
      facts: [['Site', o.host, true], ...nameFact(me.wallet), ['Account', me.address, true]],
      checks: o.checks,
      button: 'Connect',
      yes: async () => {
        await kit.approveSession({ id, namespaces: ns });
        list();
        say('Connected. Go back to the site: its requests will appear on this page. Keep it open.');
      },
      no: () => kit.rejectSession({ id, reason: window.FWWC.getSdkError('USER_REJECTED') }),
    });
  }
  // ---- a connected site asks for something ----
  async function request({ id, topic, params, verifyContext }) {
    const s = kit.getActiveSessions()[topic];
    const answer = (r) => kit.respondSessionRequest({ topic, response: r });
    if (!s) return next();
    const chain = nets.find((c) => `eip155:${c.id}` === params.chainId);
    const { method } = params.request;
    const args = params.request.params;
    const own = ownerOf(s);
    if (!own) {
      await answer(no(id, 4100, 'Another account is open in Fort Wallet.'));
      return next();
    }
    if (method === 'wallet_switchEthereumChain') {
      const w = Number(((args || [])[0] || {}).chainId);
      const has = nets.some((c) => c.id === w);
      await answer(has ? ok(id, null) : no(id, 4902, 'This network is not in the wallet.'));
      return next();
    }
    if (!chain || !METHODS.includes(method)) {
      await answer(no(id, 4200, 'Unsupported request'));
      return next();
    }
    const o = origin(verifyContext, s.peer.metadata);
    const r = await window.FWRequest.inspect({ method, params: args, chain, me: own.address, host: o.host });
    let signed = null; // kept: if the answer cannot reach the site, pressing again must not sign or send a second time
    show({
      ...r,
      facts: [...nameFact(own), ...r.facts],
      checks: [...o.checks, ...r.checks],
      needsKey: true,
      yes: async () => {
        if (signed) {
          await answer(ok(id, signed));
          say('Done. Go back to the site.');
          return;
        }
        const pw = $('#wc-pass').value;
        if (!pw && !FW.unlock.left()) throw new Error('Enter your password to sign.');
        const w = await FW.unlock.wallet(pw, own.address, { id: own.id });
        $('#wc-pass').value = '';
        signed = await r.run(w);
        try {
          await answer(ok(id, signed));
        } catch {
          throw new Error('Signed, but the site could not be told. Press again to tell it: nothing will be signed or sent twice.');
        }
        say('Done. Go back to the site.');
      },
      no: async () => {
        if (signed) {
          say('It was already signed. Check your transactions.');
          return true;
        }
        return answer(no(id, 4001, 'User rejected.'));
      },
    });
    return undefined;
  }
  $('#wc-yes').addEventListener('click', async () => {
    const x = now;
    const er = $('#wc-ask-error');
    er.textContent = '';
    if (!x || !x.yes || x.checks.some((k) => k.level === 'block')) return;
    if (!$('#wc-risk-box').hidden && !$('#wc-risk').checked) {
      er.textContent = 'Tick the box to confirm you understand the risk, or reject.';
      return;
    }
    $('#wc-yes').disabled = $('#wc-no').disabled = true;
    try {
      await x.yes();
      next();
    } catch (e) {
      er.textContent = e.shortMessage || e.message;
      x.unsure = !!e.unsure;
      $('#wc-yes').disabled = x.unsure;
    }
    $('#wc-no').disabled = false;
  });
  $('#wc-no').addEventListener('click', async () => {
    const x = now;
    if (!x || !x.no) return;
    let told = false;
    try {
      told = (await x.no()) === true;
    } catch {
      /* it expired */
    }
    if (x.unsure) say('It was already signed. Check your transactions.');
    else if (!told) say('Refused. Nothing was signed.');
    next();
  });

  // ---- connected sites ----
  function list() {
    const l = Object.values(kit.getActiveSessions()).filter(mine);
    $('#wc-list').replaceChildren(
      ...(l.length
        ? l.map((s) => {
            const m = s.peer.metadata;
            const li = el('li');
            const d = el('div');
            const n = el('strong', '', clean(m.name, 40) || hostOf(m.url));
            n.setAttribute('translate', 'no');
            const h = el('p', 'small muted', clean(hostOf(m.url), 80));
            h.setAttribute('translate', 'no');
            d.append(n, h);
            if (family.length > 1) {
              const p = el('p', 'small muted', 'Connected with');
              p.append(' ', M.label(ownerOf(s), 'span'));
              d.append(p);
            }
            const b = el('button', 'btn btn-danger btn-sm', 'Disconnect');
            b.type = 'button';
            b.addEventListener('click', async () => {
              b.disabled = true;
              try {
                await kit.disconnectSession({ topic: s.topic, reason: window.FWWC.getSdkError('USER_DISCONNECTED') });
              } catch {
                /* already gone */
              }
              list();
            });
            li.append(d, b);
            return li;
          })
        : [el('li', 'muted', 'No site connected yet.')])
    );
  }

  // ---- the link or the QR code shown by the site ----
  async function pair(text) {
    const uri = String(text || '').trim();
    stopCam();
    if (!/^wc:[0-9a-f]{64}@2\?\S+$/i.test(uri)) {
      say('This is not a WalletConnect link. On the site, choose WalletConnect, then "Copy link".', true);
      return;
    }
    say('Waiting for the site…');
    $('#wc-uri').value = '';
    clearTimeout(waiting);
    waiting = setTimeout(() => say('No answer. The code may have expired: ask the site for a new one, then try again.', true), 25000);
    try {
      await kit.pair({ uri });
    } catch {
      clearTimeout(waiting);
      say('This code was already used or has expired. Ask the site for a new one.', true);
    }
  }
  $('#wc-form').addEventListener('submit', (e) => {
    e.preventDefault();
    pair($('#wc-uri').value);
  });
  const readQr = (src, w, h) => {
    const k = Math.min(1, 900 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, c.width, c.height);
    const r = window.FWWC.jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    return r && r.data;
  };
  function stopCam() {
    if (cam) {
      cam.getTracks().forEach((t) => t.stop());
      cam = null;
    }
    $('#wc-cam').hidden = true;
    $('#wc-scan').textContent = 'Scan the QR code';
  }
  $('#wc-scan').addEventListener('click', async () => {
    if (cam) {
      stopCam();
      return;
    }
    say('');
    try {
      cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch {
      say('The camera is not available. Paste the link, or choose a picture of the QR code.', true);
      return;
    }
    const v = $('#wc-video');
    v.srcObject = cam;
    $('#wc-cam').hidden = false;
    $('#wc-scan').textContent = 'Stop the camera';
    await v.play().catch(() => {});
    const look = () => {
      if (!cam) return;
      if (v.videoWidth) {
        const t = readQr(v, v.videoWidth, v.videoHeight);
        if (t) {
          pair(t);
          return;
        }
      }
      setTimeout(look, 250);
    };
    look();
  });
  $('#wc-pic').addEventListener('change', async () => {
    const f = $('#wc-pic').files[0];
    $('#wc-pic').value = '';
    if (!f) return;
    const u = URL.createObjectURL(f);
    const i = new Image();
    try {
      await new Promise((y, n) => {
        i.onload = y;
        i.onerror = n;
        i.src = u;
      });
      const t = readQr(i, i.naturalWidth, i.naturalHeight);
      if (t) await pair(t);
      else say('No QR code found in this picture.', true);
    } catch {
      say('This picture could not be read.', true);
    }
    URL.revokeObjectURL(u);
  });
  window.addEventListener('pagehide', stopCam);
  try {
    new BroadcastChannel('fw-emergency').onmessage = () => location.replace('/app');
  } catch {
    /* old browser */
  } // the emergency button forgets the connections: this tab must let go of them

  (async () => {
    const cfg = await api('GET', '/api/walletconnect');
    if (!cfg.projectId) {
      $('#wc-off').hidden = false;
      $('#wc-root').dataset.ready = 'off';
      return;
    }
    const [m, ch, ws] = await Promise.all([api('GET', '/api/me'), FW.getChains(), M.list]);
    me = m;
    nets = ch.chains;
    family = ws.wallets.filter((w) => w.address);
    FW.unlock.hint($('#wc-pass'));
    const core = new window.FWWC.Core({ projectId: cfg.projectId, telemetryEnabled: false, logger: 'silent' });
    kit = await window.FWWC.WalletKit.init({
      core,
      metadata: {
        name: 'Fort Wallet',
        description: 'Self-custody crypto wallet',
        url: location.origin,
        icons: [`${location.origin}/img/app-192.png`],
      },
    });
    kit.on('session_proposal', (p) => line(() => proposal(p)));
    kit.on('session_request', (r) => line(() => request(r)));
    kit.on('session_delete', list);
    $('#wc-new').hidden = $('#wc-sites').hidden = false;
    list();
    for (const r of kit.getPendingSessionRequests() || []) line(() => request({ ...r, verifyContext: r.verifyContext }));
    $('#wc-root').dataset.ready = 'on';
    const from = /^#wc=(.+)$/.exec(location.hash);
    if (from) {
      history.replaceState(null, '', location.pathname);
      let u = '';
      try {
        u = decodeURIComponent(from[1]);
      } catch {
        /* not ours */
      }
      await pair(u);
    } // opened from the list of wallets of a site
  })().catch(() => {
    say('WalletConnect could not start. Reload the page, or try again later.', true);
    $('#wc-root').dataset.ready = 'error';
  });
})();
