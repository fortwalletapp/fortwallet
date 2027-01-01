'use strict';
// Where trading with real money is closed, and why. Perpetual contracts are leveraged products: in many countries only a licensed firm may offer them to the public, and Fort Wallet has no
// such licence (the AMF's decision of 19 November 2026 for France, the national measures on CFDs that ESMA recalled on 24 February 2026 for the European Union, the FCA's ban of 2021 for the
// United Kingdom, Hyperliquid's own terms for the United States and Ontario).
//   - One says where one lives, and that is what counts (chosen by the owner on 30 Dec 2026: nothing more while the site is young). PERPS_IP=1 adds a second check: the country of the connection,
//     read here in a table kept on this server (geo-land.bin.gz), must be open too. Nothing is sent anywhere, and only the country that was chosen is kept.
//   - Two lists: an order signed by hand (HAND), and the automatic bot, which trades by itself and is closed in more places (BOT). Everywhere, one can look at the prices and play with paper money.
//   - The same leverage as on Hyperliquid, except for those who live in the European Economic Area: there, the national measures on CFDs keep private persons to 2 on a crypto (PERPS_LEV_EU).
//   - The owner of the site changes them in web/.env (PERPS_BLOCKED, PERPS_BOT_BLOCKED: codes of two letters, with commas), with the advice of a lawyer. "none" empties a list.
// The lists are not legal advice, and they do not replace a licence.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const net = require('node:net');
const EEA = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE'.split(' ');
const SANCTIONS = ['CU', 'IR', 'KP', 'SY', 'RU', 'BY'];
const HAND = ['US', 'CA', 'GB', 'FR', 'BE', ...SANCTIONS];
const BOT = [...new Set([...HAND, ...EEA])];
let G = null;
const v4of = (ip) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);
function table() {
  if (G) return G;
  try {
    const b = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '..', 'geo-land.bin.gz')));
    const n = b.readUInt16BE(0);
    const n4 = b.readUInt32BE(2);
    const n6 = b.readUInt32BE(6);
    const names = b.subarray(10, 10 + n * 2).toString('latin1');
    G = { b, n4, n6, o4: 10 + n * 2, o6: 10 + n * 2 + n4 * 5, name: (i) => (i ? names.slice(i * 2, i * 2 + 2) : null) };
  } catch {
    G = { b: null };
  }
  return G;
}
/** the first 48 bits of an IPv6 address */ function v6top(ip) {
  const [a, b] = ip.split('::');
  const h = a ? a.split(':') : [];
  const t = b ? b.split(':') : [];
  const all = b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length - (ip.includes('.') ? 1 : 0))).fill('0'), ...t];
  return all.slice(0, 3).reduce((n, x) => n * 65536 + (parseInt(x || '0', 16) || 0), 0);
}
/** the country of an address, in two letters, or null when nobody knows (a local network, for example) */
function landOf(raw) {
  const ip = String(raw || '')
    .replace(/^::ffff:(?=\d+\.)/i, '')
    .replace(/%.*$/, '');
  const kind = net.isIP(ip);
  const g = table();
  if (!kind || !g.b) return null;
  const four = kind === 4;
  const x = four ? v4of(ip) : v6top(ip);
  const n = four ? g.n4 : g.n6;
  const at = (i) => (four ? g.b.readUInt32BE(g.o4 + i * 5) : g.b.readUIntBE(g.o6 + i * 7, 6));
  let lo = 0;
  let hi = n - 1;
  if (!n || x < at(0)) return null;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (at(m) <= x) lo = m;
    else hi = m - 1;
  }
  return g.name(four ? g.b[g.o4 + lo * 5 + 4] : g.b[g.o6 + lo * 7 + 6]);
}
const listOf = (v, d) => {
  const s = String(v ?? '').trim();
  if (!s) return d;
  if (/^none$/i.test(s)) return [];
  return [
    ...new Set(
      s
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter((x) => /^[A-Z]{2}$/.test(x))
    ),
  ];
};
/** the names of the countries in the language of the page: a browser and Node both know them */
const nameIn = (code, lang = 'en') => {
  try {
    return new Intl.DisplayNames([lang === 'zh' ? 'zh-Hans' : lang], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
};
/** all the countries that one can choose */
const ALL =
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' '
  );
/* the territories of France and of the United States follow them */ const WITH = {
  GP: 'FR',
  MQ: 'FR',
  GF: 'FR',
  RE: 'FR',
  YT: 'FR',
  PM: 'FR',
  WF: 'FR',
  NC: 'FR',
  PF: 'FR',
  MF: 'FR',
  BL: 'FR',
  PR: 'US',
  GU: 'US',
  VI: 'US',
  AS: 'US',
  MP: 'US',
  UM: 'US',
  JE: 'GB',
  GG: 'GB',
  IM: 'GB',
  GI: 'GB',
  AX: 'FI',
  SJ: 'NO',
};
/** does the law of the European Union on leverage count for somebody who lives there? */ const inEea = (c) =>
  !!c && (EEA.includes(c) || EEA.includes(WITH[c]));
/** the highest leverage of this site, in the words of its pages: "and the leverage …" */
const levSay = (env = process.env) => {
  const { levOf } = require('../../public/js/perplib');
  const top = levOf(env.PERPS_LEV);
  const eu = Math.min(top, levOf(env.PERPS_LEV_EU, 2));
  return `${top >= 40 ? 'goes up to the maximum of Hyperliquid for each market, 40 on BTC' : `stops at ${top}`}${eu < top ? `, and stops at ${eu} for those who live in the European Union` : ''}`;
};
function makeLand(env = process.env) {
  const hand = listOf(env.PERPS_BLOCKED, HAND);
  const bot = [...new Set([...hand, ...listOf(env.PERPS_BOT_BLOCKED, BOT)])];
  const shut = (l, c) => !!c && (l.includes(c) || l.includes(WITH[c]));
  return {
    hand,
    bot,
    ip: env.PERPS_IP === '1' /* is the country of the connection read too? */,
    of: landOf,
    known: (c) => ALL.includes(c),
    /** may this person trade by hand, may their bot trade? here: the country of the connection, says: the one they chose */ allowed: (
      here,
      says
    ) => ({
      hand: !!says && !shut(hand, says) && !shut(hand, here),
      bot: !!says && !shut(bot, says) && !shut(bot, here),
      here: here && (shut(bot, here) ? here : null),
    }),
    shut: (kind, c) => shut(kind === 'bot' ? bot : hand, c),
  };
}
module.exports = { makeLand, landOf, nameIn, inEea, levSay, ALL, HAND, BOT, EEA, WITH };
