'use strict';
// Calls a network address (RPC URL) typed by a user. Our server makes the request, so without care anyone could make it
// reach machines only it can see (machines of the same private network, the cloud provider's metadata service...). The rules:
//   - https only, no user:password, no odd low ports;
//   - the name is resolved here, EVERY address it points to must be public, and the connection goes to that very address
//     (checked inside the connection's own lookup, so a name cannot change its answer between the check and the call);
//   - no redirects, a short time limit, a small answer, and only JSON-RPC answers are passed on.
const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns');
const net = require('node:net');

const MAX = 2 * 1024 * 1024;
const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
])
  blocked.addSubnet(a, p, 'ipv4');
const v6ok = new net.BlockList();
v6ok.addSubnet('2000::', 3, 'ipv6'); // global unicast only...
for (const [a, p] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])
  blocked.addSubnet(a, p, 'ipv6'); // ...minus tunnels and documentation

function publicIp(ip) {
  const f = net.isIP(ip);
  if (f === 4) return !blocked.check(ip, 'ipv4');
  if (f === 6) return v6ok.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6'); // ::1, ::ffff:10.0.0.1, fc00::, fe80:: are outside 2000::/3
  return false;
}
// for the test suites only (a local chain on this machine); the real site never sets it
const localOk = () => process.env.FW_TEST_LOCAL_RPC === '1';

/** The cleaned URL, or an Error with a message for the user. */
function checkUrl(text) {
  const bad = (m) => {
    throw Object.assign(new Error(m), { user: true });
  };
  let u;
  try {
    u = new URL(String(text || '').trim());
  } catch {
    bad('Enter the full network address (RPC URL), starting with https://');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (localOk() && u.protocol === 'http:' && host === '127.0.0.1') return u.href;
  if (u.protocol !== 'https:') bad('The network address (RPC URL) must start with https://');
  if (u.username || u.password) bad('The network address cannot contain a user name or a password.');
  if (u.href.length > 300) bad('This network address is too long.');
  const port = Number(u.port || 443);
  if (port !== 443 && port < 1024) bad('This port is not allowed for a network address.');
  if (net.isIP(host) ? !publicIp(host) : !/\./.test(host) || /(^|\.)(localhost|local|internal|lan|home|corp|arpa)\.?$/i.test(host))
    bad('This network address is not on the public internet.');
  return u.href;
}

function lookup(host, opts, cb) {
  dns.lookup(host, { all: true, verbatim: true }, (e, list) => {
    if (e) return cb(e);
    if (!list.length || !list.every((x) => publicIp(x.address))) return cb(Object.assign(new Error('not public'), { code: 'EPRIVATE' }));
    return opts && opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}

function call(url, method, params = [], timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let href;
    try {
      href = checkUrl(url);
    } catch (e) {
      reject(e);
      return;
    }
    const plain = href.startsWith('http:');
    const down = () => Object.assign(new Error('The network did not answer.'), { transport: true });
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const req = (plain ? http : https).request(
      href,
      {
        method: 'POST',
        agent: false,
        ...(plain ? {} : { lookup }),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Accept: 'application/json',
          'User-Agent': 'FortWallet',
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          req.destroy();
          reject(down());
          return;
        } // redirects are never followed
        const parts = [];
        let size = 0;
        res.on('data', (d) => {
          size += d.length;
          if (size > MAX) {
            req.destroy();
            reject(down());
          } else parts.push(d);
        });
        res.on('error', () => reject(down()));
        res.on('end', () => {
          clearTimeout(t);
          let j;
          try {
            j = JSON.parse(Buffer.concat(parts).toString('utf8'));
          } catch {
            reject(down());
            return;
          }
          if (!j || typeof j !== 'object' || (j.result === undefined && !j.error)) {
            reject(down());
            return;
          }
          if (j.error) {
            const msg = String(j.error.message || 'RPC error').slice(0, 300);
            reject(
              Object.assign(new Error(msg), {
                rpc: {
                  code: Number(j.error.code) || -32000,
                  message: msg,
                  ...(typeof j.error.data === 'string' ? { data: j.error.data.slice(0, 4000) } : {}),
                },
              })
            );
          } else resolve(j.result);
        });
      }
    );
    const t = setTimeout(() => {
      req.destroy();
      reject(down());
    }, timeoutMs);
    req.on('error', () => {
      clearTimeout(t);
      reject(down());
    });
    req.end(body);
  });
}

module.exports = { call, checkUrl, publicIp };
