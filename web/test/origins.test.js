const { test } = require('node:test');
const assert = require('node:assert');
const { allowedOrigins, createApp } = require('../server');

const EDGE = 'fiekojmpjdeaopllobmbjjfojehjkjmd';

test('origins: site addresses and extension ids are merged', () => {
  const o = allowedOrigins({
    ALLOWED_ORIGINS: 'https://www.fortwallet.app,https://fortwallet.app',
    EXTENSION_IDS: ` ${EDGE} , chrome-extension://gdafdpjnngjmcpghhbmfcbannmokjgpe/`,
  });
  assert.deepStrictEqual(o, [
    'https://www.fortwallet.app',
    'https://fortwallet.app',
    `chrome-extension://${EDGE}`,
    'chrome-extension://gdafdpjnngjmcpghhbmfcbannmokjgpe',
  ]);
});

test('origins: anything that is not an extension id is ignored (no wildcard)', () => {
  const o = allowedOrigins({
    EXTENSION_IDS: '*,someone@example.com,abc,FIEKOJMPJDEAOPLLOBMBJJFOJEHJKJMD,zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
  });
  assert.deepStrictEqual(o, []);
});

test('origins: the API accepts POST from a listed extension and refuses any other', async () => {
  const app = createApp({ dev: true, dbFile: ':memory:', origins: allowedOrigins({ EXTENSION_IDS: EDGE }) });
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/login`;
  const post = (origin) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' }).then(async (r) => [
      r.status,
      (await r.json()).error,
    ]);
  try {
    const ok = await post(`chrome-extension://${EDGE}`);
    assert.notStrictEqual(ok[1], 'Request blocked.');
    assert.deepStrictEqual(await post('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), [403, 'Request blocked.']);
  } finally {
    srv.close();
  }
});
