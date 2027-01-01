'use strict';
// Fort Guard, the watcher of the public room (lib/chat.js). The rules are in public/js/guardlib.js, because the pages use them too: secret words are stopped before they leave the device, and
// private messages are watched on the device of the person who receives them, the only place where they can be read. Here: the words that the owner adds (CHAT_BANNED_WORDS, with commas).
const G = require('../public/js/guardlib');
const extra = (env) =>
  String((env || process.env).CHAT_BANNED_WORDS || '')
    .split(',')
    .map((w) => G.normalize(w.trim()))
    .filter(Boolean);
module.exports = {
  ...G,
  check: (text, ctx = {}, env) => G.check(text, { ...ctx, more: extra(env) }),
  checkNickname: (nick, env) => G.checkNickname(nick, extra(env)),
  hasInsult: (text, env) => G.hasInsult(text, extra(env)),
};
