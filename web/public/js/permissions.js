'use strict';
// Token permissions: what is still allowed, and one button to take it back (signed on this device).
(function () {
  const { $, api, fmtUnits, getChains } = window.FW;
  const { ethers } = window;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const I = new ethers.Interface(['function approve(address,uint256)', 'function setApprovalForAll(address,bool)']);
  let me;
  let byId = new Map();
  async function remove(p, btn) {
    const c = byId.get(p.chainId);
    const err = $('#p-error');
    err.textContent = '';
    if (!$('#password').value && !window.FW.unlock.left()) {
      err.textContent = 'Enter your password first: removing a permission is a transaction you sign.';
      $('#password').focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Removing…';
    try {
      const wallet = await window.FW.unlock.wallet($('#password').value, me.address);
      $('#password').value = '';
      const provider = window.FW.provider(c.id);
      const tx = {
        to: p.token,
        data: p.nft ? I.encodeFunctionData('setApprovalForAll', [p.spender, false]) : I.encodeFunctionData('approve', [p.spender, 0n]),
      };
      const gas = await provider.estimateGas({ from: me.address, ...tx }).catch(() => {
        throw new Error(`The network says this would fail. You need a little ${c.symbol} on ${c.name} for the fee.`);
      });
      const sent = await wallet.connect(provider).sendTransaction({ ...tx, gasLimit: (gas * 12n) / 10n, chainId: c.id });
      const r = await provider.waitForTransaction(sent.hash, 1, 120_000);
      if (!r || r.status !== 1) throw new Error('The network did not confirm it yet. Refresh in a minute.');
      await load();
    } catch (e) {
      err.textContent = e.shortMessage || e.message;
      btn.disabled = false;
      btn.textContent = 'Remove';
    }
  }
  async function load() {
    const r = await api('GET', '/api/permissions');
    $('#p-list').replaceChildren(
      ...(r.permissions.length
        ? r.permissions.map((p) => {
            const c = byId.get(p.chainId);
            const li = el('li');
            li.dataset.token = p.token;
            const d = el('div', 'grow');
            const sym = p.symbol || 'Token';
            const held = p.balance && p.balance !== '0' && p.decimals !== null ? ` · you hold ${fmtUnits(p.balance, p.decimals, 6)}` : '';
            d.append(
              el(
                'strong',
                '',
                p.nft
                  ? `All your ${sym} NFTs`
                  : p.unlimited
                    ? `All your ${sym}`
                    : `Up to ${p.decimals === null ? p.amount : fmtUnits(p.amount, p.decimals, 6)} ${sym}`
              ),
              el('span', 'small muted', `${c.name}${held}`),
              el('span', 'small muted', `Allowed to ${p.name || 'a contract'}: ${p.spender}`)
            );
            const b = el('button', 'btn btn-sm btn-neutral', 'Remove');
            b.type = 'button';
            b.setAttribute('aria-label', `Remove permission on ${sym}`);
            b.addEventListener('click', () => remove(p, b));
            li.append(window.FW.tokenMark({ chain: c, address: p.token, symbol: sym, extraClass: 'pf-mark' }), d);
            if (p.unlimited) li.append(el('span', 'stamp stamp-danger', 'unlimited'));
            li.append(b);
            return li;
          })
        : [
            el(
              'li',
              'muted',
              r.unread.length
                ? 'Nothing was found on the networks that answered.' /* one of them did not: nobody can promise more */
                : 'Nobody can spend your tokens through Fort Wallet right now.'
            ),
          ])
    );
    const t = $('#p-tweets');
    t.hidden = !(r.tweets || []).length;
    if (!t.hidden) {
      const l = el('a', '', 'Send by tweet');
      l.href = '/app/x';
      const names = r.tweets
        .map((x) => (byId.get(x.chainId) || {}).name)
        .filter(Boolean)
        .join(', ');
      t.replaceChildren(
        document.createTextNode(`Your tweets can pay by themselves, within your limits, on: ${names}. To see or remove these limits: `),
        l
      );
    }
    $('#p-unread').textContent = r.unread.length
      ? `Could not read: ${r.unread.join(', ')}. Permissions there are not shown. Try again in a moment.`
      : '';
    $('#p-pass').hidden = !r.permissions.length;
    $('#permissions').dataset.ready = String(Date.now());
  }
  $('#p-refresh').addEventListener('click', () =>
    load().catch((e) => {
      $('#p-error').textContent = e.message;
    })
  );
  (async () => {
    const [m, ch] = await Promise.all([api('GET', '/api/me'), getChains()]);
    me = m;
    byId = new Map([...ch.chains, ...(ch.solana ? [ch.solana] : [])].map((c) => [c.id, c]));
    window.FW.unlock.hint($('#password'));
    await load();
  })().catch((e) => {
    $('#p-error').textContent = e.message;
    $('#p-list').replaceChildren();
  });
})();
