'use strict';
// How many people come to the site: a number for the owner of the site, and for nobody else.
//   - No cookie, no script, no other company, and nobody is followed: a visitor is a mark made from their connection and their browser with a secret
//     that changes every day. At the end of the day, the marks and the secret are deleted; only the count stays. Nobody can say afterwards who came,
//     not even us, and someone who comes on two days counts once on each.
//   - Programs are left out as far as they say what they are: search engines, previews of links, monitors.
const crypto = require('node:crypto');
const S = require('./security');
const BOT =
  /bot|crawl|spider|slurp|preview|monitor|uptime|fetch|curl|wget|python|java\/|go-http|okhttp|axios|headless|lighthouse|scan|facebookexternal|^whatsapp|embedly|validator|archiver|node\b/i;
const NOW = 5 * 60_000;
const PER_PLACE = 40;
const MOST = 300_000; // "on the site now"; new marks a day from one connection (a program that changes its name at each page), and in all
function makeVisits(db, { now = () => Date.now(), zone = process.env.VISITS_TZ || 'Europe/Paris' } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS visit_days ( day TEXT PRIMARY KEY, people INTEGER NOT NULL DEFAULT 0, members INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0 );
    CREATE TABLE IF NOT EXISTS visit_marks ( mark TEXT PRIMARY KEY ) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS visit_secret ( day TEXT PRIMARY KEY, secret TEXT NOT NULL );`);
  let format;
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', dateStyle: 'short' });
  }
  const dayOf = (t) => format.format(new Date(t));
  const q = {
    secret: db.prepare('SELECT day, secret FROM visit_secret WHERE day = ?'),
    clear: db.prepare('DELETE FROM visit_marks'),
    forget: db.prepare('DELETE FROM visit_secret'),
    keep: db.prepare('INSERT INTO visit_secret (day, secret) VALUES (?, ?)'),
    mark: db.prepare('INSERT OR IGNORE INTO visit_marks (mark) VALUES (?)'),
    many: db.prepare('SELECT COUNT(*) n FROM visit_marks'),
    start: db.prepare('INSERT OR IGNORE INTO visit_days (day) VALUES (?)'),
    add: db.prepare('UPDATE visit_days SET people = people + ?, members = members + ?, views = views + 1 WHERE day = ?'),
    days: db.prepare('SELECT * FROM visit_days ORDER BY day DESC LIMIT 30'),
    all: db.prepare('SELECT COALESCE(SUM(people), 0) people, COALESCE(SUM(views), 0) views, MIN(day) since FROM visit_days'),
  };
  let today = null;
  const places = new Map();
  const here = new Map();
  let marks = 0;
  /** the first page of a day: what was known of the day before is deleted */
  function day() {
    const d = dayOf(now());
    if (today && today.day === d) return today;
    let s = q.secret.get(d);
    if (!s) {
      q.clear.run();
      q.forget.run();
      s = { day: d, secret: crypto.randomBytes(32).toString('hex') };
      q.keep.run(d, s.secret);
    }
    q.start.run(d);
    places.clear();
    marks = q.many.get().n;
    today = s;
    return s;
  }
  const isPerson = (req) => {
    const ua = String(req.get('user-agent') || '');
    if (
      req.method !== 'GET' ||
      ua.length < 20 ||
      BOT.test(ua) ||
      /prefetch|prerender/i.test(`${req.get('sec-purpose') || ''} ${req.get('purpose') || ''}`)
    )
      return false;
    const to = req.get('sec-fetch-dest');
    return to ? to === 'document' || to === 'iframe' : !!req.get('accept-language');
  };
  /** a page was sent to somebody. It never stops a page from being sent */
  function see(req) {
    try {
      if (!isPerson(req)) return;
      const d = day();
      const make = (kind, x) => crypto.createHmac('sha256', d.secret).update(`${kind}|${x}`).digest('hex').slice(0, 24);
      const place = S.net(req.ip);
      const m = make('v', `${place}|${req.get('user-agent')}`);
      if (here.size > 20_000) here.clear();
      const before = here.has(m);
      here.set(m, now());
      const p = make('p', place);
      const n = places.get(p) || 0;
      let person = 0;
      if (!before && n < PER_PLACE && marks < MOST && q.mark.run(m).changes) {
        person = 1;
        marks += 1;
        places.set(p, n + 1);
      }
      let member = 0;
      if (req.account && q.mark.run(make('m', req.account.id)).changes) {
        member = 1;
        marks += 1;
      }
      q.add.run(person, member, d.day);
    } catch (e) {
      console.error(`visits: ${e.message}`);
    }
  }
  /** the numbers, for the owner. days: the last 30, the oldest first, with a zero for a day without anybody */
  function sums() {
    day();
    const t = now();
    for (const [k, at] of here) if (t - at > NOW) here.delete(k);
    const by = new Map(q.days.all().map((r) => [r.day, r]));
    const none = { people: 0, members: 0, views: 0 };
    const days = [];
    for (let i = 29; i >= 0; i -= 1) {
      const d = dayOf(t - i * 86_400_000);
      days.push({ day: d, people: (by.get(d) || none).people, members: (by.get(d) || none).members, views: (by.get(d) || none).views });
    }
    const sum = (n, k) => days.slice(-n).reduce((s, x) => s + x[k], 0);
    const all = q.all.get();
    return {
      now: here.size,
      today: days[29],
      yesterday: days[28],
      week: sum(7, 'people'),
      month: sum(30, 'people'),
      all: all.people,
      views: all.views,
      since: all.since,
      days,
    };
  }
  return { see, sums };
}
module.exports = { makeVisits };
