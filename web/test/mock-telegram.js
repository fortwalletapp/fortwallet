'use strict';
// A stand-in for the public pages of Telegram (t.me/s/<channel>), written as Telegram writes them. The tests choose what the channels say.   node test/mock-telegram.js 8886
// POST /say { channel, no, text, min, html, from } adds or changes a message (min: minutes ago), POST /gone { channel, no } deletes it, POST /down { channel, code } breaks a channel
const http = require('node:http');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function makeTelegram() {
  const said = new Map();
  const down = new Map();
  const seen = [];
  const say = ({ channel, no, text, min = 0, html, from, at }) => {
    const m = said.get(channel) || new Map();
    m.set(no, { html: html || esc(text).replace(/\n/g, '<br/>'), at: at || new Date(Date.now() - min * 60_000).toISOString(), from });
    said.set(channel, m);
  };
  const gone = ({ channel, no }) => {
    const m = said.get(channel);
    if (m) m.delete(no);
  };
  const page = (c) =>
    `<!DOCTYPE html><html><head><title>${c}</title></head><body><main>${[...(said.get(c) || new Map())]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([no, m]) =>
          `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="${c}/${no}" data-view="x"><div class="tgme_widget_message_bubble">${m.from ? `<div class="tgme_widget_message_forwarded_from accent_color">Forwarded from <a href="https://t.me/${m.from}">${m.from}</a></div>` : ''}<div class="tgme_widget_message_text js-message_text" dir="auto">${m.html}</div><div class="tgme_widget_message_footer"><a class="tgme_widget_message_date" href="https://t.me/${c}/${no}"><time datetime="${m.at}" class="time">10:00</time></a></div></div></div></div>`
      )
      .join('')}</main></body></html>`;
  const server = http.createServer((q, r) => {
    let b = '';
    q.on('data', (x) => {
      b += x;
    });
    q.on('end', () => {
      const j = b ? JSON.parse(b) : {};
      const ok = () => {
        r.writeHead(200, { 'Content-Type': 'application/json' });
        r.end('{}');
      };
      if (q.url === '/say') {
        say(j);
        return ok();
      }
      if (q.url === '/gone') {
        gone(j);
        return ok();
      }
      if (q.url === '/down') {
        if (j.code) down.set(j.channel, j.code);
        else down.delete(j.channel);
        return ok();
      }
      const c = (/^\/s\/(\w+)$/.exec(q.url) || [])[1];
      seen.push(c);
      if (!c || down.has(c)) {
        r.writeHead(down.get(c) || 404);
        return r.end();
      }
      r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return r.end(page(c));
    });
  });
  return { server, say, gone, down, seen };
}
/** what the channels say at the start of the browser test */
const START = [
  {
    channel: 'WatcherGuru',
    no: 10,
    min: 4,
    text: 'JUST IN: 🇺🇸 Bitcoin rises above $91,000 for the first time this month.\n\n@WatcherGuru',
  },
  { channel: 'WatcherGuru', no: 9, min: 9, text: 'JUST IN: The president says a new chip will be banned.\n\n@WatcherGuru' },
  {
    channel: 'cointelegraph',
    no: 20,
    min: 12,
    text: '🇺🇸 NOW: The SEC approves the first staking fund for Ethereum, after two years of talks.\n\nThe fund opens on Monday with 12 million dollars of $ETH.',
  },
  {
    channel: 'the_block_crypto',
    no: 5,
    min: 25,
    text: 'SEC approves first Ethereum staking fund after two years of talks\n\nhttps://www.example.com/story',
  },
  {
    channel: 'whale_alert_io',
    no: 7,
    min: 31,
    text: '🚨 🚨 5,000 $BTC (455,000,000 USD) transferred from unknown wallet to Coinbase\n\nDetails',
  },
  { channel: 'whale_alert_io', no: 6, min: 33, text: '🚨 100 $BTC (9,100,000 USD) transferred from unknown wallet to Coinbase\n\nDetails' },
  {
    channel: 'CoinDeskGlobal',
    no: 3,
    min: 50,
    text: 'A small exchange was hacked for $12 million in stablecoins\n\nIt says that every client will be paid back.',
  },
  { channel: 'CoinDeskGlobal', no: 2, min: 51, text: 'Crypto giveaway: win $500 in BTC, claim your reward now' },
  { channel: 'DecryptNews', no: 1, min: 70, text: 'Bitcoin code <img src=x onerror=alert(1)> is not run here, says a crypto test' },
  { channel: 'cryptobriefing', no: 4, min: 26 * 60, text: 'Solana reaches a new record of 4,000 transactions per second on its network' },
  { channel: 'CryptoSlateNews', no: 1, min: 80 * 60, text: 'Bitcoin news that is older than three days and must not be shown' },
  ...Array.from({ length: 14 }, (x, i) => ({
    channel: 'wublockchainenglish',
    no: 100 + i,
    min: 120 + i * 37,
    text: `Company number ${i + 1} adds ${(i + 2) * 137} Bitcoin to its reserve, story ${'abcdefghijklmn'[i].repeat(5)}\n\nIt now holds ${(i + 3) * 1000} BTC. Its price is $${i + 60},000 on average.`,
  })),
];
if (require.main === module) {
  const T = makeTelegram();
  for (const m of START) T.say(m);
  T.server.listen(Number(process.argv[2]) || 8886, '127.0.0.1');
}
module.exports = { makeTelegram, START };
