'use strict';
// Reads an address of the web that a stranger gave: the card of an agent that wants to connect (lib/agents/oauth.js), or a page that an agent wants to pay for (lib/agents/web.js). The same care as
// for the networks that people type (lib/saferpc.js): https only, the name has to lead to the public internet and the connection goes to that very place, a short time, a small answer. A page that
// sends elsewhere is followed three times at most, and looked at again each time; never when something was paid.
const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns');
const net = require('node:net');
const { publicIp } = require('../saferpc');
const localOk = () => process.env.FW_TEST_LOCAL_RPC === '1'; // for the tests only
const no = (m) => Object.assign(new Error(m), { user: true });
function vet(text) {
  let u;
  try {
    u = new URL(String(text || '').trim());
  } catch {
    throw no('This is not an address of the web. It starts with https://');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (localOk() && u.protocol === 'http:' && host === '127.0.0.1') return u;
  if (u.protocol !== 'https:') throw no('This address has to start with https://');
  if (u.username || u.password) throw no('This address cannot contain a user name or a password.');
  if (u.href.length > 2000) throw no('This address is too long.');
  const port = Number(u.port || 443);
  if (port !== 443 && port < 1024) throw no('This port is not allowed.');
  if (net.isIP(host) ? !publicIp(host) : !/\./.test(host) || /(^|\.)(localhost|local|internal|lan|home|corp|arpa)\.?$/i.test(host))
    throw no('This address is not on the public internet.');
  return u;
}
function lookup(host, opts, cb) {
  dns.lookup(host, { all: true, verbatim: true }, (e, list) => {
    if (e) return cb(e);
    if (!list.length || !list.every((x) => publicIp(x.address))) return cb(Object.assign(new Error('not public'), { code: 'EPRIVATE' }));
    return opts && opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}
/** one question. -> { status, headers, body, url, cut } */
function once(url, { method = 'GET', headers = {}, body = null, most = 200_000, ms = 15_000 } = {}) {
  return new Promise((ok, bad) => {
    let u;
    try {
      u = vet(url);
    } catch (e) {
      bad(e);
      return;
    }
    const plain = u.protocol === 'http:';
    let over = false;
    const end = (e) => {
      if (!over) {
        over = true;
        clearTimeout(t);
        bad(e);
      }
    };
    let req = null;
    const t = setTimeout(() => {
      end(no('This page did not answer in time.'));
      if (req) req.destroy();
    }, ms);
    req = (plain ? http : https).request(
      u,
      {
        method,
        agent: false,
        maxHeaderSize: 32_768,
        ...(plain ? {} : { lookup }),
        headers: {
          'User-Agent': 'FortWallet-Agent/1.0 (+https://www.fortwallet.app/agents)',
          Accept: 'application/json, text/html;q=0.9, text/plain;q=0.9, */*;q=0.5',
          'Accept-Encoding': 'identity',
          ...headers,
          ...(body === null ? {} : { 'Content-Length': Buffer.byteLength(body) }),
        },
      },
      (res) => {
        const parts = [];
        let size = 0;
        let cut = false;
        const done = () => {
          if (over) return;
          over = true;
          clearTimeout(t);
          ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8'), url: u.href, cut });
        };
        res.on('data', (d) => {
          if (cut) return;
          size += d.length;
          if (size > most) {
            cut = true;
            parts.push(d.subarray(0, d.length - (size - most)));
            done();
            req.destroy();
            return;
          }
          parts.push(d);
        });
        res.on('end', done);
        res.on('error', () => end(no('This page stopped in the middle of its answer.')));
      }
    );
    req.on('error', () => end(no('This page does not answer.')));
    if (body !== null) req.write(body);
    req.end();
  });
}
async function read(url, opts = {}) {
  let at = url;
  for (let i = 0; ; i += 1) {
    const r = await once(at, opts);
    if (![301, 302, 303, 307, 308].includes(r.status) || !r.headers.location) return r;
    if (i >= 3 || (opts.method && opts.method !== 'GET')) throw no('This page sends elsewhere.');
    at = new URL(r.headers.location, at).href;
  }
}
module.exports = { vet, once, read };
