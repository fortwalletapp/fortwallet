'use strict';
// The photo of somebody who shows their trades to everybody: anyone may see it, with or without an account. The photos of the others stay where they are (lib/people.js, members only).
function mountFaces(app, { db, fail }) {
  const q = db.prepare(
    'SELECT f.jpeg FROM people_photos f JOIN people_shares s ON s.user_id = f.user_id AND s.open = 1 WHERE f.key = ? AND f.hidden = 0'
  );
  app.get('/api/market/face/:key', (req, res) => {
    const p = /^[0-9a-f]{24}$/.test(req.params.key) ? q.get(req.params.key) : null;
    if (!p) return fail(res, 404, 'Not found.');
    return res
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=600',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': 'inline; filename="photo.jpg"',
      })
      .send(Buffer.from(p.jpeg));
  });
}
module.exports = { mountFaces };
