// The side panel: Fort Wallet as a wallet app (like MetaMask, Phantom or Trust Wallet), with a bottom navigation.
// The same places and the same names as the website (web/views/nav.js): Wallet, Send / Receive, Buy / Swap, Connect apps, More. All
// but "Connect apps" are the real website in its compact "extension" layout, always in its latest version; "Connect apps" opens dApps
// in a tab. More is the website's page "What do you want to do?", with everything by need, the language and Log out.
// Only https://www.fortwallet.app can be shown here (the panel's security policy) and the site agrees to be shown
// only inside this extension (frame-ancestors).
/* global FW */
(() => {
  const $ = (s) => document.querySelector(s);
  let frame = $('#site');
  const ok = (p) => typeof p === 'string' && /^\/[A-Za-z0-9/_-]*$/.test(p) && !p.startsWith('//');
  let current = '/app';
  function mark(path) {
    // the place this page belongs to: its own button, else More for a page of the account, else Wallet
    const all = [...document.querySelectorAll('#bnav [data-path]')];
    const mine = all.find((b) => b.dataset.path === path || (b.dataset.also || '').split(',').includes(path));
    const on = mine || all.find((b) => b.dataset.path === (path.startsWith('/app/') ? '/app/menu' : '/app'));
    for (const b of all) {
      b.classList.toggle('on', b === on);
      if (b === on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  }
  function view(which) {
    $('#browser').hidden = which !== 'browser';
    frame.hidden = which !== 'site';
  }
  function go(path) {
    if (path === 'browser') {
      view('browser');
      mark('browser');
      return showBrowser();
    }
    if (path === 'more') path = '/app/menu'; // the name it had before 0.5.0
    if (!ok(path)) path = '/app';
    current = path;
    view('site');
    mark(path);
    // a fresh frame for each section: changing the address of a frame that already shows the site sometimes stalled
    const f = frame.cloneNode(false);
    f.removeAttribute('src');
    f.hidden = false;
    f.src = FW.BASE + path;
    frame.replaceWith(f);
    frame = f;
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#bnav [data-path], #browser [data-path]');
    if (b) go(b.dataset.path);
  });
  $('#reload').addEventListener('click', () => go(!$('#browser').hidden ? 'browser' : current));
  $('#open-tab').addEventListener('click', () => chrome.tabs.create({ url: FW.BASE + (frame.hidden ? '/app' : current) }));
  // The site says which language it shows (chosen on its More page) and which page it is on (embed.js): this menu follows both.
  const LANGS = ['en', 'zh', 'es', 'it'];
  const lang = () => {
    const l = localStorage.getItem('fw-lang');
    return LANGS.includes(l) ? l : 'en';
  };
  const setLang = (l) => {
    localStorage.setItem('fw-lang', l);
    history.replaceState(null, '', `#${!$('#browser').hidden ? 'browser' : current}`);
    location.reload();
  };
  window.addEventListener('message', (e) => {
    // only our own site, only these three words
    if (e.origin !== FW.BASE || e.source !== frame.contentWindow || !e.data) return;
    if (e.data.fw === 'path' && ok(e.data.path)) {
      current = e.data.path;
      if (!frame.hidden) mark(current);
    }
    if (e.data.fw === 'lang' && LANGS.includes(e.data.lang) && e.data.lang !== lang()) setLang(e.data.lang);
    if (e.data.fw === 'wallet') FW.sync().catch(() => {}); // a wallet was chosen, imported, named or removed in there: the bar and the connected sites follow (below, and background.js)
  });
  // the account at the top, like other wallets: short address, one click to copy
  async function account() {
    const a = await FW.account();
    $('#acct').hidden = !a;
    if (!a) return;
    const w = a.wallets.find((x) => x.id === a.wallet) || a.wallets[0];
    const at = w.address || w.solAddress || w.btcAddress || '';
    $('#acct-name').hidden = a.wallets.length < 2;
    $('#acct-name').textContent = FW.nameOf(w);
    $('#acct-name').translate = !w.name;
    $('#acct-addr').textContent = `${at.slice(0, 6)}…${at.slice(-4)}`;
    $('#acct').onclick = async () => {
      await navigator.clipboard.writeText(at);
      $('#acct-copy').textContent = 'Copied';
      setTimeout(() => {
        $('#acct-copy').textContent = 'Copy';
      }, 1500);
    };
  }
  account();
  // the popup's buttons choose the section (also when the panel is already open)
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'session' && ch.panelPath && ch.panelPath.newValue) go(ch.panelPath.newValue.path);
    if (area === 'local' && ch.account) account();
  });

  // ---- Browser: open dApps in a tab, where Fort Wallet is ready. Websites cannot be shown inside an extension
  // (they refuse to be framed, which protects them from fake buttons), so this is the desktop form of a dApp browser.
  // Only addresses we are sure of; anything typed that looks like one of these apps but is not its address is flagged.
  const DAPPS = [
    {
      name: 'Uniswap',
      url: 'https://app.uniswap.org',
      root: 'uniswap.org',
      word: 'uniswap',
      logo: 'uni',
      what: 'Swap tokens',
      nets: ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc'],
    },
    {
      name: 'Aave',
      url: 'https://app.aave.com',
      root: 'aave.com',
      word: 'aave',
      logo: 'aave',
      what: 'Lend and borrow',
      nets: ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc'],
    },
    {
      name: 'PancakeSwap',
      url: 'https://pancakeswap.finance',
      root: 'pancakeswap.finance',
      word: 'pancake',
      logo: 'cake',
      what: 'Swap tokens',
      nets: ['bsc', 'ethereum', 'base', 'arbitrum'],
    },
    {
      name: 'Curve',
      url: 'https://curve.finance',
      root: 'curve.finance',
      word: 'curve',
      logo: 'crv',
      what: 'Stablecoin swaps',
      nets: ['ethereum', 'arbitrum', 'optimism', 'polygon', 'base'],
    },
    { name: 'Lido', url: 'https://stake.lido.fi', root: 'lido.fi', word: 'lido', logo: 'ldo', what: 'Stake ETH', nets: ['ethereum'] },
    {
      name: 'Compound',
      url: 'https://app.compound.finance',
      root: 'compound.finance',
      word: 'compound',
      logo: 'comp',
      what: 'Lend and borrow',
      nets: ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon'],
    },
    { name: 'GMX', url: 'https://app.gmx.io', root: 'gmx.io', word: 'gmx', logo: 'gmx', what: 'Trade with leverage', nets: ['arbitrum'] },
    {
      name: 'Pendle',
      url: 'https://app.pendle.finance',
      root: 'pendle.finance',
      word: 'pendle',
      logo: 'pendle',
      what: 'Fixed yield',
      nets: ['ethereum', 'arbitrum', 'base', 'bsc'],
    },
    {
      name: 'ENS',
      url: 'https://app.ens.domains',
      root: 'ens.domains',
      word: 'ensdomain',
      logo: 'ens',
      what: 'Names for addresses',
      nets: ['ethereum'],
    },
  ];
  const OWN = { root: 'fortwallet.app', word: 'fortwallet', name: 'Fort Wallet' };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const pic = (src, size, cls) => {
    const i = el('img', cls);
    i.src = src;
    i.width = i.height = size;
    i.alt = '';
    return i;
  };
  const openTab = (url) => chrome.tabs.create({ url });
  function parseAddress(text) {
    let t = String(text || '').trim();
    if (!t) return { error: 'Type a website address, for example app.uniswap.org.' };
    if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) t = `https://${t}`;
    let u;
    try {
      u = new URL(t);
    } catch {
      return { error: 'This is not a website address.' };
    }
    if (u.protocol !== 'https:') return { error: 'Only secure https:// websites can be opened from Fort Wallet.' };
    if (!u.hostname.includes('.') || u.username || u.password) return { error: 'This is not a website address.' };
    return { url: u.href, host: u.hostname.toLowerCase() };
  }
  // a host that names a known app without being that app's own domain (curve.fi was hijacked in 2025, for example)
  function lookalike(host) {
    const flat = host
      .replace(/[^a-z0-9]/g, '')
      .replace(/0/g, 'o')
      .replace(/1/g, 'l');
    for (const d of [...DAPPS, OWN]) {
      const mine = host === d.root || host.endsWith(`.${d.root}`);
      if (!mine && flat.includes(d.word.replace(/1/g, 'l'))) return d;
    }
    return null;
  }
  let pending = null;
  $('#go-url').addEventListener('input', () => {
    pending = null;
    $('#go-warn').hidden = true;
  });
  $('#go-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = parseAddress($('#go-url').value);
    const w = $('#go-warn');
    if (r.error) {
      w.hidden = false;
      w.textContent = r.error;
      return;
    }
    const fake = lookalike(r.host);
    if (fake && pending !== r.url) {
      pending = r.url;
      w.hidden = false;
      w.textContent = `Careful: ${r.host} is not the official address of ${fake.name} (${fake.root}). Look-alike sites steal wallets. Press Open again only if you are sure.`;
      return;
    }
    pending = null;
    w.hidden = true;
    openTab(r.url);
  });
  async function showBrowser() {
    $('#dapps').replaceChildren(
      ...DAPPS.map((d) => {
        const li = el('li');
        const b = el('button', 'dapp');
        b.type = 'button';
        b.dataset.url = d.url;
        b.append(pic(`img/dapp/${d.logo}.svg`, 30, 'dapp-logo'));
        const t = el('span', 'grow');
        t.append(el('strong', '', d.name), el('span', 'muted small', `${d.what} · ${d.root}`));
        b.append(t);
        const nets = el('span', 'dapp-nets');
        for (const k of d.nets) {
          const ic = FW.netIcon({ key: k });
          if (ic) nets.append(pic(ic, 14));
        }
        b.append(nets);
        b.addEventListener('click', () => openTab(d.url));
        li.append(b);
        return li;
      })
    );
    const sites = (await FW.local.get('sites')) || {};
    const list = Object.entries(sites).sort((a, b) => b[1].at - a[1].at);
    const acct = await FW.account();
    const evm = acct ? acct.wallets.filter((w) => w.address) : [];
    let byId = new Map();
    try {
      const c = await FW.chains(true);
      byId = new Map(c.chains.map((x) => [x.id, x]));
    } catch {
      /* offline */
    }
    $('#b-sites').replaceChildren(
      ...(list.length
        ? list.map(([o, v]) => {
            const li = el('li');
            const ic = FW.netIcon(byId.get(v.chainId));
            if (ic) li.append(pic(ic, 14));
            const a = el('a', 'mono small grow', o.replace(/^https:\/\//, ''));
            a.href = '#';
            a.addEventListener('click', (e) => {
              e.preventDefault();
              openTab(o);
            });
            const seen = evm.length > 1 && evm.find((w) => FW.low(w.address) === (v.wallets || [FW.low(acct.main)])[0]);
            li.append(a);
            if (seen) li.append(el('span', 'muted small', FW.nameOf(seen)));
            return li;
          })
        : [el('li', 'muted small', 'No site connected yet.')])
    );
  }

  window.addEventListener('hashchange', () => {
    const h = decodeURIComponent(location.hash.slice(1));
    go(h);
  }); // go() refuses anything that is not one of our own pages
  (async () => {
    const hash = decodeURIComponent(location.hash.slice(1));
    if (ok(hash) || hash === 'browser' || hash === 'more') return go(hash);
    const p = await FW.session.get('panelPath');
    go(p && p.path);
  })();
})();
