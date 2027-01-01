'use strict';
// The balances of a whole list of tokens, in one light question.
// A node runs, for whoever asks, the code that would create a contract (an eth_call with no address) and gives back what this code returns: nothing is created, nothing is signed, nothing is paid. The code
// below asks each token its balanceOf(owner) and returns only the balances that are not zero. With Multicall3, each token weighs 448 letters in the question and 320 in the answer; here 40, and none when
// there is nothing. Read whole, a wallet of seven networks (18,000 tokens) goes from 51 questions, 7.3 MB sent and 5.8 MB received to 14 questions, 0.8 MB and a few kilobytes.
// Seen on 31 December 2026: both nodes of each of the seven networks answer it. One that does not is asked in the usual way (lib/holdings.js).

const OPS = {
  ADD: 0x01,
  MUL: 0x02,
  SUB: 0x03,
  DIV: 0x04,
  LT: 0x10,
  GT: 0x11,
  ISZERO: 0x15,
  AND: 0x16,
  SHL: 0x1b,
  CODESIZE: 0x38,
  CODECOPY: 0x39,
  RETURNDATASIZE: 0x3d,
  POP: 0x50,
  MLOAD: 0x51,
  MSTORE: 0x52,
  JUMP: 0x56,
  JUMPI: 0x57,
  GAS: 0x5a,
  DUP1: 0x80,
  DUP2: 0x81,
  DUP3: 0x82,
  DUP4: 0x83,
  SWAP1: 0x90,
  RETURN: 0xf3,
  STATICCALL: 0xfa,
  REVERT: 0xfd,
};
/** The program, as it is read by a person. After it come the owner (20 bytes) and the tokens (20 bytes each): `data` is where they begin.
 *  Memory: 0x00 the question to a token | 0x40 the token | 0x60 its answer | 0x80 what is returned: how many tokens were asked (32 bytes), then, for each balance that is not zero, its place in the list
 *  (4 bytes) and the balance (32 bytes). A node accepts 24,576 bytes: 681 balances */
const SOURCE = `
  0x70a08231 0xe0 SHL 0x00 MSTORE                        ; balanceOf(address)
  0x14 data 0x10 CODECOPY                                ; of the owner
  0x14 0x14 data ADD CODESIZE SUB DIV                    ; n, how many tokens follow
  DUP1 0x80 MSTORE                                       ; the answer begins with it: an empty answer can never be read as "nothing in this wallet"
  0xa0 0x00                                              ; from here on: n, where one writes, i
next:
  DUP3 DUP2 LT ISZERO end JUMPI                          ; as long as i < n
  0x0c3500 GAS LT poor JUMPI                             ; less than 800,000 gas left: no answer is better than a wrong one
  0x00 0x40 MSTORE 0x00 0x60 MSTORE
  0x14 DUP2 0x14 MUL 0x14 ADD data ADD 0x4c CODECOPY     ; the token
  0x20 0x60 0x24 0x00 0x40 MLOAD 0x07a120 STATICCALL     ; it can only be read, and spends 500,000 gas at most: a bad one does not spoil the others
  0x1f RETURNDATASIZE GT AND 0x60 MLOAD MUL              ; its balance, and zero when it did not answer with a number
  DUP1 ISZERO zero JUMPI
  DUP2 0xe0 SHL DUP4 MSTORE DUP3 0x04 ADD MSTORE         ; its place, its balance
  SWAP1 0x24 ADD SWAP1
  0x01 ADD next JUMP
zero:
  POP 0x01 ADD next JUMP
poor:
  0x00 0x00 REVERT
end:
  POP 0x80 SWAP1 SUB 0x80 RETURN
`;
/** words into bytes: a number is pushed on the stack, a name with ":" is a place one can jump to, the same name alone pushes this place */
function assemble(source) {
  const words = source.replace(/;.*$/gm, '').split(/\s+/).filter(Boolean);
  const at = { data: 0 };
  let out = [];
  for (let turn = 0; turn < 2; turn += 1) {
    // the second time, every place is known
    out = [];
    for (const w of words) {
      if (w.endsWith(':')) {
        at[w.slice(0, -1)] = out.length;
        out.push(0x5b);
      } else if (w.startsWith('0x')) out.push(0x5f + (w.length - 2) / 2, ...Buffer.from(w.slice(2), 'hex'));
      else if (w in OPS) out.push(OPS[w]);
      else if (turn === 0 || w in at) out.push(0x61, (at[w] || 0) >> 8, (at[w] || 0) & 255);
      else throw new Error(`unknown word: ${w}`);
    }
    at.data = out.length;
  }
  return Buffer.from(out).toString('hex');
}
const PROGRAM = assemble(SOURCE);
/** tokens in one question. A node takes 49,152 bytes at most (EIP-3860), so 2,440 tokens; they spend about 10,000 gas each, up to 22,000 on Polygon, and many nodes stop at 50 million */ const MANY = 1500;

/** a list cut in questions, worked out once for all the wallets: only the owner changes */
const rows = (tokens) => {
  const out = [];
  for (let i = 0; i < tokens.length; i += MANY) {
    const list = tokens.slice(i, i + MANY);
    out.push({ list, text: list.map((t) => t.address.slice(2).toLowerCase()).join('') });
  }
  return out;
};
const ask = (owner, row) => `0x${PROGRAM}${owner.slice(2).toLowerCase()}${row.text}`;
/** what the node answered: [place in the list, balance] for each one that is not zero. A token that did not answer is not there either. Throws when this is not the answer to this question */
function read(raw, n) {
  const s = String(raw);
  const none = () => {
    throw new Error('not an answer about balances');
  };
  if (!/^0x[0-9a-f]*$/i.test(s) || s.length < 66 || (s.length - 66) % 72 || BigInt(s.slice(0, 66)) !== BigInt(n)) none();
  const out = [];
  let last = -1;
  for (let i = 66; i < s.length; i += 72) {
    const at = parseInt(s.slice(i, i + 8), 16);
    const b = BigInt(`0x${s.slice(i + 8, i + 72)}`);
    if (at <= last || at >= n || !b) none();
    last = at;
    out.push([at, b]);
  }
  return out;
}

module.exports = { rows, ask, read, MANY, PROGRAM, SOURCE, assemble };
