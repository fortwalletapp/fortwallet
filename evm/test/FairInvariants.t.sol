// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {FairBase} from "./Fair.t.sol";
import {FortFair, FairToken} from "../src/FortFair.sol";
import {IPoolView} from "./Launch.t.sol";
import {IPool} from "../src/FortLaunch.sol";

/// people who do anything, in any order, with two tokens: every coin has to be somewhere
contract Crowd is FairBase {
    address[] internal who;
    address[] public tokens;
    mapping(address => uint256) public entered; // what each one put in, all tokens together
    mapping(address => uint256) public came; // what came back, as the contract said
    uint256 public opened;
    uint256 public closed;

    function start() external {
        setUp();
        for (uint256 i; i < 6; i++) {
            who.push(address(uint160(0xAA0000 + i)));
            vm.deal(who[i], 500 ether);
        }
    }

    function announce(uint256 s, uint96 first, uint8 least) external {
        if (tokens.length == 3) return;
        address a = who[s % 6];
        (bytes32 salt,) = find(a, "M", "M");
        FortFair.Want memory w;
        (w.name, w.symbol, w.uri, w.salt) = ("M", "M", "u", salt);
        w.until = uint40(block.timestamp + 1 hours);
        w.least = least % 20;
        w.back = 3000;
        uint256 v = bound(first, 0, 20 ether);
        if (v > a.balance) v = 0;
        vm.prank(a);
        address token = f.announce{value: v}(w, 0, address(0));
        tokens.push(token);
        entered[a] += v;
    }

    function putIn(uint256 s, uint256 k, uint96 coins, uint8 limit) external {
        if (tokens.length == 0) return;
        address a = who[s % 6];
        uint256 v = bound(coins, 0, a.balance);
        vm.prank(a);
        try f.put{value: v}(tokens[k % tokens.length], limit % 73) {
            entered[a] += v;
        } catch {}
    }

    function out(uint256 s, uint256 k, uint96 coins) external {
        if (tokens.length == 0) return;
        address a = who[s % 6];
        address token = tokens[k % tokens.length];
        (uint128 had,,) = f.stakes(token, a);
        if (had == 0) return;
        uint256 v = bound(coins, 1, had);
        vm.prank(a);
        try f.withdraw(token, v) {
            entered[a] -= v;
        } catch {}
    }

    function wait(uint16 s) external {
        vm.warp(block.timestamp + s % 3000);
    }

    function takeMine(uint256 s, uint256 k) external {
        if (tokens.length == 0) return;
        address a = who[s % 6];
        address token = tokens[k % tokens.length];
        uint8 was = place(token).state;
        uint256 had = a.balance;
        try f.give(token, one(a)) {
            came[a] += a.balance - had;
        } catch {}
        if (was == 1 && place(token).state == 2) opened++;
        if (was == 1 && place(token).state == 3) closed++;
    }

    function exchange(uint256 k, uint96 coins, bool sell) external {
        if (tokens.length == 0) return;
        address token = tokens[k % tokens.length];
        if (place(token).state != 2) return;
        address pool = place(token).pool;
        uint256 has = FairToken(token).balanceOf(address(t));
        if (sell && has > 1e18) t.sell(pool, token, bound(coins, 1e17, has));
        else t.buy(pool, bound(coins, 1e12, 5 ether));
        f.collect(token);
    }

    function people() external view returns (address[] memory) {
        return who;
    }

    function count() external view returns (uint256) {
        return tokens.length;
    }

    function contractAt() external view returns (FortFair) {
        return f;
    }

    function spot(address token) external view returns (FortFair.Place memory) {
        return place(token);
    }

    function paidTo() external view returns (address, address) {
        return (till, address(weth));
    }
}

contract FairInvariants is FairBase {
    Crowd internal c;

    function setUp() public override {
        c = new Crowd();
        c.start();
        targetContract(address(c));
        bytes4[] memory s = new bytes4[](7);
        (s[0], s[1], s[2], s[3], s[4], s[5], s[6]) = (Crowd.announce.selector, Crowd.putIn.selector, Crowd.out.selector, Crowd.wait.selector, Crowd.takeMine.selector, Crowd.exchange.selector, Crowd.putIn.selector);
        targetSelector(FuzzSelector(address(c), s));
    }

    /// the coins of the contract are those that it owes: what is in, what did not buy, what waits for the shares. A few units at most stay from the rounding
    function invariant_EveryCoinIsSomewhere() public view {
        FortFair g = c.contractAt();
        address[] memory who = c.people();
        uint256 owed;
        for (uint256 i; i < c.count(); i++) {
            address token = c.tokens(i);
            FortFair.Place memory p = c.spot(token);
            uint256 seen;
            for (uint256 j; j < who.length; j++) {
                (uint128 coins,, bool done) = g.stakes(token, who[j]);
                seen += coins;
                if (p.state == 1) owed += coins;
                else if (!done) {
                    (, uint256 back) = g.mine(token, who[j]);
                    owed += back;
                }
            }
            assertEq(seen, p.sum, "what each one put in makes the whole");
            uint256 levels;
            for (uint256 k; k <= 72; k++) levels += g.coinsAt(token, k);
            assertEq(levels, p.sum, "and so do the levels");
        }
        for (uint256 j; j < who.length; j++) owed += g.due(who[j]);
        (address till_, address weth_) = c.paidTo();
        owed += g.due(till_);
        assertGe(address(g).balance, owed, "it can pay everybody");
        assertLe(address(g).balance, owed + 60, "and holds nothing else");
        uint256 pots;
        for (uint256 i; i < c.count(); i++) pots += c.spot(c.tokens(i)).pot;
        (, bytes memory r) = weth_.staticcall(abi.encodeWithSignature("balanceOf(address)", address(g)));
        assertEq(abi.decode(r, (uint256)), pots, "the wrapped coins are the pots");
    }

    /// what is left in the contract is enough for those who have not asked yet
    function invariant_EveryTokenIsSomewhere() public view {
        FortFair g = c.contractAt();
        address[] memory who = c.people();
        for (uint256 i; i < c.count(); i++) {
            address token = c.tokens(i);
            FortFair.Place memory p = c.spot(token);
            FairToken k = FairToken(token);
            if (p.state == 1) {
                assertEq(k.balanceOf(address(g)) + k.balanceOf(p.pool), 1e27, "nobody has any before the opening");
                continue;
            }
            if (p.state == 3) {
                assertEq(k.balanceOf(address(g)), 0);
                continue;
            }
            uint256 owed;
            for (uint256 j; j < who.length; j++) {
                (uint256 tokens,) = g.mine(token, who[j]);
                owed += tokens;
            }
            assertGe(k.balanceOf(address(g)), owed, "everybody can be served");
            assertLe(k.balanceOf(address(g)), owed + p.sold / p.used * 20 + 20);
            (uint128 liquidity,,,,) = IPoolView(p.pool).positions(keccak256(abi.encodePacked(address(g), int24(-887200), int24(887200))));
            assertEq(liquidity, p.liquidity, "what is in the market stays in the market");
        }
    }

    function afterInvariant() public {
        emit log_named_uint("opened", c.opened());
        emit log_named_uint("not opened", c.closed());
    }
}
