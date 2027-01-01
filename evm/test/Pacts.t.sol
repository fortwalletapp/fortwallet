// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {Pact} from "../src/pacts/Pact.sol";
import {FortPacts} from "../src/pacts/FortPacts.sol";
import {FortBond} from "../src/pacts/FortBond.sol";
import {FortLegacy} from "../src/pacts/FortLegacy.sol";
import {FortDeal} from "../src/pacts/FortDeal.sol";
import {FortGoal} from "../src/pacts/FortGoal.sol";
import {FortHold} from "../src/pacts/FortHold.sol";
import {FortCircle} from "../src/pacts/FortCircle.sol";

contract Coin {
    string public name = "Coin"; string public symbol = "MEME"; uint8 public decimals = 18; uint256 public totalSupply; uint256 public tax;
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);
    function mint(address to, uint256 n) external { balanceOf[to] += n; totalSupply += n; }
    function setTax(uint256 t) external { tax = t; }
    function approve(address who, uint256 n) external returns (bool) { allowance[msg.sender][who] = n; return true; }
    function transfer(address to, uint256 n) external returns (bool) { _move(msg.sender, to, n); return true; }
    function transferFrom(address a, address b, uint256 n) external returns (bool) { allowance[a][msg.sender] -= n; _move(a, b, n); return true; }
    function _move(address a, address b, uint256 n) internal { balanceOf[a] -= n; uint256 t = n * tax / 100; balanceOf[b] += n - t; totalSupply -= t; emit Transfer(a, b, n - t); }
}

/// answers nothing, like USDT on Ethereum
contract Quiet {
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance; uint256 public totalSupply;
    function mint(address to, uint256 n) external { balanceOf[to] += n; totalSupply += n; }
    function approve(address who, uint256 n) external { allowance[msg.sender][who] = n; }
    function transfer(address to, uint256 n) external { balanceOf[msg.sender] -= n; balanceOf[to] += n; }
    function transferFrom(address a, address b, uint256 n) external { allowance[a][msg.sender] -= n; balanceOf[a] -= n; balanceOf[b] += n; }
}

contract Liar { function balanceOf(address) external pure returns (uint256) { return 1e30; } function transferFrom(address, address, uint256) external pure returns (bool) { return false; } function transfer(address, uint256) external pure returns (bool) { return false; } }

/// a wallet that is a contract: it refuses money, or tries to come in again while it is being paid
contract Wild {
    bool public refuse; address aim; bytes call_; bool public again; uint256 public tries;
    function set(bool r, address a, bytes calldata c) external { refuse = r; aim = a; call_ = c; }
    function go(address to, uint256 v, bytes calldata c) external payable returns (bytes memory) { (bool ok, bytes memory a) = to.call{value: v}(c); if (!ok) assembly { revert(add(a, 32), mload(a)) } return a; }
    receive() external payable { if (refuse) revert("no"); if (aim != address(0)) { tries++; (bool ok,) = aim.call(call_); if (ok) again = true; } }
}

abstract contract PactsBase is Test {
    FortPacts shop; Coin usd; Coin meme; address constant COIN = address(0); address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address paul = makeAddr("paul"); address anna = makeAddr("anna"); address bob = makeAddr("bob"); address eve = makeAddr("eve"); address purse = makeAddr("purse"); address till = makeAddr("till"); uint256 salt;
    uint256 constant BOND = 0; uint256 constant LEGACY = 1; uint256 constant DEAL = 2; uint256 constant GOAL = 3; uint256 constant HOLD = 4; uint256 constant CIRCLE = 5;

    function setUp() public virtual {
        address[] memory m = new address[](6); m[0] = address(new FortBond()); m[1] = address(new FortLegacy()); m[2] = address(new FortDeal(till)); m[3] = address(new FortGoal(till)); m[4] = address(new FortHold()); m[5] = address(new FortCircle());
        shop = new FortPacts(m); usd = new Coin(); meme = new Coin(); vm.warp(1_800_000_000);
        address[5] memory all = [paul, anna, bob, eve, purse]; for (uint256 i; i < 4; i++) { vm.deal(all[i], 100 ether); usd.mint(all[i], 10_000e6); }
    }
    function none() internal pure returns (FortPacts.Price memory p) {}
    function open(address who, uint256 kind, address token, uint256 amount, bytes memory rules) internal returns (address p) {
        vm.startPrank(who); if (token != COIN && amount != 0) Coin(token).approve(address(shop), amount); p = shop.open{value: token == COIN ? amount : 0}(kind, token, amount, rules, bytes32(++salt), none()); vm.stopPrank();
    }
    function bad(address who, uint256 kind, address token, uint256 amount, bytes memory rules, bytes4 why) internal {
        vm.startPrank(who); if (token != COIN && amount != 0) Coin(token).approve(address(shop), amount); vm.expectRevert(why); shop.open{value: token == COIN ? amount : 0}(kind, token, amount, rules, bytes32(++salt), none()); vm.stopPrank();
    }
    function list(address a) internal pure returns (address[] memory l) { l = new address[](1); l[0] = a; }
    function list(address a, address b) internal pure returns (address[] memory l) { l = new address[](2); (l[0], l[1]) = (a, b); }
    function list(address a, address b, address c) internal pure returns (address[] memory l) { l = new address[](3); (l[0], l[1], l[2]) = (a, b, c); }
    function nums(uint256 a, uint256 b) internal pure returns (uint256[] memory l) { l = new uint256[](2); (l[0], l[1]) = (a, b); }
    function nums(uint256 a) internal pure returns (uint256[] memory l) { l = new uint256[](1); l[0] = a; }
}

contract PactsTest is PactsBase {
    // ---------------------------------------------------------------- the factory
    function legacy(address heir) internal pure returns (bytes memory) { return abi.encode(list(heir), nums(10_000), uint32(90 days)); }

    function test_factory_makes_and_is_paid_at_once() public {
        vm.startPrank(paul); usd.approve(address(shop), 54e6); address p = shop.open(LEGACY, address(usd), 50e6, legacy(anna), 0, FortPacts.Price(address(usd), 4e6, purse));
        assertEq(shop.made(p), LEGACY + 1); assertEq(usd.balanceOf(purse), 4e6); assertEq(usd.balanceOf(p), 50e6); assertEq(Pact(p).owner(), paul); assertEq(p.code.length, 45);
        vm.expectRevert(FortPacts.NotMade.selector); shop.open(LEGACY, COIN, 0, legacy(anna), 0, none()); // the same number twice
        vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, address(usd), 50e6, legacy(anna), "x", FortPacts.Price(address(usd), 4e6, purse)); // not allowed any more
        vm.expectRevert(FortPacts.BadKind.selector); shop.open(6, COIN, 0, "", "y", none());
        vm.expectRevert(FortPacts.NotPaid.selector); shop.open{value: 1}(LEGACY, address(usd), 0, legacy(anna), "z", none());
        vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, COIN, 1, legacy(anna), "z", none()); vm.stopPrank();
        assertEq(usd.balanceOf(purse), 4e6); assertEq(usd.balanceOf(address(shop)), 0); assertEq(shop.modelsList().length, 6);
    }
    function test_factory_uses_only_the_money_of_the_caller() public {
        vm.prank(paul); usd.approve(address(shop), type(uint256).max); vm.startPrank(eve); usd.mint(eve, 0);
        address p = shop.open(LEGACY, COIN, 0, legacy(anna), 0, none()); assertEq(Pact(p).owner(), eve); usd.approve(address(shop), 0);
        vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, address(usd), 50e6, legacy(anna), "a", none()); vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, COIN, 0, legacy(anna), "b", FortPacts.Price(address(usd), 4e6, eve)); vm.stopPrank(); assertEq(usd.balanceOf(paul), 10_000e6);
    }
    function test_factory_refuses_false_tokens() public {
        address liar = address(new Liar()); vm.startPrank(paul); vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, liar, 1, legacy(anna), 0, none()); vm.expectRevert(FortPacts.NotPaid.selector); shop.open(LEGACY, anna, 1, legacy(anna), 0, none()); vm.expectRevert(Pact.WrongMoney.selector); shop.open(LEGACY, anna, 0, legacy(anna), 0, none());
        usd.setTax(1); usd.approve(address(shop), 100e6); vm.expectRevert(Pact.WrongMoney.selector); shop.open(LEGACY, address(usd), 100e6, legacy(anna), 0, none()); vm.stopPrank();
    }
    function test_nobody_starts_a_pact_twice_nor_a_model() public {
        address p = open(paul, LEGACY, COIN, 1 ether, legacy(anna)); vm.startPrank(eve); vm.expectRevert(Pact.AlreadyOpen.selector); Pact(p).start(eve, COIN, 0, legacy(eve)); address m = shop.modelsList()[LEGACY]; vm.expectRevert(Pact.AlreadyOpen.selector); Pact(m).start(eve, COIN, 0, legacy(eve));
        vm.expectRevert(Pact.Reentered.selector); FortLegacy(payable(m)).here(); vm.stopPrank();
    }

    // ---------------------------------------------------------------- the bond
    uint64 constant END = 1_800_000_000 + 60 days;
    function kept(uint256 least) internal view returns (FortBond.Kept[] memory k) { k = new FortBond.Kept[](1); k[0] = FortBond.Kept(address(meme), least); }
    function bond(uint256 least) internal returns (FortBond b) {
        meme.mint(paul, 30e18); meme.mint(purse, 20e18); meme.mint(anna, 100e18); meme.mint(bob, 300e18); meme.mint(makeAddr("pool"), 550e18); b = FortBond(open(paul, BOND, COIN, 10 ether, abi.encode(address(meme), list(purse), kept(least), END)));
    }
    function test_bond_kept_goes_back() public {
        FortBond b = bond(50e18); assertTrue(b.isKept()); vm.expectRevert(FortBond.PromiseHolds.selector); b.declareBroken(); vm.prank(anna); vm.expectRevert(FortBond.PromiseHolds.selector); b.redeem(1);
        vm.prank(paul); vm.expectRevert(Pact.TooEarly.selector); b.takeBack(); vm.prank(paul); meme.transfer(purse, 30e18); assertTrue(b.isKept(), "between the named wallets"); vm.warp(END); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); b.takeBack();
        vm.prank(paul); b.takeBack(); assertEq(paul.balance, 100 ether); vm.prank(paul); vm.expectRevert(Pact.BadAmount.selector); b.takeBack();
    }
    function test_bond_broken_is_shared() public {
        FortBond b = bond(50e18); vm.prank(paul); meme.transfer(eve, 1); vm.prank(bob); b.declareBroken(); assertEq(b.pot(), 10 ether); assertEq(b.shares(), 1000e18); vm.expectRevert(FortBond.IsBroken.selector); b.declareBroken();
        vm.startPrank(anna); meme.approve(address(b), 100e18); b.redeem(100e18); vm.stopPrank(); assertEq(anna.balance, 101 ether, "a tenth of the tokens, a tenth of the money");
        vm.prank(paul); meme.transfer(eve, 30e18 - 1); vm.startPrank(eve); meme.approve(address(b), 30e18); b.redeem(30e18); vm.stopPrank(); assertEq(eve.balance, 100.3 ether, "the maker hides: 3 % of the tokens, 3 % of the money");
        vm.warp(END + 1000 days); vm.prank(paul); vm.expectRevert(FortBond.IsBroken.selector); b.takeBack(); vm.startPrank(bob); meme.approve(address(b), 300e18); b.redeem(300e18); vm.stopPrank(); assertEq(bob.balance, 103 ether, "no deadline"); assertEq(meme.balanceOf(address(b)), 430e18, "given up for good"); vm.prank(paul); vm.expectRevert(Pact.WrongMoney.selector); b.takeOther(address(meme));
    }
    function test_bond_new_tokens_cannot_take_more_than_the_pot() public {
        FortBond b = bond(50e18); vm.prank(paul); meme.transfer(DEAD, 30e18); b.declareBroken(); assertEq(b.shares(), 970e18); meme.mint(eve, 5000e18); vm.startPrank(eve); meme.approve(address(b), type(uint256).max); vm.expectRevert(Pact.BadAmount.selector); b.redeem(971e18); b.redeem(970e18); vm.stopPrank(); assertLe(eve.balance, 110 ether); vm.prank(eve); vm.expectRevert(Pact.BadAmount.selector); b.redeem(1);
    }
    function test_bond_rules() public {
        meme.mint(paul, 100e18); FortBond.Kept[] memory k = kept(50e18); address[] memory no = new address[](0);
        bad(paul, BOND, COIN, 0, abi.encode(address(meme), no, k, END), Pact.BadAmount.selector); bad(paul, BOND, COIN, 1, abi.encode(address(meme), no, k, uint64(vm.getBlockTimestamp() + 1 hours)), Pact.BadDate.selector); bad(paul, BOND, COIN, 1, abi.encode(address(meme), no, k, uint64(vm.getBlockTimestamp() + 2000 days)), Pact.BadDate.selector);
        bad(paul, BOND, COIN, 1, abi.encode(address(meme), list(paul), k, END), Pact.BadRules.selector); bad(paul, BOND, COIN, 1, abi.encode(address(meme), list(DEAD), k, END), Pact.BadRules.selector); bad(paul, BOND, COIN, 1, abi.encode(address(usd), no, k, END), Pact.BadRules.selector); bad(paul, BOND, COIN, 1, abi.encode(eve, no, k, END), Pact.BadRules.selector);
        bad(paul, BOND, COIN, 1, abi.encode(address(meme), no, kept(101e18), END), FortBond.NotKeptNow.selector); bad(paul, BOND, address(meme), 1e18, abi.encode(address(meme), no, k, END), Pact.BadRules.selector); bad(paul, BOND, COIN, 1, abi.encode(address(meme), new address[](10), k, END), Pact.BadRules.selector); bad(paul, BOND, COIN, 1, abi.encode(address(meme), no, new FortBond.Kept[](0), END), Pact.BadRules.selector);
        FortBond.Kept[] memory two = new FortBond.Kept[](2); two[0] = k[0]; two[1] = k[0]; bad(paul, BOND, COIN, 1, abi.encode(address(meme), no, two, END), Pact.BadRules.selector); two[1] = FortBond.Kept(address(usd), 5e6); FortBond b = FortBond(open(paul, BOND, COIN, 1, abi.encode(address(meme), no, two, END))); (address[] memory w, FortBond.Kept[] memory kk) = b.terms(); assertEq(w.length, 1); assertEq(kk.length, 2);
        uint256 all = usd.balanceOf(paul); vm.prank(paul); usd.transfer(eve, all); assertFalse(b.isKept(), "the shares of the pool are gone"); b.declareBroken();
    }
    function test_bond_longer_never_shorter() public {
        FortBond b = bond(50e18); vm.startPrank(paul); vm.expectRevert(Pact.BadDate.selector); b.extend(END); b.extend(END + 10 days); vm.warp(END + 1); vm.expectRevert(Pact.TooEarly.selector); b.takeBack(); vm.stopPrank(); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); b.extend(END + 20 days); vm.warp(END + 10 days); vm.expectRevert(Pact.TooLate.selector); b.declareBroken(); vm.prank(paul); vm.expectRevert(Pact.TooLate.selector); b.extend(END + 20 days);
    }
    /// giving very little gas must never make a promise look broken
    function test_bond_cannot_be_broken_with_little_gas() public {
        FortBond b = bond(50e18); for (uint256 g = 30_000; g < 200_000; g += 1500) { (bool ok,) = address(b).call{gas: g}(abi.encodeCall(b.declareBroken, ())); assertFalse(ok); } assertEq(b.brokenAt(), 0);
    }

    // ---------------------------------------------------------------- the inheritance
    function will() internal returns (FortLegacy l) { l = FortLegacy(payable(open(paul, LEGACY, COIN, 10 ether, abi.encode(list(anna, bob), nums(7500, 2500), uint32(180 days))))); }
    function test_legacy_the_owner_keeps_everything() public {
        FortLegacy l = will(); vm.warp(vm.getBlockTimestamp() + 180 days); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); l.inherit(COIN); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); l.here(); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); l.inherit(COIN);
        vm.prank(paul); l.here(); vm.warp(vm.getBlockTimestamp() + 180 days); vm.prank(paul); l.takeBack(COIN, 4 ether); assertEq(paul.balance, 94 ether); vm.warp(vm.getBlockTimestamp() + 180 days); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); l.inherit(COIN);
        vm.prank(anna); vm.expectRevert(Pact.NotAllowed.selector); l.takeBack(COIN, 1); vm.prank(paul); l.takeBack(COIN, type(uint256).max); assertEq(paul.balance, 100 ether);
    }
    function test_legacy_the_heirs_get_their_part_and_no_more() public {
        FortLegacy l = will(); vm.prank(eve); usd.transfer(address(l), 100e6); vm.warp(vm.getBlockTimestamp() + 180 days + 1); vm.startPrank(anna); l.inherit(COIN); assertEq(anna.balance, 107.5 ether); vm.expectRevert(Pact.BadAmount.selector); l.inherit(COIN); l.inherit(address(usd)); vm.stopPrank(); assertEq(usd.balanceOf(anna), 10_075e6);
        vm.prank(paul); vm.expectRevert(Pact.Over.selector); l.here(); vm.prank(paul); vm.expectRevert(Pact.Over.selector); l.takeBack(COIN, 1); (bool ok,) = address(l).call{value: 4 ether}(""); assertTrue(ok); vm.prank(bob); l.inherit(COIN); assertEq(bob.balance, 103.5 ether, "what came later is shared too"); vm.prank(anna); l.inherit(COIN); assertEq(anna.balance, 110.5 ether); assertEq(address(l).balance, 0); vm.prank(bob); l.inherit(address(usd)); assertEq(usd.balanceOf(address(l)), 0);
    }
    function test_legacy_change_of_mind() public {
        FortLegacy l = will(); vm.prank(paul); l.change(list(eve), nums(10_000), uint32(30 days)); assertEq(l.partOf(anna), 0); vm.warp(vm.getBlockTimestamp() + 30 days + 1); vm.prank(anna); vm.expectRevert(Pact.NotAllowed.selector); l.inherit(COIN); vm.prank(paul); l.change(list(anna, eve), nums(1, 9999), uint32(30 days)); vm.warp(vm.getBlockTimestamp() + 30 days + 1); vm.prank(eve); l.inherit(COIN); assertEq(eve.balance, 109.999 ether);
    }
    function test_legacy_rules() public {
        bad(paul, LEGACY, COIN, 0, abi.encode(list(anna, bob), nums(5000, 4999), uint32(90 days)), Pact.BadRules.selector); bad(paul, LEGACY, COIN, 0, abi.encode(list(anna, anna), nums(5000, 5000), uint32(90 days)), Pact.BadRules.selector); bad(paul, LEGACY, COIN, 0, abi.encode(list(paul), nums(10_000), uint32(90 days)), Pact.BadRules.selector); bad(paul, LEGACY, COIN, 0, abi.encode(list(anna, bob), nums(10_000, 0), uint32(90 days)), Pact.BadRules.selector);
        bad(paul, LEGACY, COIN, 0, abi.encode(list(anna), nums(10_000), uint32(29 days)), Pact.BadDate.selector); bad(paul, LEGACY, COIN, 0, abi.encode(new address[](0), new uint256[](0), uint32(90 days)), Pact.BadRules.selector); vm.prank(paul); vm.expectRevert(); shop.open(LEGACY, COIN, 0, abi.encode(list(anna, bob), nums(type(uint256).max, 10_001), uint32(90 days)), "p", none());
    }
    function test_legacy_an_heir_that_comes_in_again() public {
        Wild w = new Wild(); FortLegacy l = FortLegacy(payable(open(paul, LEGACY, COIN, 10 ether, abi.encode(list(address(w), bob), nums(5000, 5000), uint32(30 days))))); w.set(false, address(l), abi.encodeCall(l.inherit, (COIN))); vm.warp(vm.getBlockTimestamp() + 31 days); w.go(address(l), 0, abi.encodeCall(l.inherit, (COIN))); assertEq(address(w).balance, 5 ether); assertEq(w.tries(), 1); assertFalse(w.again()); w.set(true, address(0), ""); vm.prank(bob); l.inherit(COIN); assertEq(bob.balance, 105 ether);
    }

    // ---------------------------------------------------------------- paid when it is done
    function deal_(address seller, address judge) internal returns (FortDeal d) { d = FortDeal(open(paul, DEAL, address(usd), 100e6, abi.encode(seller, judge, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)))); }
    function test_deal_the_simple_ways() public {
        FortDeal d = deal_(anna, address(0)); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); d.pay(); vm.prank(anna); vm.expectRevert(Pact.NotAllowed.selector); d.pay(); vm.prank(paul); d.pay(); assertEq(usd.balanceOf(anna), 10_099.5e6); assertEq(usd.balanceOf(till), 0.5e6, "half a percent of what the seller receives"); vm.prank(paul); vm.expectRevert(Pact.Over.selector); d.pay(); vm.prank(anna); vm.expectRevert(Pact.Over.selector); d.giveBack();
        d = deal_(anna, address(0)); vm.prank(paul); vm.expectRevert(Pact.NotAllowed.selector); d.giveBack(); vm.prank(anna); d.giveBack(); assertEq(usd.balanceOf(paul), 9_900e6);
        d = deal_(anna, address(0)); vm.warp(d.by()); vm.prank(paul); vm.expectRevert(Pact.TooEarly.selector); d.takeBack(); vm.warp(vm.getBlockTimestamp() + 1); vm.prank(anna); vm.expectRevert(Pact.TooLate.selector); d.done(); vm.prank(paul); d.takeBack(); assertEq(usd.balanceOf(paul), 9_900e6); assertEq(usd.balanceOf(till), 0.5e6, "nothing of what goes back");
    }
    function test_deal_done_without_objection() public {
        FortDeal d = deal_(anna, bob); vm.prank(paul); vm.expectRevert(Pact.TooEarly.selector); d.object(); vm.prank(anna); d.done(); vm.warp(vm.getBlockTimestamp() + 5 days); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); d.collect(); vm.prank(bob); vm.expectRevert(Pact.TooEarly.selector); d.decide(0); vm.warp(vm.getBlockTimestamp() + 1); vm.prank(paul); vm.expectRevert(Pact.TooLate.selector); d.object(); vm.prank(paul); vm.expectRevert(Pact.TooLate.selector); d.takeBack(); vm.prank(anna); d.collect(); assertEq(usd.balanceOf(anna), 10_099.5e6);
    }
    function test_deal_objection() public {
        FortDeal d = deal_(anna, bob); vm.prank(anna); d.done(); vm.prank(paul); d.object(); vm.warp(vm.getBlockTimestamp() + 30 days); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); d.collect(); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); d.decide(1); vm.prank(bob); vm.expectRevert(Pact.BadAmount.selector); d.decide(100e6 + 1); vm.prank(bob); d.decide(30e6); assertEq(usd.balanceOf(anna), 10_029.85e6); assertEq(usd.balanceOf(paul), 9_970e6); assertEq(usd.balanceOf(till), 0.15e6); assertEq(d.held(), 0);
        d = deal_(anna, address(0)); vm.prank(anna); d.done(); vm.prank(paul); d.object(); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); d.decide(0); }
    function test_deal_agree_or_half() public {
        FortDeal d = deal_(anna, address(0)); vm.prank(paul); d.propose(0); vm.prank(anna); d.propose(60e6); assertEq(uint256(d.state()), 0); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); d.propose(60e6); vm.prank(paul); d.propose(60e6); assertEq(usd.balanceOf(anna), 10_059.7e6); assertEq(d.held(), 0);
        d = deal_(anna, address(0)); vm.prank(paul); d.propose(0); assertEq(uint256(d.state()), 0, "one voice is not two"); vm.prank(anna); d.done(); vm.prank(paul); d.object(); vm.warp(vm.getBlockTimestamp() + 90 days); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); d.half(); vm.warp(vm.getBlockTimestamp() + 1); vm.prank(anna); d.half(); assertEq(usd.balanceOf(anna), 10_109.45e6); assertEq(d.held(), 0);
    }
    function test_deal_a_seller_that_refuses_money_blocks_nobody() public {
        Wild w = new Wild(); FortDeal d = FortDeal(open(paul, DEAL, COIN, 10 ether, abi.encode(address(w), bob, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)))); w.set(true, address(0), ""); w.go(address(d), 0, abi.encodeCall(d.done, ())); vm.prank(paul); d.object(); vm.prank(bob); d.decide(4 ether); assertEq(paul.balance, 96 ether); assertEq(d.owed(address(w)), 3.98 ether); assertEq(till.balance, 0.02 ether); w.set(false, address(d), abi.encodeCall(d.withdraw, ())); w.go(address(d), 0, abi.encodeCall(d.withdraw, ())); assertEq(address(w).balance, 3.98 ether); assertFalse(w.again()); vm.expectRevert(Pact.BadAmount.selector); d.withdraw();
    }
    function test_deal_rules() public {
        uint64 t = uint64(vm.getBlockTimestamp() + 10 days); bad(paul, DEAL, COIN, 0, abi.encode(anna, bob, t, uint32(5 days)), Pact.BadAmount.selector); bad(paul, DEAL, COIN, 1, abi.encode(paul, bob, t, uint32(5 days)), Pact.BadRules.selector); bad(paul, DEAL, COIN, 1, abi.encode(anna, anna, t, uint32(5 days)), Pact.BadRules.selector); bad(paul, DEAL, COIN, 1, abi.encode(anna, paul, t, uint32(5 days)), Pact.BadRules.selector); bad(paul, DEAL, COIN, 1, abi.encode(anna, bob, uint64(1), uint32(5 days)), Pact.BadDate.selector); bad(paul, DEAL, COIN, 1, abi.encode(anna, bob, t, uint32(1 hours)), Pact.BadDate.selector);
    }

    // ---------------------------------------------------------------- the pot
    function goal_() internal returns (FortGoal g) { g = FortGoal(open(paul, GOAL, COIN, 1 ether, abi.encode(purse, uint256(10 ether), uint64(vm.getBlockTimestamp() + 10 days)))); }
    function test_goal_reached() public {
        FortGoal g = goal_(); vm.prank(anna); g.give{value: 5 ether}(5 ether); vm.expectRevert(Pact.TooEarly.selector); g.collect(); vm.expectRevert(Pact.TooEarly.selector); g.refund(anna); vm.prank(bob); g.give{value: 4 ether}(4 ether); assertTrue(g.reached()); vm.prank(paul); vm.expectRevert(Pact.TooLate.selector); g.cancel(); vm.prank(eve); g.collect(); assertEq(purse.balance, 9.95 ether, "whoever asks, it goes to the person named"); assertEq(till.balance, 0.05 ether);
        vm.prank(bob); g.give{value: 1 ether}(1 ether); g.collect(); assertEq(purse.balance, 10.945 ether); assertEq(till.balance, 0.055 ether); vm.warp(vm.getBlockTimestamp() + 1000 days); vm.expectRevert(Pact.TooEarly.selector); g.refund(anna); vm.prank(bob); vm.expectRevert(Pact.TooLate.selector); g.give{value: 1}(1); assertEq(g.givers(), 3);
    }
    function test_goal_missed_cancelled_or_forgotten() public {
        FortGoal g = goal_(); vm.prank(anna); g.give{value: 5 ether}(5 ether); vm.warp(vm.getBlockTimestamp() + 10 days); g.refund(anna); assertEq(anna.balance, 100 ether); vm.expectRevert(Pact.BadAmount.selector); g.refund(anna); vm.expectRevert(Pact.TooEarly.selector); g.collect(); g.refund(paul); assertEq(address(g).balance, 0);
        g = goal_(); vm.prank(anna); g.give{value: 5 ether}(5 ether); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); g.cancel(); vm.prank(purse); g.cancel(); vm.prank(anna); vm.expectRevert(Pact.Over.selector); g.give{value: 1}(1); g.refund(anna); g.refund(paul); assertEq(address(g).balance, 0);
        g = goal_(); vm.prank(anna); g.give{value: 9 ether}(9 ether); vm.warp(g.until() + 180 days); vm.expectRevert(Pact.TooEarly.selector); g.refund(anna); vm.warp(vm.getBlockTimestamp() + 1); g.refund(anna); vm.expectRevert(Pact.Over.selector); g.collect(); g.refund(paul); assertEq(address(g).balance, 0);
    }
    function test_goal_money() public {
        FortGoal g = FortGoal(open(paul, GOAL, address(usd), 0, abi.encode(purse, uint256(100e6), uint64(vm.getBlockTimestamp() + 10 days)))); vm.startPrank(anna); usd.approve(address(g), 50e6); vm.expectRevert(Pact.WrongMoney.selector); g.give{value: 1}(50e6); vm.expectRevert(Pact.BadAmount.selector); g.give(0); usd.setTax(10); g.give(50e6); vm.stopPrank(); assertEq(g.gave(anna), 45e6, "what really came"); usd.setTax(0); vm.warp(vm.getBlockTimestamp() + 11 days); g.refund(anna); assertEq(usd.balanceOf(address(g)), 0);
        g = goal_(); vm.prank(anna); vm.expectRevert(Pact.WrongMoney.selector); g.give{value: 1}(2); bad(paul, GOAL, COIN, 0, abi.encode(purse, uint256(0), uint64(vm.getBlockTimestamp() + 10 days)), Pact.BadRules.selector); bad(paul, GOAL, COIN, 0, abi.encode(purse, uint256(1), uint64(vm.getBlockTimestamp() + 400 days)), Pact.BadDate.selector);
    }

    // ---------------------------------------------------------------- hold together
    function hold(uint256 prize, uint16 penalty) internal returns (FortHold h) { h = FortHold(open(paul, HOLD, address(usd), prize, abi.encode(address(meme), uint64(vm.getBlockTimestamp() + 5 days), uint64(vm.getBlockTimestamp() + 35 days), penalty, uint256(10)))); }
    function enter(FortHold h, address who, uint256 n) internal { meme.mint(who, n); vm.startPrank(who); meme.approve(address(h), n); h.enter(n); vm.stopPrank(); }
    function test_hold_reward() public {
        FortHold h = hold(90e6, 0); enter(h, anna, 100); enter(h, bob, 200); enter(h, eve, 300); vm.warp(vm.getBlockTimestamp() + 6 days); vm.startPrank(anna); vm.expectRevert(Pact.TooLate.selector); h.enter(1); vm.expectRevert(Pact.TooEarly.selector); h.finish(); vm.stopPrank(); vm.prank(eve); h.quit(); assertEq(meme.balanceOf(eve), 300, "no penalty, but no reward"); vm.warp(vm.getBlockTimestamp() + 40 days);
        vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); h.finish(); vm.prank(anna); vm.expectRevert(Pact.TooLate.selector); h.quit(); vm.prank(anna); h.finish(); assertEq(usd.balanceOf(anna), 10_030e6); assertEq(meme.balanceOf(anna), 100); vm.prank(anna); vm.expectRevert(Pact.NotAllowed.selector); h.finish(); vm.prank(bob); h.finish(); assertEq(usd.balanceOf(bob), 10_060e6); assertEq(h.held(), 0); vm.prank(paul); vm.expectRevert(Pact.Over.selector); h.takeBack();
    }
    function test_hold_penalty_is_shared() public {
        FortHold h = hold(0, 1000); enter(h, anna, 1000); enter(h, bob, 3000); enter(h, eve, 1000); vm.prank(eve); h.quit(); assertEq(meme.balanceOf(eve), 1000, "free before the start"); vm.startPrank(eve); meme.approve(address(h), 1000); h.enter(1000); vm.stopPrank(); vm.warp(vm.getBlockTimestamp() + 6 days);
        vm.prank(eve); h.quit(); assertEq(meme.balanceOf(eve), 900); assertApproxEqAbs(h.gained(anna), 25, 1); assertApproxEqAbs(h.gained(bob), 75, 1); vm.prank(anna); h.quit(); assertEq(meme.balanceOf(anna), 900); assertApproxEqAbs(h.gained(bob), 200, 1, "what she had gained goes to who stays"); vm.prank(bob); h.quit(); assertApproxEqAbs(meme.balanceOf(bob), 3200, 1, "the last one takes all"); assertLe(meme.balanceOf(address(h)), 1);
    }
    function test_hold_nobody_stays_or_the_prize_is_the_same_token() public {
        FortHold h = hold(90e6, 500); enter(h, anna, 100); vm.warp(vm.getBlockTimestamp() + 6 days); vm.prank(anna); h.quit(); assertEq(meme.balanceOf(anna), 100); vm.warp(vm.getBlockTimestamp() + 40 days); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); h.takeBack(); vm.prank(paul); h.takeBack(); assertEq(usd.balanceOf(paul), 10_000e6);
        meme.mint(paul, 500); h = FortHold(open(paul, HOLD, address(meme), 500, abi.encode(address(meme), uint64(vm.getBlockTimestamp() + 5 days), uint64(vm.getBlockTimestamp() + 35 days), uint16(1000), uint256(10)))); enter(h, bob, 100); enter(h, eve, 100); vm.warp(vm.getBlockTimestamp() + 6 days); vm.prank(eve); h.quit(); meme.mint(paul, 100); vm.startPrank(paul); meme.approve(address(h), 100); h.addPrize(100); vm.stopPrank(); vm.warp(vm.getBlockTimestamp() + 35 days); vm.prank(bob); h.finish(); assertEq(meme.balanceOf(bob), 710); assertEq(meme.balanceOf(address(h)), 0); vm.prank(paul); vm.expectRevert(Pact.WrongMoney.selector); h.takeOther(address(meme));
    }
    function test_hold_rules() public {
        uint64 n = uint64(vm.getBlockTimestamp()); bad(paul, HOLD, COIN, 0, abi.encode(eve, n + 5 days, n + 35 days, uint16(0), uint256(0)), Pact.BadRules.selector); bad(paul, HOLD, COIN, 0, abi.encode(address(meme), n + 5 days, n + 35 days, uint16(5001), uint256(0)), Pact.BadRules.selector); bad(paul, HOLD, COIN, 0, abi.encode(address(meme), n, n + 35 days, uint16(0), uint256(0)), Pact.BadDate.selector); bad(paul, HOLD, COIN, 0, abi.encode(address(meme), n + 5 days, n + 5 days, uint16(0), uint256(0)), Pact.BadDate.selector); FortHold h = hold(0, 0); meme.mint(anna, 9); vm.startPrank(anna); meme.approve(address(h), 9); vm.expectRevert(Pact.BadAmount.selector); h.enter(9); vm.stopPrank();
    }

    // ---------------------------------------------------------------- the circle
    function circle(uint256 deposit) internal returns (FortCircle c) { c = FortCircle(open(paul, CIRCLE, address(usd), 0, abi.encode(list(anna, bob, eve), uint256(100e6), deposit, uint32(30 days), uint64(vm.getBlockTimestamp() + 5 days)))); }
    function join(FortCircle c, address who) internal { vm.startPrank(who); usd.approve(address(c), type(uint256).max); c.join(); vm.stopPrank(); }
    function pay(FortCircle c, address who, uint256 t) internal { vm.prank(who); c.pay(t); }
    function test_circle_everybody_pays() public {
        FortCircle c = circle(50e6); join(c, anna); join(c, bob); join(c, eve); vm.prank(paul); vm.expectRevert(Pact.NotAllowed.selector); c.join(); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); c.pay(1); vm.warp(c.from()); vm.prank(anna); vm.expectRevert(Pact.TooLate.selector); c.quit(); vm.prank(anna); vm.expectRevert(Pact.Over.selector); c.pay(0);
        pay(c, bob, 0); vm.prank(bob); vm.expectRevert(Pact.Over.selector); c.pay(0); vm.expectRevert(Pact.TooEarly.selector); c.close(); pay(c, eve, 0); c.close(); vm.prank(anna); c.withdraw(); assertEq(usd.balanceOf(anna), 10_150e6, "the turn, less the deposit"); pay(c, anna, 1); pay(c, eve, 1); vm.expectRevert(Pact.TooEarly.selector); c.close(); vm.warp(c.from() + 30 days); c.close(); pay(c, anna, 2); pay(c, bob, 2); vm.warp(c.from() + 60 days); c.close(); vm.expectRevert(Pact.TooEarly.selector); c.close();
        vm.prank(anna); c.withdraw(); vm.prank(bob); c.withdraw(); vm.prank(eve); c.withdraw(); assertEq(usd.balanceOf(anna), 10_000e6); assertEq(usd.balanceOf(bob), 10_000e6); assertEq(usd.balanceOf(eve), 10_000e6); assertEq(c.held(), 0);
    }
    function test_circle_the_first_one_runs_away() public {
        FortCircle c = circle(200e6); join(c, anna); join(c, bob); join(c, eve); vm.warp(c.from()); pay(c, bob, 0); pay(c, eve, 0); c.close(); vm.prank(anna); c.withdraw(); pay(c, eve, 1); vm.warp(c.from() + 60 days); c.close(); pay(c, bob, 2); vm.warp(c.from() + 90 days); c.close(); vm.prank(bob); c.withdraw(); vm.prank(eve); c.withdraw(); assertEq(usd.balanceOf(bob), 10_000e6, "a full deposit covers everything"); assertEq(usd.balanceOf(eve), 10_000e6); assertEq(usd.balanceOf(anna), 10_000e6); assertEq(c.held(), 0);
        c = circle(50e6); join(c, anna); join(c, bob); join(c, eve); vm.warp(c.from()); pay(c, bob, 0); pay(c, eve, 0); c.close(); vm.prank(anna); c.withdraw(); pay(c, eve, 1); vm.warp(c.from() + 60 days); c.close(); pay(c, bob, 2); vm.warp(c.from() + 90 days); c.close(); vm.prank(bob); c.withdraw(); vm.prank(eve); c.withdraw(); assertEq(usd.balanceOf(anna), 10_150e6, "she ran away with 150"); assertEq(usd.balanceOf(bob) + usd.balanceOf(eve), 19_850e6); assertEq(c.held(), 0);
    }
    function test_circle_debts_are_taken_from_their_turn() public {
        FortCircle c = circle(0); join(c, anna); join(c, bob); join(c, eve); vm.warp(c.from()); pay(c, bob, 0); vm.warp(c.endOf(0)); c.close(); assertEq(c.owed(anna), 100e6, "eve did not pay"); pay(c, anna, 1); vm.warp(c.endOf(1)); c.close(); assertEq(c.owed(bob), 100e6); pay(c, anna, 2); pay(c, bob, 2); c.close(); assertEq(c.owed(anna), 200e6, "eve owed her"); assertEq(c.owed(bob), 200e6); assertEq(c.owed(eve), 0); vm.prank(anna); c.withdraw(); vm.prank(bob); c.withdraw(); assertEq(c.held(), 0); vm.prank(eve); vm.expectRevert(Pact.BadAmount.selector); c.withdraw();
    }
    function test_circle_somebody_is_missing() public {
        FortCircle c = circle(50e6); join(c, anna); join(c, bob); vm.prank(bob); c.quit(); join(c, bob); vm.warp(c.from()); vm.prank(eve); vm.expectRevert(Pact.TooLate.selector); c.join(); vm.prank(anna); vm.expectRevert(Pact.TooEarly.selector); c.pay(1); vm.expectRevert(Pact.TooEarly.selector); c.close(); vm.prank(anna); c.quit(); vm.prank(anna); vm.expectRevert(Pact.Over.selector); c.quit(); vm.warp(vm.getBlockTimestamp() + 100 days); vm.prank(bob); c.quit(); vm.prank(eve); vm.expectRevert(Pact.Over.selector); c.quit(); assertEq(c.held(), 0); assertEq(usd.balanceOf(anna), 10_000e6);
    }
    function test_circle_rules_and_money() public {
        uint64 f = uint64(vm.getBlockTimestamp() + 5 days); bad(paul, CIRCLE, COIN, 0, abi.encode(list(anna, anna), uint256(1), uint256(0), uint32(30 days), f), Pact.BadRules.selector); bad(paul, CIRCLE, COIN, 0, abi.encode(list(anna), uint256(1), uint256(0), uint32(30 days), f), Pact.BadRules.selector); bad(paul, CIRCLE, COIN, 0, abi.encode(list(anna, bob), uint256(1), uint256(2), uint32(30 days), f), Pact.BadRules.selector); bad(paul, CIRCLE, COIN, 1, abi.encode(list(anna, bob), uint256(1), uint256(0), uint32(30 days), f), Pact.BadRules.selector); bad(paul, CIRCLE, COIN, 0, abi.encode(list(anna, bob), uint256(1), uint256(0), uint32(1 hours), f), Pact.BadDate.selector);
        FortCircle c = circle(50e6); usd.setTax(1); vm.startPrank(anna); usd.approve(address(c), type(uint256).max); vm.expectRevert(Pact.WrongMoney.selector); c.join(); vm.stopPrank(); c = FortCircle(open(paul, CIRCLE, COIN, 0, abi.encode(list(anna, bob), uint256(1 ether), uint256(0), uint32(30 days), f))); vm.prank(anna); vm.expectRevert(Pact.WrongMoney.selector); c.join{value: 1}(); vm.prank(anna); c.join(); vm.prank(bob); c.join(); vm.warp(f); vm.prank(bob); vm.expectRevert(Pact.WrongMoney.selector); c.pay{value: 0.5 ether}(0); vm.prank(bob); c.pay{value: 1 ether}(0); c.close(); vm.prank(anna); c.withdraw(); assertEq(anna.balance, 101 ether);
    }

    // ---------------------------------------------------------------- our part
    function test_part_has_an_address_that_cannot_change() public {
        vm.expectRevert(Pact.BadRules.selector); new FortDeal(address(0)); vm.expectRevert(Pact.BadRules.selector); new FortGoal(address(0)); FortDeal d = deal_(anna, bob); FortGoal g = goal_(); assertEq(d.till(), till); assertEq(g.till(), till); assertEq(d.PART(), 50); assertEq(g.PART(), 50);
        FortDeal one = FortDeal(open(paul, DEAL, address(usd), 199, abi.encode(anna, bob, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)))); vm.prank(paul); one.pay(); assertEq(usd.balanceOf(anna), 10_000e6 + 199, "under two hundred units, there is nothing to cut");
    }
    function test_part_never_stops_anybody() public {
        Wild w = new Wild(); w.set(true, address(0), ""); address[] memory m = new address[](6); m[0] = address(new FortBond()); m[1] = address(new FortLegacy()); m[2] = address(new FortDeal(address(w))); m[3] = address(new FortGoal(address(w))); m[4] = address(new FortHold()); m[5] = address(new FortCircle()); shop = new FortPacts(m);
        FortDeal d = FortDeal(open(paul, DEAL, COIN, 10 ether, abi.encode(anna, bob, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)))); vm.prank(paul); d.pay(); assertEq(anna.balance, 110 ether, "the address refuses its part: the seller has everything"); assertEq(address(w).balance, 0);
        FortGoal g = goal_(); vm.prank(bob); g.give{value: 9 ether}(9 ether); g.collect(); assertEq(purse.balance, 10 ether); assertEq(address(g).balance, 0);
        FortDeal e = FortDeal(open(eve, DEAL, COIN, 10 ether, abi.encode(anna, bob, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)))); w.set(false, address(e), abi.encodeCall(e.withdraw, ())); vm.prank(eve); e.pay(); assertEq(address(w).balance, 0.05 ether); assertEq(w.tries(), 1); assertFalse(w.again(), "it cannot come in again while it is paid"); assertEq(anna.balance, 119.95 ether);
    }

    // ---------------------------------------------------------------- odd money
    function test_a_token_that_answers_nothing() public {
        Quiet q = new Quiet(); q.mint(paul, 100); vm.startPrank(paul); q.approve(address(shop), 100); address p = shop.open(DEAL, address(q), 100, abi.encode(anna, bob, uint64(vm.getBlockTimestamp() + 10 days), uint32(5 days)), "q", none()); FortDeal(p).pay(); vm.stopPrank(); assertEq(q.balanceOf(anna), 100);
    }
    function test_other_tokens_by_mistake() public {
        FortDeal d = deal_(anna, bob); vm.prank(eve); meme.mint(address(d), 5); vm.prank(eve); vm.expectRevert(Pact.NotAllowed.selector); d.takeOther(address(meme)); vm.startPrank(paul); d.takeOther(address(meme)); vm.expectRevert(Pact.WrongMoney.selector); d.takeOther(address(usd)); vm.stopPrank(); assertEq(meme.balanceOf(paul), 5); FortLegacy l = will(); vm.prank(paul); vm.expectRevert(Pact.WrongMoney.selector); l.takeOther(address(usd));
    }
}
