// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortLock} from "../src/FortLock.sol";
import {Coin, Quiet, Liar, Wild} from "./Pacts.t.sol";

/// a token whose balances shrink by themselves
contract Shrinks is Coin {
    function lose(address who, uint256 n) external { balanceOf[who] -= n; }
}

/// a token that calls the locker again while it is being moved
contract Nasty {
    mapping(address => uint256) public balanceOf; address aim; bytes data; bool public again; bool on;
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function set(address a, bytes calldata d) external { aim = a; data = d; on = true; }
    function approve(address, uint256) external pure returns (bool) { return true; }
    function transfer(address to, uint256 n) external returns (bool) { balanceOf[msg.sender] -= n; balanceOf[to] += n; _call(); return true; }
    function transferFrom(address a, address b, uint256 n) external returns (bool) { balanceOf[a] -= n; balanceOf[b] += n; _call(); return true; }
    function _call() internal { if (on) { (bool ok,) = aim.call(data); if (ok) again = true; } }
}

/// a token that refuses transfers above a limit, as many young tokens do
contract Limited is Coin {
    uint256 public most = type(uint256).max;
    function setMost(uint256 n) external { most = n; }
}

/// a token that answers yes, then no: a refusal is a refusal, even without an error
contract Fickle {
    mapping(address => uint256) public balanceOf; bool public no;
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function setNo(bool x) external { no = x; }
    function approve(address, uint256) external pure returns (bool) { return true; }
    function transfer(address to, uint256 n) external returns (bool) { if (no) return false; balanceOf[msg.sender] -= n; balanceOf[to] += n; return true; }
    function transferFrom(address a, address b, uint256 n) external returns (bool) { balanceOf[a] -= n; balanceOf[b] += n; return true; }
}

abstract contract LockBase is Test {
    FortLock box; Coin meme; Coin usd; address dev = makeAddr("dev"); address anna = makeAddr("anna"); address bob = makeAddr("bob"); address eve = makeAddr("eve"); address till = makeAddr("till"); uint64 constant T0 = 1_800_000_000; uint256 constant ALL = type(uint256).max;
    function setUp() public virtual { vm.warp(T0); box = new FortLock(); meme = new Coin(); usd = new Coin(); meme.mint(dev, 1e27); usd.mint(dev, 1000e6); vm.deal(dev, 10 ether); vm.prank(dev); meme.approve(address(box), ALL); vm.prank(dev); usd.approve(address(box), ALL); }
    function free() internal pure returns (FortLock.Price memory p) {}
    function plan(address to, uint256 n, uint64 from, uint64 until) internal pure returns (FortLock.Plan[] memory l) { l = new FortLock.Plan[](1); l[0] = FortLock.Plan(to, uint128(n), from, until, 0, 0, false); }
    function put(FortLock.Plan[] memory l) internal returns (uint256 id) { vm.prank(dev); id = box.lock(address(meme), l, free()); }
    function bad(FortLock.Plan[] memory l, bytes4 why) internal { vm.prank(dev); vm.expectRevert(why); box.lock(address(meme), l, free()); }
}

contract LockTest is LockBase {
    // ---------------------------------------------------------------- a date
    function test_untilADate() public {
        uint64 end = T0 + 365 days; uint256 id = put(plan(anna, 1000e18, end, end)); assertEq(id, 0); assertEq(box.count(), 1); assertEq(meme.balanceOf(address(box)), 1000e18); assertEq(box.held(address(meme)), 1000e18);
        FortLock.Lock memory l = box.get(0); assertEq(l.token, address(meme)); assertEq(l.to, anna); assertEq(l.by, dev); assertEq(l.amount, 1000e18); assertEq(l.made, T0); assertEq(l.until, end);
        vm.warp(end - 1); assertEq(box.due(0), 0); vm.prank(anna); vm.expectRevert(FortLock.NothingYet.selector); box.claim(0, ALL); vm.warp(end); assertEq(box.due(0), 1000e18);
        vm.prank(eve); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 1000e18, "asked by a stranger, paid to the person of the lock"); assertEq(meme.balanceOf(eve), 0); assertEq(box.held(address(meme)), 0); assertEq(meme.balanceOf(address(box)), 0);
        vm.expectRevert(FortLock.NothingYet.selector); box.claim(0, ALL);
    }
    /// nobody has a way in: the one who locked, the one who receives, a stranger, before the date
    function test_nobodyBefore() public {
        uint64 end = T0 + 3650 days; put(plan(anna, 5e18, end, end)); address[4] memory who = [dev, anna, eve, address(this)];
        for (uint256 i; i < 4; i++) { vm.warp(T0 + 900 days * (i + 1)); vm.startPrank(who[i]); vm.expectRevert(FortLock.NothingYet.selector); box.claim(0, ALL); vm.expectRevert(FortLock.NothingYet.selector); box.claim(0, 1); uint256[] memory l = new uint256[](1); vm.expectRevert(FortLock.NothingYet.selector); box.claimMany(l); vm.expectRevert(); box.extend(0, T0, T0 + 1); vm.expectRevert(); box.accept(0); vm.stopPrank(); }
        assertEq(meme.balanceOf(address(box)), 5e18);
    }
    /// the contract has no function that an owner could use, and no coin can be left in it
    function test_noOwner() public { (bool a,) = address(box).call{value: 1}(""); assertFalse(a); (bool b,) = address(box).call(abi.encodeWithSignature("owner()")); assertFalse(b); (bool c,) = address(box).call(abi.encodeWithSignature("withdraw(address)", address(meme))); assertFalse(c); }

    // ---------------------------------------------------------------- little by little
    function test_bySecond() public {
        FortLock.Plan[] memory l = plan(anna, 1000e18, T0 + 100 days, T0 + 200 days); put(l); vm.warp(T0 + 100 days - 1); assertEq(box.due(0), 0); vm.warp(T0 + 100 days); assertEq(box.due(0), 0, "nothing at once, unless it is asked for"); vm.warp(T0 + 125 days); assertEq(box.due(0), 250e18); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 250e18);
        vm.warp(T0 + 150 days); assertEq(box.due(0), 250e18); vm.warp(T0 + 500 days); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 1000e18); assertEq(box.held(address(meme)), 0);
    }
    /// 20 % on a date, then 36 equal parts
    function test_byParts() public {
        FortLock.Plan[] memory l = plan(anna, 1000e18, T0 + 365 days, T0 + 365 days + 1080 days); (l[0].parts, l[0].first) = (36, 200_000_000); put(l); vm.warp(T0 + 365 days - 1); assertEq(box.due(0), 0); vm.warp(T0 + 365 days); assertEq(box.due(0), 200e18); vm.warp(T0 + 365 days + 30 days - 1); assertEq(box.due(0), 200e18, "a part comes whole, on its day");
        vm.warp(T0 + 365 days + 30 days); assertEq(box.due(0), 200e18 + uint256(800e18) / 36); vm.warp(T0 + 365 days + 1080 days - 1); assertEq(box.due(0), 200e18 + uint256(800e18) * 35 / 36); vm.warp(T0 + 365 days + 1080 days); assertEq(box.due(0), 1000e18);
    }
    function test_aTeam() public {
        FortLock.Plan[] memory l = new FortLock.Plan[](3); l[0] = FortLock.Plan(anna, 600e18, T0 + 1, T0 + 100, 0, 0, false); l[1] = FortLock.Plan(bob, 300e18, T0 + 50, T0 + 50, 0, 0, true); l[2] = FortLock.Plan(eve, 1, T0 + 10, T0 + 4000 days, 12, 1e9, false); put(l);
        assertEq(box.count(), 3); vm.warp(T0 + 50); uint256[] memory ids = new uint256[](3); (ids[1], ids[2]) = (1, 2); box.claimMany(ids); assertEq(meme.balanceOf(bob), 300e18); assertEq(meme.balanceOf(eve), 1); assertEq(meme.balanceOf(anna), uint256(600e18) * 49 / 99); assertEq(box.held(address(meme)), 600e18 - meme.balanceOf(anna));
        box.claimMany(_one(0)); // time has not moved: nothing more
    }
    function _one(uint256 i) internal returns (uint256[] memory l) { l = new uint256[](1); l[0] = i; vm.expectRevert(FortLock.NothingYet.selector); }

    // ---------------------------------------------------------------- what is refused
    function test_wrongPlans() public {
        uint64 e = T0 + 10 days; bad(new FortLock.Plan[](0), FortLock.BadPlan.selector); bad(plan(address(0), 1, e, e), FortLock.BadPlan.selector); bad(plan(address(box), 1, e, e), FortLock.BadPlan.selector); bad(plan(address(meme), 1, e, e), FortLock.BadPlan.selector); bad(plan(anna, 0, e, e), FortLock.BadAmount.selector);
        bad(plan(anna, 1, T0, T0), FortLock.BadDate.selector); bad(plan(anna, 1, e + 1, e), FortLock.BadDate.selector); bad(plan(anna, 1, 1_830_000_000_000, 1_830_000_000_000), FortLock.BadDate.selector); /* milliseconds */ bad(plan(anna, 1, e, T0 + 36525 days + 1), FortLock.BadDate.selector);
        FortLock.Plan[] memory l = plan(anna, 1, T0 + 1, e); l[0].first = 1e9 + 1; bad(l, FortLock.BadPlan.selector); bad(plan(anna, 2e27, e, e), FortLock.TransferFailed.selector); put(plan(anna, 1, T0 + 36525 days, T0 + 36525 days));
    }
    /// more than the box of a lock can hold: refused, never cut
    function test_tooMany() public { uint256 big = type(uint128).max; Coin huge = new Coin(); huge.mint(dev, big * 4); FortLock.Plan[] memory l = new FortLock.Plan[](2); l[0] = l[1] = plan(anna, big, T0 + 9, T0 + 9)[0]; vm.startPrank(dev); huge.approve(address(box), ALL); vm.expectRevert(FortLock.BadAmount.selector); box.lock(address(huge), l, free()); box.lock(address(huge), plan(anna, big, T0 + 9, T0 + 9), free()); vm.stopPrank(); assertEq(box.get(0).amount, big); vm.warp(T0 + 9); box.claim(0, ALL); assertEq(huge.balanceOf(anna), big); }
    /// one of them is wrong: nobody is locked
    function test_allOrNothing() public { FortLock.Plan[] memory l = new FortLock.Plan[](2); l[0] = plan(anna, 5, T0 + 9, T0 + 9)[0]; l[1] = plan(bob, 5, T0, T0)[0]; bad(l, FortLock.BadDate.selector); assertEq(box.count(), 0); assertEq(meme.balanceOf(dev), 1e27); }

    // ---------------------------------------------------------------- the price
    function test_priceInAToken() public {
        FortLock.Plan[] memory l = plan(anna, 5, T0 + 9, T0 + 9); vm.prank(dev); vm.expectEmit(true, true, true, true, address(box)); emit FortLock.Paid(0, address(usd), till, 4e6); box.lock(address(meme), l, FortLock.Price(address(usd), 4e6, till)); assertEq(usd.balanceOf(till), 4e6); assertEq(usd.balanceOf(dev), 996e6);
        vm.prank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock(address(meme), l, FortLock.Price(address(usd), 4000e6, till)); vm.prank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock{value: 1}(address(meme), l, FortLock.Price(address(usd), 4e6, till)); vm.prank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock(address(meme), l, FortLock.Price(address(usd), 4e6, address(0))); address liar = address(new Liar()); vm.prank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock(address(meme), l, FortLock.Price(liar, 4e6, till));
        vm.prank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock(address(meme), l, FortLock.Price(eve, 4e6, till)); // an address without a contract answers nothing: it is not a payment
    }
    function test_priceInCoin() public {
        FortLock.Plan[] memory l = plan(anna, 5, T0 + 9, T0 + 9); vm.prank(dev); box.lock{value: 0.01 ether}(address(meme), l, FortLock.Price(address(0), 0.01 ether, till)); assertEq(till.balance, 0.01 ether); assertEq(address(box).balance, 0); vm.startPrank(dev); vm.expectRevert(FortLock.NotPaid.selector); box.lock{value: 0.009 ether}(address(meme), l, FortLock.Price(address(0), 0.01 ether, till)); vm.expectRevert(FortLock.NotPaid.selector); box.lock{value: 1}(address(meme), l, free());
        Wild w = new Wild(); w.set(true, address(0), ""); vm.expectRevert(FortLock.NotPaid.selector); box.lock{value: 1}(address(meme), l, FortLock.Price(address(0), 1, address(w))); vm.stopPrank();
    }
    /// paid with the token that is being locked: the two amounts are not mixed
    function test_priceInTheSameToken() public { vm.prank(dev); box.lock(address(meme), plan(anna, 100, T0 + 9, T0 + 9), FortLock.Price(address(meme), 7, till)); assertEq(meme.balanceOf(till), 7); assertEq(box.get(0).amount, 100); vm.prank(dev); box.lock(address(meme), plan(anna, 100, T0 + 9, T0 + 9), FortLock.Price(address(meme), 7, address(box))); assertEq(box.get(1).amount, 100, "a price sent here counts for nobody"); assertEq(box.held(address(meme)), 200); }

    // ---------------------------------------------------------------- later, never sooner
    function test_extend() public {
        uint64 end = T0 + 100 days; put(plan(anna, 1000, end, end)); vm.prank(dev); vm.expectRevert(FortLock.NotAllowed.selector); box.extend(0, end + 1, end + 1); vm.startPrank(anna); vm.expectRevert(FortLock.BadDate.selector); box.extend(0, end - 1, end); vm.expectRevert(FortLock.BadDate.selector); box.extend(0, end, end); vm.expectRevert(FortLock.BadDate.selector); box.extend(0, end + 5, end + 4); vm.expectRevert(FortLock.BadDate.selector); box.extend(0, end, T0 + 36525 days + 1); box.extend(0, end + 10 days, end + 10 days); vm.warp(end + 9 days); assertEq(box.due(0), 0); vm.warp(end + 10 days); assertEq(box.due(0), 1000);
        box.extend(0, end + 10 days, end + 20 days); assertEq(box.due(0), 0, "locked again after the end, without moving the tokens"); vm.warp(end + 15 days); assertEq(box.due(0), 500); vm.warp(end + 20 days); box.claim(0, ALL); vm.expectRevert(FortLock.NothingYet.selector); box.extend(0, end + 30 days, end + 30 days); vm.stopPrank();
    }
    /// each of the two dates, alone, can only move later. With a lock that goes little by little, a sooner end would let tokens out before their time
    function test_neverSooner() public {
        put(plan(anna, 1000, T0 + 10 days, T0 + 100 days)); vm.startPrank(anna); uint64[2][5] memory no = [[T0 + 10 days, T0 + 99 days], [T0 + 20 days, T0 + 99 days], [T0 + 9 days, T0 + 100 days], [T0 + 9 days, T0 + 200 days], [T0, T0 + 1]]; for (uint256 i; i < 5; i++) { vm.expectRevert(FortLock.BadDate.selector); box.extend(0, no[i][0], no[i][1]); }
        vm.warp(T0 + 55 days); assertEq(box.due(0), 500); box.extend(0, T0 + 10 days, T0 + 190 days); assertEq(box.due(0), 250); box.extend(0, T0 + 60 days, T0 + 190 days); assertEq(box.due(0), 0); vm.stopPrank();
    }
    /// a refused transfer changes nothing: the tokens stay due
    function test_refusedAtTheEnd() public { Fickle f = new Fickle(); f.mint(dev, 1000); vm.startPrank(dev); f.approve(address(box), ALL); box.lock(address(f), plan(anna, 1000, T0 + 9, T0 + 9), free()); vm.stopPrank(); vm.warp(T0 + 9); f.setNo(true); vm.expectRevert(FortLock.TransferFailed.selector); box.claim(0, ALL); vm.expectRevert(FortLock.TransferFailed.selector); box.claimMany(new uint256[](1)); assertEq(box.due(0), 1000); assertEq(box.held(address(f)), 1000); f.setNo(false); box.claim(0, ALL); assertEq(f.balanceOf(anna), 1000); }
    /// one day only: the parts and the first share mean nothing, and are not written
    function test_oneDayHasNoParts() public { FortLock.Plan[] memory l = plan(anna, 1000, T0 + 9, T0 + 9); (l[0].parts, l[0].first) = (12, 500_000_000); put(l); FortLock.Lock memory k = box.get(0); assertEq(k.parts, 0); assertEq(k.first, 0); vm.warp(T0 + 8); assertEq(box.due(0), 0); vm.prank(anna); box.extend(0, T0 + 9, T0 + 109); vm.warp(T0 + 59); assertEq(box.due(0), 500, "longer, second by second: no share at once that nobody chose"); }
    /// the dates move while a part has already left: nothing comes back, and nothing is paid twice
    function test_extendAfterAClaim() public {
        put(plan(anna, 1000, T0, T0 + 100 days)); vm.warp(T0 + 50 days); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 500); vm.prank(anna); box.extend(0, T0, T0 + 500 days); assertEq(box.released(0, block.timestamp), 100); assertEq(box.due(0), 0); vm.warp(T0 + 250 days); assertEq(box.due(0), 0); vm.warp(T0 + 300 days); assertEq(box.due(0), 100); vm.warp(T0 + 500 days); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 1000);
    }

    // ---------------------------------------------------------------- another person
    function test_anotherPerson() public {
        uint64 end = T0 + 100 days; put(plan(anna, 1000, T0, end)); vm.prank(eve); vm.expectRevert(FortLock.NotAllowed.selector); box.offer(0, eve); vm.prank(dev); vm.expectRevert(FortLock.NotAllowed.selector); box.offer(0, dev); vm.prank(eve); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(0); vm.prank(address(0)); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(0);
        vm.prank(anna); box.offer(0, eve); vm.prank(anna); box.offer(0, bob); vm.prank(eve); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(0); vm.warp(T0 + 10 days); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 100, "until it is accepted, nothing changes"); vm.prank(bob); vm.expectEmit(true, true, true, true, address(box)); emit FortLock.Moved(0, anna, bob); box.accept(0); assertEq(box.get(0).to, bob); vm.prank(bob); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(0);
        vm.prank(anna); vm.expectRevert(FortLock.NotAllowed.selector); box.extend(0, end, end); vm.warp(end); box.claim(0, ALL); assertEq(meme.balanceOf(bob), 900); assertEq(meme.balanceOf(anna), 100);
        put(plan(anna, 1000, T0, end + 1)); vm.startPrank(anna); box.offer(1, bob); box.offer(1, address(0)); vm.expectRevert(FortLock.BadPlan.selector); box.offer(1, address(box)); vm.expectRevert(FortLock.BadPlan.selector); box.offer(1, address(meme)); vm.stopPrank(); vm.prank(bob); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(1);
    }
    function test_fixedForGood() public { FortLock.Plan[] memory l = plan(anna, 1000, T0 + 5, T0 + 5); l[0].fixedTo = true; put(l); vm.prank(anna); vm.expectRevert(FortLock.NotAllowed.selector); box.offer(0, bob); vm.prank(bob); vm.expectRevert(FortLock.NotAllowed.selector); box.accept(0); }

    // ---------------------------------------------------------------- tokens that behave otherwise
    /// a token that keeps 5 % of each transfer: what counts is what came, and everyone loses the same share
    function test_taxed() public {
        meme.setTax(5); FortLock.Plan[] memory l = new FortLock.Plan[](2); l[0] = plan(anna, 1000, T0 + 9, T0 + 9)[0]; l[1] = plan(bob, 3000, T0 + 9, T0 + 9)[0]; put(l); assertEq(box.get(0).amount, 950); assertEq(box.get(1).amount, 2850); assertEq(box.held(address(meme)), 3800); vm.warp(T0 + 9); box.claim(1, ALL); box.claim(0, ALL); assertEq(meme.balanceOf(address(box)), 0); assertEq(meme.balanceOf(anna), 903);
        l[0].amount = 1; (l[0].from, l[0].until, l[1].from, l[1].until) = (T0 + 99, T0 + 99, T0 + 99, T0 + 99); bad(l, FortLock.BadAmount.selector); // the tax leaves nothing for one of them: nobody gets an empty lock
        meme.setTax(100); bad(plan(anna, 1000, T0 + 99, T0 + 99), FortLock.BadAmount.selector);
    }
    function test_quiet() public { Quiet q = new Quiet(); q.mint(dev, 50); vm.startPrank(dev); q.approve(address(box), 50); box.lock(address(q), plan(anna, 50, T0 + 9, T0 + 9), free()); vm.stopPrank(); vm.warp(T0 + 9); box.claim(0, ALL); assertEq(q.balanceOf(anna), 50); }
    function test_notAToken() public { vm.startPrank(dev); vm.expectRevert(); box.lock(eve, plan(anna, 50, T0 + 9, T0 + 9), free()); address liar = address(new Liar()); vm.expectRevert(FortLock.TransferFailed.selector); box.lock(liar, plan(anna, 50, T0 + 9, T0 + 9), free()); vm.stopPrank(); }
    /// the same token for several people: a token that shrinks costs its own holders only, and the last one is not stuck for ever
    function test_shrinks() public {
        Shrinks s = new Shrinks(); s.mint(dev, 1000); put(plan(anna, 77, T0 + 9, T0 + 9)); vm.startPrank(dev); s.approve(address(box), 1000); box.lock(address(s), plan(anna, 500, T0 + 9, T0 + 9), free()); box.lock(address(s), plan(bob, 500, T0 + 9, T0 + 9), free()); vm.stopPrank(); s.lose(address(box), 300); vm.warp(T0 + 9); box.claim(1, ALL); assertEq(s.balanceOf(anna), 500); box.claim(2, ALL); assertEq(s.balanceOf(bob), 200); assertEq(box.due(2), 300, "the rest stays due"); vm.expectRevert(FortLock.NothingYet.selector); box.claim(2, ALL); s.mint(address(box), 300); box.claim(2, ALL); assertEq(s.balanceOf(bob), 500); box.claim(0, ALL); assertEq(meme.balanceOf(anna), 77, "the other tokens never move");
    }
    /// a large transfer is refused by some tokens: the person of the lock takes several smaller ones. A stranger cannot cut someone's tokens into crumbs
    function test_smaller() public { put(plan(anna, 1000, T0 + 9, T0 + 9)); vm.warp(T0 + 9); vm.prank(eve); vm.expectRevert(FortLock.NotAllowed.selector); box.claim(0, 1); vm.startPrank(anna); assertEq(box.claim(0, 400), 400); assertEq(box.claim(0, 400), 400); assertEq(box.claim(0, 400), 200); vm.expectRevert(FortLock.NothingYet.selector); box.claim(0, 0); vm.stopPrank(); assertEq(meme.balanceOf(anna), 1000); }
    function test_reentry() public {
        Nasty n = new Nasty(); n.mint(dev, 1000); n.mint(address(n), 1000); FortLock.Plan[] memory p = plan(address(1234), 10, T0 + 9, T0 + 9); put(plan(anna, 77, T0 + 9, T0 + 9));
        bytes[5] memory c = [abi.encodeCall(box.lock, (address(n), p, free())), abi.encodeCall(box.claim, (1, ALL)), abi.encodeCall(box.claimMany, (new uint256[](1))), abi.encodeCall(box.offer, (1, eve)), abi.encodeCall(box.accept, (1))];
        for (uint256 i; i < 5; i++) { n.set(address(box), c[i]); vm.warp(T0 + i); vm.prank(dev); box.lock(address(n), plan(anna, 100, T0 + 9, T0 + 9), free()); assertFalse(n.again()); } vm.warp(T0 + 9); for (uint256 i; i < 5; i++) { n.set(address(box), c[i]); box.claim(1 + i, ALL); assertFalse(n.again()); } assertEq(n.balanceOf(anna), 500); assertEq(box.held(address(n)), 0); assertEq(meme.balanceOf(address(box)), 77);
    }
    /// the approval that someone gave to the locker is of no use to anybody else
    function test_approvalsAreMine() public { vm.startPrank(eve); vm.expectRevert(FortLock.TransferFailed.selector); box.lock(address(meme), plan(eve, 1000, T0 + 9, T0 + 9), free()); vm.expectRevert(FortLock.NotPaid.selector); box.lock(address(meme), plan(eve, 1000, T0 + 9, T0 + 9), FortLock.Price(address(meme), 5, eve)); vm.stopPrank(); assertEq(meme.balanceOf(dev), 1e27); }

    // ---------------------------------------------------------------- reading
    function test_list() public { for (uint64 i = 1; i < 8; i++) put(plan(anna, i, T0 + i, T0 + i)); assertEq(box.list(0, 100).length, 7); assertEq(box.list(5, 100).length, 2); assertEq(box.list(5, 1)[0].amount, 6); assertEq(box.list(7, 5).length, 0); assertEq(box.list(70, 5).length, 0); }
    function test_gas() public { uint64 e = T0 + 365 days; put(plan(anna, 1e18, e, e)); vm.startPrank(dev); FortLock.Plan[] memory p = plan(anna, 1e18, e, e); uint256 g = gasleft(); box.lock(address(meme), p, FortLock.Price(address(usd), 4e6, till)); emit log_named_uint("lock, with its price", g - gasleft()); vm.stopPrank(); vm.warp(e); g = gasleft(); box.claim(0, ALL); emit log_named_uint("claim", g - gasleft()); }
}

/// Lives drawn at random: people lock, claim, move the dates, change places, the time passes. What is paid is what came, to the last unit, never before its
/// date, and the tokens of the contract always cover what it still has to pay.
contract LockLives is LockBase {
    struct Seen { uint64 from; uint64 until; uint256 last; }
    function _r(uint256 seed, uint256 k) internal pure returns (uint256) { return uint256(keccak256(abi.encode(seed, k))); }

    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_lives(uint256 seed) public {
        Coin[2] memory t = [meme, usd]; usd.mint(dev, 1e27); if (seed % 5 == 0) meme.setTax(seed % 40); address[4] memory who = [anna, bob, eve, dev]; uint256[2] memory came; uint256[2] memory paid; uint256 n;
        for (uint256 k; k < 60; k++) {
            uint256 r = _r(seed, k); uint256 what = r % 10; r >>= 8;
            if (what < 3) {
                uint256 c = r % 2; uint256 m = 1 + (r >> 8) % 4; FortLock.Plan[] memory l = new FortLock.Plan[](m); for (uint256 i; i < m; i++) { uint256 x = _r(r, i); uint64 from = uint64(block.timestamp + x % 500 days); uint64 until = x % 3 == 0 ? from + 1 : from + uint64((x >> 32) % 900 days) + 1; if (x % 7 == 0) from = until; l[i] = FortLock.Plan(who[(x >> 64) % 4], uint128(100 + (x >> 70) % (x % 2 == 0 ? 1000 : 1e24)), from, until, x % 2 == 0 ? 0 : uint32((x >> 160) % 60), uint32((x >> 200) % 1_000_000_001), (x >> 240) % 5 == 0); }
                uint256 b = t[c].balanceOf(address(box)); vm.prank(dev); box.lock(address(t[c]), l, free()); came[c] += t[c].balanceOf(address(box)) - b; n += m;
            } else if (what < 6 && n != 0) { uint256 id = r % n; FortLock.Lock memory l = box.get(id); uint256 d = box.due(id); uint256 c = l.token == address(meme) ? 0 : 1; uint256 b = t[c].balanceOf(address(box)); vm.prank(who[(r >> 16) % 4]); if (d == 0) vm.expectRevert(FortLock.NothingYet.selector); box.claim(id, ALL); if (d != 0) { assertEq(b - t[c].balanceOf(address(box)), d, "exactly what was due"); paid[c] += d; assertGe(block.timestamp, l.from, "never before the date"); assertEq(box.due(id), 0); } }
            else if (what == 6 && n != 0) { // later: what was let go at any moment is never more than before
                uint256 id = r % n; FortLock.Lock memory l = box.get(id); uint64 from = l.from + uint64((r >> 16) % 100 days); uint64 until = l.until + uint64((r >> 48) % 200 days); if (from > until) from = until; if (until <= block.timestamp || (from == l.from && until == l.until) || l.claimed == l.amount) continue; uint256[6] memory was; for (uint256 i; i < 6; i++) was[i] = box.released(id, block.timestamp + _r(r, i) % 1200 days); vm.prank(l.to); box.extend(id, from, until); for (uint256 i; i < 6; i++) assertLe(box.released(id, block.timestamp + _r(r, i) % 1200 days), was[i], "never sooner"); }
            else if (what == 7 && n != 0) { uint256 id = r % n; FortLock.Lock memory l = box.get(id); address next = who[(r >> 16) % 4]; vm.prank(l.to); if (l.fixedTo) vm.expectRevert(FortLock.NotAllowed.selector); box.offer(id, next); if (!l.fixedTo) { vm.prank(next); box.accept(id); assertEq(box.get(id).to, next); } }
            else vm.warp(block.timestamp + r % 90 days);
            for (uint256 c; c < 2; c++) { assertEq(box.held(address(t[c])), came[c] - paid[c]); assertGe(t[c].balanceOf(address(box)), box.held(address(t[c])), "the tokens are there"); }
        }
        vm.warp(block.timestamp + 5000 days); uint256[] memory ids = new uint256[](n); for (uint256 i; i < n; i++) ids[i] = i; if (box.held(address(meme)) + box.held(address(usd)) != 0) box.claimMany(ids); assertEq(meme.balanceOf(address(box)), 0, "nothing stays"); assertEq(usd.balanceOf(address(box)), 0, "nothing stays"); for (uint256 i; i < n; i++) { FortLock.Lock memory l = box.get(i); assertEq(l.claimed, l.amount); }
    }

    /// forge-config: default.fuzz.runs = 5000
    function testFuzz_curve(uint128 amount, uint64 a, uint64 b, uint32 parts, uint32 first, uint64 x, uint64 y) public {
        amount = uint128(bound(amount, 1, 1e27)); uint64 from = T0 + uint64(bound(a, 0, 5000 days)); uint64 until = from + uint64(bound(b, 1, 9000 days)); FortLock.Plan[] memory l = plan(anna, amount, from, until); (l[0].parts, l[0].first) = (parts, uint32(bound(first, 0, 1e9))); put(l); uint256 t1 = T0 + x % 15_000 days; uint256 t2 = T0 + y % 15_000 days; if (t1 > t2) (t1, t2) = (t2, t1);
        assertLe(box.released(0, t1), box.released(0, t2), "it only goes up"); assertLe(box.released(0, t2), amount); assertEq(box.released(0, until), amount); assertEq(box.released(0, from - 1), 0); assertGe(box.released(0, from), uint256(amount) * l[0].first / 1e9);
    }
}
