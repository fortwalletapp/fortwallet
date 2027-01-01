'use strict';
// The approval window: shows what a website asks, runs Fort Check, and only after "Approve" signs with the key
// (opened here with the password, or still unlocked from the last 5 minutes).
/* global FW, ethers */
(async () => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const id = new URLSearchParams(location.search).get('id');
  const req = id && (await FW.session.get(`req:${id}`));
  let acct = await FW.account();
  const answer = (reply) => chrome.runtime.sendMessage({ type: 'answer', id, reply });
  const reject = () => answer({ error: { code: 4001, message: 'The user rejected the request.' } });
  setInterval(() => chrome.runtime.sendMessage({ type: 'keepalive' }).catch(() => {}), 15000); // keeps the worker awake while the user reads
  if (!req) {
    $('#loading').textContent = 'This request expired. Close this window and try again on the website.';
    return;
  }

  // a connection is for the wallet in use, which may have been changed on the website since; any other request is for the wallet the site was given
  if (req.kind === 'connect') {
    try {
      acct = await FW.sync();
    } catch (e) {
      if (e.status === 401) acct = null;
    }
  }
  const mine = acct ? acct.wallets.filter((w) => w.address) : [];
  const same = (a, b) => FW.low(a) === FW.low(b);
  let own =
    mine.find((w) => same(w.address, req.data.address)) ||
    (req.kind === 'connect' ? mine.find((w) => w.id === acct.wallet) || mine[0] : null) ||
    null;
  const me = own ? own.address : '';
  const chains = await FW.chains().catch(() => ({ chains: [] }));
  const chain = chains.chains.find((c) => c.id === (req.data.chainId || 0)) || null;
  const host = (() => {
    try {
      return new URL(req.origin).host;
    } catch {
      return req.origin;
    }
  })();
  const secure = req.origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.origin);
  $('#site').textContent = req.origin;
  $('#site-dot').className = `dot ${secure ? 'ok' : 'bad'}`;
  if (!chain) $('#net').hidden = true; // no empty pill when the request is not tied to a network (connection)
  if (chain) {
    const n = $('#net');
    const ic = FW.netIcon(chain);
    if (ic) {
      const i = el('img');
      i.src = ic;
      i.width = i.height = 14;
      i.alt = '';
      n.append(i);
    }
    n.append(document.createTextNode(chain.name));
  }

  const checks = [];
  let danger = false;
  let blocked = false;
  const add = (level, title, detail) => {
    checks.push({ level, title, detail });
    if (level === 'danger') danger = true;
    if (level === 'block') blocked = true;
  };
  const fact = (k, v, mono) => {
    const d = el('div');
    d.append(el('dt', '', k), el('dd', mono ? 'mono' : '', v));
    $('#facts').append(d);
  };
  // the same as the website (web/public/js/fortrequest.js): where a contract that can be changed writes the address of its real code, and who receives a permission
  const SLOTS = [
    '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
    '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
    '0xc5f16f0fcc639fa48a6947836d9850f504798523bf8c9a3a87d5876cf622bcf7',
    '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3',
  ];
  const canChange = async (id, a) => {
    const r = await Promise.all([
      ...SLOTS.map((s) =>
        FW.rpc(id, 'eth_getStorageAt', [a, s, 'latest'])
          .then((x) => BigInt(x) > 0n)
          .catch(() => false)
      ),
      FW.rpc(id, 'eth_call', [{ to: a, data: `0xcdffacc61f931c1c${'0'.repeat(56)}` }, 'latest'])
        .then((x) => String(x).length === 66 && BigInt(x) > 0n && BigInt(x) < 2n ** 160n)
        .catch(() => false),
    ]);
    return r.some(Boolean);
  };
  const receives = async (id, who) => {
    if (id && ethers.isAddress(who)) {
      let c = null;
      try {
        c = await FW.rpc(id, 'eth_getCode', [who, 'latest']);
      } catch {
        /* unknown */
      }
      if (c === '0x' || /^0xef0100[0-9a-f]{40}$/i.test(c || ''))
        add(
          'danger',
          'This permission goes to a personal address',
          'An app asks for permissions for its contract, not for a person. Whoever has this address could take your tokens at any time: many thefts happen this way.'
        );
      else if (c && (await canChange(id, who)))
        add(
          'warn',
          'The code of the contract that spends can be replaced',
          'Whoever controls it can change what it does later, while your permission stays. Allow only what you need now, and remove the permission afterwards.'
        );
    }
    add('info', 'You can take this permission back', 'It stays until you remove it. All your permissions are in one page.');
    checks[checks.length - 1].link = [`${FW.BASE}/app/permissions`, 'Token permissions'];
  };
  const known = Object.keys((await FW.local.get('sites')) || {}).includes(req.origin);
  if (!secure) add('danger', 'This site is not secure (no https)', 'Someone on your network could change what it asks you to sign.');
  if (!acct) add('block', 'Not signed in', 'Open the Fort Wallet extension and sign in first.');
  if (acct && req.data.address && !own)
    add('block', 'Another account', 'This request was made for another Fort Wallet account. Reload the website.');
  if (mine.length > 1 && own && req.kind !== 'connect' && req.kind !== 'addchain') fact('Wallet', FW.nameOf(own));

  // characters that change the order of the text on the screen or cannot be seen: what is read would not be what is signed
  const HIDDEN =
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/;
  const seen = (t) => t.replace(new RegExp(HIDDEN, 'g'), (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  let action = null; // what "Approve" does
  const ICON = { ok: '✓', info: 'i', warn: '!', danger: '!!', block: '×' };
  const p = req.data.params;

  if (req.kind === 'connect') {
    $('#kind').textContent = 'Connection request';
    $('#title').textContent = `Connect ${host}?`;
    fact('Account', me || '—', true);
    if (mine.length > 1) {
      // which one, as in other wallets: the one in use, unless another one is chosen here
      $('#pick').replaceChildren(
        ...mine.map((w) => {
          const o = el('option', '', `${FW.nameOf(w)} · ${w.address.slice(0, 6)}…${w.address.slice(-4)}`);
          o.value = w.id;
          o.selected = w === own;
          return o;
        })
      );
      $('#pick-box').hidden = false;
      $('#pick').addEventListener('change', () => {
        own = mine.find((w) => w.id === $('#pick').value);
        $('#facts dd').textContent = own.address;
      });
    }
    add(
      'info',
      'What this allows',
      'The site sees your EVM address and can ASK for signatures and transactions. Each one opens this window: nothing happens without your approval.'
    );
    add(
      'warn',
      'Check the address bar',
      `Only connect if you meant to use ${host}. Fake copies of popular sites are the most common way wallets get emptied.`
    );
    action = async () => ({ result: { address: own.address } });
  } else if (req.kind === 'addchain') {
    const w = req.data.wanted || {};
    $('#kind').textContent = 'New network';
    let net = null;
    try {
      net = await FW.api('GET', '/api/networks');
    } catch {
      add('block', 'Could not read the network list', 'Check your connection, or sign in again, then try again on the site.');
    }
    const listed = net && net.available.find((n) => n.id === w.id);
    $('#title').textContent = `Add ${listed ? listed.name : w.name || 'a network'} to your wallet?`;
    fact('Chain id', String(w.id));
    fact('Coin', listed ? listed.symbol : w.symbol || '—');
    if (listed)
      add('ok', 'Checked by Fort Wallet', 'This network is in our list. We use our own address for it, not the one the site gave.');
    else if (net) {
      fact('Network address', w.rpc || '—', true);
      if (w.decimals !== undefined && Number(w.decimals) !== 18)
        add('block', 'Unusual coin', 'The coin of this network does not use 18 decimals, so its amounts would be shown wrong.');
      add(
        'danger',
        'A network we have not checked',
        `Its address comes from ${host}. Whoever runs it can show you false balances and see your address. It cannot take your keys. Only continue if you trust this site.`
      );
    }
    add(
      'info',
      'What this changes',
      'The network appears in your wallet, on the website and in this extension. You can remove it at any time.'
    );
    action = async () => {
      await FW.api(
        'POST',
        '/api/networks',
        listed
          ? { chainId: w.id }
          : {
              chainId: w.id,
              rpc: w.rpc,
              name: w.name || `Chain ${w.id}`,
              symbol: w.symbol,
              explorer: /^https:/.test(w.explorer) ? w.explorer : '',
            }
      );
      return { result: true };
    };
  } else if (req.kind === 'eth_sendTransaction') {
    const tx = (Array.isArray(p) ? p[0] : p) || {};
    const cid = chain ? chain.id : req.data.chainId;
    const sym = chain ? chain.symbol : 'ETH';
    $('#kind').textContent = 'Transaction';
    $('#title').textContent = `${host} asks you to send a transaction`;
    if (tx.from && own && !same(tx.from, me))
      add('block', 'Wrong sender', 'The site asks to send from an address that is not yours in Fort Wallet.');
    const to = tx.to ? String(tx.to) : null;
    const data = tx.data || tx.input || '0x';
    const value = BigInt(tx.value || 0);
    if (!to) add('danger', 'Creates a smart contract', 'This deploys new code. Only approve if you are a developer and expected this.');
    fact('To', to || '(new contract)', true);
    if (value > 0n) fact('Sends', `${FW.fmtUnits(value, 18, 8)} ${sym}`);
    const sel = data.length >= 10 ? data.slice(0, 10).toLowerCase() : null;
    const word = (i) => '0x' + data.slice(10 + 64 * i, 10 + 64 * (i + 1));
    let tokenSym = 'tokens';
    let tokenDec = 18;
    if (sel && to) {
      try {
        const r = await FW.rpc(cid, 'eth_call', [{ to, data: '0x95d89b41' }, 'latest']);
        tokenSym =
          ethers.AbiCoder.defaultAbiCoder()
            .decode(['string'], r)[0]
            .replace(/[^\x20-\x7e]/g, '')
            .slice(0, 16) || tokenSym;
      } catch {
        /* not a token */
      }
      try {
        tokenDec = Number(BigInt(await FW.rpc(cid, 'eth_call', [{ to, data: '0x313ce567' }, 'latest'])));
      } catch {
        /* default */
      }
    }
    if (sel === '0x095ea7b3' || sel === '0x39509351') {
      const spender = ethers.getAddress('0x' + word(0).slice(-40));
      const amt = BigInt(word(1));
      fact('Lets this address spend', spender, true);
      let all = amt >= 2n ** 128n;
      if (!all && amt > 0n) {
        try {
          const sup = BigInt(await FW.rpc(cid, 'eth_call', [{ to, data: '0x18160ddd' }, 'latest']));
          all = sup > 0n && amt >= sup;
        } catch {
          /* unknown */
        }
      } // more than every token that exists
      if (all)
        add(
          'danger',
          `Unlimited permission on your ${tokenSym}`,
          `${spender} could take ALL your ${tokenSym}, now or later, without asking again. Approve a limited amount when the site allows it.`
        );
      else if (amt === 0n) add('ok', 'Removes a token permission');
      else
        add(
          'warn',
          `Permission to spend ${FW.fmtUnits(amt, tokenDec)} ${tokenSym}`,
          `${spender} may move up to this amount of your ${tokenSym}.`
        );
      if (amt > 0n) await receives(cid, spender);
    } else if (sel === '0xa22cb465') {
      const op = ethers.getAddress('0x' + word(0).slice(-40));
      const on = BigInt(word(1)) === 1n;
      if (on)
        add(
          'danger',
          'Access to ALL your NFTs of this collection',
          `${op} could take every NFT of this collection. This is how most NFT thefts happen.`
        );
      else add('ok', 'Removes an NFT permission');
      if (on) await receives(cid, op);
    } else if (sel === '0x87517c45') {
      // Permit2: approve(token, spender, amount, expiration)
      const who = ethers.getAddress('0x' + word(1).slice(-40));
      fact('Lets this address spend', who, true);
      if (BigInt(word(2)) === 0n) add('ok', 'Removes a token permission');
      else
        add(
          'danger',
          'Permit: a permission to spend your tokens',
          `${who} could move your tokens with this signature, without another approval. Only sign on a site you trust, for an action you started.`
        );
      if (BigInt(word(2)) > 0n) await receives(cid, who);
    } else if (
      ['0x23b872dd', '0x42842e0e', '0xb88d4fde', '0xf242432a', '0x2eb2c2d6'].includes(sel) &&
      own &&
      word(0).slice(-40).toLowerCase() === me.slice(2).toLowerCase()
    ) {
      fact('Recipient', ethers.getAddress('0x' + word(1).slice(-40)), true);
      add('warn', 'Sends your tokens to someone', 'Check the recipient and the amount above.');
    } else if (sel === '0xa9059cbb') {
      const dest = ethers.getAddress('0x' + word(0).slice(-40));
      fact('Token transfer', `${FW.fmtUnits(BigInt(word(1)), tokenDec)} ${tokenSym} to ${dest}`);
    }
    let code = '0x';
    if (to) {
      try {
        code = await FW.rpc(cid, 'eth_getCode', [to, 'latest']);
        if (/^0xef0100[0-9a-f]{40}$/i.test(code) && data === '0x') code = '0x'; /* a wallet that borrows code, not a contract */
      } catch {
        /* unknown */
      }
    }
    if (to && code !== '0x')
      add(
        'info',
        'Smart contract interaction',
        'The site asks you to call a contract. Fort Check shows what it can see; when in doubt, reject.'
      );
    if (to && code !== '0x' && !['0x095ea7b3', '0x39509351', '0xa22cb465', '0xa9059cbb'].includes(sel) && (await canChange(cid, to)))
      add(
        'info',
        'The code of this contract can be replaced',
        'Whoever controls it can change what it does later. Many well-known apps work this way: you trust them, not only their code.'
      );
    if (to && code === '0x' && data !== '0x')
      add('warn', 'Data sent to a normal address', 'A normal address cannot run code: the extra data is unusual.');
    let gas = tx.gas ? BigInt(tx.gas) : null;
    try {
      const est = BigInt(
        await FW.rpc(cid, 'eth_estimateGas', [{ from: me || undefined, to: to || undefined, data, value: '0x' + value.toString(16) }])
      );
      gas = gas && gas > est ? gas : (est * 12n) / 10n;
      add('ok', 'Simulation passed', 'The network ran this transaction and it succeeds right now.');
    } catch (e) {
      add(
        'danger',
        'This transaction is expected to FAIL',
        `The network says: ${String(e.message || e).slice(0, 160)}. You would still pay the fee.`
      );
      if (!gas) gas = 300000n;
    }
    try {
      const bal = BigInt(await FW.rpc(cid, 'eth_getBalance', [me, 'latest']));
      if (value > 0n && value * 2n >= bal)
        add('warn', 'Large share of your balance', `This sends ${FW.fmtUnits(value, 18, 8)} of your ${FW.fmtUnits(bal, 18, 8)} ${sym}.`);
    } catch {
      /* balance unknown */
    }
    if (!known) add('info', 'First request from this site', 'Take a moment to check everything above.');
    let raw = null; // kept until the network answers: "Try again" sends the same signed transaction, which can only happen once
    const send = async () => {
      for (let n = 0; n < 4; n += 1) {
        if (n)
          await new Promise((r) => {
            setTimeout(r, 1500 * n);
          });
        try {
          return { result: await FW.rpc(cid, 'eth_sendRawTransaction', [raw]) };
        } catch (e) {
          if (e.code !== undefined && e.code !== -32010) {
            raw = null;
            throw e;
          }
        }
      }
      throw new Error('The network did not answer. Try again: the same transaction is sent, it cannot be paid twice.');
    };
    action = async (wallet) => {
      if (raw) return send();
      const [nonce, block, tip] = await Promise.all([
        FW.rpc(cid, 'eth_getTransactionCount', [wallet.address, 'pending']),
        FW.rpc(cid, 'eth_getBlockByNumber', ['latest', false]),
        FW.rpc(cid, 'eth_maxPriorityFeePerGas').catch(() => null),
      ]);
      const base = { chainId: cid, nonce: Number(BigInt(nonce)), to: to || null, value, data, gasLimit: gas };
      let fee; // the network's price, never the site's: a site could ask for a huge fee
      if (block && block.baseFeePerGas) {
        const t = tip ? BigInt(tip) : 1_000_000_000n;
        fee = { type: 2, maxPriorityFeePerGas: t, maxFeePerGas: BigInt(block.baseFeePerGas) * 2n + t };
      } else fee = { type: 0, gasPrice: BigInt(await FW.rpc(cid, 'eth_gasPrice')) };
      raw = await wallet.signTransaction({ ...base, ...fee });
      return send();
    };
    $('#raw').textContent = JSON.stringify(tx, null, 2);
    $('#raw-box').hidden = false;
  } else if (req.kind === 'personal_sign') {
    const a = Array.isArray(p) ? p : [];
    // personal_sign is [message, address]; a few sites send [address, message]
    const msg = ethers.isAddress(a[0]) && a[1] !== undefined && a[1] !== null && !ethers.isAddress(a[1]) ? a[1] : a[0];
    $('#kind').textContent = 'Signature';
    $('#title').textContent = `${host} asks you to sign a message`;
    let text = null;
    let bytes = null;
    try {
      bytes = ethers.isHexString(msg) ? ethers.getBytes(msg) : ethers.toUtf8Bytes(String(msg));
      text = ethers.toUtf8String(bytes);
    } catch {
      text = null;
    }
    const readable = text !== null && !HIDDEN.test(text);
    const box = el('pre', 'msg', readable ? text : ethers.hexlify(bytes || new Uint8Array()));
    $('#facts').append(box);
    if (!readable)
      add(
        'danger',
        'Unreadable message',
        bytes && bytes.length === 32
          ? 'This is 32 raw bytes: it may be the fingerprint of a transaction. Never sign this unless you know exactly what it is.'
          : 'Fort Check cannot read this message. Only sign if you trust the site completely.'
      );
    else
      add(
        'ok',
        'Readable message',
        'Signing a message does not move funds by itself. Read it: it should match what you are doing on the site.'
      );
    if (readable && /^\s*fort wallet account recovery/i.test(text))
      add(
        'block',
        'This would hand over your Fort Wallet account',
        'Only our own Recover page uses this text, and it never asks another site for it. Someone is trying to take your account. Reject.'
      );
    else if (readable && /(transfer|approve|withdraw|private key|seed|recovery)/i.test(text))
      add('warn', 'Sensitive words in this message', 'Make sure it matches what you are doing on the site.');
    action = async (wallet) => ({ result: await wallet.signMessage(bytes) });
  } else if (req.kind === 'eth_signTypedData_v4' || req.kind === 'eth_signTypedData_v3') {
    const a = Array.isArray(p) ? p : [];
    // the data is the parameter that is not the address (sites send [address, data]; some send them the other way round
    // or leave the address empty)
    const raw = a.find((x) => (x && typeof x === 'object') || (typeof x === 'string' && x.trim().startsWith('{')));
    let td = null;
    try {
      td = typeof raw === 'string' ? JSON.parse(raw) : raw || null;
    } catch {
      td = null;
    }
    const signer = a.find((x) => typeof x === 'string' && ethers.isAddress(x));
    if (td && signer && own && !same(signer, me))
      add('block', 'Another address', `The site asks ${signer} to sign, not your Fort Wallet address.`);
    $('#kind').textContent = 'Signature (structured data)';
    $('#title').textContent = `${host} asks you to sign data`;
    if (!td || !td.types || !td.domain || !td.primaryType || !td.message) add('block', 'Invalid request', 'The data to sign is malformed.');
    else {
      fact('Type', td.primaryType);
      if (td.domain.name) fact('App', String(td.domain.name));
      if (td.domain.verifyingContract) fact('Contract', String(td.domain.verifyingContract), true);
      if (td.domain.chainId !== undefined && chain && Number(td.domain.chainId) !== chain.id)
        add('block', 'Wrong network', `The data is for network ${td.domain.chainId}, but this site is on ${chain.name}.`);
      const types = { ...td.types };
      delete types.EIP712Domain;
      let shown = td.message;
      // what is shown must be what is signed: the type announced is the type signed, and only the fields really signed are listed
      try {
        if (ethers.TypedDataEncoder.from(types).primaryType !== td.primaryType) throw new Error('type');
        shown = ethers.TypedDataEncoder.getPayload(td.domain, types, td.message).message;
      } catch {
        add('block', 'Invalid request', 'The data to sign is malformed.');
      }
      if (td.domain.chainId === undefined) add('warn', 'Not tied to one network', 'This signature could be used on another network too.');
      if (/(Transfer|Receive)WithAuthorization/.test(td.primaryType)) {
        if (td.message.to) fact('Recipient', String(td.message.to), true);
        add(
          'danger',
          'This signature sends your tokens',
          `${td.message.to || 'Someone'} receives them as soon as the signature is used, without another approval. Only sign on a site you trust, for a payment you started.`
        );
      } else if (/Permit/.test(JSON.stringify(Object.keys(td.types)))) {
        const spender = td.message.spender || (td.message.details && td.message.spender) || '';
        add(
          'danger',
          'Permit: a permission to spend your tokens',
          `${spender ? `${spender} ` : 'Someone '}could move your tokens with this signature, without another approval. Only sign on a site you trust, for an action you started.`
        );
        if (spender) await receives(chain && chain.id, spender);
      } else if (/Order/.test(td.primaryType))
        add(
          'danger',
          'A sale or trade order',
          'This signature can sell or swap your assets at the terms shown. Check the price before signing.'
        );
      else add('info', 'Structured signature', 'Read the details below: they should match what you are doing on the site.');
      const pre = el('pre', 'msg', seen(JSON.stringify(shown, null, 2)));
      $('#facts').append(pre);
      action = async (wallet) => {
        return { result: await wallet.signTypedData(td.domain, types, td.message) };
      };
    }
  } else add('block', 'Unsupported request');

  $('#checks').replaceChildren(
    ...checks.map((k) => {
      const li = el('li', `ck ck-${k.level}`);
      const i = el('span', 'ck-icon', ICON[k.level]);
      const b = el('div');
      b.append(el('strong', '', k.title));
      if (k.detail) b.append(el('p', '', k.detail));
      if (k.link) {
        const a = el('a', '', k.link[1]);
        a.href = k.link[0];
        a.target = '_blank';
        a.rel = 'noopener';
        b.append(a);
      }
      li.append(i, b);
      return li;
    })
  );
  const needsKey = req.kind !== 'connect' && req.kind !== 'addchain';
  const open = needsKey ? await FW.keyOf(me) : null;
  $('#pw-form').hidden = !needsKey || !!open;
  $('#risk-box').hidden = !danger || blocked;
  $('#approve').disabled = blocked;
  $('#approve').textContent = blocked
    ? 'Blocked by Fort Check'
    : req.kind === 'connect'
      ? 'Connect'
      : req.kind === 'addchain'
        ? 'Add this network'
        : req.kind === 'eth_sendTransaction'
          ? 'Sign and send'
          : 'Sign';
  if (danger && !blocked) $('#approve').classList.add('btn-danger');
  // a site can make this window appear under a click already on its way: the button wakes up a moment after the window is seen
  let nap;
  const pause = () => {
    if (blocked || $('#approve').textContent === 'Working…') return;
    $('#approve').disabled = true;
    clearTimeout(nap);
    nap = setTimeout(() => {
      if ($('#approve').textContent !== 'Working…') $('#approve').disabled = false;
    }, 1000);
  };
  pause();
  window.addEventListener('focus', pause);
  $('#loading').hidden = true;
  $('#view').hidden = false;
  $('#actions').hidden = false;
  if (!$('#pw-form').hidden) $('#pw').focus();

  $('#reject').addEventListener('click', reject);
  $('#pw-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#approve').click();
  });
  $('#approve').addEventListener('click', async () => {
    $('#error').textContent = '';
    if (blocked || !action) return;
    if (danger && !$('#risk').checked) {
      $('#error').textContent = 'Tick the box to confirm you understand the risk, or reject.';
      return;
    }
    $('#approve').disabled = true;
    $('#reject').disabled = true;
    $('#approve').textContent = 'Working…';
    try {
      let wallet = null;
      if (needsKey) {
        let key = await FW.keyOf(me);
        if (!key) {
          const pw = $('#pw').value;
          if (!pw) {
            $('#pw-form').hidden = false;
            throw new Error('Enter your password.');
          }
          key = (await FW.unlock(pw))[FW.low(me)];
          if (!key) throw new Error('This wallet could not be opened. Nothing was signed.');
          $('#pw').value = '';
        }
        wallet = new ethers.Wallet(key);
        if (!same(wallet.address, me)) throw new Error('This password opened another wallet. Nothing was signed.');
      }
      answer(await action(wallet));
    } catch (e) {
      $('#error').textContent = e.shortMessage || e.message || 'Error';
      $('#approve').disabled = false;
      $('#reject').disabled = false;
      $('#approve').textContent = 'Try again';
    }
  });
})();
