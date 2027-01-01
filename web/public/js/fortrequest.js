'use strict';
// Fort Check for what a website asks (WalletConnect): says in plain words what a request does, and how to answer it once the user
// agrees. The same rules as the browser extension (extension/src/approve.js). Nothing here signs by itself.
window.FWRequest = (function () {
  const { ethers } = window;
  const { fmtUnits } = window.FW;
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  // characters that change the order of the text on the screen or cannot be seen: what is read would not be what is signed
  const HIDDEN =
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/;
  const seen = (t) => t.replace(new RegExp(HIDDEN, 'g'), (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const rpcOf =
    (id) =>
    async (method, params = []) => {
      const r = await window.FW.net(`/api/rpc/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || 'Network error');
      return j.result;
    };
  const SLOTS = [
    '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
    '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
    '0xc5f16f0fcc639fa48a6947836d9850f504798523bf8c9a3a87d5876cf622bcf7',
    '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3',
  ];
  /** can whoever controls this contract replace its code? The places where such a contract writes the address of its real code (EIP-1967, its beacon, EIP-1822, ZeppelinOS), and the contracts in pieces that can still be cut (EIP-2535: who answers for diamondCut) */
  async function canChange(rpc, a) {
    const r = await Promise.all([
      ...SLOTS.map((s) =>
        rpc('eth_getStorageAt', [a, s, 'latest'])
          .then((x) => BigInt(x) > 0n)
          .catch(() => false)
      ),
      rpc('eth_call', [{ to: a, data: `0xcdffacc61f931c1c${'0'.repeat(56)}` }, 'latest'])
        .then((x) => String(x).length === 66 && BigInt(x) > 0n && BigInt(x) < 2n ** 160n)
        .catch(() => false),
    ]);
    return r.some(Boolean);
  }
  /** -> { kind, title, facts: [[name, value, mono?]], text, checks, risk, blocked, button, run(wallet) -> result } */
  async function inspect({ method, params, chain, me, host, rpc = chain && rpcOf(chain.id) }) {
    const out = { kind: '', title: '', facts: [], text: null, checks: [], risk: false, blocked: false, button: 'Sign', run: null };
    const p = Array.isArray(params) ? params : [params];
    const add = (level, title, detail) => {
      out.checks.push({ level, title, detail });
      if (level === 'danger') out.risk = true;
      if (level === 'block') out.blocked = true;
    };
    const fact = (k, v, mono) => out.facts.push([k, String(v), !!mono]);
    /** who receives a permission: a person's address, a contract whose code can be replaced, and how to take the permission back */
    const spender = async (who) => {
      if (rpc && ethers.isAddress(who)) {
        let c = null;
        try {
          c = await rpc('eth_getCode', [who, 'latest']);
        } catch {
          /* unknown */
        }
        if (c === '0x' || /^0xef0100[0-9a-f]{40}$/i.test(c || ''))
          add(
            'danger',
            'This permission goes to a personal address',
            'An app asks for permissions for its contract, not for a person. Whoever has this address could take your tokens at any time: many thefts happen this way.'
          );
        else if (c && (await canChange(rpc, who)))
          add(
            'warn',
            'The code of the contract that spends can be replaced',
            'Whoever controls it can change what it does later, while your permission stays. Allow only what you need now, and remove the permission afterwards.'
          );
      }
      add('info', 'You can take this permission back', 'It stays until you remove it. All your permissions are in one page.');
      out.checks[out.checks.length - 1].link = ['/app/permissions', 'Token permissions'];
    };
    if (method === 'eth_sendTransaction') {
      const tx = p[0] || {};
      const sym = chain.symbol;
      out.kind = 'Transaction';
      out.title = `${host} asks you to send a transaction`;
      out.button = 'Sign and send';
      const hexOk = (x) => x === undefined || x === null || /^0x[0-9a-fA-F]*$/.test(x) || /^\d+$/.test(x);
      if (!['value', 'data', 'input', 'gas'].every((k) => hexOk(tx[k]))) {
        add('block', 'Invalid request', 'The data to sign is malformed.');
        return out;
      }
      if (tx.from && !same(tx.from, me))
        add('block', 'Wrong sender', 'The site asks to send from an address that is not yours in Fort Wallet.');
      const to = tx.to ? String(tx.to) : null;
      if (to && !ethers.isAddress(to)) {
        add('block', 'Invalid request', 'The data to sign is malformed.');
        return out;
      }
      const data = tx.data || tx.input || '0x';
      const value = BigInt(tx.value || 0);
      fact('Network', chain.name);
      fact('To', to || '(new contract)', true);
      if (value > 0n) fact('Sends', `${fmtUnits(value, 18, 8)} ${sym}`);
      if (!to) add('danger', 'Creates a smart contract', 'This deploys new code. Only approve if you are a developer and expected this.');
      const sel = data.length >= 10 ? data.slice(0, 10).toLowerCase() : null;
      const word = (i) => `0x${data.slice(10 + 64 * i, 10 + 64 * (i + 1)).padEnd(64, '0')}`;
      const addrAt = (i) => ethers.getAddress(`0x${word(i).slice(-40)}`);
      let name = 'tokens';
      let dec = 18;
      if (sel && to) {
        try {
          name =
            ethers.AbiCoder.defaultAbiCoder()
              .decode(['string'], await rpc('eth_call', [{ to, data: '0x95d89b41' }, 'latest']))[0]
              .replace(/[^\x20-\x7e]/g, '')
              .slice(0, 16) || name;
        } catch {
          /* not a token */
        }
        try {
          dec = Number(BigInt(await rpc('eth_call', [{ to, data: '0x313ce567' }, 'latest'])));
          if (!(dec <= 36)) dec = 18;
        } catch {
          /* default */
        }
      }
      if (sel === '0x095ea7b3' || sel === '0x39509351') {
        const who = addrAt(0);
        const n = BigInt(word(1));
        fact('Lets this address spend', who, true);
        let all = n >= 2n ** 128n;
        if (!all && n > 0n) {
          try {
            const sup = BigInt(await rpc('eth_call', [{ to, data: '0x18160ddd' }, 'latest']));
            all = sup > 0n && n >= sup;
          } catch {
            /* unknown */
          }
        } // more than every token that exists
        if (all)
          add(
            'danger',
            `Unlimited permission on your ${name}`,
            `${who} could take ALL your ${name}, now or later, without asking again. Approve a limited amount when the site allows it.`
          );
        else if (n === 0n) add('ok', 'Removes a token permission');
        else add('warn', `Permission to spend ${fmtUnits(n, dec)} ${name}`, `${who} may move up to this amount of your ${name}.`);
        if (n > 0n) await spender(who);
      } else if (sel === '0xa22cb465') {
        const who = addrAt(0);
        if (BigInt(word(1)) === 1n)
          add(
            'danger',
            'Access to ALL your NFTs of this collection',
            `${who} could take every NFT of this collection. This is how most NFT thefts happen.`
          );
        else add('ok', 'Removes an NFT permission');
        if (BigInt(word(1)) === 1n) await spender(who);
      } else if (sel === '0x87517c45') {
        const who = addrAt(1);
        fact('Lets this address spend', who, true);
        if (BigInt(word(2)) === 0n) add('ok', 'Removes a token permission');
        else
          add(
            'danger',
            'Permit: a permission to spend your tokens',
            `${who} could move your tokens with this signature, without another approval. Only sign on a site you trust, for an action you started.`
          );
        if (BigInt(word(2)) > 0n) await spender(who);
      } else if (['0x23b872dd', '0x42842e0e', '0xb88d4fde', '0xf242432a', '0x2eb2c2d6'].includes(sel) && same(addrAt(0), me)) {
        fact('Recipient', addrAt(1), true);
        add('warn', 'Sends your tokens to someone', 'Check the recipient and the amount above.');
      } else if (sel === '0xa9059cbb') {
        fact('Token transfer', `${fmtUnits(BigInt(word(1)), dec)} ${name}`);
        fact('Recipient', addrAt(0), true);
        add('warn', 'Sends your tokens to someone', 'Check the recipient and the amount above.');
      }
      let code = '0x';
      if (to) {
        try {
          code = await rpc('eth_getCode', [to, 'latest']);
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
      if (to && code !== '0x' && !['0x095ea7b3', '0x39509351', '0xa22cb465', '0xa9059cbb'].includes(sel) && (await canChange(rpc, to)))
        add(
          'info',
          'The code of this contract can be replaced',
          'Whoever controls it can change what it does later. Many well-known apps work this way: you trust them, not only their code.'
        );
      if (to && code === '0x' && data !== '0x')
        add('warn', 'Data sent to a normal address', 'A normal address cannot run code: the extra data is unusual.');
      let gas = tx.gas ? BigInt(tx.gas) : null;
      try {
        const est = BigInt(await rpc('eth_estimateGas', [{ from: me, to: to || undefined, data, value: `0x${value.toString(16)}` }]));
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
        const bal = BigInt(await rpc('eth_getBalance', [me, 'latest']));
        if (value > 0n && value * 2n >= bal)
          add('warn', 'Large share of your balance', `This sends ${fmtUnits(value, 18, 8)} of your ${fmtUnits(bal, 18, 8)} ${sym}.`);
      } catch {
        /* unknown */
      }
      out.raw = JSON.stringify(tx, null, 2);
      out.run = async (w) =>
        (await w.connect(window.FW.provider(chain.id)).sendTransaction({ to: to || null, data, value, gasLimit: gas, chainId: chain.id }))
          .hash; // fees: ours, not the site's
    } else if (method === 'personal_sign') {
      const msg = ethers.isAddress(p[0]) && p[1] !== undefined && p[1] !== null && !ethers.isAddress(p[1]) ? p[1] : p[0];
      const signer = p.find((x) => typeof x === 'string' && ethers.isAddress(x));
      if (signer && !same(signer, me)) add('block', 'Another address', `The site asks ${signer} to sign, not your Fort Wallet address.`);
      out.kind = 'Signature';
      out.title = `${host} asks you to sign a message`;
      let bytes = null;
      let text = null;
      try {
        bytes = ethers.isHexString(msg) ? ethers.getBytes(msg) : ethers.toUtf8Bytes(String(msg));
        text = ethers.toUtf8String(bytes);
      } catch {
        text = null;
      }
      if (!bytes) {
        add('block', 'Invalid request', 'The data to sign is malformed.');
        return out;
      }
      const readable = text !== null && !HIDDEN.test(text);
      out.text = readable ? text : ethers.hexlify(bytes);
      if (!readable)
        add(
          'danger',
          'Unreadable message',
          bytes.length === 32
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
      out.run = (w) => w.signMessage(bytes);
    } else if (/^eth_signTypedData(_v[34])?$/.test(method)) {
      const raw = p.find((x) => (x && typeof x === 'object') || (typeof x === 'string' && x.trim().startsWith('{')));
      let td = null;
      try {
        td = typeof raw === 'string' ? JSON.parse(raw) : raw || null;
      } catch {
        td = null;
      }
      const signer = p.find((x) => typeof x === 'string' && ethers.isAddress(x));
      if (signer && !same(signer, me)) add('block', 'Another address', `The site asks ${signer} to sign, not your Fort Wallet address.`);
      out.kind = 'Signature (structured data)';
      out.title = `${host} asks you to sign data`;
      if (!td || !td.types || !td.domain || !td.primaryType || !td.message) {
        add('block', 'Invalid request', 'The data to sign is malformed.');
        return out;
      }
      fact('Type', td.primaryType);
      if (td.domain.name) fact('App', td.domain.name);
      if (td.domain.verifyingContract) fact('Contract', td.domain.verifyingContract, true);
      if (td.domain.chainId !== undefined && Number(td.domain.chainId) !== chain.id)
        add('block', 'Wrong network', `The data is for network ${td.domain.chainId}, but this site is on ${chain.name}.`);
      const types = { ...td.types };
      delete types.EIP712Domain;
      let main = null;
      try {
        main = ethers.TypedDataEncoder.from(types).primaryType;
      } catch {
        /* below */
      }
      if (main !== td.primaryType) add('block', 'Invalid request', 'The data to sign is malformed.'); // what is shown must be what is signed
      let shown = td.message;
      try {
        shown = ethers.TypedDataEncoder.getPayload(td.domain, types, td.message).message;
      } catch {
        add('block', 'Invalid request', 'The data to sign is malformed.');
      } // only the fields that are really signed
      if (td.domain.chainId === undefined) add('warn', 'Not tied to one network', 'This signature could be used on another network too.');
      if (/(Transfer|Receive)WithAuthorization/.test(td.primaryType)) {
        if (td.message.to) fact('Recipient', td.message.to, true);
        add(
          'danger',
          'This signature sends your tokens',
          `${td.message.to || 'Someone'} receives them as soon as the signature is used, without another approval. Only sign on a site you trust, for a payment you started.`
        );
      } else if (/Permit/.test(JSON.stringify(Object.keys(td.types))))
        add(
          'danger',
          'Permit: a permission to spend your tokens',
          `${td.message.spender ? `${td.message.spender} ` : 'Someone '}could move your tokens with this signature, without another approval. Only sign on a site you trust, for an action you started.`
        );
      else if (/Order/.test(td.primaryType))
        add(
          'danger',
          'A sale or trade order',
          'This signature can sell or swap your assets at the terms shown. Check the price before signing.'
        );
      else add('info', 'Structured signature', 'Read the details below: they should match what you are doing on the site.');
      if (/Permit/.test(JSON.stringify(Object.keys(td.types))) && td.message.spender) await spender(td.message.spender);
      out.text = seen(JSON.stringify(shown, null, 2));
      out.run = (w) => w.signTypedData(td.domain, types, td.message);
    } else add('block', 'Unsupported request', 'Fort Wallet does not answer this kind of request.');
    return out;
  }
  return { inspect };
})();
