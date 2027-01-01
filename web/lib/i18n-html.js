'use strict';
// Translates a finished English page. Text is cut into sentences at the block tags; a sentence keeps its inline tags as numbered
// marks: "Change it in <1>Security</1>." A sentence without translation stays in English. Elements with translate="no" are left alone.
const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'source']);
const INLINE = new Set(['a', 'strong', 'b', 'em', 'i', 'span', 'code', 'br', 'small', 'sup', 'u']);
const ATTR = /\b(placeholder|aria-label|title|data-info|data-why|data-label|alt)="([^"]*)"/g;
const TOKEN = /<!--[\s\S]*?-->|<(script|style|svg|textarea|title)\b[\s\S]*?<\/\1>|<[^>]+>|[^<]+/gi;
const word = (s) => /\p{L}{2,}/u.test(s);
const name = (t) => (/^<\/?([a-z0-9]+)/i.exec(t) || [])[1]?.toLowerCase();
const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, '\u00a0');
/** tr(key) -> translation or undefined; every key met is given to it, so the same walk also collects the sentences */
function translateHtml(html, tr) {
  const out = [];
  let run = [];
  let frozen = 0;
  const attrs = (tag) =>
    tag.replace(ATTR, (m, a, v) => {
      if (!word(v)) return m;
      const t = tr(decode(v));
      return t === undefined ? m : `${a}="${t.replace(/&(?!\w+;)/g, '&amp;').replace(/"/g, '&quot;')}"`;
    });
  function sentence(parts) {
    // -> html
    while (parts.length && !parts[0].tag && !parts[0].s.trim()) {
      out.push(parts[0].s);
      parts = parts.slice(1);
    }
    const tail = [];
    while (parts.length && !parts.at(-1).tag && !parts.at(-1).s.trim()) {
      tail.unshift(parts.at(-1).s);
      parts = parts.slice(0, -1);
    }
    const end = () => {
      out.push(...tail);
    };
    if (!parts.some((p) => !p.tag && word(p.s))) {
      out.push(...parts.map((p) => (p.tag ? attrs(p.s) : p.s)));
      return end();
    }
    // unbalanced or wrapped whole: work inside
    const n = parts.length;
    let depth = 0;
    let closes = -1;
    let min = 0;
    const isTag = (p) => p.tag && name(p.s) !== 'br' && !/\/>$/.test(p.s);
    parts.forEach((p, i) => {
      if (!isTag(p)) return;
      depth += p.s[1] === '/' ? -1 : 1;
      if (depth < min) min = depth;
      if (depth === 0 && closes < 0) closes = i;
    });
    if (isTag(parts[0]) && parts[0].s[1] !== '/' && (closes === n - 1 || depth !== 0 || min < 0)) {
      if (depth === 0 && min === 0) {
        out.push(attrs(parts[0].s));
        sentence(parts.slice(1, -1));
        out.push(parts[n - 1].s);
        return end();
      }
      out.push(attrs(parts[0].s));
      sentence(parts.slice(1));
      return end();
    }
    if (depth !== 0 || min < 0) {
      // cut at the tags
      let part = [];
      for (const p of parts)
        if (p.tag) {
          if (part.length) sentence(part);
          part = [];
          out.push(attrs(p.s));
        } else part.push(p);
      if (part.length) sentence(part);
      return end();
    }
    let lv = 0;
    const loose = parts.some((p) => {
      if (isTag(p)) {
        lv += p.s[1] === '/' ? -1 : 1;
        return false;
      }
      return !lv && !p.tag && word(p.s);
    });
    if (!loose) {
      let part = [];
      let d = 0;
      for (const p of parts) {
        part.push(p);
        if (isTag(p)) d += p.s[1] === '/' ? -1 : 1;
        if (d === 0) {
          sentence(part);
          part = [];
        }
      }
      return end();
    } // only elements side by side: one by one
    let k = 0;
    const stack = [];
    const marks = {};
    const key = parts
      .map((p) => {
        if (!p.tag) return decode(p.s);
        if (!isTag(p)) {
          k += 1;
          marks[`<${k}/>`] = p.s;
          return `<${k}/>`;
        }
        if (p.s[1] === '/') {
          const m = `</${stack.pop()}>`;
          marks[m] = p.s;
          return m;
        }
        k += 1;
        stack.push(k);
        marks[`<${k}>`] = attrs(p.s);
        return `<${k}>`;
      })
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    const t = tr(key);
    out.push(
      ...(t === undefined
        ? parts.map((p) => (p.tag ? attrs(p.s) : p.s))
        : [t.replace(/&(?!\w+;)/g, '&amp;').replace(/<\d+\/?>|<\/\d+>/g, (m) => marks[m] || '')])
    );
    return end();
  }
  const flush = () => {
    if (run.length) {
      const r = run;
      run = [];
      sentence(r);
    }
  };
  for (const m of html.matchAll(TOKEN)) {
    const s = m[0];
    const tag = s[0] === '<';
    const n = tag ? name(s) : null;
    if (frozen) {
      out.push(s);
      if (tag && n === frozen.n) {
        frozen.d += s[1] === '/' ? -1 : 1;
        if (frozen.d === 0) frozen = 0;
      }
      continue;
    }
    if (tag && /\btranslate="no"/.test(s) && VOID.has(n)) {
      flush();
      out.push(s);
      continue;
    }
    if (tag && /\btranslate="no"/.test(s) && s[1] !== '/') {
      flush();
      frozen = { n, d: 1 };
      out.push(s);
      continue;
    }
    if (n === 'title') {
      flush();
      const x = /^(<title[^>]*>)([\s\S]*)(<\/title>)$/i.exec(s);
      const t = tr(decode(x[2]));
      out.push(t === undefined ? s : `${x[1]}${t}${x[3]}`);
      continue;
    }
    if (n === 'meta' && /(name="description"|property="og:(title|description)")/.test(s)) {
      flush();
      out.push(
        s.replace(/content="([^"]*)"/, (z, v) => {
          const t = tr(decode(v));
          return t === undefined ? z : `content="${t.replace(/"/g, '&quot;')}"`;
        })
      );
      continue;
    }
    if (!tag || INLINE.has(n)) run.push({ tag, s });
    else {
      flush();
      out.push(attrs(s));
    }
  }
  flush();
  return out.join('');
}
module.exports = { translateHtml };
