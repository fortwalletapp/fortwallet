'use strict';
// Vault screen. The vault is a smart contract whose rules live on the blockchain (limits, waiting time,
// guardians, emergency key). Every action is signed HERE with the wallet, unlocked by the password only for
// that action, then relayed by our server (which only accepts transactions signed by this account's key).
// The server says on which networks a vault can be opened: the test network, and the real ones that are open.
(function () {
  const { $, api, fmtUnits, parseUnits, getChains, setBusy } = window.FW;
  const { ethers } = window;
  const ZERO = '0x0000000000000000000000000000000000000000';

  const FACTORY = new ethers.Interface([
    'function vaultOf(address) view returns (address)',
    'function createVault(address[] guardians, uint8 threshold, address[] tokens, uint256[] dailyLimits, uint256[] holdAbove, uint64 delay, address emergencyKey) returns (address)',
    'error AlreadyHasVault()',
  ]);
  const VAULT = new ethers.Interface([
    'function owner() view returns (address)',
    'function delay() view returns (uint64)',
    'function minDelay() view returns (uint64)',
    'function limits(address) view returns (uint256 dailyLimit, uint256 holdAbove)',
    'function pendingLimits(address) view returns ((uint256 dailyLimit, uint256 holdAbove) limits, uint64 eta)',
    'function pendingDelay() view returns (uint64)',
    'function pendingDelayEta() view returns (uint64)',
    'function frozen() view returns (bool)',
    'function ownerFrozen() view returns (bool)',
    'function unfreezeEta() view returns (uint64)',
    'function guardianFreezeUntil() view returns (uint64)',
    'function epoch() view returns (uint32)',
    'function transferCount() view returns (uint256)',
    'function transfers(uint256) view returns (address token, address to, uint256 amount, uint64 executeAfter, bool done, uint32 epoch)',
    'function trusted(address) view returns (bool)',
    'function trustedEta(address) view returns (uint64)',
    'function spentToday(address) view returns (uint256)',
    'function guardianList() view returns (address[])',
    'function threshold() view returns (uint8)',
    'function emergencyKey() view returns (address)',
    'function recovery() view returns (address newOwner, uint64 eta, uint8 approvals, bool backedByEmergencyKey)',
    'function send(address token, address to, uint256 amount) returns (uint256 id, bool instant)',
    'function execute(uint256 id)',
    'function cancel(uint256 id)',
    'function freeze()',
    'function requestUnfreeze()',
    'function unfreeze()',
    'function proposeLimits(address token, uint256 dailyLimit, uint256 holdAbove)',
    'function applyLimits(address token)',
    'function cancelPendingLimits(address token)',
    'function proposeDelay(uint64 newDelay)',
    'function applyDelay()',
    'function cancelPendingDelay()',
    'function proposeTrusted(address who)',
    'function confirmTrusted(address who)',
    'function removeTrusted(address who)',
    'function approveTrusted(address who)',
    'function approveTransfer(uint256 id)',
    'function approveLimits(address token, uint256 dailyLimit, uint256 holdAbove)',
    'function approveDelay(uint64 newDelay)',
    'function requireTrustedForInstant()',
    'function proposeGuardianChange(address oldGuardian, address newGuardian, uint8 newThreshold)',
    'function confirmGuardianChange()',
    'function cancelGuardianChange()',
    'function proposeAnyAddressInstant()',
    'function applyAnyAddressInstant()',
    'function approveAnyAddressInstant()',
    // audit W2: exits, emergency key, recovery
    'function startEmergencyExit(address to)',
    'function backEmergencyExit(address to)',
    'function cancelEmergencyExit()',
    'function cancelEmergencyKeyChange()',
    'function voteRecovery(address newOwner)',
    'function backRecovery(address newOwner)',
    'function cancelRecovery()',
    'function completeRecovery()',
    // audit W11: held swaps and router, bridge and twin-vault proposals can be stopped from every screen
    'function cancelSwap(uint256 id)',
    'function removeRouter(address router)',
    'function removeBridge(address adapter)',
    'function removeTwinVault(uint64 chainId)',
    'event Sent(uint256 indexed id, address indexed token, address indexed to, uint256 amount)',
    'event Held(uint256 indexed id, address indexed token, address indexed to, uint256 amount, uint64 executeAfter)',
    'error NotOwner()',
    'error NotGuardian()',
    'error NotOwnerOrGuardian()',
    'error IsFrozen()',
    'error TooEarly()',
    'error AlreadyDone()',
    'error BadConfig()',
    'error CallFailed()',
    'error NoRecovery()',
    'error Reentrancy()',
    'error BridgeNotAllowed()',
    'error NoTwinVault()',
    'error NotEmergencyKey()',
    'error RouterNotAllowed()',
    'error SlippageExceeded()',
    'error NoExit()',
    'error ExitBacked()',
    'error RecoveryBackedByEmergencyKey()',
    'error FreezeCooldown()',
    'error Expired()',
    'error NotProposed()',
  ]);
  const ERC20 = new ethers.Interface([
    'function balanceOf(address) view returns (uint256)',
    'function transfer(address,uint256) returns (bool)',
    'function mint(address,uint256)',
  ]);

  const FRIENDLY = {
    IsFrozen: 'The vault is frozen. Nothing can leave until the freeze ends.',
    TooEarly: 'Too early: the waiting time is not over yet.',
    AlreadyDone: 'This was already done, cancelled, or made void by a recovery.',
    Expired: 'This expired (14 days after its wait). Start it again.',
    ExitBacked: 'Your guardians backed this exit: it can no longer be cancelled.',
    NoExit: 'There is no emergency exit waiting.',
    NoRecovery: 'There is no recovery waiting (or it was cancelled).',
    NotEmergencyKey: "These 12 words are not this vault's paper key.",
    RecoveryBackedByEmergencyKey: 'The paper key backed this recovery: it can no longer be cancelled.',
    BadConfig: 'These settings are not accepted (check the addresses and the waiting time).',
    NotOwner: 'Only the vault owner can do this.',
    AlreadyHasVault: 'You already have a vault on this network.',
    CallFailed: 'The token or the recipient refused the transfer (not enough balance in the vault?).',
    FreezeCooldown: 'This guardian froze the vault recently and must wait before freezing again.',
    NotGuardian: 'Your wallet is not a guardian of this vault.',
    NotProposed: 'The owner has not proposed this address (or it was already approved or cancelled).',
  };

  let me;
  let chains;
  let c;
  let factory;
  let vault = null;
  let info = null;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  // Messages show in a bar fixed at the bottom of the screen, so they are seen wherever the user has scrolled.
  const busy = (m) => {
    $('#v-busy').textContent = m || '';
  };
  const err = (m) => {
    $('#v-error').textContent = m || '';
    if (m) {
      $('#v-ok').textContent = '';
      busy('');
    }
  };
  const ok = (m) => {
    $('#v-ok').textContent = m || '';
    if (m) {
      $('#v-error').textContent = '';
      busy('');
    }
  };

  const rpc = async (method, params = []) => {
    const r = await window.FW.net(`/api/rpc/${c.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) {
      const e = new Error(j.error.message || 'Network error');
      e.data = j.error.data;
      throw e;
    }
    return j.result;
  };
  const read = async (iface, to, fn, args = []) =>
    iface.decodeFunctionResult(fn, await rpc('eth_call', [{ to, data: iface.encodeFunctionData(fn, args) }, 'latest']));

  function explain(e) {
    const data = e && (e.data?.data || e.data || e.info?.error?.data);
    for (const iface of [VAULT, FACTORY]) {
      try {
        const p = iface.parseError(typeof data === 'string' ? data : '');
        if (p) return FRIENDLY[p.name] || `Refused by the vault (${p.name}).`;
      } catch {
        /* not this one */
      }
    }
    const m = String((e && e.message) || '');
    if (/insufficient funds/i.test(m)) return 'Not enough test ETH in your wallet to pay the network fee. Use the faucet.';
    return m || 'Something went wrong. Try again.';
  }

  async function fees() {
    const [block, tip] = await Promise.all([
      rpc('eth_getBlockByNumber', ['latest', false]),
      rpc('eth_maxPriorityFeePerGas').catch(() => null),
    ]);
    if (block && block.baseFeePerGas) {
      const t = tip ? BigInt(tip) : 1_000_000n;
      return { type: 2, maxPriorityFeePerGas: t, maxFeePerGas: BigInt(block.baseFeePerGas) * 2n + t };
    }
    return { type: 0, gasPrice: BigInt(await rpc('eth_gasPrice')) };
  }

  // Unlocking: the password opens the wallet once; then signing stays unlocked for 5 minutes on every page of this
  // tab (vault, buy, sell, swap, send), through the shared unlock (common.js). "Lock now" or logging out ends it.
  let wasUnlocked = false;
  let tick = null;
  const U = window.FW.unlock;
  function lock() {
    U.forget();
    const st = $('#v-unlock-state');
    if (st)
      st.textContent = wasUnlocked
        ? 'Locked. Enter your password to sign again.'
        : 'Locked. Your password is asked once, then signing stays unlocked for 5 minutes on every page.';
    const b = $('#v-lock');
    if (b) b.hidden = true;
  }
  function showUnlocked() {
    const st = $('#v-unlock-state');
    if (!st) return;
    if (!U.left()) {
      st.textContent = wasUnlocked
        ? 'Locked. Enter your password to sign again.'
        : 'Locked. Your password is asked once, then signing stays unlocked for 5 minutes on every page.';
      $('#v-lock').hidden = true;
      return;
    }
    wasUnlocked = true;
    st.textContent = `Unlocked: ${U.clock()} left, on every page.`;
    $('#v-lock').hidden = false;
  }
  tick = setInterval(showUnlocked, 1000);
  async function getWallet(passInput) {
    const field = passInput && passInput.value ? passInput : $('#v-pass').value ? $('#v-pass') : passInput;
    const pw = field ? field.value : '';
    const expired = wasUnlocked && !U.left();
    if (!pw && !U.left()) {
      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      field.focus();
      throw new Error(
        expired
          ? 'Password missing: your 5 minutes of unlock are over. Enter your password again (the field is highlighted), then press the button again.'
          : 'Password missing: enter your password (the field is highlighted), then press the button again.'
      );
    }
    if (pw) busy('Unlocking your wallet on this device…');
    let w;
    try {
      w = await U.wallet(pw, me.address);
    } catch (e) {
      if (e.wrongPassword) {
        field.value = '';
        field.focus();
        throw new Error('Wrong password. Type it again.');
      }
      if (e.noPassword) {
        field.focus();
        throw new Error(
          'Password missing: your 5 minutes of unlock are over. Enter your password again (the field is highlighted), then press the button again.'
        );
      }
      throw e;
    }
    if (field) field.value = '';
    wasUnlocked = true;
    showUnlocked();
    return w;
  }
  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'v-lock') {
      lock();
      ok('Locked. Your password will be asked for the next action.');
    }
  });

  // Sign and send one or more calls in order, wait for each receipt. Returns the receipts.
  async function run(calls, passInput, signer) {
    const wallet = signer || (await getWallet(passInput));
    const from = wallet.address;
    const receipts = [];
    try {
      let nonce = Number(await rpc('eth_getTransactionCount', [from, 'pending']));
      for (const call of calls) {
        const req = { from, to: call.to, data: call.data || '0x', value: '0x' + (call.value || 0n).toString(16) };
        let gas;
        try {
          gas = BigInt(await rpc('eth_estimateGas', [req]));
        } catch (e) {
          throw new Error(explain(e));
        }
        const tx = {
          chainId: c.id,
          nonce,
          to: call.to,
          data: req.data,
          value: call.value || 0n,
          gasLimit: (gas * 13n) / 10n + 10000n,
          ...(await fees()),
        };
        const raw = await wallet.signTransaction(tx);
        busy(
          calls.length > 1
            ? `Sending ${receipts.length + 1} of ${calls.length}… waiting for the network.`
            : 'Sent. Waiting for the network to confirm…'
        );
        const hash = await window.FW.broadcast(c.id, 'eth_sendRawTransaction', [raw], ethers.Transaction.from(raw).hash);
        let rc = null;
        for (let i = 0; i < 120 && !rc; i++) {
          rc = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
          if (!rc) await new Promise((r) => setTimeout(r, 1000));
        }
        if (!rc) throw new Error('The network has not confirmed yet. Check again in a minute.');
        if (rc.status !== '0x1') throw new Error('The transaction failed on the network.');
        receipts.push(rc);
        nonce += 1;
      }
    } finally {
      busy('');
    }
    return receipts;
  }

  // ---------------- assets of the current network
  const assets = () => [
    { key: ZERO, symbol: c.symbol, decimals: 18 },
    ...(c.tokens || []).map((t) => ({ key: t.address, symbol: t.symbol, decimals: t.decimals, faucetMint: t.faucetMint })),
  ];
  const assetOf = (key) =>
    assets().find((a) => a.key.toLowerCase() === String(key).toLowerCase()) || { key, symbol: key.slice(0, 8) + '…', decimals: 18 };
  const fmt = (v, a) => `${fmtUnits(v, a.decimals, 6)} ${a.symbol}`;
  async function balanceOf(a, who) {
    return a.key === ZERO ? BigInt(await rpc('eth_getBalance', [who, 'latest'])) : (await read(ERC20, a.key, 'balanceOf', [who]))[0];
  }
  const when = (t) =>
    new Date(Number(t) * 1000).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }); /* never 1/3/2027: half of the world reads another month */
  const dur = (s) => {
    s = Number(s);
    if (s % 86400 === 0) return `${s / 86400} day${s === 86400 ? '' : 's'}`;
    return `${Math.round(s / 3600)} h`;
  };

  function delayOptions(sel, min, current) {
    const opts = [3600, 6 * 3600, 24 * 3600, 48 * 3600, 72 * 3600, 7 * 86400, 14 * 86400, 30 * 86400].filter((x) => x >= min);
    if (current && !opts.includes(current)) opts.push(current);
    opts.sort((x, y) => x - y);
    sel.replaceChildren(
      ...opts.map((x) => {
        const o = el('option', '', dur(x));
        o.value = String(x);
        return o;
      })
    );
    sel.value = String(current || (opts.includes(86400) ? 86400 : opts[0]));
  }
  // audit F8: 24 h on every rollup (a sequencer can hold a cancel back); 1 h only on Ethereum, Polygon PoS and local chains
  const minDelayFor = (id) => ([1, 137, 11155111, 31337].includes(id) ? 3600 : 86400);

  function limitRows(box, prefix, values) {
    box.replaceChildren(
      ...assets().map((a) => {
        const row = el('div', 'limit-row');
        row.append(el('span', 'sym', a.symbol));
        const mk = (kind, label, v) => {
          const l = el('label', 'field');
          l.htmlFor = `${prefix}-${kind}-${a.symbol}`;
          const i = el('input');
          i.id = l.htmlFor;
          i.type = 'text';
          i.inputMode = 'decimal';
          i.autocomplete = 'off';
          i.dataset.asset = a.key;
          i.dataset.kind = kind;
          i.value = v === undefined ? '' : fmtUnits(v, a.decimals, a.decimals).replace(/,/g, '');
          l.append(el('span', '', label), i);
          return l;
        };
        const v = values ? values.get(a.key.toLowerCase()) : null;
        row.append(
          mk('hold', 'Instant up to (per send)', v ? v.holdAbove : a.key === ZERO ? 50000000000000000n : 100n * 10n ** BigInt(a.decimals)),
          mk('daily', 'Instant per 24 h', v ? v.dailyLimit : a.key === ZERO ? 100000000000000000n : 500n * 10n ** BigInt(a.decimals))
        );
        return row;
      })
    );
  }
  function readLimits(box) {
    const out = new Map();
    for (const i of box.querySelectorAll('input[data-asset]')) {
      const a = assetOf(i.dataset.asset);
      const v = parseUnits(i.value || '0', a.decimals);
      if (v === null) throw new Error(`Check the ${a.symbol} limits: use numbers only.`);
      const cur = out.get(a.key) || {};
      cur[i.dataset.kind] = v;
      out.set(a.key, cur);
    }
    for (const [k, v] of out)
      if (v.hold > v.daily) throw new Error(`For ${assetOf(k).symbol}, the per-send amount cannot be above the 24-hour amount.`);
    return out;
  }
  const addr = (v, label) => {
    const t = v.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(t)) throw new Error(`${label}: enter a valid 0x… address.`);
    try {
      return ethers.getAddress(t);
    } catch {
      return ethers.getAddress(t.toLowerCase());
    }
  };

  // ---------------- create
  function modeHelp() {
    const m = document.querySelector('input[name=mode]:checked').value;
    const min = minDelayFor(c.id);
    $('#v-limits-box').hidden = m === 'delay';
    $('#v-delay').disabled = m === 'limit';
    if (m === 'limit') delayOptions($('#v-delay'), min, min);
    $('#v-mode-help').textContent =
      m === 'both'
        ? 'Up to your limits, sends to trusted addresses leave at once. Anything above waits the time you choose, and can be cancelled.'
        : m === 'limit'
          ? `Up to your limits, sends to trusted addresses leave at once. Anything above waits the shortest time this network allows (${dur(min)}), and can be cancelled.`
          : 'Every withdrawal waits the time you choose, whatever the amount, and can be cancelled.';
  }
  let ekWallet = null;
  function ekMode() {
    const have = document.querySelector('input[name=ekmode]:checked').value === 'have';
    $('#v-ek-have').hidden = !have;
    $('#v-ek-new').hidden = have;
  }
  // Tapping "Create one now" again (already chosen) would change nothing: point to the next step instead.
  document.querySelector('#v-ek-mode label:has(input[value=new])').addEventListener('click', () => {
    if (!ekWallet) {
      setTimeout(() => {
        $('#v-ek-gen').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#v-ek-gen').focus();
        ok('Next step: press "Create my emergency key" just below to get your 12 words.');
      }, 0);
    }
  });
  $('#v-ek-gen').addEventListener('click', () => {
    ekWallet = ethers.Wallet.createRandom();
    $('#v-ek-words').replaceChildren(...ekWallet.mnemonic.phrase.split(' ').map((w) => el('li', '', w)));
    $('#v-ek-addr').textContent = ekWallet.address;
    $('#v-ek-show').hidden = false;
    $('#v-ek-gen').hidden = true;
  });

  $('#v-create').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      const m = document.querySelector('input[name=mode]:checked').value;
      const gs = ['#v-g1', '#v-g2', '#v-g3']
        .map((s, i) => ($(s).value.trim() ? addr($(s).value, `Guardian ${i + 1}`) : null))
        .filter(Boolean);
      if (!gs.length && !$('#v-noguard').checked) {
        $('#v-noguard-box').hidden = false;
        $('#v-noguard').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#v-noguard').focus();
        throw new Error(
          'No guardian: read the warning, then tick the box to continue without one, or add a guardian (tip: a second Fort Wallet account of yours).'
        );
      }
      if (new Set(gs.map((g) => g.toLowerCase())).size !== gs.length) throw new Error('Each guardian must be a different address.');
      if (gs.some((g) => g.toLowerCase() === me.address.toLowerCase())) throw new Error('A guardian cannot be your own wallet.');
      if (gs.some(ofMine)) throw new Error(SAME);
      const threshold = gs.length ? Number($('#v-threshold').value) : 0;
      if (gs.length && threshold === 0) {
        $('#v-threshold').focus();
        throw new Error(
          'You entered guardians: choose at least 1 for "Guardians needed to recover the vault", or clear the guardian fields to have none.'
        );
      }
      if (threshold > gs.length)
        throw new Error(`You have ${gs.length} guardian${gs.length > 1 ? 's' : ''}: the number needed cannot be higher.`);
      let ek;
      if (document.querySelector('input[name=ekmode]:checked').value === 'have') ek = addr($('#v-ek').value, 'Emergency key');
      else {
        if (!ekWallet) throw new Error('Create your emergency key first.');
        if (!$('#v-ek-wrote').checked) throw new Error('Tick the box once the 12 words are on paper.');
        ek = ekWallet.address;
      }
      if (ek.toLowerCase() === me.address.toLowerCase() || gs.some((g) => g.toLowerCase() === ek.toLowerCase()))
        throw new Error('The emergency key must be different from your wallet and your guardians.');
      if (ofMine(ek)) throw new Error(SAME);
      const tokens = [];
      const daily = [];
      const hold = [];
      if (m !== 'delay')
        for (const [k, v] of readLimits($('#v-limits'))) {
          tokens.push(k);
          daily.push(v.daily);
          hold.push(v.hold);
        }
      const delay = BigInt($('#v-delay').value);
      setBusy(e.target, true);
      ok('Creating your vault on the network… this can take a minute.');
      await run(
        [{ to: factory, data: FACTORY.encodeFunctionData('createVault', [gs, threshold, tokens, daily, hold, delay, ek]) }],
        $('#v-pass-create')
      );
      ekWallet = null;
      $('#v-ek-words').replaceChildren();
      $('#v-ek-show').hidden = true;
      await load();
      // the node that answers now can be a few seconds behind the one that confirmed: the vault exists, ask again rather than show the form again
      for (let i = 0; i < 8 && !vault; i += 1) {
        busy('Confirmed. Opening your vault…');
        await new Promise((r) => {
          setTimeout(r, 1500);
        });
        await load();
      }
      if (!vault)
        throw new Error(
          'Your vault was created, but the network does not show it yet. Do not create another one: reload this page in a minute.'
        );
      if ($('#v-strict').checked && vault) {
        busy('Turning on the stricter option…');
        await run([vcall('requireTrustedForInstant')], $('#v-pass-create'));
        await render();
      }
      ok('Your vault is ready.');
    } catch (ex) {
      err(ex.message);
    } finally {
      setBusy(e.target, false);
      if (!vault) modeHelp();
    }
  });

  // ---------------- existing vault
  // One request: the server reads the whole vault state from the chain (public data) for this account's vault.
  async function readInfo() {
    const j = await api('GET', `/api/vault/${c.id}?trusted=${encodeURIComponent(trustList().join(','))}${recQ()}`);
    if (!j.vault) return null;
    const lim = new Map();
    const pend = new Map();
    const spent = new Map();
    const bals = new Map();
    for (const a of j.assets) {
      const k = a.asset.toLowerCase();
      lim.set(k, { dailyLimit: BigInt(a.dailyLimit), holdAbove: BigInt(a.holdAbove) });
      if (a.pending) pend.set(k, { dailyLimit: BigInt(a.pending.dailyLimit), holdAbove: BigInt(a.pending.holdAbove), eta: a.pending.eta });
      spent.set(k, BigInt(a.spent));
      bals.set(k, BigInt(a.balance));
    }
    return {
      vault: j.vault,
      delay: j.delay,
      minDelay: j.minDelay,
      frozen: j.frozen,
      ownerFrozen: j.ownerFrozen,
      unfreezeEta: j.unfreezeEta,
      gUntil: j.guardianFreezeUntil,
      pDelay: j.pendingDelay,
      pDelayEta: j.pendingDelayEta,
      guardians: j.guardians,
      threshold: j.threshold,
      ek: j.emergencyKey,
      now: j.now,
      guardianChange: j.guardianChange,
      lim,
      pend,
      spent,
      bals,
      trusted: j.trusted,
      trustedOnly: j.trustedOnly,
      trustedOnlyOffEta: j.trustedOnlyOffEta,
      safety: j.safety || {},
      held: j.held.map((t) => ({ ...t, amount: BigInt(t.amount) })),
      heldTruncated: !!j.heldTruncated,
      later: j.later || {},
    };
  }

  // audit I-1: a vault recovered to this account is remembered on this device (the server checks owner() each time)
  // a guardian, or an emergency key, that opens with the same password as this wallet protects nothing
  let mine = [];
  window.FWWallets.list
    .then((r) => {
      mine = r.wallets.map((w) => String(w.address || '').toLowerCase()).filter(Boolean);
    })
    .catch(() => {});
  const ofMine = (a) => mine.includes(String(a).toLowerCase());
  const SAME =
    'This address is another wallet of this same account: whoever opens your account would hold both. Use a second account, or someone you trust.';
  const recKey = () => `fw-recovered-${c.id}-${me.address.toLowerCase()}`;
  const recQ = () => {
    try {
      const v = localStorage.getItem(recKey());
      return v ? `&vault=${v}` : '';
    } catch {
      return '';
    }
  };

  // audit W2: what someone must react to in time
  function safetyItems(sf, now, role) {
    const out = [];
    const left = (t) => (t > now ? `in ${dur(Math.max(3600, Math.round((t - now) / 3600) * 3600))} (${when(t)})` : `since ${when(t)}`);
    if (sf.exit) {
      const x = sf.exit;
      out.push({
        text:
          `Emergency exit to ${x.to}: everything in the vault leaves ${left(x.eta)}. Backed by ${x.approvals} guardian(s).` +
          (x.cancelAt
            ? ` A cancel was asked: it takes effect ${left(x.cancelAt)} unless the guardians back the exit. Until someone confirms the cancel (the one who asked it), the exit cannot complete; the guardians can also back it, or the paper key can start a new one.`
            : ''),
        kind: 'exit',
        x,
      });
    }
    if (sf.emergencyKeyChange)
      out.push({ text: `New emergency key ${sf.emergencyKeyChange.key} ${left(sf.emergencyKeyChange.eta)}.`, kind: 'ek' });
    if (sf.recovery) {
      const rc = sf.recovery;
      out.push({
        text:
          `Recovery: the vault would go to ${rc.newOwner}. ${rc.approvals} guardian vote(s)${rc.eta ? `, completes ${left(rc.eta)}` : ''}${rc.backed ? ', backed by the paper key' : ''}.` +
          (rc.cancelAt
            ? ` A cancel was asked: it takes effect ${left(rc.cancelAt)} unless the paper key backs it. Until the owner confirms the cancel, the recovery cannot complete; the paper key can back it or cancel it, and guardians can vote for another address.`
            : ''),
        kind: 'rec',
        rc,
      });
    }
    if (sf.guardianChange) {
      const g = sf.guardianChange;
      out.push({
        text: `Guardian change: ${g.oldGuardian === ZERO ? '' : `remove ${g.oldGuardian}`}${g.oldGuardian !== ZERO && g.newGuardian !== ZERO ? ', ' : ''}${g.newGuardian === ZERO ? '' : `add ${g.newGuardian}`}, ${g.threshold} needed, ${left(g.eta)}.`,
        kind: 'gc',
      });
    }
    return out;
  }

  // audit W11: held swaps and router / bridge / twin-vault proposals (read from the vault's logs by the server)
  function laterItems(lt, now) {
    const out = [];
    const left = (t) => (t > now ? `in ${dur(Math.max(3600, Math.round((t - now) / 3600) * 3600))} (${when(t)})` : `since ${when(t)}`);
    for (const sw of lt.swaps || []) {
      const a = assetOf(sw.tokenIn);
      out.push({
        text: `Waiting swap #${sw.id}: ${fmt(BigInt(sw.amountIn), a)} through router ${sw.router}, can run ${left(sw.after)}.`,
        kind: 'swap',
        id: sw.id,
      });
    }
    for (const x of lt.routers || [])
      out.push({
        text: `New swap router ${x.address} allowed ${left(x.eta)}. A router you do not know can take what it swaps.`,
        kind: 'router',
        who: x.address,
      });
    for (const x of lt.bridges || []) out.push({ text: `New bridge ${x.address} allowed ${left(x.eta)}.`, kind: 'bridge', who: x.address });
    for (const x of lt.twins || [])
      out.push({ text: `New twin vault on chain ${x.chainId} (${x.vault}) set ${left(x.eta)}.`, kind: 'twin', chainId: x.chainId });
    if (lt.logsOk === false)
      out.push({
        text: 'Waiting swaps and new routers could not be read from the network right now. Reload in a moment before you decide nothing is waiting.',
        kind: 'info',
      });
    return out;
  }
  const laterCall = (it) =>
    it.kind === 'swap'
      ? ['cancelSwap', [it.id], `Swap #${it.id} cancelled.`]
      : it.kind === 'router'
        ? ['removeRouter', [it.who], 'Router removed.']
        : it.kind === 'bridge'
          ? ['removeBridge', [it.who], 'Bridge removed.']
          : it.kind === 'twin'
            ? ['removeTwinVault', [it.chainId], 'Twin vault removed.']
            : null;
  // the list of waiting withdrawals never says "nothing" when the server stopped counting (audit W11)
  function heldHeader(held, truncated, a2f) {
    if (truncated)
      return el(
        'li',
        'notice-danger',
        'Too many waiting withdrawals: this looks like an attack. Freeze the vault now and start a recovery: a completed recovery cancels everything at once.'
      );
    if (held.length < 2) return null;
    const sums = new Map();
    for (const t of held) {
      const k = String(t.token).toLowerCase();
      sums.set(k, (sums.get(k) || 0n) + BigInt(t.amount));
    }
    const parts = [...sums].map(([k, v]) => a2f(v, assetOf(k)));
    return el('li', 'small', `${held.length} withdrawals waiting, ${parts.join(' + ')} in total. The biggest is first.`);
  }

  /** an address made to be taken for one that this person knows (alike.js) -> { name, known }, or null. Here a mistake would be trusted for good */
  let book = null;
  const COPY = 'This address looks like one you know, but it is another one. Copy it again from its owner.';
  const twinOf = async (a) => {
    book = book || (await api('GET', '/api/address-book').catch(() => null));
    const b = book || { recipients: [], contacts: [], own: [] };
    const t = window.FW.alike.find(a, [
      ...b.contacts.map((x) => x.address),
      ...(b.own || []).map((w) => w.address),
      me.address,
      ...b.recipients,
      ...(info ? [...info.guardians, info.ek, ...(info.trusted || []).filter((x) => x.on).map((x) => x.address)] : []),
    ]);
    const c1 = t && b.contacts.find((x) => x.address.toLowerCase() === t.toLowerCase());
    return t ? { name: c1 ? c1.label : null, known: ethers.getAddress(t.toLowerCase()) } : null;
  };
  const trustKey = () => `fw-trusted-${c.id}-${vault.toLowerCase()}`;
  const trustList = () => {
    try {
      return JSON.parse(localStorage.getItem(trustKey()) || '[]');
    } catch {
      return [];
    }
  };
  const trustSave = (l) => {
    try {
      localStorage.setItem(trustKey(), JSON.stringify(l));
    } catch {
      /* private mode */
    }
  };

  function actionBtn(label, cls, fn) {
    const b = el('button', `btn btn-sm ${cls}`, label);
    b.type = 'button';
    b.addEventListener('click', async () => {
      err('');
      ok('');
      b.disabled = true;
      try {
        const msg = await fn();
        await render();
        if (typeof msg === 'string') ok(msg);
      } catch (ex) {
        err(explain(ex));
      } finally {
        b.disabled = false;
      }
    });
    return b;
  }
  const vcall = (fn, args = []) => ({ to: vault, data: VAULT.encodeFunctionData(fn, args) });

  // The owner sends a link to a guardian (WhatsApp, SMS, email...). The guardian opens it signed in to their own
  // Fort Wallet account, checks the address with the owner, and approves: the address is trusted at once.
  async function share(text, link) {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Fort Wallet vault', text, url: link });
        return true;
      } catch {
        /* closed: copy instead */
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${link}`);
    } catch {
      /* shown in the message */
    }
    return false;
  }
  async function askGuardianPay(t, a) {
    const link = `${location.origin}/app/vault?chain=${c.id}&guardian=${vault}&tx=${t.id}`;
    const text = `Could you approve my Fort Wallet payment now? ${fmt(t.amount, a)} to an address ending with ${t.to.slice(-6)}. Please call me first to check.`;
    return (await share(text, link))
      ? 'Request sent. As soon as a guardian approves, the payment leaves.'
      : `Link copied. Send it to a guardian: ${link}`;
  }
  async function askGuardianSettings(param, what) {
    const link = `${location.origin}/app/vault?chain=${c.id}&guardian=${vault}&${param}`;
    const text = `Could you approve my new Fort Wallet vault setting now? ${what}. Please call me first to check.`;
    return (await share(text, link))
      ? 'Request sent. As soon as a guardian approves, the new setting applies.'
      : `Link copied. Send it to a guardian: ${link}`;
  }
  async function askGuardian(w) {
    const link = `${location.origin}/app/vault?chain=${c.id}&guardian=${vault}&approve=${w}`;
    const text = `Could you approve this address for my Fort Wallet vault? Please call me first to check it ends with ${w.slice(-6)}.`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Fort Wallet vault', text, url: link });
        return 'Request sent. Once a guardian approves, the address is trusted at once.';
      } catch {
        /* closed: copy instead */
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${link}`);
    } catch {
      /* shown below */
    }
    return `Link copied. Send it to a guardian: ${link}`;
  }

  async function render(pre) {
    info = pre || (await readInfo());
    const i = info;
    $('#v-addr').textContent = vault;
    $('#v-status').textContent = i.frozen
      ? i.ownerFrozen
        ? 'Frozen by you'
        : i.gUntil > i.now
          ? `Frozen by a guardian until ${when(i.gUntil)}`
          : 'Frozen: a recovery is under way'
      : 'Active';
    $('#v-status').className = `v-pill ${i.frozen ? 'off' : 'on'}`;
    // balances as tiles; amounts stay exact (text, never HTML)
    const tiles = assets().map((a) => {
      const t = el('div', 'v-tile');
      const k = el('span', 'k');
      k.append(FW.tokenLabel(c.id, a.key === ZERO ? 'native' : a.key, a.symbol, a.symbol, 18));
      t.append(k, el('span', 'v', fmtUnits(i.bals.get(a.key.toLowerCase()) || 0n, a.decimals, 6)));
      return t;
    });
    const box = el('div', 'v-tiles');
    box.append(...tiles);
    $('#v-balances').replaceChildren(box);
    const rules = [['Waiting time', dur(i.delay)]];
    for (const a of assets()) {
      const l = i.lim.get(a.key.toLowerCase());
      rules.push([
        `${a.symbol}`,
        l.holdAbove === 0n && l.dailyLimit === 0n
          ? 'Always waits'
          : `Instant up to ${fmt(l.holdAbove, a)} per send, ${fmt(l.dailyLimit, a)} per 24 h (used: ${fmt(i.spent.get(a.key.toLowerCase()) || 0n, a)})`,
      ]);
    }
    $('#v-rules').replaceChildren(
      ...rules.map(([k, v]) => {
        const d = el('div', 'v-tile violet');
        d.append(el('dt', 'k', k), el('dd', 'v', v));
        return d;
      })
    );
    $('#v-rules').className = 'v-tiles';
    sendHelp();

    // safety alerts (owner)
    const items = safetyItems(i.safety || {}, i.now, 'owner');
    $('#v-alerts').hidden = !items.length;
    $('#v-alerts-list').replaceChildren(
      ...items.map((it) => {
        const li = el('li');
        li.append(el('span', '', it.text));
        const row = el('div', 'cta-row');
        if (it.kind === 'exit' && !(i.threshold && it.x.approvals >= i.threshold))
          row.append(
            actionBtn(it.x.cancelAt ? 'Confirm the cancel' : 'I did not ask: cancel this exit', 'btn-danger', () =>
              run([vcall('cancelEmergencyExit')], $('#v-pass')).then(() =>
                i.threshold && !it.x.cancelAt
                  ? 'Cancel asked. It takes effect in 24 h, unless your guardians back the exit. Come back then to confirm it.'
                  : 'Emergency exit cancelled.'
              )
            )
          );
        if (it.kind === 'ek')
          row.append(
            actionBtn('I did not ask: cancel', 'btn-danger', () =>
              run([vcall('cancelEmergencyKeyChange')], $('#v-pass')).then(() => 'Emergency key change cancelled.')
            )
          );
        if (it.kind === 'rec' && !it.rc.backed)
          row.append(
            actionBtn(it.rc.cancelAt ? 'Confirm the cancel' : 'I did not ask: cancel this recovery', 'btn-danger', () =>
              run([vcall('cancelRecovery')], $('#v-pass')).then(() =>
                it.rc.cancelAt
                  ? 'Recovery cancelled.'
                  : 'Cancel asked. It takes effect in 24 h, unless the paper key backs the recovery. Come back then to confirm it.'
              )
            )
          );
        if (it.kind === 'gc')
          row.append(
            actionBtn('I did not ask: cancel', 'btn-danger', () =>
              run([vcall('cancelGuardianChange')], $('#v-pass')).then(() => 'Guardian change cancelled.')
            )
          );
        li.append(row);
        return li;
      }),
      ...laterItems(i.later, i.now).map((it) => {
        const li = el('li');
        li.append(el('span', '', it.text));
        const row = el('div', 'cta-row');
        const lc = laterCall(it);
        if (lc)
          row.append(
            actionBtn(it.kind === 'swap' ? 'Cancel this swap' : 'I did not ask: remove it', 'btn-danger', () =>
              run([vcall(lc[0], lc[1])], $('#v-pass')).then(() => lc[2])
            )
          );
        li.append(row);
        return li;
      })
    );
    if (laterItems(i.later, i.now).length) $('#v-alerts').hidden = false;

    // waiting withdrawals
    const hh = heldHeader(i.held, i.heldTruncated, fmt);
    $('#v-held').replaceChildren(
      ...(hh ? [hh] : []),
      ...(i.held.length || i.heldTruncated
        ? i.held.map((t) => {
            const a = assetOf(t.token);
            const expired = i.now > t.after + 14 * 86400;
            const due = i.now >= t.after;
            const li = el('li', expired ? 'dead' : due ? 'ready' : 'wait');
            li.append(
              el('span', '', `#${t.id}: ${fmt(t.amount, a)} to `),
              el('span', 'mono', t.to),
              el('span', 'small muted', expired ? 'Expired' : due ? `Ready since ${when(t.after)}` : `Waits until ${when(t.after)}`)
            );
            const row = el('div', 'cta-row');
            if (due && !expired)
              row.append(
                actionBtn('Run it now', 'btn-safe', () =>
                  run([vcall('execute', [t.id])], $('#v-pass')).then(() => `Withdrawal #${t.id} sent.`)
                )
              );
            if (!expired && !due) row.append(actionBtn('Ask a guardian to approve now', 'btn-neutral', () => askGuardianPay(t, a)));
            if (!expired)
              row.append(
                actionBtn('Cancel', 'btn-danger', () =>
                  run([vcall('cancel', [t.id])], $('#v-pass')).then(() => `Withdrawal #${t.id} cancelled.`)
                )
              );
            li.append(row);
            li.dataset.id = String(t.id);
            return li;
          })
        : [el('li', 'muted', 'Nothing is waiting.')])
    );

    // trusted
    const states = (i.trusted || []).map((x) => ({ w: x.address, on: x.on, eta: x.eta }));
    $('#v-trusted').replaceChildren(
      ...(states.length
        ? states.map((s) => {
            const li = el('li');
            li.append(el('span', 'mono', s.w));
            const row = el('div', 'cta-row');
            if (s.on) {
              li.append(el('span', 'small', 'Trusted'));
              row.append(actionBtn('Remove', 'btn-ghost', () => run([vcall('removeTrusted', [s.w])], $('#v-pass'))));
            } else if (s.eta > 0) {
              li.append(el('span', 'small muted', s.eta > i.now ? `Trusted from ${when(s.eta)}` : 'Ready to confirm'));
              if (s.eta <= i.now) row.append(actionBtn('Confirm', 'btn-safe', () => run([vcall('confirmTrusted', [s.w])], $('#v-pass'))));
              else row.append(actionBtn('Ask a guardian to approve now', 'btn-neutral', () => askGuardian(s.w)));
              row.append(actionBtn('Cancel', 'btn-ghost', () => run([vcall('removeTrusted', [s.w])], $('#v-pass'))));
            } else {
              li.append(el('span', 'small muted', 'Not trusted'));
              row.append(actionBtn('Forget', 'btn-ghost', async () => trustSave(trustList().filter((x) => x !== s.w))));
            }
            li.append(row);
            return li;
          })
        : [el('li', 'muted', 'No trusted address yet.')])
    );

    // settings
    limitRows($('#v-set-limits'), 'set', i.lim);
    $('#v-set-strict').checked = i.trustedOnly;
    delayOptions($('#v-set-delay'), i.minDelay, i.delay);
    const pend = [];
    for (const [k, p] of i.pend) {
      const a = assetOf(k);
      const li = el('li');
      li.append(
        el('span', '', `${a.symbol}: instant up to ${fmt(p.holdAbove, a)} per send, ${fmt(p.dailyLimit, a)} per 24 h`),
        el('span', 'small muted', Number(p.eta) > i.now ? `Applies from ${when(p.eta)}` : 'Ready to apply')
      );
      const row = el('div', 'cta-row');
      if (Number(p.eta) <= i.now) row.append(actionBtn('Apply', 'btn-safe', () => run([vcall('applyLimits', [a.key])], $('#v-pass'))));
      else
        row.append(
          actionBtn('Ask a guardian to approve now', 'btn-neutral', () =>
            askGuardianSettings(
              `limits=${a.key}`,
              `${a.symbol}: instant up to ${fmt(p.holdAbove, a)} per send, ${fmt(p.dailyLimit, a)} per 24 h`
            )
          )
        );
      row.append(actionBtn('Cancel', 'btn-danger', () => run([vcall('cancelPendingLimits', [a.key])], $('#v-pass'))));
      li.append(row);
      pend.push(li);
    }
    if (i.pDelayEta > 0) {
      const li = el('li');
      li.append(
        el('span', '', `Waiting time: ${dur(i.pDelay)}`),
        el('span', 'small muted', i.pDelayEta > i.now ? `Applies from ${when(i.pDelayEta)}` : 'Ready to apply')
      );
      const row = el('div', 'cta-row');
      if (i.pDelayEta <= i.now) row.append(actionBtn('Apply', 'btn-safe', () => run([vcall('applyDelay')], $('#v-pass'))));
      else
        row.append(
          actionBtn('Ask a guardian to approve now', 'btn-neutral', () => askGuardianSettings('delay=1', `waiting time ${dur(i.pDelay)}`))
        );
      row.append(actionBtn('Cancel', 'btn-danger', () => run([vcall('cancelPendingDelay')], $('#v-pass'))));
      li.append(row);
      pend.push(li);
    }
    if (i.trustedOnlyOffEta > 0) {
      const li = el('li');
      li.append(
        el('span', '', 'Instant sends to any address (within your limits)'),
        el('span', 'small muted', i.trustedOnlyOffEta > i.now ? `Applies from ${when(i.trustedOnlyOffEta)}` : 'Ready to apply')
      );
      const row = el('div', 'cta-row');
      if (i.trustedOnlyOffEta <= i.now)
        row.append(actionBtn('Apply', 'btn-safe', () => run([vcall('applyAnyAddressInstant')], $('#v-pass'))));
      else
        row.append(
          actionBtn('Ask a guardian to approve now', 'btn-neutral', () =>
            askGuardianSettings('newaddr=1', 'instant sends within my limits to any address')
          )
        );
      row.append(actionBtn('Cancel', 'btn-ghost', () => run([vcall('requireTrustedForInstant')], $('#v-pass'))));
      li.append(row);
      pend.push(li);
    }
    $('#v-pending').replaceChildren(...pend);

    // freeze
    $('#v-freeze').hidden = i.ownerFrozen;
    $('#v-unfreeze-req').hidden = !i.ownerFrozen || i.unfreezeEta > 0;
    $('#v-unfreeze').hidden = !i.ownerFrozen || i.unfreezeEta === 0;
    const early = i.unfreezeEta > i.now;
    $('#v-unfreeze').setAttribute('aria-disabled', early ? 'true' : 'false');
    $('#v-unfreeze').dataset.why = early
      ? `Too early: you can unfreeze from ${when(i.unfreezeEta)} (your waiting time protects you if someone else froze it with your key). A guardian can also help.`
      : '';
    $('#v-unfreeze').textContent = early ? `Unfreeze (from ${when(i.unfreezeEta)})` : 'Unfreeze';

    // people
    $('#v-noguard-warn').hidden = i.guardians.length > 0;
    const people = [
      ['Guardians', i.guardians.length ? i.guardians.join('\n') : 'None'],
      ['Needed to recover', i.guardians.length ? String(i.threshold) : '—'],
      ['Emergency key', i.ek],
    ];
    const gc = i.guardianChange;
    $('#v-gchange').replaceChildren(
      ...(gc
        ? [
            (() => {
              const li = el('li');
              const what =
                gc.newGuardian !== ZERO && gc.oldGuardian === ZERO
                  ? `New guardian ${gc.newGuardian}`
                  : gc.newGuardian === ZERO
                    ? `Removing guardian ${gc.oldGuardian}`
                    : `Replacing ${gc.oldGuardian} by ${gc.newGuardian}`;
              li.append(
                el('span', 'mono', what),
                el('span', 'small muted', gc.eta > i.now ? `Takes effect from ${when(gc.eta)}` : 'Ready to confirm')
              );
              const row = el('div', 'cta-row');
              if (gc.eta <= i.now)
                row.append(
                  actionBtn('Confirm', 'btn-safe', () =>
                    run([vcall('confirmGuardianChange')], $('#v-pass')).then(() => 'Guardians updated.')
                  )
                );
              row.append(
                actionBtn('Cancel', 'btn-danger', () => run([vcall('cancelGuardianChange')], $('#v-pass')).then(() => 'Change cancelled.'))
              );
              li.append(row);
              return li;
            })(),
          ]
        : [])
    );
    $('#v-people').replaceChildren(
      ...people.map(([k, v]) => {
        const d = el('div');
        const dd = el('dd', 'mono small-addr', v);
        dd.style.whiteSpace = 'pre-line';
        d.append(el('dt', '', k), dd);
        return d;
      })
    );

    const opts = assets().map((a) => {
      const o = el('option', '', a.symbol);
      o.value = a.key;
      return o;
    });
    for (const s of ['#v-dep-asset', '#v-send-asset']) {
      const keep = $(s).value;
      $(s).replaceChildren(...opts.map((o) => o.cloneNode(true)));
      if (keep) $(s).value = keep;
    }
  }

  $('#v-deposit').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      const a = assetOf($('#v-dep-asset').value);
      const amt = parseUnits($('#v-dep-amount').value, a.decimals);
      if (!$('#v-dep-amount').value.trim()) {
        $('#v-dep-amount').focus();
        throw new Error('Amount missing: enter how much to deposit.');
      }
      if (!amt) {
        $('#v-dep-amount').focus();
        throw new Error('This amount is not valid: use a number like 0.5 or 100.');
      }
      if (!c.testnet && !$('#v-dep-risk').checked) {
        $('#v-dep-risk').focus();
        throw new Error('Real money: read the sentence under the amount, then tick the box.');
      }
      setBusy(e.target, true);
      await run(
        [a.key === ZERO ? { to: vault, value: amt } : { to: a.key, data: ERC20.encodeFunctionData('transfer', [vault, amt]) }],
        $('#v-pass')
      );
      $('#v-dep-amount').value = '';
      await render();
      await walletLine();
      ok(`${fmt(amt, a)} deposited in your vault.`);
    } catch (ex) {
      err(explain(ex));
    } finally {
      setBusy(e.target, false);
    }
  });

  // What the vault rules allow for the chosen asset, in plain words.
  function rulesLine(a) {
    const i = info;
    const k = a.key.toLowerCase();
    const l = i.lim.get(k);
    if (!l || (l.holdAbove === 0n && l.dailyLimit === 0n))
      return `Your vault has no instant amount for ${a.symbol}: every ${a.symbol} withdrawal waits ${dur(i.delay)} and can be cancelled.`;
    const left = l.dailyLimit > (i.spent.get(k) || 0n) ? l.dailyLimit - (i.spent.get(k) || 0n) : 0n;
    return `Your vault rules: at once only up to ${fmt(l.holdAbove, a)} per send and ${fmt(l.dailyLimit, a)} per 24 h (${fmt(left, a)} left right now)${i.trustedOnly ? ', and only to trusted addresses' : ''}. You cannot withdraw more than that instantly: anything above waits ${dur(i.delay)} and can be cancelled.`;
  }
  function sendHelp() {
    if (info) $('#v-send-help').textContent = rulesLine(assetOf($('#v-send-asset').value || ZERO));
  }
  const resetRisk = () => {
    $('#v-send-ok').checked = false;
    $('#v-send-risk').hidden = true;
  };
  for (const id of ['#v-send-to', '#v-send-amount']) $(id).addEventListener('input', resetRisk);
  $('#v-send-asset').addEventListener('change', () => {
    resetRisk();
    sendHelp();
  });

  $('#v-send-me').addEventListener('click', () => {
    $('#v-send-to').value = me.address;
    resetRisk();
  });
  $('#v-send').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      const a = assetOf($('#v-send-asset').value);
      const amt = parseUnits($('#v-send-amount').value, a.decimals);
      if (!$('#v-send-amount').value.trim()) {
        $('#v-send-amount').focus();
        throw new Error('Amount missing: enter how much to send.');
      }
      if (!amt) {
        $('#v-send-amount').focus();
        throw new Error('This amount is not valid: use a number like 0.5 or 100.');
      }
      if (!$('#v-send-to').value.trim()) {
        $('#v-send-to').focus();
        throw new Error('Recipient missing: enter the address to send to.');
      }
      const to = addr($('#v-send-to').value, 'Recipient');
      if ((info.bals.get(a.key.toLowerCase()) || 0n) < amt)
        throw new Error(`Not enough ${a.symbol} in the vault: it holds ${fmt(info.bals.get(a.key.toLowerCase()) || 0n, a)}.`);
      // Unknown recipient: say so plainly, remind the rules, and ask the user to take the risk explicitly.
      const isTrusted = to.toLowerCase() === me.address.toLowerCase() ? true : (await read(VAULT, vault, 'trusted', [to]))[0];
      const k = a.key.toLowerCase();
      const l = info.lim.get(k);
      const instant = (isTrusted || !info.trustedOnly) && amt <= l.holdAbove && (info.spent.get(k) || 0n) + amt <= l.dailyLimit;
      const plan = instant
        ? `This send is within your limits: it will leave at once and cannot be cancelled. ${rulesLine(a)}`
        : `This send will wait ${dur(info.delay)} (until about ${when(info.now + info.delay)}) and can be cancelled meanwhile, or a guardian can approve it. ${rulesLine(a)}`;
      if (!isTrusted && !$('#v-send-ok').checked) {
        const t = await twinOf(to);
        $('#v-send-twin').replaceChildren(
          ...(t
            ? [
                el(
                  'p',
                  '',
                  t.name
                    ? `It starts and ends like the address of ${t.name}, but the middle is different. This is how address-poisoning scams work.`
                    : 'It starts and ends like an address you used before, but the middle is different. This is how address-poisoning scams work.'
                ),
                window.FW.alike.view({ ...t, to }),
              ]
            : [])
        );
        $('#v-send-plan').textContent = plan;
        $('#v-send-risk').hidden = false;
        $('#v-send-ok').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#v-send-ok').focus();
        throw new Error(
          'Unknown recipient: read the warning just above the button, tick the box if you take the risk, then press Send again.'
        );
      }
      setBusy(e.target, true);
      const [rc] = await run([vcall('send', [a.key, to, amt])], $('#v-pass'));
      resetRisk();
      let msg = 'Done.';
      for (const log of rc.logs || []) {
        if (log.address.toLowerCase() !== vault.toLowerCase()) continue;
        try {
          const ev = VAULT.parseLog(log);
          if (ev && ev.name === 'Sent') msg = `Sent at once: ${fmt(amt, a)}.`;
          if (ev && ev.name === 'Held')
            msg = `Waiting until ${when(ev.args.executeAfter)}: ${fmt(amt, a)} (withdrawal #${ev.args.id}). You or a guardian can cancel it before then.`;
        } catch {
          /* another event */
        }
      }
      $('#v-send-amount').value = '';
      await render();
      await walletLine();
      ok(msg);
    } catch (ex) {
      err(explain(ex));
    } finally {
      setBusy(e.target, false);
    }
  });

  $('#v-addguard').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      if (!$('#v-addguard-addr').value.trim()) {
        $('#v-addguard-addr').focus();
        throw new Error('Address missing: paste the wallet address of the new guardian.');
      }
      const g = addr($('#v-addguard-addr').value, 'Guardian');
      if (g.toLowerCase() === me.address.toLowerCase())
        throw new Error('A guardian cannot be your own wallet: use a second account (ideally on another device).');
      if (ofMine(g)) throw new Error(SAME);
      if (info.guardians.some((x) => x.toLowerCase() === g.toLowerCase())) throw new Error('This address is already a guardian.');
      if (g.toLowerCase() === info.ek.toLowerCase()) throw new Error('This is your emergency key: a guardian must be another address.');
      if (await twinOf(g)) throw new Error(COPY);
      setBusy(e.target, true);
      await run([vcall('proposeGuardianChange', [ZERO, g, info.threshold || 1])], $('#v-pass'));
      $('#v-addguard-addr').value = '';
      await render();
      ok(`Guardian added from ${when(info.guardianChange ? info.guardianChange.eta : info.now)}. Come back then and press Confirm.`);
    } catch (ex) {
      err(explain(ex));
    } finally {
      setBusy(e.target, false);
    }
  });

  $('#v-trust').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      if (!$('#v-trust-addr').value.trim()) {
        $('#v-trust-addr').focus();
        throw new Error('Address missing: paste the address you want to trust.');
      }
      const w = addr($('#v-trust-addr').value, 'Trusted address');
      if (await twinOf(w)) throw new Error(COPY);
      setBusy(e.target, true);
      await run([vcall('proposeTrusted', [w])], $('#v-pass'));
      trustSave([...new Set([...trustList(), w])]);
      $('#v-trust-addr').value = '';
      const from = info.now + info.delay;
      await render();
      ok(`Trusted from ${when(from)} (after your waiting time).`);
    } catch (ex) {
      err(explain(ex));
    } finally {
      setBusy(e.target, false);
    }
  });

  $('#v-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    ok('');
    try {
      const want = readLimits($('#v-set-limits'));
      const calls = [];
      for (const [k, v] of want) {
        const cur = info.lim.get(k.toLowerCase());
        if (cur.holdAbove !== v.hold || cur.dailyLimit !== v.daily) calls.push(vcall('proposeLimits', [k, v.daily, v.hold]));
      }
      const d = Number($('#v-set-delay').value);
      if (d !== info.delay) calls.push(vcall('proposeDelay', [d]));
      const strict = $('#v-set-strict').checked;
      if (strict && !info.trustedOnly) calls.push(vcall('requireTrustedForInstant'));
      const strictOff = !strict && info.trustedOnly && !info.trustedOnlyOffEta;
      if (strictOff) calls.push(vcall('proposeAnyAddressInstant'));
      if (!calls.length) {
        ok('Nothing changed.');
        return;
      }
      // Looser settings: the 12 words are asked and checked here (they must give this wallet). Never sent.
      const looser =
        strictOff ||
        d < info.delay ||
        [...want].some(([k, v]) => {
          const cur = info.lim.get(k.toLowerCase());
          return v.hold > cur.holdAbove || v.daily > cur.dailyLimit;
        });
      if (looser) {
        const words = $('#v-words').value.trim().toLowerCase().split(/\s+/).join(' ');
        if (!words) {
          $('#v-words').scrollIntoView({ behavior: 'smooth', block: 'center' });
          $('#v-words').focus();
          throw new Error('12 words missing: looser settings need your 12 words (the field is highlighted).');
        }
        let w;
        try {
          w = ethers.Wallet.fromPhrase(words);
        } catch {
          throw new Error('These 12 words are not valid. Check the spelling and the order.');
        }
        if (w.address.toLowerCase() !== me.address.toLowerCase())
          throw new Error('These 12 words belong to another wallet, not this account.');
      }
      setBusy(e.target, true);
      await run(calls, $('#v-pass'));
      $('#v-words').value = '';
      await render();
      ok('Saved. Stricter settings apply now; looser ones wait 3 days, or ask a guardian to approve them (see below).');
    } catch (ex) {
      err(explain(ex));
    } finally {
      setBusy(e.target, false);
    }
  });

  const simple = (id, fn, msg) =>
    $(id).addEventListener('click', async (e) => {
      err('');
      ok('');
      e.target.disabled = true;
      try {
        await run([vcall(fn)], $('#v-pass'));
        await render();
        ok(msg);
      } catch (ex) {
        err(explain(ex));
      } finally {
        e.target.disabled = false;
      }
    });
  simple('#v-freeze', 'freeze', 'Your vault is frozen.');
  simple('#v-unfreeze-req', 'requestUnfreeze', 'Unfreeze requested. You can unfreeze after your waiting time.');
  simple('#v-unfreeze', 'unfreeze', 'Your vault is active again.');

  $('#v-mint').addEventListener('click', async (e) => {
    err('');
    ok('');
    const t = (c.tokens || []).find((x) => x.faucetMint);
    if (!t) return;
    e.target.disabled = true;
    const pass = vault ? $('#v-pass') : $('#v-pass-create');
    try {
      await run([{ to: t.address, data: ERC20.encodeFunctionData('mint', [me.address, 1000n * 10n ** BigInt(t.decimals)]) }], pass);
      ok(`1,000 ${t.symbol} added to your wallet.`);
      await walletLine();
    } catch (ex) {
      err(explain(ex));
    } finally {
      e.target.disabled = false;
    }
  });

  // ---------------- guardian of someone else's vault
  async function loadGuardian(gv, approve, txId, setReq) {
    const q = (approve ? `&trusted=${approve}` : '') + (setReq ? `&${setReq}` : '');
    const j = await api('GET', `/api/guardian/${c.id}?vault=${gv}${q}`);
    $('#v-create').hidden = true;
    $('#v-has').hidden = true;
    $('#g-open').hidden = true;
    $('#v-guard').hidden = false;
    $('#g-vault').textContent = j.vault;
    $('#g-owner').textContent = j.owner;
    $('#g-status').textContent = j.frozen
      ? j.guardianFreezeUntil > j.now
        ? `Frozen until ${when(j.guardianFreezeUntil)}.`
        : 'Frozen.'
      : 'Active.';
    const t = (j.trusted || [])[0];
    $('#g-approve-card').hidden = !approve;
    $('#g-approve').hidden = !(t && !t.on && t.eta > 0);
    if (approve) {
      $('#g-approve-addr').textContent = approve;
      $('#g-approve-state').textContent = !t
        ? ''
        : t.on
          ? 'This address is already trusted.'
          : t.eta > 0
            ? `Without your approval it becomes trusted on ${when(t.eta)}.`
            : 'The owner has not proposed this address, or cancelled it. Do not approve anything; ask the owner.';
    }
    const gcall = (fn, args = []) => ({ to: j.vault, data: VAULT.encodeFunctionData(fn, args) });
    const again = () => loadGuardian(gv, approve, txId, setReq);
    $('#g-set-card').hidden = !setReq;
    if (setReq && j.settings) {
      const st = j.settings;
      let what = '';
      let pending = false;
      let call = null;
      if (st.newaddr) {
        pending = st.trustedOnlyOffEta > 0;
        if (pending) what = "Instant sends within the owner's limits to ANY address (today: only to trusted addresses).";
        call = () => gcall('approveAnyAddressInstant');
      } else if (st.limits) {
        const a = assetOf(st.limits.token);
        const p = st.limits.pending;
        pending = !!p;
        if (p)
          what = `${a.symbol}: instant up to ${fmt(BigInt(p.holdAbove), a)} per send and ${fmt(BigInt(p.dailyLimit), a)} per 24 h (today: ${fmt(BigInt(st.limits.holdAbove), a)} and ${fmt(BigInt(st.limits.dailyLimit), a)}).`;
        call = () => gcall('approveLimits', [st.limits.token, BigInt(p.dailyLimit), BigInt(p.holdAbove)]); // F6: exactly what you see
      } else {
        pending = st.pendingDelayEta > 0;
        if (pending) what = `Waiting time: ${dur(st.pendingDelay)} (today: ${dur(st.delay)}).`;
        call = () => gcall('approveDelay', [BigInt(st.pendingDelay)]); // F6: exactly what you see
      }
      $('#g-set-what').textContent = what;
      $('#g-set-state').textContent = pending ? '' : 'There is no waiting change to approve (already applied or cancelled).';
      $('#g-set').hidden = !pending;
      $('#g-set').onclick = async (e) => {
        err('');
        e.target.disabled = true;
        try {
          await run([call()], $('#v-gpass'));
          await again();
          ok('Approved: the new setting applies now.');
        } catch (ex) {
          err(explain(ex));
        } finally {
          e.target.disabled = false;
        }
      };
    }
    $('#g-pay-card').hidden = txId === null;
    if (txId !== null) {
      const p = j.held.find((h) => h.id === txId);
      $('#g-pay').hidden = !p || j.now > p.after + 14 * 86400;
      if (p) {
        const a = assetOf(p.token);
        $('#g-pay-what').textContent = `${fmt(BigInt(p.amount), a)} (payment #${p.id}), otherwise leaving on ${when(p.after)}`;
        $('#g-pay-to').textContent = p.to;
        $('#g-pay-state').textContent = j.now > p.after + 14 * 86400 ? 'This payment expired. Nothing to approve.' : '';
      } else {
        $('#g-pay-what').textContent = '';
        $('#g-pay-to').textContent = '';
        $('#g-pay-state').textContent = 'This payment already left, was cancelled, or does not exist. Nothing to approve.';
      }
      $('#g-pay').onclick = async (e) => {
        err('');
        e.target.disabled = true;
        try {
          await run([gcall('approveTransfer', [txId])], $('#v-gpass'));
          await again();
          ok('Approved: the payment has left the vault.');
        } catch (ex) {
          err(explain(ex));
        } finally {
          e.target.disabled = false;
        }
      };
    }
    const act = (label, cls, fn, msg) => {
      const b = el('button', `btn btn-sm ${cls}`, label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        err('');
        b.disabled = true;
        try {
          await run([fn()], $('#v-gpass'));
          await again();
          ok(msg);
        } catch (ex) {
          err(explain(ex));
        } finally {
          b.disabled = false;
        }
      });
      return b;
    };
    const gh = heldHeader(j.held, j.heldTruncated, (v, a) => fmt(v, a));
    $('#g-held').replaceChildren(
      ...(gh ? [gh] : []),
      ...(j.held.length || j.heldTruncated
        ? j.held.map((h) => {
            const a = assetOf(h.token);
            const li = el('li');
            li.append(
              el('span', '', `#${h.id}: ${fmt(BigInt(h.amount), a)} to `),
              el('span', 'mono', h.to),
              el('span', 'small muted', h.after > j.now ? `Waits until ${when(h.after)}` : `Ready since ${when(h.after)}`)
            );
            const row = el('div', 'cta-row');
            if (j.now <= h.after + 14 * 86400)
              row.append(
                act('Approve now', 'btn-safe', () => gcall('approveTransfer', [h.id]), `Payment #${h.id} approved: it has left the vault.`)
              );
            row.append(act('Cancel', 'btn-danger', () => gcall('cancel', [h.id]), `Withdrawal #${h.id} cancelled.`));
            li.append(row);
            return li;
          })
        : [el('li', 'muted', 'Nothing is waiting.')])
    );
    const gItems = safetyItems(j.safety || {}, j.now, 'guardian');
    $('#g-alerts').hidden = !gItems.length;
    $('#g-alerts-list').replaceChildren(
      ...gItems.map((it) => {
        const li = el('li');
        li.append(el('span', '', it.text));
        const row = el('div', 'cta-row');
        if (it.kind === 'exit') {
          row.append(
            act('The owner asked for it: back this exit', 'btn-safe', () => gcall('backEmergencyExit', [it.x.to]), 'Exit backed.')
          );
          if (!(j.threshold && it.x.approvals >= j.threshold))
            row.append(
              act(
                it.x.cancelAt ? 'Confirm the cancel' : 'Not asked: cancel it',
                'btn-danger',
                () => gcall('cancelEmergencyExit'),
                it.x.cancelAt ? 'Exit cancelled.' : 'Cancel asked: it takes effect in 24 h unless guardians back the exit.'
              )
            );
        }
        if (it.kind === 'ek')
          row.append(act('Not asked: cancel', 'btn-danger', () => gcall('cancelEmergencyKeyChange'), 'Emergency key change cancelled.'));
        if (it.kind === 'rec') {
          row.append(act('Vote for this address too', 'btn-neutral', () => gcall('voteRecovery', [it.rc.newOwner]), 'Vote recorded.'));
          if (it.rc.eta && it.rc.eta <= j.now && !it.rc.cancelAt)
            row.append(
              act(
                'Finish the recovery',
                'btn-safe',
                () => gcall('completeRecovery'),
                'Recovery complete: the vault belongs to the new address.'
              )
            );
        }
        if (it.kind === 'gc')
          row.append(act('Not asked: cancel', 'btn-danger', () => gcall('cancelGuardianChange'), 'Guardian change cancelled.'));
        li.append(row);
        return li;
      }),
      ...laterItems(j.later || {}, j.now).map((it) => {
        const li = el('li');
        li.append(el('span', '', it.text));
        const row = el('div', 'cta-row');
        const lc = laterCall(it);
        if (lc)
          row.append(
            act(it.kind === 'swap' ? 'Not asked: cancel this swap' : 'Not asked: remove it', 'btn-danger', () => gcall(lc[0], lc[1]), lc[2])
          );
        li.append(row);
        return li;
      })
    );
    if (laterItems(j.later || {}, j.now).length) $('#g-alerts').hidden = false;
    $('#g-rec-vote').onclick = async (e) => {
      err('');
      e.target.disabled = true;
      try {
        const to = addr($('#g-rec-addr').value, 'New owner address');
        await run([gcall('voteRecovery', [to])], $('#v-gpass'));
        await again();
        ok('Vote recorded. Tell the owner and the other guardians.');
      } catch (ex) {
        err(explain(ex));
      } finally {
        e.target.disabled = false;
      }
    };
    $('#g-approve').onclick = async (e) => {
      err('');
      e.target.disabled = true;
      try {
        await run([gcall('approveTrusted', [approve])], $('#v-gpass'));
        await again();
        ok('Approved: the owner can send to this address at once, within their limits.');
      } catch (ex) {
        err(explain(ex));
      } finally {
        e.target.disabled = false;
      }
    };
    $('#g-freeze').onclick = async (e) => {
      err('');
      e.target.disabled = true;
      try {
        await run([gcall('freeze')], $('#v-gpass'));
        await again();
        ok('The vault is frozen for 7 days. Tell the owner.');
      } catch (ex) {
        err(explain(ex));
      } finally {
        e.target.disabled = false;
      }
    };
  }

  $('#g-open').addEventListener('submit', (e) => {
    e.preventDefault();
    err('');
    try {
      const v = addr($('#g-open-addr').value, 'Vault address');
      location.href = `/app/vault?chain=${c.id}&guardian=${v}`;
    } catch (ex) {
      err(ex.message);
    }
  });

  async function walletLine() {
    // a network that does not answer is not an empty wallet: one more try, then the page says so instead of showing 0
    const read = (a) => balanceOf(a, me.address);
    const parts = await Promise.all(
      assets().map(async (a) => {
        try {
          return fmt(await read(a).catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => read(a))), a);
        } catch {
          return null;
        }
      })
    );
    $('#v-wallet-bal').textContent = parts.includes(null)
      ? 'The balance of your wallet could not be read right now.'
      : `Your wallet on this network: ${parts.join(' · ')}`;
  }

  let emergencyMode = false;
  async function load() {
    if (emergencyMode) return;
    err('');
    ok('');
    c = chains.chains.find((x) => x.id === Number($('#v-network').value));
    factory = chains.vaults[c.id];
    // real-money network: red warning, and each deposit asks to accept the risk
    const audited = !c.testnet && !!chains.vaultAudit;
    $('#vault-mainnet').hidden = !!c.testnet || audited;
    $('#vault-audited').hidden = !audited;
    $('#vault-beta').hidden = !c.testnet;
    const ai = audited && /^Claude\b/.test(chains.vaultAudit);
    $('#vault-ai').hidden = !ai;
    if (audited) $('#vault-auditor').textContent = chains.vaultAudit;
    $('#v-dep-risk-box').hidden = !!c.testnet;
    $('#v-dep-risk').checked = false;
    $('#v-dep-risk-text').textContent = !audited
      ? 'I understand this vault is not audited and I could lose this money.'
      : ai
        ? 'I understand that an AI audited this vault, not an independent company, and that I could lose this money.'
        : 'I understand that an audit does not remove every risk, and that I could lose this money.';
    $('#v-faucet').hidden = !c.testnet;
    if (c.faucet) $('#v-faucet-link').href = c.faucet;
    $('#v-mint').hidden = !(c.tokens || []).some((t) => t.faucetMint);
    await walletLine().catch(() => {});
    vault = null; // set before readInfo so the trusted list key is right
    const j = await api('GET', `/api/vault/${c.id}?x=1${recQ()}`);
    vault = j.vault || null;
    $('#v-recovered').hidden = !!vault;
    if (j.movedVault) {
      // audit I-1: this account's old vault now belongs to someone else (a recovery handed it over)
      $('#v-create').hidden = true;
      $('#v-has').hidden = true;
      err(
        `Your vault ${j.movedVault} now belongs to ${j.newOwner}: a recovery handed it over. If that was not you, contact your guardians at once.`
      );
      return;
    }
    const pre = vault ? await readInfo() : null;
    if (!vault) {
      limitRows($('#v-limits'), 'new');
      delayOptions($('#v-delay'), minDelayFor(c.id), 0);
      modeHelp();
      ekMode();
    } else await render(pre); // read everything first, then show it
    $('#v-create').hidden = !!vault;
    $('#v-has').hidden = !vault;
  }

  $('#v-recovered').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    try {
      const v = addr($('#v-rec-addr').value, 'Vault address');
      // Audit W10: open a vault this account did not create only with ITS paper key (a scammer's look-alike, or a
      // real vault handed over by someone who keeps its safety roles, would have another paper key).
      const words = $('#v-rec-words').value.trim().toLowerCase().split(/\s+/).join(' ');
      $('#v-rec-words').value = '';
      let pk;
      try {
        pk = ethers.Wallet.fromPhrase(words);
      } catch {
        throw new Error("Type the 12 words of this vault's paper key. Without them the vault is not opened.");
      }
      const st = await api('GET', `/api/vaultstate/${c.id}?vault=${v}`); // the server refuses an address that its factory did not create
      if (String(st.emergencyKey).toLowerCase() !== pk.address.toLowerCase())
        throw new Error(
          "These words are not this vault's paper key. It was not opened. If someone sent you this address, it is probably a scam."
        );
      try {
        localStorage.setItem(recKey(), v);
      } catch {
        /* private mode */
      }
      await load();
      if (!vault) {
        try {
          localStorage.removeItem(recKey());
        } catch {
          /* */
        }
        throw new Error('This vault does not belong to this account (its owner on the blockchain is another address).');
      }
      ok('Your recovered vault is open.');
    } catch (ex) {
      err(explain(ex));
    }
  });

  // ---------------- emergency screen: the paper key (its 12 words never leave this device)
  // Audit W12: the words never stay in the field; the key lives 2 minutes at most and is dropped when the tab is hidden.
  let paper = null;
  let paperUntil = 0;
  const dropPaper = () => {
    paper = null;
    paperUntil = 0;
    const st = $('#e-state');
    if (st) st.hidden = true;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) dropPaper();
  });
  window.addEventListener('pagehide', dropPaper);
  const paperKey = () => {
    if (!paper || Date.now() > paperUntil) {
      dropPaper();
      throw new Error('For your safety the paper key was forgotten. Type the 12 words again.');
    }
    return paper;
  };
  async function openEmergency(keep) {
    if (!keep) {
      err('');
      ok('');
    }
    const v = addr($('#e-vault').value, 'Vault address');
    if (!keep || !paper) {
      const words = $('#e-words').value.trim().toLowerCase().split(/\s+/).join(' ');
      $('#e-words').value = ''; // never leave the words on screen
      try {
        paper = ethers.Wallet.fromPhrase(words);
      } catch {
        paper = null;
        throw new Error('These are not 12 valid words. Check the spelling, one space between words.');
      }
      paperUntil = Date.now() + 2 * 60_000;
    }
    const w = paperKey();
    const s = await api('GET', `/api/vaultstate/${c.id}?vault=${v}`);
    if (s.emergencyKey.toLowerCase() !== w.address.toLowerCase()) {
      dropPaper();
      throw new Error('These 12 words are not the paper key of this vault. Nothing was sent.');
    }
    $('#e-state').hidden = false;
    $('#e-addr').textContent = w.address;
    const gas = BigInt(await rpc('eth_getBalance', [w.address, 'latest']));
    $('#e-gas').textContent =
      gas > 0n
        ? `It has ${fmtUnits(gas, 18, 6)} ${c.symbol} for fees.`
        : `It has no ${c.symbol} for fees yet: send a little ${c.symbol} to this address first.`;
    $('#e-summary').textContent =
      `${s.frozen ? 'Frozen.' : 'Active.'} ${s.guardians.length} guardian(s), ${s.threshold} needed. Owner: ${s.owner}.`;
    const vc = (fn, args = []) => ({ to: v, data: VAULT.encodeFunctionData(fn, args) });
    const go = (label, cls, call, msg) => {
      const b = el('button', `btn btn-sm ${cls}`, label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        err('');
        b.disabled = true;
        try {
          await run([call], null, paperKey());
          ok(msg);
          await openEmergency(true);
        } catch (ex) {
          err(explain(ex));
        } finally {
          b.disabled = false;
        }
      });
      return b;
    };
    const list = [];
    for (const it of safetyItems(s.safety || {}, s.now, 'paper')) {
      const li = el('li');
      li.append(el('span', '', it.text));
      const row = el('div', 'cta-row');
      if (it.kind === 'exit') row.append(go('Cancel my exit', 'btn-ghost', vc('cancelEmergencyExit'), 'Exit cancelled.'));
      if (it.kind === 'rec' && !it.rc.backed)
        row.append(
          go(
            'This is my new phone: back it',
            'btn-safe',
            vc('backRecovery', [it.rc.newOwner]),
            'Recovery backed: a thief can no longer cancel it.'
          )
        );
      if (it.kind === 'rec') row.append(go('Not me: cancel it', 'btn-danger', vc('cancelRecovery'), 'Recovery cancelled.'));
      if (it.kind === 'gc') row.append(go('Not me: cancel it', 'btn-danger', vc('cancelGuardianChange'), 'Guardian change cancelled.'));
      li.append(row);
      list.push(li);
    }
    for (const it of laterItems(s.later || {}, s.now)) {
      const li = el('li');
      li.append(el('span', '', it.text));
      const lc = laterCall(it);
      if (lc) {
        const row = el('div', 'cta-row');
        row.append(go(it.kind === 'swap' ? 'Not me: cancel this swap' : 'Not me: remove it', 'btn-danger', vc(lc[0], lc[1]), lc[2]));
        li.append(row);
      }
      list.push(li);
    }
    const eh = heldHeader(s.held, s.heldTruncated, fmt);
    if (eh) list.unshift(eh);
    for (const t of s.held) {
      const a = assetOf(t.token);
      const li = el('li');
      li.append(el('span', '', `Waiting withdrawal #${t.id}: ${fmt(BigInt(t.amount), a)} to `), el('span', 'mono', t.to));
      const row = el('div', 'cta-row');
      row.append(go('Not me: cancel it', 'btn-danger', vc('cancel', [t.id]), `Withdrawal #${t.id} cancelled.`));
      li.append(row);
      list.push(li);
    }
    $('#e-list').replaceChildren(...(list.length ? list : [el('li', 'muted', 'Nothing is waiting on this vault.')]));
    $('#e-howto').textContent =
      `Without Fort Wallet: from any wallet holding the paper key, call the vault ${v} on ${c.name}. freeze() stops sends for 7 days, cancel(id) stops a waiting withdrawal, startEmergencyExit(safe address) moves everything after 7 days.`;
    $('#e-exit').onclick = async (ev) => {
      err('');
      ev.target.disabled = true;
      try {
        const to = addr($('#e-exit-to').value, 'Safe address');
        await run([vc('startEmergencyExit', [to])], null, paperKey());
        ok('Emergency exit started: everything leaves in 7 days. Ask your guardians to back it so nobody can cancel it.');
        await openEmergency(true);
      } catch (ex) {
        err(explain(ex));
      } finally {
        ev.target.disabled = false;
      }
    };
    $('#e-freeze').onclick = async (ev) => {
      err('');
      ev.target.disabled = true;
      try {
        await run([vc('freeze')], null, paperKey());
        ok('The vault is frozen for 7 days.');
        await openEmergency(true);
      } catch (ex) {
        err(explain(ex));
      } finally {
        ev.target.disabled = false;
      }
    };
  }
  $('#e-open').addEventListener('click', () => openEmergency().catch((ex) => err(explain(ex))));

  document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', modeHelp));
  // the "no guardian" warning appears as soon as all guardian fields are empty, and hides once one is filled
  const guardFields = () => ['#v-g1', '#v-g2', '#v-g3'].every((x) => !$(x).value.trim());
  const syncThreshold = () => {
    const n = ['#v-g1', '#v-g2', '#v-g3'].filter((x) => $(x).value.trim()).length;
    const t = $('#v-threshold');
    if (n === 0) {
      t.value = '0';
      $('#v-noguard-box').hidden = false;
    } else {
      $('#v-noguard-box').hidden = true;
      if (Number(t.value) === 0) t.value = '1';
      if (Number(t.value) > n) t.value = String(n);
    }
  };
  for (const x of ['#v-g1', '#v-g2', '#v-g3']) $(x).addEventListener('input', syncThreshold);
  $('#v-threshold').addEventListener('change', () => {
    const n = ['#v-g1', '#v-g2', '#v-g3'].filter((x) => $(x).value.trim()).length;
    if ($('#v-threshold').value === '0') {
      if (n)
        err('You entered guardians: with guardians, at least 1 is needed to recover the vault. Clear the guardian fields to have none.');
      $('#v-noguard-box').hidden = false;
    } else if (!n) err('Enter at least that many guardian addresses above first, or choose 0 (no guardian).');
  });
  document.querySelectorAll('input[name=ekmode]').forEach((r) => r.addEventListener('change', ekMode));

  (async () => {
    [me, chains] = await Promise.all([api('GET', '/api/me'), getChains()]);
    const ids = Object.keys(chains.vaults || {}).map(Number);
    if (!ids.length) {
      $('#vault-off').hidden = false;
      $('#vault-beta').hidden = true;
      return;
    }
    $('#vault-main').hidden = false;
    const nets = chains.chains.filter((x) => ids.includes(x.id));
    $('#v-network').replaceChildren(
      ...nets.map((x) => {
        const o = el(
          'option',
          '',
          x.testnet
            ? `${x.name} (test)`
            : chains.vaultAudit
              ? `${x.name} · real money · audited by ${chains.vaultAudit.split(',')[0]}`
              : `${x.name} · REAL MONEY (unaudited)`
        );
        o.value = String(x.id);
        return o;
      })
    );
    $('#v-network').addEventListener('change', () => load().catch((e) => err(explain(e))));
    FW.decorateSelect($('#v-network'), (v) => FW.netUrl(chains.chains.find((x) => x.id === Number(v))));
    for (const s of ['#v-dep-asset', '#v-send-asset'])
      FW.decorateSelect($(s), (v, o) => (c && v ? FW.tokenUrl(c.id, v === ZERO ? 'native' : v, o.textContent) : null));
    const qs = new URLSearchParams(location.search);
    if (qs.get('chain') && nets.some((x) => x.id === Number(qs.get('chain')))) $('#v-network').value = qs.get('chain');
    const gv = qs.get('guardian');
    const ap = qs.get('approve');
    if (qs.get('emergency') === '1') {
      emergencyMode = true;
      c = chains.chains.find((x) => x.id === Number($('#v-network').value));
      $('#v-emerg').hidden = false;
      $('#v-network').addEventListener('change', () => {
        c = chains.chains.find((x) => x.id === Number($('#v-network').value));
      });
      if (qs.get('vault') && /^0x[0-9a-fA-F]{40}$/.test(qs.get('vault'))) {
        // Audit W10: an address from a link is never used silently
        $('#e-vault').value = qs.get('vault');
        $('#e-linkwarn').hidden = false;
        $('#e-linkaddr').textContent = qs.get('vault');
      }
      return;
    }
    if (gv && /^0x[0-9a-fA-F]{40}$/.test(gv)) {
      c = chains.chains.find((x) => x.id === Number($('#v-network').value));
      $('#v-network').disabled = true;
      await walletLine().catch(() => {});
      const tx = qs.get('tx');
      const lim = qs.get('limits');
      const setReq =
        qs.get('delay') === '1'
          ? 'delay=1'
          : qs.get('newaddr') === '1'
            ? 'newaddr=1'
            : lim && /^0x[0-9a-fA-F]{40}$/.test(lim)
              ? `limits=${lim}`
              : null;
      await loadGuardian(
        gv,
        ap && /^0x[0-9a-fA-F]{40}$/.test(ap) ? ethers.getAddress(ap.toLowerCase()) : null,
        tx && /^\d{1,9}$/.test(tx) ? Number(tx) : null,
        setReq
      );
      return;
    }
    await load();
    // back on this tab (e.g. after a guardian approved): show the new state
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && vault) render().catch(() => {});
    });
  })().catch((e) => err(explain(e)));
})();
