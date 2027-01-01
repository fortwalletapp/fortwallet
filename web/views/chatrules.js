'use strict';
// The rules of the chat, the same ones on its page (views/pages.js) and in the town (views/world.js): read and ticked once, before one writes.
const { glyph } = require('./marks');
module.exports = () =>
  `<ul class="c-care"><li>${glyph('shield')}<span><strong>Fort Wallet never writes to anybody here</strong>, in public or in private, and never asks for a key, a password or 12 words. Whoever does is a thief.</span></li><li>${glyph('people')}<span>The people of this chat are users like you. Check what they say before you buy, sign or send anything.</span></li><li>${glyph('globe')}<span>What you write here can be read by everybody. Never write your keys, your address or anything about your life.</span></li></ul>`;
