'use strict';
// "Something is wrong": one press logs the other devices out, forgets the connected sites, and takes back every token permission,
// one after the other, each signed on this device: those of the main wallet, and those of the wallets this person imported (lib/wallets.js). The page also says what this cannot fix.
(function () {
  const { $, api, getChains } = window.FW;
  const { ethers } = window;
  const I = new ethers.Interface(['function approve(address,uint256)', 'function setApprovalForAll(address,bool)']);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  let family = [];
  const nameOf = (w) => w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`); // the wallets that can have given permissions
  let me;
  let byId = new Map();
  let left = [];
  let tweets = [];
  let unread = null; // null: not read yet
  function row(text) {
    const li = el('li', 'ck-info');
    const i = el('span', 'ck-icon', '…');
    i.setAttribute('aria-hidden', 'true');
    const b = el('div');
    b.append(el('strong', '', text));
    li.append(i, b);
    $('#em-steps').append(li);
    return (ok, detail, link) => {
      li.className = ok ? 'ck-ok' : 'ck-danger';
      i.textContent = ok ? '✓' : '!!';
      if (detail) {
        const p = el('p', 'small', detail);
        if (link) {
          p.append(' ');
          const a = el('a', '', link[0]);
          a.href = link[1];
          p.append(a);
        }
        b.append(p);
      }
    };
  }
  async function count() {
    const all = await Promise.all(family.map((w) => api('GET', '/api/permissions', undefined, w.id).then((x) => ({ w, x }))));
    left = all.flatMap(({ w, x }) => x.permissions.map((p) => ({ ...p, w })));
    tweets = all.flatMap(({ x }) => x.tweets || []);
    unread = all.flatMap(({ w, x }) => x.unread.map((n) => (w.id === 'main' ? n : `${n} (${nameOf(w)})`)));
    const r = { unread };
    const more = family.length > 1;
    $('#em-count').textContent = left.length
      ? more
        ? `${left.length} token permission${left.length > 1 ? 's' : ''} to take back, in your ${family.length} wallets.`
        : `${left.length} token permission${left.length > 1 ? 's' : ''} to take back.`
      : more
        ? `No token permission to take back, in any of your ${family.length} wallets.`
        : 'No token permission to take back.';
    if (tweets.length) $('#em-count').textContent += ' Your tweets can pay by themselves: their limits will be removed too.';
    if (r.unread.length) $('#em-count').textContent += ` Could not read: ${r.unread.join(', ')}.`;
    $('#em-root').dataset.ready = '1';
  }
  $('#em-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('#em-error');
    er.textContent = '';
    if (!unread) {
      $('#em-go').disabled = true;
      await first.catch(() => {});
      if (!unread) await count().catch(() => {});
      $('#em-go').disabled = false;
    }
    const pw = $('#password').value;
    if ((left.length || tweets.length) && !pw && !window.FW.unlock.left()) {
      er.textContent = 'Enter your password to sign.';
      return;
    }
    const b = $('#em-go');
    b.disabled = true;
    $('#em-steps').replaceChildren();
    let bad = 0;
    try {
      const wallet = left.length || tweets.length ? await window.FW.unlock.wallet(pw, me.address) : null;
      $('#password').value = '';
      const signers = new Map([['main', wallet]]);
      const signer = (w) => {
        if (!signers.has(w.id))
          signers.set(w.id, window.FW.unlock.wallet(pw && !window.FW.unlock.left() ? pw : '', w.address, { id: w.id }));
        return signers.get(w.id);
      };
      let done = row('Logging your other devices out');
      try {
        await api('POST', '/api/sessions/revoke-others', {});
        done(true, 'Only this device is still logged in.');
      } catch (x) {
        bad += 1;
        done(false, x.message);
      }
      done = row('Forgetting the sites connected with WalletConnect');
      try {
        new BroadcastChannel('fw-emergency').postMessage(1);
        await new Promise((y) => {
          setTimeout(y, 600);
        });
      } catch {
        /* old browser */
      }
      await new Promise((y) => {
        try {
          const q = indexedDB.deleteDatabase('WALLET_CONNECT_V2_INDEXED_DB');
          q.onsuccess = q.onerror = q.onblocked = y;
          setTimeout(y, 3000);
        } catch {
          y();
        }
      });
      done(true, 'Their requests can no longer reach this device.');
      const x = await api('GET', '/api/x/summary').catch(() => null);
      if (!x) {
        bad += 1;
        row('Making every tweet ask you first')(false, 'No answer. Press the button again in a moment.');
      } else if (x.auto) {
        // the server stops at once
        done = row('Making every tweet ask you first');
        try {
          await api('POST', '/api/x/mode', { mode: 'confirm' });
          done(true, 'No tweet pays by itself any more.');
        } catch (y) {
          bad += 1;
          done(false, y.message);
        }
      }
      if (tweets.length && window.FWRules) {
        // then the limits leave the blockchains: a signature for each network at least. Before the token permissions, which would wait for the same place in the line
        done = row('Reading the limits of your tweets');
        const a = await api('GET', '/api/x/auto').catch(() => null);
        if (!a) {
          bad += 1;
          done(false, 'No answer. Press the button again in a moment.');
        } else {
          done(true);
          const at = (id) => (a.at || {})[id] || {};
          const rules = window.FWRules(
            () => me,
            (id) => at(id).pay,
            (id) => at(id).own,
            (id) => byId.get(id) || { name: 'this network', symbol: '' }
          );
          const failed = await rules.removeAll(wallet, a, (id) => {
            const c = byId.get(id) || { name: `network ${id}` };
            const say = row(`Removing the limits of your tweets on ${c.name}`);
            return (d, of, e, end) => {
              if (e) say(false, rules.words(e), e.gas && $('#em-root').dataset.trade ? ['Get gas', `/app/gas?to=${id}`] : null);
              else if (end) say(true);
            };
          });
          bad += failed.length;
          left = left.filter(
            (p) =>
              p.w.id !== 'main' ||
              failed.some((f) => f.id === p.chainId) ||
              String(p.spender).toLowerCase() !== String(at(p.chainId).pay).toLowerCase()
          ); // already taken back with the limits
        }
      }
      if (!unread) {
        bad += 1;
        row('Reading your token permissions')(false, 'No answer. Press the button again in a moment.');
      } else
        for (const n of unread) {
          bad += 1;
          row(`Reading your token permissions on ${n}`)(false, 'No answer. Press the button again in a moment.');
        } // never "done" for what was not looked at
      const nets = new Map();
      for (const p of left) {
        const k = `${p.w.id}|${p.chainId}`;
        nets.set(k, [...(nets.get(k) || []), p]);
      }
      await Promise.all(
        [...nets.values()].map(async (l) => {
          // networks side by side, one transaction after the other on each, for each wallet
          const id = l[0].chainId;
          const { w } = l[0];
          const c = byId.get(id);
          const pr = window.FW.provider(id);
          for (const p of l) {
            const what = p.nft ? 'your NFTs' : p.symbol || 'Token';
            const say = row(w.id === 'main' ? `Taking back ${what} on ${c.name}` : `Taking back ${what} on ${c.name}, from ${nameOf(w)}`);
            try {
              const key = await signer(w);
              const tx = {
                to: p.token,
                data: p.nft
                  ? I.encodeFunctionData('setApprovalForAll', [p.spender, false])
                  : I.encodeFunctionData('approve', [p.spender, 0n]),
              };
              const gas = await pr.estimateGas({ from: w.address, ...tx }).catch(() => {
                throw Object.assign(new Error(`You need a little ${c.symbol} on ${c.name} for the fee.`), { gas: true });
              });
              const sent = await key.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 12n) / 10n, chainId: id });
              const r = await pr.waitForTransaction(sent.hash, 1, 120_000);
              if (!r || r.status !== 1) throw new Error('The network did not confirm it yet. Refresh in a minute.');
              say(true);
            } catch (x) {
              bad += 1;
              say(false, x.shortMessage || x.message, x.gas && $('#em-root').dataset.trade ? ['Get gas', `/app/gas?to=${id}`] : null);
            }
          }
        })
      );
      $('#em-done').hidden = false;
      $('#em-done').textContent = bad
        ? 'Some steps did not work. Fix what is said above, then press the button again.'
        : 'Done. Now change your password in Devices and password, and read the box below.';
      await count().catch(() => {});
    } catch (x) {
      er.textContent = x.shortMessage || x.message;
    }
    b.disabled = false;
  });
  const first = (async () => {
    const [m, ch, ws] = await Promise.all([api('GET', '/api/me'), getChains(), api('GET', '/api/wallets')]);
    me = m;
    family = ws.wallets.filter((w) => w.address);
    byId = new Map([...ch.chains, ...(ch.solana ? [ch.solana] : [])].map((c) => [c.id, c]));
    window.FW.unlock.hint($('#password'));
    await count();
  })().catch((e) => {
    $('#em-error').textContent = e.message;
  });
})();
