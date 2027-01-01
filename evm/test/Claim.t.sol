// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortClaim, FortClaims} from "../src/FortClaim.sol";
import {Coin, Quiet} from "./Pacts.t.sol";

/// a token that refuses to go to one address, or answers false, or calls back while it moves
contract Odd {
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance; address public barred; bool public liar; address aim; bytes back; bool public again;
    function mint(address to, uint256 n) external { balanceOf[to] += n; } function bar(address a) external { barred = a; } function lie(bool x) external { liar = x; } function trap(address a, bytes calldata d) external { aim = a; back = d; }
    function approve(address who, uint256 n) external returns (bool) { allowance[msg.sender][who] = n; return true; }
    function transfer(address to, uint256 n) external returns (bool) { require(to != barred, "barred"); if (liar) return false; if (aim != address(0)) (again,) = aim.call(back); balanceOf[msg.sender] -= n; balanceOf[to] += n; return true; }
    function transferFrom(address a, address b, uint256 n) external returns (bool) { allowance[a][msg.sender] -= n; balanceOf[a] -= n; balanceOf[b] += n; return true; }
}
/// a contract that claims, and one that makes wallets which claim for it
/// a second address of the same token, as a few old tokens and the coins of a few networks have
contract Two is Coin { function move(address from, address to, uint256 n) external { balanceOf[from] -= n; balanceOf[to] += n; } }
contract Twin { Two immutable REAL; constructor(Two r) { REAL = r; } function balanceOf(address a) external view returns (uint256) { return REAL.balanceOf(a); } function transfer(address to, uint256 n) external returns (bool) { REAL.move(msg.sender, to, n); return true; } }
contract Asker { function go(address p, uint256 n) external { FortClaim(payable(p)).claim(n); } function zero(address p) external returns (bool ok) { (ok,) = p.call(""); } receive() external payable { } }
contract Swarm { constructor(address p, uint256 n, uint256 each) { for (uint256 i; i < n; i++) new Bee(p, each); } }
contract Bee { constructor(address p, uint256 each) { FortClaim(payable(p)).claim(each); } }
/// what an ordinary wallet runs when it receives coins, since wallets may have code of their own (EIP-7702): it tries to claim again
contract Greedy { bool public again; uint256 public calls; receive() external payable { calls += 1; if (calls < 3) (again,) = msg.sender.call(""); } }

abstract contract ClaimBase is Test {
    FortClaims shop; Coin fort; address dev = makeAddr("dev"); address till = makeAddr("till"); address anna = makeAddr("anna"); address bob = makeAddr("bob"); address eve = makeAddr("eve"); uint64 constant T0 = 1_800_000_000; address link; uint256 linkKey; uint256 n0; FortClaims.Price none;
    function setUp() public virtual { vm.warp(T0); shop = new FortClaims(till); fort = new Coin(); fort.mint(dev, 1e27); vm.prank(dev); fort.approve(address(shop), type(uint256).max); vm.deal(dev, 100 ether); (link, linkKey) = makeAddrAndKey("link"); }
    /// up to 1,000 tokens for each wallet
    function rules() internal view returns (FortClaim.Rules memory) { return FortClaim.Rules(address(fort), 1000e18, 0, 0, address(0), address(0), 0); }
    function open(FortClaim.Rules memory r, uint256 n) internal returns (FortClaim) { n0++; vm.prank(dev); return FortClaim(payable(r.token == address(0) ? shop.open{value: n}(r, bytes32(n0), 0, none) : shop.open(r, bytes32(n0), n, none))); }
    function take(address who, FortClaim p, uint256 n) internal { vm.prank(who, who); p.claim(n); }
    function no(address who, FortClaim p, uint256 n, bytes4 why) internal { uint256 had = fort.balanceOf(who); vm.prank(who, who); vm.expectRevert(why); p.claim(n); assertEq(fort.balanceOf(who), had); }
    function pass(FortClaim p, address who, uint256 k) internal view returns (bytes memory) { (uint8 v, bytes32 r, bytes32 s) = vm.sign(k, keccak256(abi.encodePacked("\x19\x01", p.domainSeparator(), keccak256(abi.encode(keccak256("Pass(address wallet)"), who))))); return abi.encodePacked(r, s, v); }
}

contract ClaimTest is ClaimBase {
    // ---------------------------------------------------------------- what was asked
    function test_whatWasAsked() public {
        FortClaim p = open(rules(), 2500e18); assertEq(p.held(), 2500e18); assertTrue(shop.made(address(p))); assertEq(p.owner(), dev); assertEq(p.till(), till); assertEq(p.most(), 1000e18);
        vm.expectEmit(true, true, true, true, address(p)); emit FortClaim.Claimed(anna, 400e18, 1e18); take(anna, p, 400e18); assertEq(fort.balanceOf(anna), 399e18, "0.25 % less"); assertEq(fort.balanceOf(till), 1e18, "and that is our part");
        take(anna, p, 600e18); no(anna, p, 1, FortClaim.OverMaximum.selector); assertEq(fort.balanceOf(anna), 997.5e18); assertEq(p.people(), 1); assertEq(p.given(), 1000e18); assertEq(p.taken(anna), 1000e18);
        take(bob, p, 1000e18); take(eve, p, 1000e18); assertEq(fort.balanceOf(eve), 498.75e18, "first come, first served: she takes what is left"); assertEq(p.held(), 0); assertEq(p.people(), 3); address late = makeAddr("late"); no(late, p, 1, FortClaim.Empty.selector);
        vm.prank(dev); fort.transfer(address(p), 10e18); take(late, p, 1000e18); assertEq(fort.balanceOf(late), 9.975e18, "more can be added by sending it");
    }
    function test_bySendingNothingToTheAddress() public {
        FortClaim p = open(rules(), 2500e18); vm.prank(anna, anna); (bool ok,) = address(p).call(""); assertTrue(ok); assertEq(fort.balanceOf(anna), 997.5e18, "from any wallet: 0 sent to the address"); vm.prank(anna, anna); (ok,) = address(p).call(""); assertFalse(ok, "once"); vm.deal(bob, 1 ether); vm.prank(bob, bob); (ok,) = address(p).call{value: 1}(""); assertFalse(ok, "a pocket of tokens takes no coin"); assertEq(bob.balance, 1 ether); take(bob, p, 300e18); vm.prank(bob, bob); (ok,) = address(p).call(""); assertTrue(ok); assertEq(fort.balanceOf(bob), 997.5e18, "then the rest");
    }
    function test_aPocketOfCoin() public {
        FortClaim.Rules memory r = rules(); r.token = address(0); r.most = 1 ether; FortClaim p = open(r, 1.5 ether); take(anna, p, 1 ether); assertEq(anna.balance, 0.9975 ether); assertEq(till.balance, 0.0025 ether); vm.prank(bob, bob); (bool ok,) = address(p).call(""); assertTrue(ok); assertEq(bob.balance, 0.49875 ether); vm.deal(eve, 1 ether); vm.expectEmit(true, false, false, true, address(p)); emit FortClaim.Added(eve, 0.2 ether); vm.prank(eve, eve); (ok,) = address(p).call{value: 0.2 ether}(""); assertTrue(ok); assertEq(p.held(), 0.2 ether); assertEq(p.taken(eve), 0);
        vm.prank(dev); p.takeBack(type(uint256).max); assertEq(p.held(), 0); assertEq(dev.balance, 100 ether - 1.5 ether + 0.2 ether);
    }
    function test_withTheLinkOnly() public {
        FortClaim.Rules memory r = rules(); r.key = link; FortClaim p = open(r, 5000e18); no(anna, p, 1, FortClaim.NeedsLink.selector); vm.prank(anna, anna); (bool ok,) = address(p).call(""); assertFalse(ok); bytes memory a = pass(p, anna, linkKey); vm.prank(eve, eve); vm.expectRevert(FortClaim.NeedsLink.selector); p.claimWith(1e18, a); (, uint256 other) = makeAddrAndKey("other"); bytes memory b = pass(p, eve, other); vm.prank(eve, eve); vm.expectRevert(FortClaim.NeedsLink.selector); p.claimWith(1e18, b); vm.prank(eve, eve); vm.expectRevert(FortClaim.NeedsLink.selector); p.claimWith(1e18, "");
        vm.prank(anna, anna); p.claimWith(400e18, a); vm.prank(anna, anna); p.claimWith(600e18, a); assertEq(fort.balanceOf(anna), 997.5e18); vm.prank(anna, anna); vm.expectRevert(FortClaim.OverMaximum.selector); p.claimWith(1, a); FortClaim q = open(r, 5000e18); vm.prank(anna, anna); vm.expectRevert(FortClaim.NeedsLink.selector); q.claimWith(1e18, a); // a pass is worth nothing in another pocket
        FortClaim o = open(rules(), 5000e18); vm.prank(anna, anna); vm.expectRevert(FortClaim.NeedsLink.selector); o.claimWith(1e18, a); vm.chainId(999); vm.prank(bob, bob); bytes memory c = pass(p, bob, linkKey); vm.chainId(31337); vm.prank(bob, bob); vm.expectRevert(FortClaim.NeedsLink.selector); p.claimWith(1e18, c);
    }
    function test_forHoldersOnly() public {
        Coin ours = new Coin(); FortClaim.Rules memory r = rules(); r.hold = address(ours); r.atLeast = 1000e18; FortClaim p = open(r, 5000e18); no(anna, p, 1e18, FortClaim.NeedsToHold.selector); ours.mint(anna, 1000e18 - 1); no(anna, p, 1e18, FortClaim.NeedsToHold.selector); ours.mint(anna, 1); take(anna, p, 1000e18); (uint256 here, uint256 given, uint256 people, uint256 taken, uint256 holds) = p.state(anna); assertEq(here, 4000e18); assertEq(given, 1000e18); assertEq(people, 1); assertEq(taken, 1000e18); assertEq(holds, 1000e18);
        r.hold = makeAddr("nobody"); vm.prank(dev); vm.expectRevert(FortClaims.BadToken.selector); shop.open(r, 0, 1, none);
    }
    function test_dates() public {
        FortClaim.Rules memory r = rules(); r.from = T0 + 1 days; r.backFrom = T0 + 3 days; FortClaim p = open(r, 5000e18); no(anna, p, 1e18, FortClaim.TooSoon.selector); vm.prank(dev); vm.expectRevert(FortClaim.TooEarly.selector); p.takeBack(1); vm.warp(T0 + 1 days); take(anna, p, 1000e18); vm.warp(T0 + 3 days - 1); vm.prank(dev); vm.expectRevert(FortClaim.TooEarly.selector); p.takeBack(1); vm.warp(T0 + 3 days); take(bob, p, 1000e18); uint256 had = fort.balanceOf(dev); vm.prank(dev); p.takeBack(1000e18); vm.prank(dev); p.takeBack(type(uint256).max); assertEq(fort.balanceOf(dev), had + 3000e18); vm.prank(dev); vm.expectRevert(FortClaim.BadAmount.selector); p.takeBack(1);
        r.from = T0 + 6 * 366 days; r.backFrom = 0; vm.prank(dev); vm.expectRevert(FortClaim.BadDate.selector); shop.open(r, 0, 1, none); r.from = 0; r.backFrom = type(uint64).max; vm.prank(dev); vm.expectRevert(FortClaim.BadDate.selector); shop.open(r, 0, 1, none);
    }

    // ---------------------------------------------------------------- thieves
    function test_onlyTheOwnerTakesBack() public { FortClaim p = open(rules(), 5000e18); for (uint256 i; i < 3; i++) { address who = [anna, till, address(shop)][i]; vm.prank(who, who); vm.expectRevert(FortClaim.NotAllowed.selector); p.takeBack(1); vm.prank(who, who); vm.expectRevert(FortClaim.NotAllowed.selector); p.takeOther(address(0)); } vm.prank(dev); vm.expectRevert(FortClaim.WrongMoney.selector); p.takeOther(address(fort)); }
    function test_aContractCannotClaim() public {
        FortClaim p = open(rules(), 5000e18); Asker a = new Asker(); vm.prank(eve, eve); vm.expectRevert(FortClaim.NotAlone.selector); a.go(address(p), 1e18); vm.prank(eve, eve); assertFalse(a.zero(address(p))); vm.prank(eve, eve); vm.expectRevert(); new Swarm(address(p), 5, 1000e18); assertEq(p.held(), 5000e18, "a hundred wallets made by a contract take nothing");
    }
    function test_comingAgainWhileBeingPaid() public {
        FortClaim.Rules memory r = rules(); r.token = address(0); r.most = 1 ether; FortClaim p = open(r, 5 ether); vm.etch(eve, address(new Greedy()).code); vm.prank(eve, eve); (bool ok,) = address(p).call(""); assertTrue(ok); assertEq(eve.balance, 0.9975 ether, "paid once"); assertFalse(Greedy(payable(eve)).again()); assertEq(p.held(), 4 ether);
        Odd odd = new Odd(); odd.mint(dev, 1e24); vm.prank(dev); odd.approve(address(shop), 1e24); r = rules(); r.token = address(odd); FortClaim q = open(r, 5000e18); odd.trap(address(q), abi.encodeCall(FortClaim.claim, (1000e18))); take(anna, q, 1000e18); assertFalse(odd.again()); assertEq(odd.balanceOf(anna), 997.5e18);
    }
    function test_aTokenThatLies() public {
        Odd odd = new Odd(); odd.mint(dev, 1e24); vm.prank(dev); odd.approve(address(shop), 1e24); FortClaim.Rules memory r = rules(); r.token = address(odd); FortClaim p = open(r, 5000e18); odd.lie(true); vm.prank(anna, anna); vm.expectRevert(FortClaim.TransferFailed.selector); p.claim(1e18); assertEq(p.taken(anna), 0, "nothing was counted"); odd.lie(false); take(anna, p, 1e18);
    }
    function test_ourPartNeverStopsAnybody() public {
        Odd odd = new Odd(); odd.mint(dev, 1e24); vm.prank(dev); odd.approve(address(shop), 1e24); FortClaim.Rules memory r = rules(); r.token = address(odd); FortClaim p = open(r, 5000e18); odd.bar(till); take(anna, p, 1000e18); assertEq(odd.balanceOf(anna), 997.5e18); assertEq(p.held(), 4002.5e18, "it stays in the pocket"); r.token = address(0); r.most = 1 ether; vm.etch(till, hex"fe"); FortClaim q = open(r, 5 ether); take(bob, q, 1 ether); assertEq(bob.balance, 0.9975 ether);
    }
    function test_tokensThatAnswerNothing() public { Quiet u = new Quiet(); u.mint(dev, 1e12); vm.prank(dev); u.approve(address(shop), 1e12); FortClaim.Rules memory r = rules(); r.token = address(u); r.most = 100e6; FortClaim p = open(r, 1000e6); take(anna, p, 100e6); assertEq(u.balanceOf(anna), 99.75e6); assertEq(u.balanceOf(till), 0.25e6); }
    function test_amounts() public { FortClaim p = open(rules(), 5000e18); no(anna, p, 0, FortClaim.BadAmount.selector); no(anna, p, 1000e18 + 1, FortClaim.OverMaximum.selector); no(anna, p, type(uint256).max, FortClaim.OverMaximum.selector); take(anna, p, 399); assertEq(fort.balanceOf(till), 0, "too small to be cut"); take(anna, p, 400); assertEq(fort.balanceOf(till), 1); }
    function test_somethingElseByMistake() public { FortClaim p = open(rules(), 5000e18); Coin x = new Coin(); x.mint(address(p), 5e18); vm.deal(address(p), 1 ether); vm.startPrank(dev); p.takeOther(address(x)); assertEq(x.balanceOf(dev), 5e18); uint256 had = dev.balance; p.takeOther(address(0)); assertEq(dev.balance, had + 1 ether); vm.expectRevert(FortClaim.BadAmount.selector); p.takeOther(address(x)); vm.stopPrank(); }

    function test_anotherAddressOfTheSameToken() public { Two real = new Two(); Twin t = new Twin(real); real.mint(dev, 1e24); vm.prank(dev); real.approve(address(shop), 1e24); FortClaim.Rules memory r = rules(); r.token = address(real); r.backFrom = uint64(block.timestamp + 30 days); FortClaim p = open(r, 5000e18); vm.prank(dev); vm.expectRevert(FortClaim.WrongMoney.selector); p.takeOther(address(t)); assertEq(p.held(), 5000e18, "not before the date"); }

    // ---------------------------------------------------------------- opening
    function test_openingIsAllOrNothing() public {
        Coin usd = new Coin(); usd.mint(dev, 100e18); address purse = makeAddr("purse"); vm.prank(dev); usd.approve(address(shop), 4e18); FortClaims.Price memory c = FortClaims.Price(address(usd), 4e18, purse); vm.prank(dev); address a = shop.open(rules(), bytes32(uint256(77)), 5000e18, c); assertEq(usd.balanceOf(purse), 4e18); assertEq(fort.balanceOf(a), 5000e18); assertEq(usd.allowance(dev, address(shop)), 0);
        uint256 had = fort.balanceOf(dev); vm.prank(dev); vm.expectRevert(); shop.open(rules(), bytes32(uint256(78)), 5000e18, c); assertEq(fort.balanceOf(dev), had, "the price cannot be paid: nothing happens"); vm.prank(dev); vm.expectRevert(); shop.open(rules(), bytes32(uint256(77)), 1, none); // the same number twice
        fort.setTax(3); vm.prank(dev); vm.expectRevert(FortClaims.NotPaid.selector); shop.open(rules(), bytes32(uint256(79)), 5000e18, none); fort.setTax(0); FortClaim.Rules memory r = rules(); r.most = 0; vm.prank(dev); vm.expectRevert(FortClaim.BadAmount.selector); shop.open(r, bytes32(uint256(80)), 1, none); r = rules(); vm.prank(dev); vm.expectRevert(FortClaim.WrongMoney.selector); shop.open{value: 1}(r, bytes32(uint256(81)), 1, none); r.token = eve; vm.prank(dev); vm.expectRevert(FortClaims.BadToken.selector); shop.open(r, bytes32(uint256(82)), 1, none);
        r.token = address(0); vm.prank(dev); vm.expectRevert(FortClaims.NotPaid.selector); shop.open{value: 1 ether}(r, bytes32(uint256(83)), 1 ether, none); vm.expectRevert(FortClaims.BadToken.selector); new FortClaims(address(0));
    }
    /// the approval of somebody cannot be used by somebody else
    function test_theApprovalOfSomebody() public { vm.prank(eve); vm.expectRevert(); shop.open(rules(), 0, 1e18, none); vm.prank(eve); vm.expectRevert(); shop.open(rules(), 0, 0, FortClaims.Price(address(fort), 1e18, eve)); assertEq(fort.balanceOf(eve), 0); assertEq(fort.balanceOf(address(shop)), 0); }

    function testFuzz_neverAboveTheMaximum(uint128 most, uint256 in_, uint256[6] memory asks) public {
        most = uint128(bound(most, 1, 1e24)); in_ = bound(in_, 1, 1e25); FortClaim.Rules memory r = rules(); r.most = most; FortClaim p = open(r, in_); address[3] memory who = [anna, bob, eve]; for (uint256 i; i < 6; i++) { uint256 n = bound(asks[i], 0, uint256(most) * 2); vm.prank(who[i % 3], who[i % 3]); try p.claim(n) { } catch { } }
        uint256 sum; for (uint256 i; i < 3; i++) { assertLe(p.taken(who[i]), most); assertLe(fort.balanceOf(who[i]), p.taken(who[i])); sum += p.taken(who[i]); } assertEq(sum, p.given()); assertEq(p.held() + sum, in_); assertEq(fort.balanceOf(anna) + fort.balanceOf(bob) + fort.balanceOf(eve) + fort.balanceOf(till), sum);
    }
}

/// anybody does anything, in any order
contract ClaimMob is ClaimBase {
    FortClaim public p; address[] folk; uint256 public put; uint256 public back; constructor() { setUp(); FortClaim.Rules memory r = rules(); r.backFrom = T0 + 10 days; p = open(r, 20_000e18); put = 20_000e18; for (uint256 i; i < 8; i++) folk.push(address(uint160(0xA000 + i))); }
    function claim(uint256 i, uint256 n) external { address a = folk[i % 8]; vm.prank(a, a); try p.claim(n % 1500e18) { } catch { } } function zero(uint256 i) external { address a = folk[i % 8]; vm.prank(a, a); (bool ok,) = address(p).call(""); ok; }
    function add(uint256 n) external { n = n % 500e18; vm.prank(dev); fort.transfer(address(p), n); put += n; } function wait_(uint256 s) external { vm.warp(block.timestamp + s % 1 days); } function takeBack(uint256 n) external { uint256 h = p.held(); vm.prank(dev); try p.takeBack(n % 3000e18) { back += h - p.held(); } catch { } } function steal(uint256 i, uint256 n) external { address a = folk[i % 8]; vm.prank(a, a); try p.takeBack(n) { revert("stolen"); } catch { } }
    function check() external view { uint256 sum; uint256 got; for (uint256 i; i < 8; i++) { uint256 t = p.taken(folk[i]); require(t <= p.most(), "above"); sum += t; got += fort.balanceOf(folk[i]); } require(sum == p.given(), "count"); require(p.held() + p.given() + back == put, "money"); require(got + fort.balanceOf(till) == p.given(), "paid"); }
}
contract ClaimInvariant is Test { ClaimMob mob; function setUp() public { mob = new ClaimMob(); targetContract(address(mob)); bytes4[] memory s = new bytes4[](6); s[0] = mob.claim.selector; s[1] = mob.zero.selector; s[2] = mob.add.selector; s[3] = mob.wait_.selector; s[4] = mob.takeBack.selector; s[5] = mob.steal.selector; targetSelector(FuzzSelector(address(mob), s)); } function invariant_theAccountsAddUp() public view { mob.check(); } }
