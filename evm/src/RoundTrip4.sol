// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// The question of RoundTrip.sol, "can this token be sold again?", for a pool of Uniswap v4. No router here: all the pools live in one
/// contract, the manager, which calls the buyer back. A pool can have a program of its own (a "hook") that takes a fee or refuses a sale.
/// NEVER deployed and never paid for: the server runs this constructor inside an eth_call, the node returns the numbers and forgets
/// everything. Answer, as in RoundTrip.sol: (stage, bought, expectedBought, back, expectedBack)
///   stage 0 = the purchase did not work (nothing learnt) · 1 = bought, but the sale FAILS · 2 = both work
interface IManager {
    struct Key { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
    struct Swap { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }
    function unlock(bytes calldata) external returns (bytes memory);
    function swap(Key calldata, Swap calldata, bytes calldata) external returns (int256);
    function sync(address) external;
    function settle() external payable returns (uint256);
    function take(address, address, uint256) external;
}

contract RoundTrip4 {
    /// coin: address zero for the coin of the network, or its wrapped form, whichever this pool trades against
    constructor(IManager m, IManager.Key memory k, address coin) payable {
        (uint256 stage, uint256 got, uint256 wantGot, uint256 back, uint256 wantBack) = new Buyer(m, k).run{value: msg.value}(coin);
        bytes memory r = abi.encode(stage, got, wantGot, back, wantBack);
        assembly { return(add(r, 32), mload(r)) }
    }
}

/// It must exist before the manager can call it back: a contract has no code yet while its constructor runs.
contract Buyer {
    IManager private immutable M; IManager.Key private key;
    constructor(IManager m, IManager.Key memory k) { M = m; key = k; }
    receive() external payable {}

    function run(address coin) external payable returns (uint256, uint256 got, uint256 wantGot, uint256 back, uint256 wantBack) {
        address token = coin == key.currency0 ? key.currency1 : key.currency0; bool ok;
        if (coin != address(0)) { (ok,) = coin.call{value: msg.value}(abi.encodeWithSignature("deposit()")); if (!ok) return (0, 0, 0, 0, 0); }
        try M.unlock(abi.encode(coin, token, msg.value)) returns (bytes memory r) { wantGot = abi.decode(r, (uint256)); } catch { return (0, 0, 0, 0, 0); }
        got = bal(token); if (got == 0) return (0, 0, wantGot, 0, 0);
        uint256 b0 = bal(coin); ok = false;
        try M.unlock(abi.encode(token, coin, got)) returns (bytes memory r) { wantBack = abi.decode(r, (uint256)); ok = true; } catch { }
        back = bal(coin) - b0;
        return (ok && back > 0 ? 2 : 1, got, wantGot, back, wantBack);
    }

    /// Paid first, then traded for what the manager really received: a token may keep a part of each transfer.
    function unlockCallback(bytes calldata d) external returns (bytes memory) {
        (address a, address b, uint256 amount) = abi.decode(d, (address, address, uint256)); uint256 credit;
        if (a == address(0)) credit = M.settle{value: amount}();
        else { M.sync(a); (bool ok,) = a.call(abi.encodeWithSignature("transfer(address,uint256)", address(M), amount)); require(ok); credit = M.settle(); } // old tokens return nothing: only a revert counts
        bool zero = a == key.currency0; int256 x = M.swap(key, IManager.Swap(zero, -int256(credit), zero ? 4295128740 : 1461446703485210103287273052203988822378723970341), "");
        int128 d0 = int128(x >> 128); int128 d1 = int128(x); (int128 i, int128 o) = zero ? (d0, d1) : (d1, d0); require(i <= 0 && o >= 0);
        uint256 used = uint256(uint128(-i)); uint256 out = uint256(uint128(o)); if (used < credit) M.take(a, address(this), credit - used); if (out > 0) M.take(b, address(this), out);
        return abi.encode(out);
    }

    function bal(address t) private view returns (uint256) {
        if (t == address(0)) return address(this).balance;
        (bool ok, bytes memory r) = t.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        return ok && r.length >= 32 ? abi.decode(r, (uint256)) : 0;
    }
}
