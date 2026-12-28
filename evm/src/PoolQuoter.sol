// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Price reader for Uniswap V3 style pools. It is NEVER deployed: the wallet's server sends it inside an eth_call without
/// a destination, the node runs it, returns the numbers and forgets it. So a price can be read on any EVM network, with
/// no service, no key and no contract of ours there. It cannot move anything: every trial swap is reverted.
interface IV3Factory { function getPool(address a, address b, uint24 fee) external view returns (address); }
interface IV3Pool { function swap(address to, bool zeroForOne, int256 amount, uint160 limit, bytes calldata data) external returns (int256, int256); }

contract PoolQuoter {
    /// amountIn along tokens[0] -> tokens[1] -> ...: the best fee tier for each hop. Zero when a hop has no pool.
    function best(address factory, address[] calldata tokens, uint24[] calldata tiers, uint256 amountIn) external returns (uint256 out, uint24[] memory fees) {
        fees = new uint24[](tokens.length - 1);
        out = amountIn;
        for (uint256 i; i + 1 < tokens.length; ++i) {
            uint256 top;
            for (uint256 j; j < tiers.length; ++j) {
                uint256 got = one(factory, tokens[i], tokens[i + 1], tiers[j], out);
                if (got > top) { top = got; fees[i] = tiers[j]; }
            }
            if (top == 0) return (0, fees);
            out = top;
        }
    }

    /// The same path with fixed fee tiers (used to compare a tiny trade with the real one: the price impact).
    function fixedPath(address factory, address[] calldata tokens, uint24[] calldata fees, uint256 amountIn) external returns (uint256 out) {
        out = amountIn;
        for (uint256 i; i + 1 < tokens.length && out > 0; ++i) out = one(factory, tokens[i], tokens[i + 1], fees[i], out);
    }

    function one(address factory, address a, address b, uint24 fee, uint256 amount) internal returns (uint256) {
        if (amount > uint256(type(int256).max)) return 0;
        address pool;
        try IV3Factory(factory).getPool(a, b, fee) returns (address p) { pool = p; } catch { return 0; }
        if (pool.code.length == 0) return 0;
        bool zeroForOne = a < b;
        try IV3Pool(pool).swap{gas: 6_000_000}(address(this), zeroForOne, int256(amount), zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341, "") returns (int256, int256) {
            return 0; // a pool that hands out tokens without asking to be paid is not a pool
        } catch (bytes memory r) {
            if (r.length != 96) return 0;
            (uint256 tag, uint256 paid, uint256 got) = abi.decode(r, (uint256, uint256, uint256));
            // the pool must take the whole amount: a pool that runs dry half way is refused
            return tag == 0xF027 && paid == amount ? got : 0;
        }
    }

    /// Every pool family names its callback differently (uniswapV3SwapCallback, pancakeV3SwapCallback...): any call that is
    /// not one of ours is that callback. It reverts with (amount asked, amount given), which undoes the trial swap.
    fallback() external {
        (int256 d0, int256 d1) = abi.decode(msg.data[4:68], (int256, int256));
        (uint256 paid, uint256 got) = d0 > 0 ? (uint256(d0), uint256(-d1)) : (uint256(d1), uint256(-d0));
        uint256 tag = 0xF027;
        assembly { let m := mload(0x40) mstore(m, tag) mstore(add(m, 32), paid) mstore(add(m, 64), got) revert(m, 96) }
    }
}

/// Runs a contract that is not deployed: creates it, calls it, returns its answer as if it were the creation's result.
contract Deployless {
    constructor(bytes memory code, bytes memory data) {
        address c;
        assembly { c := create(0, add(code, 32), mload(code)) }
        (bool ok, bytes memory r) = c.call(data);
        assembly { if ok { return(add(r, 32), mload(r)) } revert(add(r, 32), mload(r)) }
    }
}
