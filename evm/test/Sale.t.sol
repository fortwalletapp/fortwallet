// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortSale, FortSales} from "../src/FortSale.sol";
import {Coin, Quiet} from "./Pacts.t.sol";
import {Nasty, Fickle} from "./Lock.t.sol";

/// a token that lets only small amounts through, since a day that its owner chose, or nothing at all
contract Tight { mapping(address => uint256) public balanceOf; uint256 public top = type(uint256).max; function setTop(uint256 n) external { top = n; } function mint(address to, uint256 n) external { balanceOf[to] += n; } function transfer(address to, uint256 n) external returns (bool) { require(n <= top, "limit"); balanceOf[msg.sender] -= n; balanceOf[to] += n; return true; } function transferFrom(address a, address b, uint256 n) external returns (bool) { require(n <= top, "limit"); balanceOf[a] -= n; balanceOf[b] += n; return true; } }
/// a wallet that refuses coins
contract Closed { }
/// a wallet that works a lot when it receives coins
contract Heavy { uint256[] public l; receive() external payable { for (uint256 i; i < 40; i++) l.push(i); } }
/// a buyer that buys again while its change comes back
contract Greedy { address aim; bool public again; uint256 public calls; function go(address a, uint256 v) external payable { aim = a; (bool ok,) = a.call{value: v}(""); require(ok, "refused"); } receive() external payable { calls++; (bool ok,) = aim.call{value: 1}(""); if (ok) again = true; } }
/// a buyer that cannot take its change back
contract NoChange { function go(address a, uint256 v) external payable returns (bool ok) { (ok,) = a.call{value: v}(""); } }

abstract contract SaleBase is Test {
    FortSales shop; Coin fort; address dev = makeAddr("dev"); address seller = makeAddr("seller"); address till = makeAddr("fort wallet"); address anna = makeAddr("anna"); address bob = makeAddr("bob"); address eve = makeAddr("eve"); uint40 constant T0 = 1_800_000_000; uint256 constant ALL = type(uint256).max;
    function setUp() public virtual { vm.warp(T0); shop = new FortSales(till); fort = new Coin(); fort.mint(dev, 1e27); vm.prank(dev); fort.approve(address(shop), ALL); vm.deal(anna, 10 ether); vm.deal(bob, 10 ether); vm.deal(eve, 10 ether); }
    /// 100,000 tokens for 0.001 of the coin, and 200,000 at most for one wallet
    function terms() internal view returns (FortSale.Terms memory) { return FortSale.Terms(address(fort), 0, 0, seller, 100_000e18, 0.001 ether, 200_000e18, 0); }
    /// what the seller receives of a payment, and what we do
    function net(uint256 c) internal pure returns (uint256) { return c - part(c); }
    function part(uint256 c) internal pure returns (uint256) { return c * 50 / 10_000; }
    function open(FortSale.Terms memory t, uint256 n) internal returns (FortSale) { vm.prank(dev); return FortSale(payable(shop.open(t, n, address(0)))); }
    function send(address who, FortSale s, uint256 v) internal returns (bool ok, bytes4 why) { vm.prank(who); bytes memory out; (ok, out) = address(s).call{value: v}(""); if (!ok && out.length >= 4) why = bytes4(out); }
    function good(address who, FortSale s, uint256 v) internal { (bool ok,) = send(who, s, v); assertTrue(ok); }
    function bad(address who, FortSale s, uint256 v, bytes4 why) internal { uint256 had = who.balance; (bool ok, bytes4 w) = send(who, s, v); assertFalse(ok); assertEq(w, why); assertEq(who.balance, had, "the coins never left"); }
}

contract SaleTest is SaleBase {
    // ---------------------------------------------------------------- what was asked
    function test_whatWasAsked() public {
        FortSale s = open(terms(), 1_000_000e18); assertEq(s.left(), 1_000_000e18); assertTrue(shop.made(address(s)));
        good(anna, s, 0.001 ether); assertEq(fort.balanceOf(anna), 100_000e18); assertEq(seller.balance, 0.000995 ether, "paid to the seller at once"); assertEq(till.balance, 0.000005 ether, "and our 0.5 %");
        good(bob, s, 0.0015 ether); assertEq(fort.balanceOf(bob), 150_000e18, "half more, half more");
        good(bob, s, 0.001 ether); assertEq(fort.balanceOf(bob), 200_000e18, "never above the maximum"); assertEq(bob.balance, 10 ether - 0.002 ether, "and the change comes back"); assertEq(s.bought(bob), 200_000e18);
        bad(bob, s, 0.001 ether, FortSale.Enough.selector); assertEq(s.sold(), 300_000e18); assertEq(s.raised(), 0.003 ether); assertEq(seller.balance, 0.002985 ether); assertEq(till.balance, 0.000015 ether); assertEq(address(s).balance, 0);
    }
    function test_theLastOneTakesWhatIsLeft() public {
        FortSale.Terms memory t = terms(); t.most = 0; FortSale s = open(t, 250_000e18); good(anna, s, 0.002 ether); good(bob, s, 1 ether); assertEq(fort.balanceOf(bob), 50_000e18); assertEq(bob.balance, 10 ether - 0.0005 ether); assertEq(s.left(), 0); bad(eve, s, 0.001 ether, FortSale.SoldOut.selector);
        vm.prank(dev); fort.transfer(address(s), 100_000e18); good(eve, s, 0.001 ether); assertEq(fort.balanceOf(eve), 100_000e18, "more tokens can be added by sending them");
    }
    function test_dates() public {
        FortSale.Terms memory t = terms(); t.from = T0 + 1 days; t.until = T0 + 3 days; FortSale s = open(t, 1e24); (uint256 a,) = s.quote(anna, 0.001 ether); assertEq(a, 0); bad(anna, s, 0.001 ether, FortSale.NotYet.selector); vm.warp(T0 + 1 days); good(anna, s, 0.001 ether); vm.warp(T0 + 3 days - 1); good(bob, s, 0.001 ether); vm.warp(T0 + 3 days); bad(eve, s, 0.001 ether, FortSale.Over.selector); vm.prank(dev); s.close(); assertEq(fort.balanceOf(dev), 1e27 - 200_000e18);
    }
    function test_quoteSaysWhatHappens() public {
        FortSale s = open(terms(), 1_000_000e18); (uint256 a, uint256 c) = s.quote(anna, 0.0005 ether); assertEq(a, 50_000e18); assertEq(c, 0.0005 ether); (a, c) = s.quote(anna, 1 ether); assertEq(a, 200_000e18); assertEq(c, 0.002 ether); (a, c) = s.quote(anna, ALL); assertEq(a, 0); assertEq(c, 0); (a, c) = s.quote(anna, 0); assertEq(a, 0);
        FortSale.Terms memory t = s.terms(); assertEq(t.token, address(fort)); assertEq(t.payee, seller); assertEq(t.gives, 100_000e18); assertEq(t.asks, 0.001 ether); assertEq(t.most, 200_000e18); assertEq(s.owner(), dev);
    }
    /// a token without decimals: what falls between two units comes back, it is not kept
    function test_theChangeOfABigUnit() public { FortSale.Terms memory t = terms(); t.gives = 1; t.asks = 1 ether; t.most = 0; FortSale s = open(t, 100); good(anna, s, 1.9 ether); assertEq(fort.balanceOf(anna), 1); assertEq(anna.balance, 9 ether); assertEq(seller.balance, 0.995 ether); assertEq(till.balance, 0.005 ether); assertEq(s.raised(), 1 ether); }
    function test_forHoldersOnly() public {
        FortSale.Terms memory t = terms(); t.need = 1000e18; FortSale s = open(t, 1e24); bad(anna, s, 0.001 ether, FortSale.NotHolder.selector); (uint256 a,) = s.quote(anna, 0.001 ether); assertEq(a, 0); fort.mint(anna, 1000e18 - 1); bad(anna, s, 0.001 ether, FortSale.NotHolder.selector); fort.mint(anna, 1); (a,) = s.quote(anna, 0.001 ether); assertEq(a, 100_000e18); good(anna, s, 0.001 ether); assertEq(fort.balanceOf(anna), 101_000e18); assertEq(s.terms().need, 1000e18);
    }
    function test_buyersAreCounted() public { FortSale s = open(terms(), 1e24); assertEq(s.buyers(), 0); good(anna, s, 0.001 ether); good(anna, s, 0.0001 ether); assertEq(s.buyers(), 1); good(bob, s, 0.001 ether); assertEq(s.buyers(), 2); bad(eve, s, 0, FortSale.TooLittle.selector); assertEq(s.buyers(), 2); assertEq(s.owner(), dev); assertFalse(s.closed()); vm.prank(dev); s.close(); assertEq(s.buyers(), 2); assertEq(s.owner(), dev); }
    /// what the site asks for its page goes with the same signature, straight to the site
    function test_thePriceOfThePage() public {
        vm.deal(dev, 1 ether); address purse = makeAddr("purse"); vm.expectEmit(false, true, false, true, address(shop)); emit FortSales.Paid(address(0), purse, 0.002 ether); vm.prank(dev); address a = shop.open{value: 0.002 ether}(terms(), 1e24, purse); assertTrue(shop.made(a)); assertEq(purse.balance, 0.002 ether); assertEq(address(shop).balance, 0); assertEq(a.balance, 0);
        vm.prank(dev); vm.expectRevert(FortSales.NotPaid.selector); shop.open{value: 1}(terms(), 1e24, address(0)); address no = address(new Closed()); vm.prank(dev); vm.expectRevert(FortSales.NotPaid.selector); shop.open{value: 1}(terms(), 1e24, no); assertEq(dev.balance, 1 ether - 0.002 ether); assertEq(shop.count(dev), 1);
    }
    /// the same address on another network, where the sale was never opened: the coins sent there by mistake go back to the seller, and to nobody else
    function test_theWrongNetwork() public {
        FortSale.Terms memory t = terms(); Closed c = new Closed(); t.payee = address(c); uint256 here = vm.snapshotState(); FortSale s = open(t, 1e24); address a = address(s); vm.revertToState(here); assertEq(a.code.length, 0); assertEq(shop.count(dev), 0); vm.deal(a, 0.5 ether); Quiet q = new Quiet(); q.mint(a, 9); // as on the other network: nothing there but what was sent
        vm.prank(eve); address other = shop.recover(0, t, 1e24); assertTrue(other != a, "somebody else makes another address"); assertEq(a.balance, 0.5 ether); vm.prank(dev); address got = shop.recover(0, t, 1e24); assertEq(got, a); assertEq(dev.balance, 0.5 ether, "to the seller, not to a contract that is not here"); assertEq(till.balance, 0, "and nothing for us: this money must go back to somebody"); assertFalse(shop.made(a)); assertEq(FortSale(payable(a)).owner(), dev); vm.prank(dev); FortSale(payable(a)).rescue(address(q), 9); assertEq(q.balanceOf(dev), 9);
        vm.prank(dev); vm.expectRevert(FortSales.BadTerms.selector); shop.recover{gas: 3_000_000}(0, t, 1e24); FortSale.Terms memory u = terms(); FortSale s2 = open(u, 1e24); vm.prank(dev); vm.expectRevert(FortSales.BadTerms.selector); shop.recover{gas: 3_000_000}(0, u, 1e24); vm.prank(dev); vm.expectRevert(FortSales.BadTerms.selector); shop.recover{gas: 3_000_000}(0, t, 1e24); good(anna, s2, 0.001 ether); u.most = 7; vm.prank(dev); assertTrue(shop.recover(0, u, 1e24) != address(s2), "a number that was used here for another sale changes nothing"); assertEq(shop.count(dev), 1);
    }
    /// what was asked for there cannot be bought: the coins do not even leave
    function test_theWrongNetworkSellsNothing() public { FortSale.Terms memory t = terms(); vm.prank(dev); FortSale a = FortSale(payable(shop.recover(0, t, 1e24))); bad(anna, a, 0.001 ether, FortSale.SoldOut.selector); t.token = makeAddr("not here"); vm.prank(dev); a = FortSale(payable(shop.recover(0, t, 1e24))); (bool ok,) = send(anna, a, 0.001 ether); assertFalse(ok); assertEq(anna.balance, 10 ether); }
    function test_nothingForNothing() public { FortSale s = open(terms(), 1e24); bad(anna, s, 0, FortSale.TooLittle.selector); FortSale.Terms memory t = terms(); t.gives = 1; t.asks = 1 ether; t.most = 0; s = open(t, 100); bad(anna, s, 0.5 ether, FortSale.TooLittle.selector); good(anna, s, 1 ether); assertEq(fort.balanceOf(anna), 1); }
    /// what a wallet sends by default for a plain payment is not enough: refused, and nothing is lost. No wallet that asks the network how much it needs has this trouble
    function test_howMuchWork() public {
        FortSale s = open(terms(), 1e24); vm.prank(anna); (bool ok,) = address(s).call{value: 0.001 ether, gas: 21_000}(""); assertFalse(ok); assertEq(anna.balance, 10 ether); vm.prank(anna); uint256 g = gasleft(); (ok,) = address(s).call{value: 0.001 ether}(""); g -= gasleft(); assertTrue(ok); assertLt(g, 260_000); emit log_named_uint("the first purchase", g);
        vm.prank(anna); g = gasleft(); (ok,) = address(s).call{value: 0.0005 ether}(""); g -= gasleft(); emit log_named_uint("the next one", g);
        vm.prank(anna); (ok,) = address(s).call{value: 1}(hex"1234"); assertFalse(ok, "words with the payment: refused");
    }

    // ---------------------------------------------------------------- our 0.5 %
    function test_ourPart() public {
        FortSale s = open(terms(), 1e24); assertEq(s.PART(), 50); assertEq(s.till(), till); assertEq(shop.till(), till); assertEq(FortSale(payable(shop.model())).till(), till); (uint256 a, uint256 c) = s.quote(anna, 0.001 ether); assertEq(a, 100_000e18, "the buyer receives as much as without it"); assertEq(c, 0.001 ether, "and pays as much");
        vm.expectEmit(true, false, false, true, address(s)); emit FortSale.Bought(anna, 100_000e18, 0.001 ether); good(anna, s, 0.001 ether); assertEq(anna.balance, 10 ether - 0.001 ether); assertEq(seller.balance + till.balance, 0.001 ether); assertEq(till.balance * 200, 0.001 ether);
        vm.expectRevert(FortSales.BadTerms.selector); new FortSales(address(0));
    }
    /// under 200 wei there is nothing to take
    function test_ourPartOfAlmostNothing() public { FortSale.Terms memory t = terms(); t.gives = 1; t.asks = 199; t.most = 0; FortSale s = open(t, 1000); good(anna, s, 199); assertEq(till.balance, 0); assertEq(seller.balance, 199); t.asks = 200; s = open(t, 1000); good(anna, s, 200); assertEq(till.balance, 1); assertEq(seller.balance, 398); }
    /// our own address refuses its part, or asks for too much work: the sale goes on, and the seller receives it with the rest
    function test_ourAddressThatRefuses() public {
        address[2] memory no = [address(new Closed()), address(new Heavy())]; for (uint256 i; i < 2; i++) { FortSales other = new FortSales(no[i]); vm.startPrank(dev); fort.approve(address(other), ALL); FortSale s = FortSale(payable(other.open(terms(), 1e24, address(0)))); vm.stopPrank(); uint256 had = seller.balance; address w = i == 0 ? anna : bob; good(w, s, 0.0011 ether); assertEq(w.balance, 10 ether - 0.0011 ether); assertEq(seller.balance - had, net(0.0011 ether)); assertEq(no[i].balance, 0); assertEq(address(s).balance, part(0.0011 ether)); s.collect(); assertEq(seller.balance - had, 0.0011 ether); assertEq(address(s).balance, 0); }
    }
    /// a payment that brings just enough work for the rest cannot leave our part behind
    function test_noWayAround() public {
        FortSale s = open(terms(), 1e24); good(bob, s, 0.0001 ether); uint256 n; for (uint256 g = 60_000; g < 260_000; g += 1500) { uint256 had = till.balance; uint256 here = vm.snapshotState(); vm.prank(anna); (bool ok,) = address(s).call{value: 0.001 ether, gas: g}(""); if (ok) { n++; assertEq(till.balance - had, part(0.001 ether)); assertEq(address(s).balance, 0); } else assertEq(anna.balance, 10 ether); vm.revertToState(here); } assertGt(n, 10);
    }

    // ---------------------------------------------------------------- the seller
    function test_close() public {
        FortSale s = open(terms(), 1_000_000e18); good(anna, s, 0.001 ether); vm.prank(eve); vm.expectRevert(FortSale.NotAllowed.selector); s.close(); vm.prank(seller); vm.expectRevert(FortSale.NotAllowed.selector); s.close(); vm.prank(dev); s.close(); assertEq(fort.balanceOf(dev), 1e27 - 100_000e18); assertEq(s.left(), 0); bad(bob, s, 0.001 ether, FortSale.SaleClosed.selector); vm.prank(dev); vm.expectRevert(FortSale.SaleClosed.selector); s.close(); (uint256 a,) = s.quote(bob, 1 ether); assertEq(a, 0);
        vm.prank(dev); fort.transfer(address(s), 5e18); bad(bob, s, 0.001 ether, FortSale.SaleClosed.selector); vm.prank(eve); vm.expectRevert(FortSale.NotAllowed.selector); s.rescue(address(fort), 5e18); vm.prank(dev); s.rescue(address(fort), 5e18); assertEq(fort.balanceOf(address(s)), 0);
    }
    function test_rescue() public { FortSale s = open(terms(), 1e24); Quiet q = new Quiet(); q.mint(address(s), 77); vm.prank(dev); s.rescue(address(q), 77); assertEq(q.balanceOf(dev), 77); vm.prank(dev); vm.expectRevert(FortSale.NotAllowed.selector); s.rescue(address(fort), 1); vm.prank(eve); vm.expectRevert(FortSale.NotAllowed.selector); s.rescue(address(q), 0); assertEq(s.left(), 1e24, "what is for sale is not taken back without closing"); }
    function test_aSellerWalletThatRefuses() public {
        Closed c = new Closed(); FortSale.Terms memory t = terms(); t.payee = address(c); FortSale s = open(t, 1e24); good(anna, s, 0.001 ether); assertEq(fort.balanceOf(anna), 100_000e18, "the buyer has the tokens all the same"); assertEq(address(s).balance, net(0.001 ether)); assertEq(till.balance, part(0.001 ether)); vm.expectRevert(FortSale.TransferFailed.selector); s.collect(); vm.prank(dev); s.close(); assertEq(address(s).balance, net(0.001 ether), "it closes, and the coins still wait");
        Heavy h = new Heavy(); t.payee = address(h); s = open(t, 1e24); good(bob, s, 0.0021 ether); assertEq(fort.balanceOf(bob), 200_000e18); assertEq(bob.balance, 10 ether - 0.002 ether, "the change is not taken from what waits"); assertEq(address(s).balance, net(0.002 ether)); vm.prank(eve); s.collect(); assertEq(address(h).balance, net(0.002 ether), "asked by anyone, paid to the seller"); s.collect(); assertEq(till.balance, part(0.003 ether), "nothing more for us when it is asked for later");
        good(anna, s, 0.001 ether); assertEq(address(s).balance, net(0.001 ether)); vm.prank(dev); s.close(); assertEq(address(h).balance, net(0.003 ether), "closing pays what waits"); assertEq(till.balance, part(0.004 ether)); assertEq(address(s).balance, 0);
    }
    function test_onceAndForAll() public {
        FortSale s = open(terms(), 1e24); vm.expectRevert(FortSale.NotAllowed.selector); s.start(eve, terms()); FortSale m = FortSale(payable(shop.model())); assertTrue(m.closed()); vm.expectRevert(FortSale.NotAllowed.selector); m.start(eve, terms()); (bool ok,) = send(eve, m, 1 ether); assertFalse(ok); vm.prank(eve); vm.expectRevert(); m.close(); assertFalse(shop.made(address(m)));
    }
    function test_eachSaleItsAddress() public { FortSale a = open(terms(), 1e24); FortSale b = open(terms(), 1e24); assertTrue(address(a) != address(b)); fort.mint(eve, 1e24); vm.startPrank(eve); fort.approve(address(shop), ALL); address c = shop.open(terms(), 1e24, address(0)); vm.stopPrank(); assertTrue(c != address(a) && c != address(b)); assertEq(shop.count(dev), 2); assertEq(shop.count(eve), 1); assertEq(FortSale(payable(c)).owner(), eve); }
    function test_badTerms() public {
        FortSale.Terms memory t = terms(); t.gives = 0; _no(t, 1e24, FortSales.BadTerms.selector); t = terms(); t.asks = 0; _no(t, 1e24, FortSales.BadTerms.selector); t = terms(); t.payee = address(0); _no(t, 1e24, FortSales.BadTerms.selector); t.payee = address(fort); _no(t, 1e24, FortSales.BadTerms.selector); t.payee = address(shop); _no(t, 1e24, FortSales.BadTerms.selector); t = terms(); t.token = eve; _no(t, 1e24, FortSales.BadTerms.selector); _no(terms(), 0, FortSales.BadTerms.selector); _no(terms(), uint256(type(uint128).max) + 1, FortSales.BadTerms.selector);
        t = terms(); t.until = T0; _no(t, 1e24, FortSales.BadDate.selector); t.until = T0 + 10; t.from = T0 + 10; _no(t, 1e24, FortSales.BadDate.selector); t.until = uint40(T0) * 100; t.from = 0; _no(t, 1e24, FortSales.BadDate.selector); t.until = 0; t.from = uint40(T0) * 100; _no(t, 1e24, FortSales.BadDate.selector); vm.prank(eve); vm.expectRevert(); shop.open(terms(), 1e24, address(0));
    }
    function _no(FortSale.Terms memory t, uint256 n, bytes4 why) internal { vm.prank(dev); vm.expectRevert(why); shop.open(t, n, address(0)); }

    // ---------------------------------------------------------------- tokens that are not honest, and buyers neither
    function test_aTaxIsRefused() public {
        Coin x = new Coin(); x.mint(dev, 1e27); vm.prank(dev); x.approve(address(shop), ALL); FortSale.Terms memory t = terms(); t.token = address(x); x.setTax(5); _no(t, 1e24, FortSales.TransferFailed.selector); x.setTax(0); FortSale s = open(t, 1e24); good(anna, s, 0.001 ether); x.setTax(5); bad(bob, s, 0.001 ether, FortSale.TransferFailed.selector); assertEq(s.bought(bob), 0); vm.prank(dev); s.close();
    }
    /// its owner limits each transfer after the opening: the sale ends all the same, and nothing stays inside for ever
    function test_aTokenThatGetsStuck() public {
        Tight x = new Tight(); x.mint(dev, 1e27); FortSale.Terms memory t = terms(); t.token = address(x); FortSale s = open(t, 1e24); x.setTop(4e23); good(anna, s, 0.001 ether); vm.prank(dev); s.close(); assertTrue(s.closed()); assertEq(x.balanceOf(address(s)), 9e23, "it waits"); vm.prank(dev); vm.expectRevert(FortSale.TransferFailed.selector); s.rescue(address(x), 9e23); vm.startPrank(dev); s.rescue(address(x), 4e23); s.rescue(address(x), 4e23); s.rescue(address(x), 1e23); vm.stopPrank(); assertEq(x.balanceOf(address(s)), 0); assertEq(x.balanceOf(dev), 1e27 - 100_000e18); bad(bob, s, 0.001 ether, FortSale.SaleClosed.selector);
    }
    function test_aTokenThatSaysNothing() public { Quiet q = new Quiet(); q.mint(dev, 1e27); vm.prank(dev); q.approve(address(shop), ALL); FortSale.Terms memory t = terms(); t.token = address(q); FortSale s = open(t, 1e24); good(anna, s, 0.001 ether); assertEq(q.balanceOf(anna), 100_000e18); vm.prank(dev); s.close(); assertEq(q.balanceOf(dev), 1e27 - 100_000e18); }
    function test_aTokenThatSaysNo() public { Fickle f = new Fickle(); f.mint(dev, 1e27); FortSale.Terms memory t = terms(); t.token = address(f); FortSale s = open(t, 1e24); f.setNo(true); bad(anna, s, 0.001 ether, FortSale.TransferFailed.selector); vm.startPrank(dev); s.close(); vm.expectRevert(FortSale.TransferFailed.selector); s.rescue(address(f), 1e24); vm.expectRevert(FortSale.TransferFailed.selector); s.rescue(eve, 1); vm.stopPrank(); }
    function test_aTokenThatCallsAgain() public { Nasty n = new Nasty(); n.mint(dev, 1e27); FortSale.Terms memory t = terms(); t.token = address(n); t.most = 0; FortSale s = open(t, 1e24); n.set(address(s), abi.encodeCall(FortSale.collect, ())); good(anna, s, 0.001 ether); assertFalse(n.again()); n.set(address(s), ""); good(anna, s, 0.001 ether); assertFalse(n.again()); assertEq(s.sold(), 200_000e18); }
    function test_aBuyerThatCallsAgain() public { FortSale s = open(terms(), 1e24); Greedy g = new Greedy(); vm.deal(address(g), 1 ether); g.go(address(s), 0.01 ether); assertEq(g.calls(), 1, "its change came back"); assertFalse(g.again()); assertEq(fort.balanceOf(address(g)), 200_000e18); assertEq(address(g).balance, 1 ether - 0.002 ether); NoChange c = new NoChange(); vm.deal(address(c), 1 ether); assertFalse(c.go(address(s), 0.01 ether), "its change cannot come back: nothing happens"); assertEq(address(c).balance, 1 ether); assertTrue(c.go(address(s), 0.001 ether)); }
    /// coins pushed here by force belong to the seller, and change nothing to the sale
    function test_coinsByForce() public { FortSale s = open(terms(), 1e24); vm.deal(address(s), 3 ether); good(anna, s, 1 ether); assertEq(anna.balance, 10 ether - 0.002 ether); s.collect(); assertEq(seller.balance, 3 ether + net(0.002 ether)); assertEq(till.balance, part(0.002 ether), "nothing for us on what nobody paid for"); }

    // ---------------------------------------------------------------- any price, any payment
    function testFuzz_fair(uint128 gives, uint128 asks, uint128 amount, uint128 most, uint96[6] memory pays) public {
        gives = uint128(bound(gives, 1, 1e33)); asks = uint128(bound(asks, 1, 1e24)); amount = uint128(bound(amount, 1, 1e33)); fort.mint(dev, 1e33); FortSale s = open(FortSale.Terms(address(fort), 0, 0, seller, gives, asks, most, 0), amount); address[3] memory who = [anna, bob, eve]; for (uint256 i; i < 3; i++) vm.deal(who[i], 1e30); uint256 kept; uint256 ours;
        for (uint256 i; i < 6; i++) { address w = who[i % 3]; uint256 v = pays[i]; uint256 had = fort.balanceOf(w); uint256 coins = w.balance; (uint256 a, uint256 c) = s.quote(w, v); (bool ok,) = send(w, s, v); uint256 got = fort.balanceOf(w) - had; uint256 gone = coins - w.balance; if (!ok) { assertEq(got, 0); assertEq(gone, 0); assertEq(a, 0); continue; } assertEq(got, a); assertEq(gone, c); assertLe(gone, v); kept += gone; ours += part(gone); assertLe(got * asks, gone * gives, "never more than what is paid"); assertLt(gone * gives, got * asks + gives, "one wei too much at most"); if (most != 0) assertLe(s.bought(w), most); }
        assertEq(s.sold(), s.bought(anna) + s.bought(bob) + s.bought(eve)); assertEq(s.left() + s.sold(), amount); assertEq(till.balance, ours); assertEq(seller.balance, kept - ours); assertEq(s.raised(), kept); assertEq(address(s).balance, 0); vm.prank(dev); s.close(); assertEq(fort.balanceOf(address(s)), 0);
    }
}

/// thousands of lives of one sale: whatever is sent, asked or pushed, no token and no coin is ever lost
contract Crowd is Test {
    FortSale public s; Coin public fort; address public dev; address public seller; address[4] public who; uint256 public forced; uint256 public added; uint256 public ours;
    constructor(FortSale s_, Coin f, address d, address t) { s = s_; fort = f; dev = d; seller = t; for (uint256 i; i < 4; i++) { who[i] = address(uint160(0x9000 + i)); vm.deal(who[i], 1e24); } }
    function pay(uint256 i, uint96 v) external { address w = who[i % 4]; uint256 had = w.balance; vm.prank(w); (bool ok,) = address(s).call{value: v}(""); ok; ours += (had - w.balance) * 50 / 10_000; }
    function push(uint64 v) external { vm.deal(address(this), v); forced += v; new Bomb{value: v}(payable(address(s))); }
    function add(uint80 n) external { fort.mint(address(s), n); added += n; }
    function collect() external { s.collect(); }
    function wait_(uint32 t) external { vm.warp(block.timestamp + (t % 1 days)); }
}
contract Bomb { constructor(address payable a) payable { selfdestruct(a); } }
contract SaleLives is SaleBase {
    FortSale s; Crowd c; uint256 constant N = 900_000e18;
    function setUp() public override { super.setUp(); s = open(FortSale.Terms(address(fort), 0, uint40(T0 + 40 days), seller, 100_000e18, 0.001 ether, 150_000e18, 0), N); c = new Crowd(s, fort, dev, seller); targetContract(address(c)); }
    function invariant_nothingIsLost() public view {
        uint256 b; uint256 spent; for (uint256 i; i < 4; i++) { address w = c.who(i); b += s.bought(w); assertEq(fort.balanceOf(w), s.bought(w)); assertLe(s.bought(w), 150_000e18); spent += 1e24 - w.balance; }
        assertEq(s.sold(), b); assertEq(s.left() + b, N + c.added()); assertEq(spent, s.raised(), "what the buyers paid is what the sale kept"); assertEq(seller.balance + till.balance + address(s).balance, s.raised() + c.forced()); assertEq(till.balance, c.ours(), "0.5 % of each payment, never more"); assertLe(till.balance, s.raised() * 50 / 10_000); assertLe(b * 0.001 ether, spent * 100_000e18);
    }
}
