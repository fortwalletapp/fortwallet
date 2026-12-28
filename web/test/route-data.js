'use strict';
// For the tests: the data of a transaction as LI.FI's contract reads it (same network, or to another one). `o` changes one point of it.
const { AbiCoder, id } = require('ethers');
const LIFI = require('../lib/lifi');
const { base58, hex } = require('@scure/base');
const S = '(address,address,address,address,uint256,bytes,bool)';
const Z = '0x' + '0'.repeat(40);
const A = AbiCoder.defaultAbiCoder();
const T = '0x' + '00'.repeat(31) + '60';
module.exports = function routeData(p, min, o = {}) {
  const swap = [Z, Z, o.pays || p.fromToken, o.buys || p.toToken, BigInt(o.takes || p.fromAmount), '0x', true];
  if (String(p.fromChain) === String(p.toChain))
    return (
      id(`swapTokensMultipleV3ERC20ToERC20(bytes32,string,string,address,uint256,${S}[])`).slice(0, 10) +
      A.encode(
        ['bytes32', 'string', 'string', 'address', 'uint256', `tuple${LIFI.SWAP_T}[]`],
        [o.tid || T, 'fortwallet', '', o.receiver || p.toAddress, BigInt(o.min ?? min), [swap, ...(o.more || [])]]
      ).slice(2)
    );
  const sol = String(p.toChain) === String(LIFI.SOLANA_LIFI_ID);
  const b = [
    T,
    'across',
    'fortwallet',
    Z,
    p.fromToken,
    o.receiver || (sol ? '0x11f111f111f111F111f111f111F111f111f111F1' : p.toAddress),
    BigInt(o.takes || p.fromAmount),
    BigInt(o.chain || p.toChain),
    !!o.swap,
    false,
  ];
  return (
    '0x1794958f' +
    A.encode(
      [LIFI.BRIDGE_T, `tuple${LIFI.SWAP_T}[]`, 'bytes32'],
      [b, o.swap ? [swap] : [], sol && !o.hidden ? '0x' + hex.encode(base58.decode(p.toAddress)) : '0x' + '00'.repeat(32)]
    ).slice(2)
  );
};
