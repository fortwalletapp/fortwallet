'use strict';
// Shared pockets (evm/src/FortPocket.sol): what the pages, the server and the tests have in common. Someone puts money in a contract of its own
// and names the wallets that may take some, each up to a maximum fixed for good. A wallet that takes money signs a request; the server's small
// wallet carries it to the network, and the pocket pays that fee back. Nothing here can move money without the signature of the wallet concerned.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWPocket = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const ERRORS = [
    'Reentered',
    'NotAllowed',
    'NotOnTheList',
    'BadList',
    'BadDate',
    'BadAmount',
    'OverMaximum',
    'FeeTooHigh',
    'BadSignature',
    'TooLate',
    'TooEarly',
    'WrongMoney',
    'TransferFailed',
    'BadToken',
    'NotPaid',
  ].map((e) => `error ${e}()`);
  const ABI = [
    'function open(address token,uint64 backFrom,uint128 feeMost,address[] wallets,uint128[] most,bytes32 salt) payable returns (address)',
    'function openPaid(address token,uint64 backFrom,uint128 feeMost,address[] wallets,uint128[] most,bytes32 salt,uint256 amount,(address token,uint256 amount,address to) price) payable returns (address)',
    'function made(address) view returns (bool)',
    'event Paid(address indexed pocket,address indexed token,address indexed to,uint256 amount)',
    'event Opened(address indexed pocket,address indexed owner,address indexed token,uint256 amount,uint64 backFrom,uint128 feeMost,address[] wallets,uint128[] most)',
    'function take(uint256 amount)',
    'function takeFor(address wallet,uint256 amount,uint256 fee,address feeTo,uint256 deadline,bytes signature)',
    'function takeBack(uint256 amount)',
    'function takeOther(address other)',
    'function held() view returns (uint256)',
    'function walletsOf(address[] list) view returns ((uint128 most,uint128 taken,uint128 fees,uint64 count)[])',
    'function owner() view returns (address)',
    'event Taken(address indexed wallet,uint256 amount,uint256 fee,address feeTo)',
    'event TakenBack(uint256 amount)',
    'event Added(address indexed from,uint256 amount)',
    'function transfer(address to,uint256 amount) returns (bool)',
    'function approve(address spender,uint256 amount) returns (bool)',
    'function allowance(address owner,address spender) view returns (uint256)',
    ...ERRORS,
  ];
  const TYPES = {
    Take: [
      ['wallet', 'address'],
      ['amount', 'uint256'],
      ['fee', 'uint256'],
      ['feeTo', 'address'],
      ['count', 'uint256'],
      ['deadline', 'uint256'],
    ].map(([name, type]) => ({ name, type })),
  };
  const domain = (chainId, pocket) => ({ name: 'Fort Wallet pocket', version: '1', chainId: Number(chainId), verifyingContract: pocket });
  const LIFE = 15 * 60; // seconds a request stays valid
  const LIST = 50; // the longest list that the page accepts (the contract: 200)
  const COIN = '0x0000000000000000000000000000000000000000';
  const min = (a, b) => (a < b ? a : b);
  const low = (a) => String(a || '').toLowerCase();
  /** what a wallet can take now, when the fee comes out of the pocket too */
  const free = (w, held, fee) => {
    const left = BigInt(w.most) - BigInt(w.taken);
    const here = BigInt(held) - BigInt(fee);
    return min(left, here) > 0n ? min(left, here) : 0n;
  };
  /** the money needed for everyone to be able to take their maximum, network fees included */
  const need = (most, feeMost) => most.reduce((n, x) => n + BigInt(x), 0n) + BigInt(feeMost) * BigInt(most.length);
  /** dollars as an amount of a token, rounded up to four figures: nobody reads 12,345.678901234567890123 */
  function worth(dollars, usd, decimals) {
    const n = Math.ceil((dollars / usd) * 1e6);
    if (!Number.isFinite(n) || n <= 0) return null;
    let raw = (BigInt(n) * 10n ** BigInt(decimals)) / 1_000_000n;
    if (raw <= 0n) return null;
    const cut = 10n ** BigInt(Math.max(0, String(raw).length - 4));
    raw = ((raw + cut - 1n) / cut) * cut;
    return raw;
  }
  /** why a line of the list is not good, or null. known: the lines before it */
  function vetAddress(ethers, a, { known = [], token = null } = {}) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return 'This is not an EVM address. It starts with 0x and has 42 characters.';
    try {
      ethers.getAddress(a);
    } catch {
      return 'This address has a typing mistake. Copy it again.';
    }
    if (/^0x0{38}/.test(a)) return 'Nobody holds this address.';
    if (token && low(a) === low(token)) return 'This is the address of a token, not of a wallet.';
    if (known.some((k) => low(k) === low(a))) return 'This address is already in the list.';
    return null;
  }
  /** a list pasted from elsewhere: one address per line, then an amount and a name if one likes. -> [{ address, amount, label }] */
  function readList(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const m = /0x[0-9a-fA-F]{6,}|(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![0-9A-Za-z])/.exec(l);
        if (!m) return { address: l.slice(0, 60), amount: '', label: '' };
        const rest = `${l.slice(0, m.index)} ${l.slice(m.index + m[0].length)}`;
        const n = /(?:^|[\s;,\t$])(\d+(?:[.,]\d+)?)(?=$|[\s;,\t$])/.exec(rest);
        const label = rest
          .replace(n ? n[1] : '', ' ')
          .replace(/\b(USDG|USDC|USDT|ETH|BNB|SOL)\b/gi, ' ')
          .replace(/[;,\t$|]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return { address: m[0], amount: n ? n[1] : '', label: label.slice(0, 24) };
      });
  }
  // What someone reads, ticks and signs before they use shared pockets, while this is a test. The page shows these very words and signs them, and the
  // server builds them again to check the signature: nobody can sign something else than what they saw. A new text: a new VERSION, and it is asked again
  const VERSION = 2;
  const SAY = {
    en: [
      'Fort Wallet: shared pockets, test version',
      'This is a test, on a few networks only. I will use small amounts, that I can afford to lose.',
      'The contracts are new. They were tested and reviewed by an AI, not by an independent company. A mistake in them could make me lose the money of a pocket.',
      'The wallets on a list can take their maximum at any time. The person who opened the pocket can take back what is left.',
      'I use shared pockets at my own risk. Fort Wallet cannot give this money back, block it or recover it.',
      'I accept this risk.',
      'Wallet',
      'Date',
    ],
    es: [
      'Fort Wallet: bolsillos compartidos, versión de prueba',
      'Es una prueba, solo en algunas redes. Usaré cantidades pequeñas, que puedo permitirme perder.',
      'Los contratos son nuevos. Los probó y los revisó una IA, no una empresa independiente. Un error en ellos podría hacerme perder el dinero de un bolsillo.',
      'Las wallets de una lista pueden retirar su máximo en cualquier momento. Quien abrió el bolsillo puede recuperar lo que queda.',
      'Uso los bolsillos compartidos por mi cuenta y riesgo. Fort Wallet no puede devolver, bloquear ni recuperar este dinero.',
      'Acepto este riesgo.',
      'Wallet',
      'Fecha',
    ],
    it: [
      'Fort Wallet: tasche condivise, versione di prova',
      'È una prova, solo su alcune reti. Userò piccole somme, che posso permettermi di perdere.',
      "I contratti sono nuovi. Sono stati testati e controllati da un'IA, non da un'azienda indipendente. Un errore al loro interno potrebbe farmi perdere il denaro di una tasca.",
      'I wallet di una lista possono prelevare il loro massimo in qualsiasi momento. Chi ha aperto la tasca può riprendere ciò che resta.',
      'Uso le tasche condivise a mio rischio. Fort Wallet non può restituire, bloccare né recuperare questo denaro.',
      'Accetto questo rischio.',
      'Wallet',
      'Data',
    ],
    zh: [
      'Fort Wallet：共享口袋（测试版）',
      '这是测试版，仅在少数网络上提供。我只会使用小额资金，即使损失也能承受。',
      '合约是新的，由 AI 测试和审查，没有经过独立公司审查。合约中的错误可能让我损失口袋里的资金。',
      '名单上的钱包可以随时领取各自的最高额度。开启口袋的人可以收回剩余的资金。',
      '我使用共享口袋，风险自负。Fort Wallet 无法退还、冻结或找回这些资金。',
      '我接受此风险。',
      '钱包',
      '日期',
    ],
  };
  /** { title, points, accept } to show, and the exact text to sign. address: the main wallet of the account; at: milliseconds */
  function terms(lang, address, at) {
    const [title, a, b, c, d, accept, wallet, date] = SAY[lang] || SAY.en;
    const points = [a, b, c, d];
    const day = `${new Date(at).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
    return {
      title,
      points,
      accept,
      text: [
        title,
        '',
        ...points.map((x, i) => `${i + 1}. ${x}`),
        '',
        accept,
        `${wallet}: ${address}`,
        `${date}: ${day}`,
        `(${VERSION}-${SAY[lang] ? lang : 'en'})`,
      ].join('\n'),
    };
  }
  return { ABI, TYPES, LIFE, LIST, COIN, VERSION, LANGS: Object.keys(SAY), domain, free, need, worth, vetAddress, readList, terms };
});
