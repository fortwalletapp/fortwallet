'use strict';
// Add a network (one click from our checked list, or by hand) and follow a token by its contract address.
(function () {
  const { $, api, setBusy } = window.FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  let data = null;
  let chains = [];
  let tokens = [];
  let all = false;
  const FIRST = 8;

  function mark(n) {
    const i = window.FW.netIcon(n, 32);
    if (i) {
      i.className = 'net-ico';
      return i;
    }
    return el('span', 'net-ico net-ico-txt', String(n.symbol || n.name).slice(0, 3));
  }
  function row(n, note, ...buttons) {
    const li = el('li');
    li.dataset.chain = String(n.id);
    const t = el('div', 'grow');
    t.append(el('strong', '', n.name), el('span', 'small muted', note));
    li.append(mark(n), t, ...buttons);
    return li;
  }
  const link = (href, text) => {
    const a = el('a', 'btn btn-sm btn-neutral', text);
    a.href = href;
    return a;
  };

  function renderList() {
    const q = $('#n-q').value.trim().toLowerCase();
    const hit = data.available.filter((n) => !q || `${n.name} ${n.symbol} ${n.id}`.toLowerCase().includes(q));
    const list = q || all ? hit : hit.slice(0, FIRST);
    $('#n-list').replaceChildren(
      ...(list.length
        ? list.map((n) => {
            const b = el('button', 'btn btn-sm btn-safe', 'Add');
            b.type = 'button';
            b.setAttribute('aria-label', `Add ${n.name}`);
            b.addEventListener('click', async () => {
              $('#n-error').textContent = '';
              b.disabled = true;
              b.textContent = 'Adding…';
              try {
                await api('POST', '/api/networks', { chainId: n.id });
                await load();
                $(`#n-mine li[data-chain="${n.id}"]`).scrollIntoView({ block: 'center', behavior: 'smooth' });
              } catch (e) {
                $('#n-error').textContent = e.message;
                b.disabled = false;
                b.textContent = 'Add';
              }
            });
            return row(n, `Coin: ${n.symbol}`, b);
          })
        : [
            el(
              'li',
              'muted',
              [...data.added, ...data.builtIn].some((n) => q && n.name.toLowerCase().includes(q))
                ? 'You already have this network.'
                : 'Not in our list. You can add it by hand below.'
            ),
          ])
    );
    $('#n-more').hidden = !!q || all || hit.length <= FIRST;
    $('#n-more').textContent = `Show all ${hit.length} networks`;
  }
  // exchanges of a network added by hand: found by themselves at well-known addresses, or typed here
  function exchangeBox(n) {
    const box = el('div', 'net-ex');
    for (const x of n.exchanges) {
      const p = el('p', 'small');
      const b = el('button', 'btn-link', 'Remove');
      b.type = 'button';
      b.setAttribute('aria-label', `Remove ${x.name}`);
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await api('POST', '/api/networks/exchange/remove', { chainId: n.id, router: x.router });
        } finally {
          await load();
        }
      });
      p.append(
        `Exchange: ${x.name}${x.typed ? ' (added by you)' : ' (found by itself)'} · ${x.router.slice(0, 8)}…${x.router.slice(-6)} `,
        b
      );
      box.append(p);
    }
    if (n.exchanges.length >= 3) return box;
    const d = el('details');
    d.append(el('summary', 'small', n.exchanges.length ? 'Add another exchange' : 'To buy tokens here, add an exchange'));
    const f = el('form');
    f.noValidate = true;
    const field = (label, id, ph, max) => {
      const l = el('label', 'field');
      l.append(el('span', '', label));
      const i = el('input');
      i.type = 'text';
      i.id = `${id}-${n.id}`;
      i.placeholder = ph;
      i.maxLength = max;
      i.autocomplete = 'off';
      i.spellcheck = false;
      l.append(i);
      return [l, i];
    };
    const [l1, router] = field('Router address of the exchange', 'x-router', '0x…', 60);
    const [l2, name] = field('Its name', 'x-name', 'e.g. MySwap', 32);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const ok = el('button', 'btn btn-sm btn-safe', 'Add this exchange');
    ok.type = 'submit';
    f.append(
      el(
        'p',
        'small muted',
        'Find it in the exchange\'s official documentation, under "Contracts": the line called Router, Router02 or SwapRouter. It must be a Uniswap V2 or V3 style exchange, as most are.'
      ),
      el(
        'div',
        'note-box',
        'Never take this address from a message or a comment. A dishonest exchange can keep what you pay in a trade, so start with a very small amount.'
      ),
      l1,
      l2,
      err,
      ok
    );
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      setBusy(f, true);
      try {
        await api('POST', '/api/networks/exchange', { chainId: n.id, router: router.value.trim(), name: name.value });
        await load();
      } catch (ex) {
        err.textContent = ex.message;
        setBusy(f, false);
      }
    });
    d.append(f);
    box.append(d);
    return box;
  }
  function renderMine() {
    $('#n-mine').replaceChildren(
      ...data.added.map((n) => {
        const x = el('button', 'btn btn-sm btn-ghost', 'Remove');
        x.type = 'button';
        x.setAttribute('aria-label', `Remove ${n.name}`);
        x.addEventListener('click', async () => {
          x.disabled = true;
          try {
            await api('POST', '/api/networks/remove', { chainId: n.id });
          } finally {
            await load();
          }
        });
        const li = row(
          n,
          n.custom ? `Coin: ${n.symbol} · chain ${n.id} · added by hand` : `Coin: ${n.symbol}`,
          ...(n.buy ? [link(`/app/buy?chain=${n.id}`, 'Buy tokens')] : []),
          x
        );
        if (n.custom && data.trade) li.append(exchangeBox(n));
        if (n.id === 6714 && data.trade) x.before(link('/app/anubis', 'Bridge'));
        return li;
      }),
      ...data.builtIn.map((n) => row(n, `Coin: ${n.symbol} · always there`))
    );
  }
  function renderTokens() {
    const byId = new Map(chains.map((c) => [c.id, c]));
    $('#t-list').replaceChildren(
      ...tokens
        .filter((t) => byId.has(t.chainId))
        .map((t) => {
          const c = byId.get(t.chainId);
          const li = el('li');
          li.dataset.token = t.address;
          const d = el('div', 'grow');
          d.append(el('strong', '', t.symbol), el('span', 'small muted', `on ${c.name} · ${t.address.slice(0, 8)}…${t.address.slice(-6)}`));
          const x = el('button', 'btn btn-sm btn-ghost', 'Remove');
          x.type = 'button';
          x.setAttribute('aria-label', `Remove ${t.symbol}`);
          x.addEventListener('click', async () => {
            x.disabled = true;
            try {
              await api('POST', '/api/tokens/remove', { chainId: t.chainId, address: t.address });
            } finally {
              await load();
            }
          });
          li.append(
            window.FW.tokenMark({ chain: c, address: t.address, symbol: t.symbol, extraClass: 'pf-mark' }),
            d,
            ...(data.trade && (!c.custom || data.added.some((n) => n.id === c.id && n.buy))
              ? [link(`/app/buy?chain=${c.id}&ca=${t.address}`, 'Buy')]
              : []),
            x
          );
          return li;
        })
    );
  }
  async function load() {
    const [n, c, t] = await Promise.all([api('GET', '/api/networks'), api('GET', '/api/chains'), api('GET', '/api/tokens')]);
    data = n;
    chains = c.chains;
    tokens = t.tokens;
    const keep = $('#t-net').value;
    $('#t-net').replaceChildren(
      ...chains.map((x) => {
        const o = el('option', '', x.name);
        o.value = String(x.id);
        return o;
      })
    );
    if (chains.some((x) => String(x.id) === keep)) $('#t-net').value = keep;
    renderList();
    renderMine();
    renderTokens();
    $('#networks').dataset.ready = '1';
  }
  $('#n-q').addEventListener('input', () => data && renderList());
  $('#n-more').addEventListener('click', () => {
    all = true;
    renderList();
  });

  $('#t-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#t-error').textContent = '';
    const chainId = Number($('#t-net').value);
    const address = $('#t-ca').value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      $('#t-error').textContent = 'A token address starts with 0x and has 42 characters.';
      return;
    }
    setBusy(e.target, true);
    try {
      await api('POST', '/api/tokens', { chainId, address });
      $('#t-ca').value = '';
      await load();
    } catch (ex) {
      $('#t-error').textContent = ex.message;
    }
    setBusy(e.target, false);
    $('#t-net').disabled = false;
  });

  // by hand: the address is checked first, and the name is asked only once the network answered
  let checked = '';
  const reset = () => {
    checked = '';
    $('#c-rest').hidden = true;
    $('#c-found').textContent = '';
    $('#c-error').textContent = '';
  };
  $('#c-rpc').addEventListener('input', reset);
  $('#c-check').addEventListener('click', async () => {
    reset();
    const rpc = $('#c-rpc').value.trim();
    const b = $('#c-check');
    b.disabled = true;
    $('#c-found').textContent = 'Asking this network…';
    try {
      const r = await api('POST', '/api/networks/check', { rpc });
      if ($('#c-rpc').value.trim() !== rpc) return;
      if (r.state === 'builtin') $('#c-found').textContent = `This is ${r.name || 'a network'}, which your wallet already has.`;
      else if (r.state === 'listed') {
        $('#c-found').textContent = `This is ${r.name}. It is in our checked list: add it from there, in one click.`;
        $('#n-q').value = r.name;
        renderList();
      } else {
        checked = rpc;
        $('#c-found').textContent = `Found chain ${r.chainId}. Check that this number is the one in the project's documentation.`;
        $('#c-rest').hidden = false;
        $('#c-name').focus();
      }
    } catch (e) {
      $('#c-found').textContent = '';
      $('#c-error').textContent = e.message;
    } finally {
      b.disabled = false;
    }
  });
  $('#c-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!checked) {
      $('#c-check').click();
      return;
    }
    $('#c-error').textContent = '';
    setBusy(e.target, true);
    try {
      const r = await api('POST', '/api/networks', {
        rpc: checked,
        name: $('#c-name').value,
        symbol: $('#c-symbol').value,
        explorer: $('#c-explorer').value.trim(),
      });
      e.target.reset();
      reset();
      if (r.exchanges && r.exchanges.length)
        $('#c-found').textContent = `Added. We found ${r.exchanges.join(' and ')} there: you can buy tokens on it.`;
      await load();
      $('#n-mine').scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (ex) {
      $('#c-error').textContent = ex.message;
    }
    setBusy(e.target, false);
  });
  window.FW.decorateSelect($('#t-net'), (v) => window.FW.netUrl(chains.find((c) => String(c.id) === v)));
  load().catch((e) => {
    $('#n-error').textContent = e.message;
    $('#n-list').replaceChildren();
  });
})();
