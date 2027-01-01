// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {PactsBase, Coin} from "./Pacts.t.sol";
import {FortCircle} from "../src/pacts/FortCircle.sol";
import {FortHold} from "../src/pacts/FortHold.sol";
import {FortGoal} from "../src/pacts/FortGoal.sol";
import {FortDeal} from "../src/pacts/FortDeal.sol";
import {FortLegacy} from "../src/pacts/FortLegacy.sol";
import {FortBond} from "../src/pacts/FortBond.sol";

/// Lives drawn at random: people pay or not, leave, come back, the time passes. At the end everybody takes what is theirs: nothing is missing, nobody is
/// refused, and nobody has more than the rules say.
contract PactsLives is PactsBase {
    function _now() internal view returns (uint256) { return vm.getBlockTimestamp(); }

    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_circle(uint256 seed, uint8 n_, uint96 each_, uint256 deposit) public {
        uint256 n = bound(n_, 2, 12); uint256 each = bound(each_, 1, 1e24); deposit = bound(deposit, 0, each * (n - 1)); address[] memory who = new address[](n);
        for (uint256 i; i < n; i++) { who[i] = address(uint160(0x1000 + i)); usd.mint(who[i], 1e26); }
        FortCircle c = FortCircle(open(paul, CIRCLE, address(usd), 0, abi.encode(who, each, deposit, uint32(7 days), uint64(_now() + 1 days)))); for (uint256 i; i < n; i++) { vm.startPrank(who[i]); usd.approve(address(c), type(uint256).max); c.join(); vm.stopPrank(); }
        vm.warp(c.from()); uint256[] memory gave = new uint256[](n); bool[] memory always = new bool[](n); for (uint256 i; i < n; i++) always[i] = true;
        for (uint256 t; t < n; t++) {
            for (uint256 i; i < n; i++) { if (i == t) continue; seed = uint256(keccak256(abi.encode(seed))); if (seed % 4 != 0) { vm.prank(who[i]); c.pay(t); gave[i] += each; } else always[i] = false; if (seed % 7 == 0 && (c.owed(who[i]) != 0)) { vm.prank(who[i]); c.withdraw(); } }
            vm.warp(c.endOf(t)); c.close();
        }
        uint256 sum; for (uint256 i; i < n; i++) { sum += c.owed(who[i]); try this.out(c, who[i]) {} catch {} }
        assertEq(c.held(), 0, "nothing stays, nothing is missing"); uint256 all; for (uint256 i; i < n; i++) { uint256 b = usd.balanceOf(who[i]); all += b; if (deposit == each * (n - 1)) assertEq(b, 1e26, "with a full deposit, nobody loses anything"); if (always[i]) assertGe(b + (n - 1) * each, 1e26); }
        assertEq(all, n * 1e26); sum;
    }
    function out(FortCircle c, address who) external { vm.prank(who); c.withdraw(); }

    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_hold(uint256 seed, uint16 penalty, uint96 prize) public {
        penalty = uint16(bound(penalty, 0, 5000)); uint256 p = bound(prize, 0, 1e24); usd.mint(paul, p); FortHold h = FortHold(open(paul, HOLD, address(usd), p, abi.encode(address(meme), uint64(_now() + 1 days), uint64(_now() + 31 days), penalty, uint256(0)))); uint256 n = 2 + seed % 9; uint256 put;
        uint256[] memory put_ = new uint256[](n); for (uint256 i; i < n; i++) { seed = uint256(keccak256(abi.encode(seed))); put_[i] = 1 + (seed % 3 == 0 ? seed % 50 : seed % 1e24); put += put_[i]; address w = address(uint160(0x2000 + i)); meme.mint(w, put_[i]); vm.startPrank(w); meme.approve(address(h), put_[i]); h.enter(put_[i]); vm.stopPrank(); }
        uint256 stay = n; vm.warp(_now() + 2 days); for (uint256 i; i < n; i++) { seed = uint256(keccak256(abi.encode(seed))); if (seed % 2 == 0) { address w = address(uint160(0x2000 + i)); vm.prank(w); h.quit(); if (stay > 1) assertGe(meme.balanceOf(w), put_[i] - put_[i] * penalty / 10_000); stay--; put_[i] = 0; } }
        vm.warp(_now() + 40 days); for (uint256 i; i < n; i++) if (put_[i] != 0) { address w = address(uint160(0x2000 + i)); vm.prank(w); h.finish(); assertGe(meme.balanceOf(w), put_[i], "who stays never loses"); }
        assertLe(meme.balanceOf(address(h)), n * n + 2, "only crumbs"); if (stay == 0) { if (p != 0) { vm.prank(paul); h.takeBack(); } assertEq(h.held(), 0); } else assertLe(h.held(), n); put;
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_goal(uint256 seed, uint96 goal) public {
        uint256 g_ = bound(goal, 1, 1e24); FortGoal g = FortGoal(open(paul, GOAL, address(usd), 0, abi.encode(purse, g_, uint64(_now() + 10 days)))); uint256 n = 1 + seed % 8; uint256 sum;
        for (uint256 i; i < n; i++) { seed = uint256(keccak256(abi.encode(seed))); uint256 v = 1 + seed % (g_ / n + 2); address w = address(uint160(0x3000 + i)); usd.mint(w, v); vm.startPrank(w); usd.approve(address(g), v); g.give(v); vm.stopPrank(); sum += v; if (g.reached() && seed % 3 == 0) g.collect(); }
        vm.warp(_now() + 11 days); if (sum >= g_) { if (g.held() != 0) g.collect(); assertEq(usd.balanceOf(purse) + usd.balanceOf(till), sum); assertLe(usd.balanceOf(till), sum * 50 / 10_000); assertGe(usd.balanceOf(till) + n + 1, sum * 50 / 10_000); vm.expectRevert(); g.refund(address(uint160(0x3000))); } else { vm.expectRevert(); g.collect(); for (uint256 i; i < n; i++) g.refund(address(uint160(0x3000 + i))); assertEq(usd.balanceOf(till), 0, "nothing of what goes back"); } assertEq(g.held(), 0);
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_legacy(uint256 seed, uint96 money) public {
        uint256 n = 1 + seed % 10; address[] memory who = new address[](n); uint256[] memory parts = new uint256[](n); uint256 rest = 10_000; for (uint256 i; i < n; i++) { who[i] = address(uint160(0x4000 + i)); parts[i] = i == n - 1 ? rest : 1 + uint256(keccak256(abi.encode(seed, i))) % (rest - (n - 1 - i)); rest -= parts[i]; }
        FortLegacy l = FortLegacy(payable(open(paul, LEGACY, COIN, 0, abi.encode(who, parts, uint32(30 days))))); vm.warp(_now() + 31 days); uint256 sum; for (uint256 k; k < 30; k++) { seed = uint256(keccak256(abi.encode(seed))); if (seed % 3 == 0) { uint256 v = uint256(money) % 1e20 + seed % 1000; usd.mint(address(l), v); sum += v; } else { address w = who[seed % n]; if (l.dueTo(address(usd), w) != 0) { vm.prank(w); l.inherit(address(usd)); } } }
        for (uint256 i; i < n; i++) if (l.dueTo(address(usd), who[i]) != 0) { vm.prank(who[i]); l.inherit(address(usd)); } for (uint256 i; i < n; i++) assertEq(usd.balanceOf(who[i]), sum * parts[i] / 10_000); assertLe(usd.balanceOf(address(l)), n);
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_deal(uint256 seed, uint96 money) public {
        uint256 m = bound(money, 1, 9_000e6); FortDeal d = FortDeal(open(paul, DEAL, address(usd), m, abi.encode(anna, bob, uint64(_now() + 10 days), uint32(3 days)))); bytes[9] memory calls = [abi.encodeCall(d.pay, ()), abi.encodeCall(d.giveBack, ()), abi.encodeCall(d.done, ()), abi.encodeCall(d.object, ()), abi.encodeCall(d.collect, ()), abi.encodeCall(d.takeBack, ()), abi.encodeCall(d.propose, (seed % 3)), abi.encodeCall(d.decide, (seed % (m + 1))), abi.encodeCall(d.half, ())]; address[4] memory who = [paul, anna, bob, eve];
        for (uint256 k; k < 40; k++) { seed = uint256(keccak256(abi.encode(seed))); if (seed % 5 == 0) vm.warp(_now() + seed % 40 days); address w = who[(seed >> 8) % 4]; uint256 what = (seed >> 16) % 9; bool closed = d.state() == FortDeal.State.Closed; vm.prank(w); (bool ok,) = address(d).call(calls[what]); if (ok) { assertFalse(closed, "closed for good"); assertTrue(w != eve, "a stranger does nothing"); if (w == bob) assertEq(what, 7); } }
        if (d.state() == FortDeal.State.Closed) { assertEq(d.held(), 0); uint256 part = usd.balanceOf(till); assertEq(usd.balanceOf(paul) + usd.balanceOf(anna) + part, 20_000e6); assertEq(part, (usd.balanceOf(anna) + part - 10_000e6) * 50 / 10_000); } else assertEq(d.held(), m); assertEq(usd.balanceOf(bob) + usd.balanceOf(eve), 20_000e6);
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_bond(uint256 seed, uint96 money, uint8 people) public {
        uint256 m = bound(money, 1, 1e24); uint256 n = bound(people, 1, 10); usd.mint(paul, m); meme.mint(paul, 1e18); FortBond.Kept[] memory k = new FortBond.Kept[](1); k[0] = FortBond.Kept(address(meme), 1e18); uint256 had = usd.balanceOf(paul) - m; FortBond b = FortBond(open(paul, BOND, address(usd), m, abi.encode(address(meme), new address[](0), k, uint64(_now() + 10 days))));
        for (uint256 i; i < n; i++) meme.mint(address(uint160(0x5000 + i)), 1 + uint256(keccak256(abi.encode(seed, i))) % 1e24); vm.prank(paul); meme.transfer(address(uint160(0x5000)), 1); b.declareBroken(); for (uint256 i; i < n; i++) { address w = address(uint160(0x5000 + i)); uint256 all = meme.balanceOf(w); uint256 part = 1 + seed % all; vm.startPrank(w); meme.approve(address(b), all); try b.redeem(part) {} catch {} if (all > part) try b.redeem(all - part) {} catch {} assertLe(usd.balanceOf(w), m * all / b.shares()); vm.stopPrank(); }
        vm.startPrank(paul); uint256 left_ = meme.balanceOf(paul); meme.approve(address(b), left_); try b.redeem(left_) {} catch {} vm.stopPrank(); assertLe(usd.balanceOf(paul) - had, m * 1e18 / b.shares(), "the maker gets the part of what they still have, no more"); assertLe(b.held(), m);
    }
}
