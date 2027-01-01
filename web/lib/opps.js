'use strict';
// The page of opportunities (/opportunities, /app/opportunities): the same coin at two prices (lib/spreads.js), and the dollars that can be borrowed or placed (lib/lends.js). It shows and it
// counts; it buys nothing, borrows nothing, and holds no key of any exchange. Nothing is read while nobody looks. OPPS=0 switches it off.
const { makeSpreads, VENUES } = require('./spreads');
const { makeLends } = require('./lends');
const MIN = 60_000;
function mountOpps(
  app,
  { fail, limiter, place, doors = () => ({ shut: async () => null }) /* lib/doors.js */, env = process.env, spreads = null, lends = null }
) {
  if (env.OPPS === '0') return { on: false };
  const S = spreads || makeSpreads({});
  const D = lends || makeLends({});
  const lim = limiter(40, MIN);
  const venue = (v) => ({ name: VENUES[v].name, site: VENUES[v].site, fee: VENUES[v].fee });
  app.get('/api/opps', async (req, res) => {
    const who = place(req);
    if (!lim.check(who)) return fail(res, 429, 'Too many requests. Wait a little, then try again.');
    lim.hit(who);
    res.set('Cache-Control', 'no-store');
    const wait = (p, ms) =>
      Promise.race([
        Promise.resolve(p).catch(() => null),
        new Promise((r) => {
          setTimeout(() => r(null), ms).unref();
        }),
      ]);
    const [s0, d0, door] = await Promise.all([
      wait(S.view(), 12_000),
      wait(D.view(), 12_000),
      doors()
        .shut(req, 'opps', Math.floor(Date.now() / 3_600_000) /* one look lasts an hour */)
        .catch(() => null),
    ]);
    let more = 0;
    const cut = (l) => {
      if (!door || l.length < 2) return l;
      more += l.length - 1;
      return l.slice(0, 1);
    };
    /* a closed door: the first line of each list, and how many there are behind */ const s = s0 && { ...s0, list: cut(s0.list || []) };
    const d = d0 && { ...d0, place: cut(d0.place || []), trips: cut(d0.trips || []) };
    return res.json({
      ...(door ? { door, more } : {}),
      gaps:
        s && s.at
          ? {
              at: s.at,
              seen: s.seen,
              list: s.list.map((x) => ({ ...x, from: venue(x.from), to: venue(x.to) })),
              venues: S.state().map((x) => ({ name: x.venue, ok: x.ok })),
            }
          : null,
      dollars:
        d && d.at
          ? {
              at: d.at,
              place: d.place.map(({ raw, id, ...x }) => x),
              trips: d.trips.map((t) => ({
                ...t,
                keep: { ...t.keep, raw: undefined, id: undefined },
                place: { ...t.place, raw: undefined, id: undefined },
              })),
            }
          : null,
    });
  });
  return { on: true, spreads: S, lends: D };
}
module.exports = { mountOpps };
