'use strict';
// A Solana network in memory (LiteSVM: the real engine of the validators), for the tests of the payments by tweet: its clock can be moved, accounts can
// be written by hand, and it answers the few questions that the site and the wallet ask, on a local port (chain.listen).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { LiteSVM, Clock } = require('litesvm');
const kit = require('@solana/kit');
const X = require('../shared/solana-xpay');
const NO = { ...X.NO, ...require('../shared/solana-pocket').NO, ...require('../shared/solana-trader').NO };
const { base58, base64 } = require('@scure/base');
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const PROGRAMS = [X.TOKEN, TOKEN22];
const POCKET = path.join(__dirname, '..', 'lib', 'xpay', 'fortpocket.so');
const SO = process.env.XPAY_SO || path.join(__dirname, '..', 'lib', 'xpay', 'fortxpay.so');

class SolChain {
  constructor({ time } = {}) {
    this.svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false);
    this.hashes = new Set();
    this.log = [];
    this.stuck = null; // log: every transaction that landed, the newest last
    this.setTime(time || Math.floor(Date.now() / 1000));
  }
  // ---- time
  get time() {
    return Number(this.svm.getClock().unixTimestamp);
  }
  setTime(t, slots = 1) {
    const c = this.svm.getClock();
    this.svm.setClock(new Clock(c.slot + BigInt(slots), c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(t)));
  }
  jump(seconds) {
    this.setTime(this.time + seconds, Math.max(1, Math.round(seconds / 0.4)));
  } // a block every 0.4 second
  // ---- accounts
  key(seed = crypto.randomBytes(32)) {
    const secret = new Uint8Array(seed);
    return { secret, address: X.addressOf(secret) };
  }
  rent(size) {
    return this.svm.minimumBalanceForRentExemption(BigInt(size));
  }
  sol(address) {
    return BigInt(this.svm.getBalance(address) || 0n);
  }
  get(address) {
    const a = this.svm.getAccount(address);
    return a.exists && a.lamports > 0n ? a : null;
  }
  set(address, { lamports, data = new Uint8Array(), owner = X.SYSTEM, executable = false }) {
    this.svm.setAccount({
      address,
      lamports: kit.lamports(BigInt(lamports)),
      data,
      programAddress: owner,
      executable,
      space: BigInt(data.length),
    });
  }
  fund(address, lamports) {
    const a = this.get(address);
    this.set(address, {
      lamports: (a ? BigInt(a.lamports) : 0n) + BigInt(lamports),
      data: a ? a.data : new Uint8Array(),
      owner: a ? a.programAddress : X.SYSTEM,
    });
  }
  wallet(lamports = 10_000_000_000n) {
    const k = this.key();
    if (lamports) this.fund(k.address, lamports);
    return k;
  }
  /** a token of the classic program, whose maker is `authority` */
  mint(decimals = 6, address = this.key().address) {
    const d = new Uint8Array(82);
    const v = new DataView(d.buffer);
    v.setUint32(0, 1, true);
    d.set(X.raw(this.key().address), 4);
    v.setBigUint64(36, 10n ** 15n, true);
    d[44] = decimals;
    d[45] = 1;
    this.set(address, { lamports: this.rent(82), data: d, owner: X.TOKEN });
    return address;
  }
  /** gives tokens: opens the usual account if needed */
  give(owner, mint, amount) {
    const at = X.ataOf(owner, mint);
    const a = this.get(at);
    const d = a ? Uint8Array.from(a.data) : new Uint8Array(165);
    const v = new DataView(d.buffer);
    if (!a) {
      d.set(X.raw(mint), 0);
      d.set(X.raw(owner), 32);
      d[108] = 1;
    }
    v.setBigUint64(64, v.getBigUint64(64, true) + BigInt(amount), true);
    this.set(at, { lamports: this.rent(165), data: d, owner: X.TOKEN });
    return at;
  }
  /** a token account written by hand, of either program: with another deposit, frozen, that somebody else may close, wrapped SOL, or with a tax inside (Token-2022) */
  account({
    owner,
    mint,
    amount = 0n,
    program = X.TOKEN,
    lamports,
    frozen = false,
    closer = null,
    native = false,
    tax = null,
    at = this.key().address,
  }) {
    const size = tax === null ? 165 : 182;
    const d = new Uint8Array(size);
    const v = new DataView(d.buffer);
    d.set(X.raw(mint), 0);
    d.set(X.raw(owner), 32);
    v.setBigUint64(64, BigInt(amount), true);
    d[108] = frozen ? 2 : 1;
    const rent = this.rent(size);
    if (native) {
      v.setUint32(109, 1, true);
      v.setBigUint64(113, rent, true);
    }
    if (closer) {
      v.setUint32(129, 1, true);
      d.set(X.raw(closer), 133);
    }
    if (tax !== null) {
      d[165] = 2;
      v.setUint16(166, 2, true);
      v.setUint16(168, 8, true);
      v.setBigUint64(170, BigInt(tax), true);
      d.set([7, 0, 0, 0], 178);
    } // extension 2: transferFeeAmount. 7: immutableOwner
    this.set(at, { lamports: lamports === undefined ? rent + (native ? BigInt(amount) : 0n) : BigInt(lamports), data: d, owner: program });
    return at;
  }
  /** a token of Token-2022. fee: it takes a tax; still: it cannot be sent to anybody; named: its name is written inside */
  mint22(decimals = 6, { fee = false, still = false, address = this.key().address } = {}) {
    const ext = [];
    if (fee) {
      const b = new Uint8Array(108);
      b.set(X.raw(this.key().address), 0);
      b.set(X.raw(this.key().address), 32);
      ext.push([1, b]);
    }
    if (still) ext.push([9, new Uint8Array()]);
    const size = ext.length ? 166 + ext.reduce((n, [, b]) => n + 4 + b.length, 0) : 82;
    const d = new Uint8Array(size);
    const v = new DataView(d.buffer);
    v.setUint32(0, 1, true);
    d.set(X.raw(this.key().address), 4);
    v.setBigUint64(36, 10n ** 15n, true);
    d[44] = decimals;
    d[45] = 1;
    if (ext.length) {
      d[165] = 1;
      let i = 166;
      for (const [k, b] of ext) {
        v.setUint16(i, k, true);
        v.setUint16(i + 2, b.length, true);
        d.set(b, i + 4);
        i += 4 + b.length;
      }
    }
    this.set(address, { lamports: this.rent(size), data: d, owner: TOKEN22 });
    return address;
  }
  /** the name of an ordinary token, where Metaplex writes it */
  name(mint, name, symbol) {
    const e = new TextEncoder();
    const pad = (t, n) => {
      const b = new Uint8Array(4 + n);
      new DataView(b.buffer).setUint32(0, n, true);
      b.set(e.encode(t).slice(0, n), 4);
      return b;
    };
    const d = X.concat(
      new Uint8Array([4]),
      X.raw(this.key().address),
      X.raw(mint),
      pad(name, 32),
      pad(symbol, 10),
      pad('', 200),
      new Uint8Array(400)
    );
    this.set(X.derive([e.encode('metadata'), X.raw(META), X.raw(mint)], META), { lamports: this.rent(d.length), data: d, owner: META });
  }
  tokens(owner, mint) {
    const a = this.get(X.ataOf(owner, mint));
    return a ? X.reading.token(a.data).amount : 0n;
  }
  read(kind, address) {
    const a = this.get(address);
    return a ? X.reading[kind](Uint8Array.from(a.data)) : null;
  }
  // ---- programs
  /** our program, as it is right after its deployment: `owner` can still replace it */
  deploy(program, owner, code = fs.readFileSync(SO)) {
    this.svm.addProgram(program, new Uint8Array(code));
    this.authority(program, owner);
  }
  /** who can replace a program (null: nobody any more) */
  authority(program, owner) {
    const at = X.codeOf(program);
    const a = this.get(at);
    const p = this.get(program);
    if (!a || p.programAddress !== X.LOADER) throw new Error(`not deployed with the usual loader: ${p && p.programAddress}`);
    const d = Uint8Array.from(a.data);
    d[12] = owner ? 1 : 0;
    d.set(owner ? X.raw(owner) : new Uint8Array(32), 13);
    this.set(at, { lamports: a.lamports, data: d, owner: X.LOADER });
  }
  // ---- transactions
  /** a transaction names a recent block: a new one at each question here, all good until expire() */
  blockhash() {
    const h = X.b58(crypto.randomBytes(32));
    this.hashes.add(h);
    return h;
  }
  expire() {
    this.hashes.clear();
  }
  /** the first of `keys` pays */
  build(ixs, keys, payer = keys[0].address) {
    const m = X.compile({ payer, ixs: Array.isArray(ixs) ? ixs : [ixs], blockhash: this.blockhash() });
    return X.assemble(m, Object.fromEntries(keys.map((k) => [k.address, X.signWith(k.secret, m.bytes)])));
  }
  send(ixs, keys) {
    const t = this.build(ixs, keys);
    return this.land(t.base64);
  }
  land(b64) {
    const tx = kit.getTransactionDecoder().decode(base64.decode(b64));
    const t = X.open(b64);
    const signature = X.b58(t.sigs[t.signers[0]]);
    if (this.log.some((x) => x.signature === signature)) return { ok: false, why: 'AlreadyProcessed', signature, fee: false };
    if (!t.signers.every((k) => X.verify(k, t.bytes, t.sigs[k]))) return { ok: false, why: 'SignatureFailure', signature, fee: false };
    if (!this.hashes.has(t.blockhash)) return { ok: false, why: 'Blockhash not found', signature, fee: false }; // both checked here, so that a trial can be made without them, as on a real server
    const before = this.state(t.keys);
    let r;
    try {
      r = this.svm.sendTransaction(tx);
    } catch (e) {
      return { ok: false, why: e.message, signature };
    }
    const out = this.result(r);
    this.svm.warpToSlot(this.svm.getClock().slot + 1n);
    if (out.fee !== false)
      this.log.push({
        signature,
        slot: Number(this.svm.getClock().slot),
        time: this.time,
        err: out.ok ? null : out.err,
        base64: b64,
        keys: t.keys,
        units: out.units,
        logs: out.logs,
        before,
        after: this.state(t.keys),
      });
    return { ...out, signature };
  }
  /** what each account of a transaction holds, as the network writes it next to it */
  state(keys) {
    return keys.map((k) => {
      const a = this.get(k);
      const t = a && a.programAddress === X.TOKEN && a.data.length === 165 ? X.reading.token(Uint8Array.from(a.data)) : null;
      const m = t && this.get(t.mint);
      return {
        sol: a ? Number(a.lamports) : 0,
        token: t ? { mint: t.mint, owner: t.owner, amount: String(t.amount), decimals: m ? m.data[44] : 0 } : null,
      };
    });
  }
  try(b64) {
    return this.result(this.svm.simulateTransaction(kit.getTransactionDecoder().decode(base64.decode(b64))));
  }
  result(r) {
    if (typeof r.err !== 'function') {
      const m = r.meta ? r.meta() : r;
      return { ok: true, units: Number(m.computeUnitsConsumed()), logs: m.logs() };
    }
    const e = r.err();
    const m = r.meta();
    const inner = e && typeof e.err === 'function' ? e.err() : null;
    const code = inner && typeof inner.code === 'number' ? inner.code : null;
    const text = String(r.toString());
    return {
      ok: false,
      why: code !== null && NO[code] ? NO[code] : inner !== null ? `${inner}` : text,
      code,
      err:
        code !== null
          ? { InstructionError: [e.index, { Custom: code }] }
          : /err: InsufficientFundsForRent/.test(text)
            ? {
                InsufficientFundsForRent: { account_index: Number((/account_index: (\d+)/.exec(text) || [])[1] || 0) },
              } /* as on a real network */
            : { InstructionError: [e && e.index !== undefined ? e.index : 0, text.slice(0, 80)] },
      units: Number(m.computeUnitsConsumed()),
      logs: m.logs(),
      text,
      fee: m.computeUnitsConsumed() > 0n || m.logs().length > 0 ? undefined : false,
    };
  }
}
/** the questions that the site and the wallet ask, answered over HTTP. `chain.stuck = 'sendTransaction'` (or any method) makes the network silent for it */
SolChain.prototype.listen = function listen(port = 0) {
  const c = this;
  const ctx = () => ({ slot: Number(c.svm.getClock().slot), apiVersion: '4.5.2' });
  const b64 = (d) => [Buffer.from(d).toString('base64'), 'base64'];
  const shown = (a, o = {}) =>
    a
      ? {
          lamports: Number(a.lamports),
          owner: a.programAddress,
          executable: a.executable,
          rentEpoch: 18446744073709552000,
          space: a.data.length,
          data:
            o.encoding === 'jsonParsed' && PROGRAMS.includes(a.programAddress)
              ? parsed(a.data, a.programAddress) || b64(a.data)
              : b64(a.data),
        }
      : null;
  const parsed = (raw, program) => {
    const d = Uint8Array.from(raw);
    const v = new DataView(d.buffer);
    const name = program === TOKEN22 ? 'spl-token-2022' : 'spl-token';
    if (d.length === 82 || (d.length > 165 && d[165] === 1))
      return {
        program: name,
        space: d.length,
        parsed: {
          type: 'mint',
          info: {
            decimals: d[44],
            supply: String(v.getBigUint64(36, true)),
            isInitialized: true,
            mintAuthority: v.getUint32(0, true) ? X.b58(d.slice(4, 36)) : null,
            freezeAuthority: null,
          },
        },
      };
    if (d.length < 165) return null;
    const t = X.reading.token(d);
    const m = c.get(t.mint);
    const dec = m ? m.data[44] : 0;
    const taxed = d.length === 182 && d[166] === 2;
    return {
      program: name,
      space: d.length,
      parsed: {
        type: 'account',
        info: {
          mint: t.mint,
          owner: t.owner,
          state: t.frozen ? 'frozen' : 'initialized',
          isNative: v.getUint32(109, true) === 1,
          ...(v.getUint32(129, true) ? { closeAuthority: X.b58(d.slice(133, 165)) } : {}),
          ...(taxed
            ? { extensions: [{ extension: 'transferFeeAmount', state: { withheldAmount: Number(v.getBigUint64(170, true)) } }] }
            : {}),
          ...(t.spender ? { delegate: t.spender, delegatedAmount: { amount: String(t.allowed), decimals: dec } } : {}),
          tokenAmount: {
            amount: String(t.amount),
            decimals: dec,
            uiAmount: Number(t.amount) / 10 ** dec,
            uiAmountString: String(Number(t.amount) / 10 ** dec),
          },
        },
      },
    };
  };
  const landed = (s) => c.log.find((x) => x.signature === s);
  const refuse = (message, data) => {
    throw Object.assign(new Error(message), { rpc: { code: -32002, message, ...(data ? { data } : {}) } });
  };
  const M = {
    getVersion: () => ({ 'solana-core': '4.5.2' }),
    getHealth: () => 'ok',
    getSlot: () => ctx().slot,
    getBlockHeight: () => ctx().slot,
    getEpochInfo: () => ({ absoluteSlot: ctx().slot, blockHeight: ctx().slot, epoch: 1, slotIndex: 1, slotsInEpoch: 432000 }),
    getLatestBlockhash: () => ({ context: ctx(), value: { blockhash: c.blockhash(), lastValidBlockHeight: ctx().slot + 150 } }),
    getBalance: ([a]) => ({ context: ctx(), value: Number(c.sol(a)) }),
    getAccountInfo: ([a, o]) => ({ context: ctx(), value: shown(c.get(a), o) }),
    getMultipleAccounts: ([l, o]) => ({ context: ctx(), value: l.map((a) => shown(c.get(a), o)) }),
    getMinimumBalanceForRentExemption: ([n]) => Number(c.rent(n)),
    getRecentPrioritizationFees: () => [{ slot: ctx().slot, prioritizationFee: 0 }],
    getFeeForMessage: () => ({ context: ctx(), value: 5000 }),
    getProgramAccounts: ([p]) =>
      c.closed
        ? refuse('Indexed requests require a personal token.')
        : c.svm
            .getProgramAccounts(p)
            .filter((a) => a.lamports > 0n)
            .map((a) => ({ pubkey: a.address, account: shown(a) })),
    getTokenAccountsByOwner: ([owner, f, o]) => ({
      context: ctx(),
      value: (f.programId ? PROGRAMS.filter((p) => p === f.programId) : PROGRAMS)
        .flatMap((p) => [...c.svm.getProgramAccounts(p)])
        .filter((a) => a.data.length >= 165 && !(a.data.length > 165 && a.data[165] === 1) && a.lamports > 0n)
        .filter((a) => {
          const t = X.reading.token(Uint8Array.from(a.data));
          return t.owner === owner && (!f.mint || t.mint === f.mint);
        })
        .map((a) => ({ pubkey: a.address, account: shown(a, o) })),
    }),
    simulateTransaction: ([b, o = {}]) => {
      const t = X.open(b);
      let raw = b;
      if (o.replaceRecentBlockhash) {
        const m = Uint8Array.from(t.bytes);
        const at = 4 + t.keys.length * 32;
        m.set(X.raw(c.blockhash()), at);
        raw = X.assemble({ bytes: m, signers: t.signers }, t.sigs).base64;
      }
      const r = c.simulate(raw, o.accounts && o.accounts.addresses);
      return {
        context: ctx(),
        value: { err: r.ok ? null : r.err, logs: r.logs || [], unitsConsumed: r.units || 0, accounts: r.accounts || null },
      };
    },
    sendTransaction: ([b, o = {}]) => {
      const t = X.open(b);
      const sig = X.b58(t.sigs[t.signers[0]]);
      if (landed(sig)) return sig;
      if (!t.signers.every((k) => X.verify(k, t.bytes, t.sigs[k]))) refuse('Transaction signature verification failure');
      if (c.lost) return sig;
      if (!o.skipPreflight) {
        const d = c.simulate(b);
        if (!d.ok) refuse(`Transaction simulation failed: ${d.why}`, { err: d.err, logs: d.logs });
      }
      const r = c.land(b);
      if (!r.ok && r.fee === false) {
        if (o.skipPreflight) return sig;
        refuse(r.why);
      }
      return sig;
    },
    getSignatureStatuses: ([l]) => ({
      context: ctx(),
      value: l.map((s) => {
        const x = landed(s);
        return x
          ? {
              slot: x.slot,
              confirmations: null,
              err: x.err,
              status: x.err ? { Err: x.err } : { Ok: null },
              confirmationStatus: 'finalized',
            }
          : null;
      }),
    }),
    getSignaturesForAddress: ([a, o = {}]) => {
      let l = [...c.log].reverse().filter((x) => x.keys.includes(a));
      if (o.until) {
        const i = l.findIndex((x) => x.signature === o.until);
        if (i >= 0) l = l.slice(0, i);
      }
      return l
        .slice(0, o.limit || 1000)
        .map((x) => ({ signature: x.signature, slot: x.slot, err: x.err, memo: null, blockTime: x.time, confirmationStatus: 'finalized' }));
    },
    getTransaction: ([s, o = {}]) => {
      const x = landed(s);
      if (!x) return null;
      const t = X.open(x.base64);
      const at = (k) => t.keys.indexOf(k);
      return {
        slot: x.slot,
        blockTime: x.time,
        version: 'legacy',
        transaction: String(o.encoding).startsWith('json')
          ? {
              signatures: [x.signature],
              message: {
                accountKeys: t.keys,
                recentBlockhash: t.blockhash,
                instructions: t.ixs.map((i) => ({ programIdIndex: at(i.program), accounts: i.keys.map(at), data: X.b58(i.data) })),
              },
            }
          : [x.base64, 'base64'],
        meta: {
          err: x.err,
          logMessages: x.logs,
          fee: 5000 * t.signers.length,
          innerInstructions: [],
          preBalances: x.before.map((b) => b.sol),
          postBalances: x.after.map((b) => b.sol),
          ...Object.fromEntries(
            [
              ['preTokenBalances', x.before],
              ['postTokenBalances', x.after],
            ].map(([n, l]) => [
              n,
              l.flatMap((b, i) =>
                b.token
                  ? [
                      {
                        accountIndex: i,
                        mint: b.token.mint,
                        owner: b.token.owner,
                        programId: X.TOKEN,
                        uiTokenAmount: { amount: b.token.amount, decimals: b.token.decimals },
                      },
                    ]
                  : []
              ),
            ])
          ),
        },
      };
    },
  };
  c.asked = {};
  const srv = http.createServer((q, r) => {
    let b = '';
    q.on('data', (d) => {
      b += d;
    });
    q.on('end', () => {
      let j;
      try {
        j = JSON.parse(b);
      } catch {
        r.writeHead(400).end();
        return;
      }
      if (q.url.startsWith('/test/')) {
        try {
          r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(c.control(q.url.slice(6), j) ?? null));
        } catch (e) {
          r.writeHead(500).end(e.message);
        }
        return;
      }
      if (c.stuck === j.method || c.stuck === 'all') {
        r.writeHead(503).end('busy');
        return;
      }
      c.asked[j.method] = (c.asked[j.method] || 0) + 1;
      const out = { jsonrpc: '2.0', id: j.id };
      try {
        if (!M[j.method])
          throw Object.assign(new Error(`no ${j.method}`), { rpc: { code: -32601, message: `Method not found: ${j.method}` } });
        out.result = M[j.method](j.params || []);
      } catch (e) {
        out.error = e.rpc || { code: -32603, message: e.message };
      }
      r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  return new Promise((ok) => {
    srv.listen(port, '127.0.0.1', () => {
      c.url = `http://127.0.0.1:${srv.address().port}`;
      c.server = srv;
      ok(c);
    });
  });
};
SolChain.prototype.simulate = function simulate(b64, watch) {
  let s;
  try {
    s = this.svm.simulateTransaction(kit.getTransactionDecoder().decode(base64.decode(b64)));
  } catch (e) {
    return { ok: false, err: 'SignatureFailure', why: e.message, logs: [] };
  }
  const r = this.result(s);
  if (r.ok && watch) {
    const post = new Map(s.postAccounts().map((a) => [a.address, a]));
    r.accounts = watch.map((k) => {
      const a = post.get(k) || this.get(k);
      return a && BigInt(a.lamports) > 0n
        ? {
            lamports: Number(a.lamports),
            owner: a.programAddress,
            executable: false,
            rentEpoch: 0,
            data: [Buffer.from(a.data).toString('base64'), 'base64'],
          }
        : null;
    });
  }
  return r;
};
/** for the browser tests: gives money, moves the clock... from another program */
SolChain.prototype.control = function control(what, j) {
  if (what === 'account')
    return this.account({ ...j, amount: BigInt(j.amount || 0), ...(j.lamports ? { lamports: BigInt(j.lamports) } : {}) });
  if (what === 'mint') {
    const at = j.program === TOKEN22 ? this.mint22(j.decimals, j) : this.mint(j.decimals);
    if (j.supply) {
      const a = this.get(at);
      const d = Uint8Array.from(a.data);
      new DataView(d.buffer).setBigUint64(36, BigInt(j.supply), true);
      this.set(at, { lamports: a.lamports, data: d, owner: a.programAddress });
    }
    return at;
  }
  if (what === 'name') {
    this.name(j.mint, j.name, j.symbol);
    return true;
  }
  if (what === 'fund') {
    this.fund(j.address, BigInt(j.lamports));
    return this.sol(j.address).toString();
  }
  if (what === 'tokens') return this.give(j.owner, j.mint, BigInt(j.amount));
  if (what === 'balance') return { sol: this.sol(j.address).toString(), tokens: j.mint ? this.tokens(j.address, j.mint).toString() : null };
  if (what === 'jump') {
    this.jump(j.seconds);
    return this.time;
  }
  if (what === 'empty') {
    this.set(j.address, { lamports: 0n });
    return true;
  }
  if (what === 'stuck') {
    this.stuck = j.method || null;
    return this.stuck;
  }
  throw new Error('unknown');
};
module.exports = { SolChain, SO, POCKET, TOKEN22 };
// alone: node test/sol-chain.js <port>   the network, with the real addresses of USDC and USDT. POST /test/fund, /test/tokens, /test/jump... change it by hand
if (require.main === module) {
  const c = new SolChain();
  for (const t of require('../lib/xpay/networks.json').solana.tokens) if (t.address !== 'native') c.mint(t.decimals, t.address);
  c.listen(Number(process.argv[2]) || 8899).then(() => console.log(`Solana in memory on ${c.url}`));
}
