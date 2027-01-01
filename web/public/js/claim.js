'use strict';
// The page of a pocket to claim from (/claim/<number>): what is in it, what one can take, and the button that takes it. A member of Fort Wallet claims here: their wallet signs on this device and
// pays the network itself. Anybody else can do it from any wallet, by sending 0 to the address, when the pocket asks for no link. What follows the # in the address of this page is the key of
// the link: a browser never sends it to a site, and this page never does either. It signs one thing, on this device: the address of the wallet that claims.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits } = FW;
  const { ethers } = window;
  const C = window.FWClaim;
  const S = window.FWSol;
  const SP = window.FWPocketSol;
  const ABI = new ethers.Interface(C.ABI);
  const id = (location.pathname.match(/^\/claim\/([2-9A-HJ-NP-Za-km-z]{16})\/?$/) || [])[1];
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const show = (step) =>
    document.querySelectorAll('[data-cl]').forEach((e) => {
      e.hidden = e.dataset.cl !== step;
    });
  const over = (title, text) => {
    $('#cp-over-title').textContent = title;
    $('#cp-over-text').textContent = text;
    show('over');
  };
  const wait = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const when = (t) => new Date(t).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const n0 = (x) => Number(x).toLocaleString(document.documentElement.lang || 'en-US');
  // the key of the link is kept in this tab while somebody opens an account, and leaves the address bar: a copied address or a screenshot does not give it away
  const store = {
    get: () => {
      try {
        return sessionStorage.getItem(`fw-claim-${id}`);
      } catch {
        return null;
      }
    },
    set: (v) => {
      try {
        sessionStorage.setItem(`fw-claim-${id}`, v);
      } catch {
        /* private mode */
      }
    },
  };
  const fromUrl = () => {
    const k = (location.hash.match(/^#k=([A-Za-z0-9_-]{43})$/) || [])[1];
    if (k) {
      store.set(k);
      history.replaceState(null, '', location.pathname + location.search);
    }
    return k;
  };
  let secret = C.unb64(fromUrl() || store.get());
  let p = null;
  let me = null;
  let list = [];
  const said = (raw) => `${fmtUnits(BigInt(raw), p.decimals, 6)} ${p.symbol}`;
  const dollars = (raw) => (p.usd ? usd((Number(raw) / 10 ** p.decimals) * p.usd) : '');
  const copy = async (b, text) => {
    await navigator.clipboard.writeText(text);
    const t = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = t;
    }, 1500);
  };
  const keyIs = () => {
    if (!secret) return false;
    try {
      return p.sol
        ? S.xpay.addressOf(ethers.getBytes(secret)) === p.link
        : ethers.computeAddress(secret).toLowerCase() === String(p.link).toLowerCase();
    } catch {
      return false;
    } /* a link written by hand: no key at all */
  };

  function draw() {
    $('#cp-name').textContent = p.name;
    $('#cp-note').hidden = !p.note;
    $('#cp-note').textContent = p.note || '';
    $('#cp-reported').hidden = !p.reported;
    $('#cp-test').hidden = !p.test;
    const most = BigInt(p.most);
    $('#cp-most').textContent = said(most - C.partOf(most));
    $('#cp-usd').textContent = dollars(most - C.partOf(most));
    FW.amountUnit($('#cp-coin'), p.symbol, p.chainId, p.token);
    const total = BigInt(p.given || 0) + BigInt(p.held || 0);
    const k = total > 0n ? Number((BigInt(p.given || 0) * 1000n) / total) / 10 : 0;
    $('#cp-bar').style.width = `${k}%`;
    $('#cp-left').textContent = p.held === null ? '…' : `${said(p.held)} left`;
    $('#cp-people').textContent = !p.people ? 'Nobody has come yet' : p.people === 1 ? 'One wallet came' : `${n0(p.people)} wallets came`;
    $('#cp-net').textContent = p.network;
    $('#cp-hold-row').hidden = !p.hold;
    if (p.hold) $('#cp-hold').textContent = `${fmtUnits(BigInt(p.hold.atLeast), p.hold.decimals, 6)} ${p.hold.symbol}`;
    $('#cp-part').textContent = said(C.partOf(most));
    $('#cp-address').textContent = p.address;
    $('#cp-owner').textContent = p.owner;
    const ex = $('#cp-explorer');
    ex.hidden = !p.explorer;
    if (p.explorer) ex.href = `${p.explorer}/${p.sol ? 'account' : 'address'}/${p.address}`;
    const got = p.me ? BigInt(p.me.taken) : 0n;
    const can = p.me || !me ? C.free(p, got) : 0n;
    const lacks = p.hold && p.me && BigInt(p.me.holds || 0) < BigInt(p.hold.atLeast);
    const noLink = p.link && !keyIs();
    const say = $('#cp-say');
    say.hidden = false;
    const text =
      p.held === null
        ? 'The network does not answer right now. Reload the page in a moment.'
        : p.stage === 'closed'
          ? 'This pocket is closed: its owner took back what was left.'
          : got >= most
            ? `You took your share: ${said(got - C.partOf(got))}.`
            : p.stage === 'empty'
              ? got > 0n
                ? `You took ${said(got - C.partOf(got))}. Nothing is left now.`
                : 'Nothing is left: others came first.'
              : noLink
                ? secret
                  ? 'This link is not the one of this pocket. Copy it again, whole.'
                  : 'This pocket opens with its link only. Open the whole link that you received, with what follows the #.'
                : p.stage === 'soon'
                  ? `It starts on ${when(p.from * 1000)}.`
                  : lacks
                    ? `This wallet does not hold enough ${p.hold.symbol}: it has ${fmtUnits(BigInt(p.me.holds || 0), p.hold.decimals, 6)}, and ${fmtUnits(BigInt(p.hold.atLeast), p.hold.decimals, 6)} are needed.`
                    : '';
    say.textContent = text;
    say.hidden = !text;
    const open = !text;
    $('#cp-in').hidden = !me || !open;
    $('#cp-out').hidden = !!me || !(open || p.stage === 'soon');
    $('#cp-mine').hidden = !p.mine;
    if (open && me) {
      const part = C.partOf(can);
      $('#cp-go').textContent = `Claim ${said(can - part)}`;
      $('#cp-go').dataset.raw = String(can);
      $('#cp-fee').textContent = p.sol
        ? 'Your wallet pays the network: a fraction of a cent, and a small deposit that comes back once this pocket is closed.'
        : `Your wallet pays the network fee itself: keep a little ${p.coin} on ${p.network}.`;
      $('#cp-who').textContent = p.me ? `${p.me.address.slice(0, 6)}…${p.me.address.slice(-4)}` : '';
    }
    const direct = open && !p.link && !p.sol;
    $('#cp-any').hidden = !direct;
    if (direct) {
      $('#cp-any-text').textContent =
        `From any wallet, on ${p.network}: send 0 ${p.coin} to this address. The tokens come back to the wallet that sent it.`;
      $('#cp-any-address').textContent = p.address;
      $('#cp-any-qr').replaceChildren(window.FWPay.qr(p.address));
    }
    $('#cp-back').hidden = !(p.sol && p.closed && p.me && me);
    show('on');
  }
  const read = async (fresh = false) => {
    p = await api('GET', `/api/claim/${id}${fresh ? '?fresh=1' : ''}`);
    return p;
  };
  const NO = (why) => C.NO[why] || null;
  const reason = (e) => {
    const d = (e && (e.data || (e.info && e.info.error && e.info.error.data))) || (e && e.error && e.error.data);
    if (typeof d === 'string' && d.length >= 10) {
      try {
        return (ABI.parseError(d) || {}).name || null;
      } catch {
        /* not one of ours */
      }
    }
    const m = /custom error '?(\w+)\(/.exec(String((e && e.message) || ''));
    return m ? m[1] : null;
  };

  /** the wallet of this account that is chosen at the top of the pages: one share for each account here */
  async function take(pw, line) {
    await read(true);
    const got = p.me ? BigInt(p.me.taken) : 0n;
    const raw = C.free(p, got);
    if (raw <= 0n) {
      draw();
      throw new Error(got >= BigInt(p.most) ? C.NO.OverMaximum : C.NO.Empty);
    }
    const own = list.find((w) =>
      p.sol ? w.solAddress === me.solAddress : String(w.address).toLowerCase() === String(me.address).toLowerCase()
    );
    const ref = own ? own.id : 'main';
    const main = me.main || me.address;
    const w = await FW.unlock.wallet(pw, p.sol ? (ref === 'main' ? main : null) : me.address, { id: ref });
    if (p.sol) {
      const k = FW.unlock.sol(w);
      if (k.address !== me.solAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
      let t;
      try {
        t = await SP.claim(p, k, raw, p.link ? ethers.getBytes(secret) : null);
      } catch (x) {
        throw x.message === 'refused' ? new Error(NO(x.why) || 'The network refuses this claim. Nothing was taken.') : x;
      }
      line('On its way…');
      if (!(await SP.sent(t))) throw new Error('The network refused this claim. Nothing was taken.');
      for (let k = 0; k < 6; k += 1) {
        await read(true).catch(() => {});
        if (p.me && BigInt(p.me.taken) > got) return BigInt(p.me.taken) - got;
        await wait(700);
      }
      return raw; /* the last one to come takes what is left */
    }
    const pr = FW.provider(p.chainId);
    const tx = {
      to: p.address,
      data: p.link
        ? ABI.encodeFunctionData('claimWith', [
            raw,
            await new ethers.Wallet(secret).signTypedData(C.domain(p.chainId, p.address), C.TYPES, { wallet: me.address }),
          ])
        : ABI.encodeFunctionData('claim', [raw]),
    };
    let gas;
    try {
      await pr.call({ from: me.address, ...tx });
      gas = await pr.estimateGas({ from: me.address, ...tx });
    } catch (x) {
      const why = reason(x);
      if (NO(why)) throw new Error(NO(why));
      throw new Error(
        /insufficient|funds/i.test(x.message)
          ? `This wallet needs a little ${p.coin} on ${p.network} to pay the network fee.`
          : 'The network refuses this claim. Nothing was taken.'
      );
    }
    let s;
    try {
      s = await w.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 14n) / 10n, chainId: p.chainId });
    } catch (x) {
      throw new Error(
        /insufficient|funds/i.test(x.message)
          ? `This wallet needs a little ${p.coin} on ${p.network} to pay the network fee.`
          : x.shortMessage || x.message
      );
    }
    line('On its way…');
    const r = await pr.waitForTransaction(s.hash, 1, 120_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('Somebody came first: nothing was taken. Try again.');
    const e = r.logs
      .map((l) => {
        try {
          return ABI.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((x) => x && x.name === 'Claimed');
    return e ? e.args.amount : raw;
  }
  $('#cp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#cp-error');
    err.textContent = '';
    const pw = $('#cp-pass').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      $('#cp-pass').focus();
      return;
    }
    const b = $('#cp-go');
    const was = b.textContent;
    b.disabled = true;
    b.textContent = 'Signing on this device…';
    try {
      const raw = await take(pw, (t) => {
        b.textContent = t;
      });
      $('#cp-pass').value = '';
      api('POST', `/api/claim/${id}/came`, {}).catch(() => {});
      $('#cp-done-text').textContent = `${said(raw - C.partOf(raw))} are in your wallet.`;
      document.dispatchEvent(new Event('fw-moved'));
      $('#cp-done').hidden = false;
      $('#cp-in').hidden = true;
      for (let k = 0; k < 6; k += 1) {
        await wait(k ? 900 : 200);
        await read(true).catch(() => {});
        if (p.me && BigInt(p.me.taken) > 0n) break;
      }
      draw();
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
      b.textContent = was;
      if (p && p.stage && p.stage !== 'open') draw();
    } finally {
      b.disabled = false;
    }
  });
  $('#cp-back-go').addEventListener('click', async () => {
    const b = $('#cp-back-go');
    const err = $('#cp-back-error');
    err.textContent = '';
    const pw = $('#cp-back-pass').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    b.disabled = true;
    try {
      const own = list.find((w) => w.solAddress === me.solAddress);
      const ref = own ? own.id : 'main';
      const w = await FW.unlock.wallet(pw, ref === 'main' ? me.main || me.address : null, { id: ref });
      const k = FW.unlock.sol(w);
      if (!(await SP.sent(await SP.signed(k, SP.forget(p.factory, k.address, p.address)))))
        throw new Error('Nothing is left to take back.');
      $('#cp-back').replaceChildren(el('p', 'form-ok', 'Your deposit came back.'));
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
      b.disabled = false;
    }
  });
  window.addEventListener('hashchange', () => {
    const k = C.unb64(fromUrl());
    if (k) {
      secret = k;
      if (p && p.state === 'open') draw();
    }
  }); // the whole link pasted in a tab that already shows this pocket
  $('#cp-copy').addEventListener('click', (e) => copy(e.currentTarget, p.address).catch(() => {}));
  $('#cp-report').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api('POST', `/api/claim/${id}/report`, {});
      b.replaceWith(el('span', 'small muted', 'Reported. Thank you.'));
    } catch (x) {
      FW.toast(x.message);
      b.disabled = false;
    }
  });
  (async () => {
    if (!id) return over('This link is not complete', 'Ask for it again, or copy it once more.');
    me = await api('GET', '/api/me').catch(() => null);
    if (me && window.FWWallets) list = (await window.FWWallets.list.catch(() => ({ wallets: [] }))).wallets || [];
    try {
      await read(true);
    } catch (e) {
      return e.status === 404 || e.status === 410
        ? over('This pocket does not exist', 'Ask the person who sent you this link.')
        : over('No connection', e.message);
    }
    if (p.state !== 'open') {
      over('This pocket is on its way', 'The network is opening it. It takes a few seconds.');
      for (let k = 0; k < 30 && p.state !== 'open'; k += 1) {
        await wait(2500);
        await read(true).catch(() => {});
      }
      if (p.state !== 'open') return undefined;
    }
    if (me && !(p.sol ? me.solAddress : me.address)) me = null;
    $('#cp-signup').href = `/signup?next=claim-${id}`;
    $('#cp-login').href = `/login?next=claim-${id}`;
    if (me) FW.unlock.hint($('#cp-pass'));
    draw();
    document.querySelector('[data-cl="on"]').dataset.ready = '1';
    if (p.stage === 'soon') {
      const t = p.from * 1000 - Date.now();
      if (t > 0 && t < 6 * 3600_000)
        setTimeout(
          () =>
            read(true)
              .then(draw)
              .catch(() => {}),
          t + 1500
        );
    }
    setInterval(() => {
      if (!document.hidden && (p.stage === 'open' || p.stage === 'soon' || p.held === null) && !$('#cp-go').disabled)
        read()
          .then(draw)
          .catch(() => {});
    }, 15_000);
    return undefined;
  })();
})();
