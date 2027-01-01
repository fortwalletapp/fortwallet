// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortLaunch, FortToken, IPool} from "../src/FortLaunch.sol";
import {FortLock} from "../src/FortLock.sol";
import {MockToken} from "./MockToken.sol";
import {Weth9} from "./UniV3.sol";
import {LaunchBase, IPoolView, Trader, asked} from "./Launch.t.sol";

/// buys for somebody else, as the programs that look for the best price do: the tokens pass through it
contract Router {
    Trader internal t;

    constructor(Trader t_) {
        t = t_;
    }

    function buyFor(address pool, address token, uint256 coins, address to) external {
        t.buy(pool, coins);
        MockToken(token).transferFrom(address(t), to, MockToken(token).balanceOf(address(t)));
    }
}

/// somebody who tries to gain from the purchases that destroy: pushes the price up, brings liquidity of their own for that moment, calls, and leaves
contract Mallory {
    Weth9 internal weth;
    FortLaunch internal l;
    uint160 internal constant LOWEST = 4295128740;
    uint160 internal constant HIGHEST = 1461446703485210103287273052203988822378723970341;

    constructor(Weth9 w, FortLaunch l_) payable {
        weth = w;
        l = l_;
        weth.deposit{value: msg.value}();
    }

    function buy(address pool, uint256 coins) public returns (uint256) {
        (, int256 out) = IPool(pool).swap(address(this), true, int256(coins), LOWEST, "");
        return uint256(-out);
    }

    function sell(address pool, uint256 amount) public returns (uint256) {
        (int256 out,) = IPool(pool).swap(address(this), false, int256(amount), HIGHEST, "");
        return uint256(-out);
    }

    /// width: how many steps of 200 ticks on each side of the price
    function attack(address token, address pool, uint256 push, uint128 more, uint256 width) external {
        uint256 got = push == 0 ? 0 : buy(pool, push);
        (, int24 tick,,,,,) = IPoolView(pool).slot0();
        int24 mid = (tick / 200) * 200;
        int24 low = mid - int24(int256(width * 200));
        int24 high = mid + int24(int256(width * 200)) + 200;
        if (more != 0) IPool(pool).mint(address(this), low, high, more, "");
        l.collect(token);
        if (more != 0) {
            IPool(pool).burn(low, high, more);
            IPool(pool).collect(address(this), low, high, type(uint128).max, type(uint128).max);
        }
        got = MockToken(token).balanceOf(address(this));
        if (got != 0) sell(pool, got);
    }

    /// somebody else's liquidity, where they want it
    function place(address pool, int24 low, int24 high, uint128 more) external {
        IPool(pool).mint(address(this), low, high, more, "");
    }

    /// sells until the price is this one
    function sellTo(address pool, uint160 to) external {
        IPool(pool).swap(address(this), false, type(int128).max, to, "");
    }

    function uniswapV3SwapCallback(int256 a, int256 b, bytes calldata) external {
        if (a > 0) weth.transfer(msg.sender, uint256(a));
        else MockToken(IPoolView(msg.sender).token1()).transfer(msg.sender, uint256(b));
    }

    function uniswapV3MintCallback(uint256 a, uint256 b, bytes calldata) external {
        if (a != 0) weth.transfer(msg.sender, a);
        if (b != 0) MockToken(IPoolView(msg.sender).token1()).transfer(msg.sender, b);
    }
}

contract LaunchOptionsTest is LaunchBase {
    address internal zoe = makeAddr("zoe");

    function base(address who) internal returns (FortLaunch.Want memory w, address spot) {
        bytes32 salt;
        (salt, spot) = find(who, "Moon Cat", "MOON", "u");
        w = asked("Moon Cat", "MOON", "u", salt, 0);
    }

    function go(address who, FortLaunch.Want memory w, uint256 coins) internal returns (address token, address pool, uint256 bought) {
        vm.prank(who);
        (token, bought) = l.launch{value: coins}(w, 0, address(0));
        pool = poolOf(token);
    }

    function no(address who, FortLaunch.Want memory w, uint256 coins, bytes4 why) internal {
        vm.prank(who);
        vm.expectRevert(why);
        l.launch{value: coins}(w, 0, address(0));
    }

    function pot(address token) internal view returns (uint256 p) {
        (,,,,, p,) = l.places(token);
    }

    function priceOf(address pool) internal view returns (uint256) {
        (uint160 s,,,,,,) = IPoolView(pool).slot0();
        return 1e36 / (uint256(s) * 1e18 / 2 ** 96) * 1e18 / (uint256(s) * 1e18 / 2 ** 96); // coins for a token, times 1e18
    }

    // ---------------------------------------------------------------- the size of the first second

    function test_TheSixSizes() public {
        int24[6] memory ticks = [int24(207200), 200400, 196200, 189400, 182400, 173200];
        uint256[6] memory worth = [uint256(1.0043e18), 1.9823e18, 3.017e18, 5.9549e18, 11.9913e18, 30.0882e18];
        for (uint8 i; i < 6; i++) {
            (FortLaunch.Want memory w,) = base(ana);
            w.size = i;
            (address token, address pool,) = go(ana, w, 0);
            (uint160 s, int24 tick,,,,,) = IPoolView(pool).slot0();
            assertEq(tick, ticks[i], "the exact price of a tick of Uniswap");
            vm.expectRevert(); // one unit less is the tick before: it is the first price of this tick
            this.tickIs(pool, s - 1, ticks[i]);
            FortToken k = FortToken(token);
            assertEq(k.balanceOf(pool), k.totalSupply());
            assertLt(1e27 - k.totalSupply(), 1e7);
            uint256 got = t.buy(pool, 1e12);
            assertApproxEqRel(uint256(1e27) * 0.99e12 / got, worth[i], 0.001e18);
        }
        (FortLaunch.Want memory x,) = base(ana);
        x.size = 6;
        no(ana, x, 0, FortLaunch.BadSize.selector);
    }

    /// moves the price of an empty pool to this number, and looks at the tick
    function tickIs(address pool, uint160 to, int24 tick) external {
        IPool(pool).swap(address(this), true, 1, to, "");
        (, int24 now_,,,,,) = IPoolView(pool).slot0();
        require(now_ == tick, "another tick");
    }

    function uniswapV3SwapCallback(int256 a, int256, bytes calldata) external {
        if (a > 0) {
            vm.deal(address(this), uint256(a));
            weth.deposit{value: uint256(a)}();
            weth.transfer(msg.sender, uint256(a));
        }
    }

    // ---------------------------------------------------------------- the first minutes

    function test_NobodyBuysBeforeItOpens() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.opens = uint40(block.timestamp + 2 days);
        (address token, address pool, uint256 bought) = go(ana, w, 0.1 ether);
        FortToken k = FortToken(token);
        assertEq(k.balanceOf(ana), bought, "the creator bought in the launch, and everybody sees it");
        assertGt(bought, 0);
        assertEq(k.opens(), block.timestamp + 2 days);
        assertEq(k.calm(), block.timestamp + 2 days);
        vm.expectRevert();
        t.buy(pool, 0.01 ether);
        vm.expectRevert();
        t.buy(pool, 1e12);
        vm.prank(ana);
        k.transfer(address(t), bought / 2); // sending is free
        t.sell(pool, token, bought / 2); // selling too
        vm.warp(block.timestamp + 2 days - 1);
        vm.expectRevert();
        t.buy(pool, 0.01 ether);
        vm.warp(block.timestamp + 1);
        assertGt(t.buy(pool, 5 ether), 0, "then everybody, as much as they want");
    }

    function test_WhenItCanOpen() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.opens = uint40(block.timestamp + 7 days + 1);
        no(ana, w, 0, FortLaunch.BadDate.selector);
        w.opens = uint40(block.timestamp - 1); // the transaction arrived after the moment that was chosen
        (address token, address pool,) = go(ana, w, 0);
        assertEq(FortToken(token).opens(), block.timestamp);
        assertGt(t.buy(pool, 1 ether), 0);
        (w,) = base(ana);
        w.opens = uint40(block.timestamp + 7 days);
        go(ana, w, 0);
    }

    function test_OneWalletBuysASmallPartOnly() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.calm = 600;
        w.most = 100; // one percent
        (address token, address pool, uint256 bought) = go(ana, w, 0.2 ether);
        FortToken k = FortToken(token);
        assertGt(bought, 1e25, "the creator in the launch, up to a tenth");
        vm.expectRevert(); // more than one percent at once
        t.buy(pool, 0.2 ether);
        uint256 got = t.buy(pool, 0.03 ether);
        assertLt(got, 1e25);
        vm.expectRevert(); // and not in two times either
        t.buy(pool, 0.03 ether);
        Trader other = new Trader(weth);
        vm.deal(address(other), 10 ether);
        assertGt(other.buy(pool, 0.03 ether), 0, "somebody else has their own part");
        vm.prank(address(other));
        k.transfer(address(t), 8e24);
        assertGt(k.balanceOf(address(t)), 1e25, "sending from a wallet to another one is free");
        vm.expectRevert(); // but this one does not buy any more for now
        t.buy(pool, 1e12);
        t.sell(pool, token, k.balanceOf(address(t))); // and selling is always free
        vm.warp(block.timestamp + 599);
        vm.expectRevert();
        t.buy(pool, 0.2 ether);
        vm.warp(block.timestamp + 1);
        assertGt(t.buy(pool, 2 ether), 1e25, "ten minutes later there is no rule left");
    }

    function test_ThePartToTheLastUnit() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.calm = 600;
        w.most = 100;
        (address token, address pool,) = go(ana, w, 0);
        IPool(pool).swap(address(this), true, -int256(6e24), 4295128740, ""); // so many tokens, whatever they cost
        IPool(pool).swap(address(this), true, -int256(4e24), 4295128740, "");
        assertEq(FortToken(token).balanceOf(address(this)), 1e25, "one percent, to the last unit");
        vm.expectRevert();
        IPool(pool).swap(address(this), true, -1, 4295128740, "");
        IPool(pool).swap(bob, true, -int256(1e25), 4295128740, "");
        vm.expectRevert();
        IPool(pool).swap(zoe, true, -int256(1e25 + 1), 4295128740, "");
    }

    /// once the launch is over, or the token was bought back, no pool may ask for anything
    function test_ThePoolAsksForNothingAfterwards() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.back = 10_000;
        (address token, address pool,) = go(ana, w, 0); // nothing was bought in the launch
        for (uint256 i; i < 2; i++) {
            vm.startPrank(pool);
            vm.expectRevert(FortLaunch.NotAllowed.selector);
            l.uniswapV3MintCallback(0, 1, abi.encode(token));
            vm.expectRevert(FortLaunch.NotAllowed.selector);
            l.uniswapV3SwapCallback(1, 0, "");
            vm.stopPrank();
            if (i == 1) break;
            t.buy(pool, 100 ether);
            uint256 supply = FortToken(token).totalSupply();
            l.collect(token);
            assertLt(FortToken(token).totalSupply(), supply, "it bought back");
            assertGt(weth.balanceOf(address(l)), 0.1 ether, "there is something to take");
        }
    }

    function test_TheRuleThroughAProgramThatBuysForOthers() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.calm = 600;
        w.most = 100;
        (address token, address pool,) = go(ana, w, 0);
        Router r = new Router(t);
        vm.prank(address(t));
        FortToken(token).approve(address(r), type(uint256).max);
        vm.expectRevert();
        r.buyFor(pool, token, 0.2 ether, bob);
        r.buyFor(pool, token, 0.03 ether, bob);
        assertGt(FortToken(token).balanceOf(bob), 0);
    }

    function test_BothRules_ThePartCountsFromTheOpening() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.opens = uint40(block.timestamp + 1 hours);
        w.calm = 60;
        w.most = 50;
        (address token, address pool,) = go(ana, w, 0);
        assertEq(FortToken(token).calm(), block.timestamp + 1 hours + 60);
        assertEq(FortToken(token).most(), 50);
        vm.expectRevert(); // a small part is not allowed either, before the opening
        t.buy(pool, 0.001 ether);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert();
        t.buy(pool, 0.05 ether);
        t.buy(pool, 0.01 ether);
        vm.warp(block.timestamp + 60);
        t.buy(pool, 0.5 ether);
    }

    function test_RulesThatMakeNoSense() public {
        (FortLaunch.Want memory w,) = base(ana);
        uint32[5] memory calm = [uint32(1 days + 1), 60, 60, 60, 0];
        uint16[5] memory most = [uint16(100), 9, 501, 0, 100];
        for (uint256 i; i < 5; i++) {
            (w.calm, w.most) = (calm[i], most[i]);
            no(ana, w, 0, FortLaunch.BadRule.selector);
        }
        (w.calm, w.most) = (1 days, 500);
        go(ana, w, 0);
        (w,) = base(ana);
        (w.calm, w.most) = (1, 10);
        go(ana, w, 0);
    }

    function test_TheRulesAreWrittenOnce() public {
        (FortLaunch.Want memory w,) = base(ana);
        (address token, address pool,) = go(ana, w, 0);
        address[4] memory who = [ana, till, pool, address(l)];
        for (uint256 i; i < 4; i++) {
            vm.prank(who[i]);
            vm.expectRevert(FortToken.NotAllowed.selector);
            FortToken(token).begin(address(1), type(uint40).max, type(uint40).max, 0);
        }
    }

    /// a token made apart: only whoever makes it writes its rules, and once
    function test_OnlyItsMakerWritesTheRules() public {
        FortToken k = new FortToken("Moon Cat", "MOON", "u");
        vm.prank(bob);
        vm.expectRevert(FortToken.NotAllowed.selector);
        k.begin(bob, type(uint40).max, type(uint40).max, 0);
        k.begin(address(7), 1, 2, 3);
        assertEq(k.pool(), address(7));
        assertEq(uint256(k.opens()) * 100 + uint256(k.calm()) * 10 + k.most(), 123);
        vm.expectRevert(FortToken.NotAllowed.selector);
        k.begin(address(7), 1, 2, 3);
    }

    /// what the pool owes to the launchpad comes even while the rule holds
    function test_FeesComeDuringTheFirstMinutes() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.calm = 1 days;
        w.most = 10;
        (address token, address pool, uint256 bought) = go(ana, w, 0.33 ether);
        vm.prank(ana);
        FortToken(token).transfer(address(t), bought);
        t.sell(pool, token, bought);
        for (uint160 i; i < 9; i++) {
            address who = address(0xB000 + i);
            IPool(pool).swap(who, true, -int256(9.9e23), 4295128740, "");
            vm.prank(who);
            FortToken(token).transfer(address(t), 9.9e23);
            t.sell(pool, token, 9.9e23);
        }
        uint256 supply = FortToken(token).totalSupply();
        l.collect(token);
        assertGt(supply - FortToken(token).totalSupply(), 1e24, "more than what one wallet may hold for now");
        assertGt(l.due(ana), 0);
    }

    // ---------------------------------------------------------------- who shares

    function test_SeveralPeopleShare() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.people = new FortLaunch.Share[](3);
        w.people[0] = FortLaunch.Share(ana, 5000);
        w.people[1] = FortLaunch.Share(bob, 3333);
        w.people[2] = FortLaunch.Share(zoe, 1667);
        (address token, address pool,) = go(ana, w, 0);
        t.buy(pool, 10 ether);
        l.collect(token);
        uint256 all = l.due(ana) + l.due(bob) + l.due(zoe);
        assertApproxEqRel(all, 0.07 ether, 0.0001e18);
        assertApproxEqAbs(l.due(ana), (all * 5000) / 10_000, 2);
        assertApproxEqAbs(l.due(bob), (all * 3333) / 10_000, 2);
        assertEq(address(l).balance, all + l.due(till), "to the last unit");
        l.take(bob, one(token));
        assertGt(bob.balance, 100 ether);
        // one of them gives their place: the others keep theirs
        vm.prank(bob);
        l.offer(token, 1, till);
        vm.prank(till);
        l.accept(token, 1);
        FortLaunch.Share[] memory s = l.sharesOf(token);
        assertEq(s[0].to, ana);
        assertEq(s[1].to, till);
        assertEq(s[1].part, 3333);
        assertEq(s[2].to, zoe);
        vm.prank(zoe);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(token, 0, zoe);
        vm.prank(zoe);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(token, 3, zoe); // a place that does not exist
        vm.prank(address(0));
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.accept(token, 2); // a place that nobody offers
    }

    /// somebody gives their share up: it buys the token back from now on, and nobody can take it any more
    function test_GivingAShareUp() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.people = new FortLaunch.Share[](2);
        w.people[0] = FortLaunch.Share(ana, 6000);
        w.people[1] = FortLaunch.Share(bob, 3000);
        w.back = 1000;
        (address token, address pool,) = go(ana, w, 0);
        t.buy(pool, 1 ether);
        vm.prank(bob);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.giveUp(token, 0);
        vm.prank(till);
        vm.expectRevert(FortLaunch.NotAllowed.selector); // the share of Fort Wallet is not one of them
        l.giveUp(address(0), 0);
        vm.prank(ana);
        l.offer(token, 0, zoe);
        vm.expectEmit(address(l));
        emit FortLaunch.GivenUp(token, 0, ana, 6000);
        vm.prank(ana);
        l.giveUp(token, 0);
        assertApproxEqRel(l.due(ana), 0.0042 ether, 0.0001e18, "what came before is hers");
        (,,, uint16 back,,,) = l.places(token);
        assertEq(back, 7000);
        assertEq(l.sharesOf(token)[0].to, address(0));
        assertEq(l.sharesOf(token)[0].part, 0);
        vm.prank(zoe);
        vm.expectRevert(FortLaunch.NotAllowed.selector); // what was offered is gone
        l.accept(token, 0);
        vm.prank(ana);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.giveUp(token, 0);
        vm.prank(address(0));
        vm.expectRevert(FortLaunch.NotAllowed.selector); // nobody is not somebody
        l.accept(token, 0);
        uint256 hers = l.due(ana);
        uint256 waits = pot(token);
        uint256 his = l.due(bob);
        t.buy(pool, 1 ether);
        l.collect(token);
        assertEq(l.due(ana), hers);
        assertEq(l.due(address(0)), 0);
        assertApproxEqRel(l.due(bob) - his, 0.0021 ether, 0.0001e18);
        assertGt(pot(token) + 0.02 ether, waits + 0.0049 ether);
        vm.prank(bob);
        l.giveUp(token, 1);
        (,,, back,,,) = l.places(token);
        assertEq(back, 10_000);
        t.buy(pool, 1 ether);
        l.collect(token);
        assertEq(l.due(address(0)), 0);
        assertEq(address(l).balance, l.due(ana) + l.due(bob) + l.due(till));
    }

    function test_SharesThatDoNotAddUp() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.people = new FortLaunch.Share[](2);
        w.people[0] = FortLaunch.Share(ana, 5000);
        w.people[1] = FortLaunch.Share(bob, 4999);
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[1].part = 5001;
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[1].part = 0;
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[0].part = 10_000; // the sum is right, but the second one is there for nothing
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[0].part = 5000;
        w.people[1] = FortLaunch.Share(address(0), 5000);
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[1] = FortLaunch.Share(address(l), 5000);
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people[1] = FortLaunch.Share(bob, 5000);
        w.back = 1;
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.back = 10_001;
        w.people = new FortLaunch.Share[](0);
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.back = 0;
        w.people = new FortLaunch.Share[](7);
        for (uint256 i; i < 7; i++) w.people[i] = FortLaunch.Share(address(uint160(100 + i)), i == 6 ? 1000 : 1500);
        no(ana, w, 0, FortLaunch.BadShares.selector);
        w.people = new FortLaunch.Share[](1);
        w.people[0] = FortLaunch.Share(l.tokenAt.selector == bytes4(0) ? ana : ana, 10_000);
        go(ana, w, 0);
    }

    function test_AShareForTheTokenItself() public {
        (FortLaunch.Want memory w, address spot) = base(ana);
        w.people = new FortLaunch.Share[](1);
        w.people[0] = FortLaunch.Share(spot, 10_000);
        no(ana, w, 0, FortLaunch.BadShares.selector);
    }

    // ---------------------------------------------------------------- buying back

    function test_APartBuysTheTokenBack() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.back = 4000;
        (address token, address pool,) = go(ana, w, 0);
        t.buy(pool, 10 ether);
        l.collect(token);
        uint256 theirs = 0.07 ether;
        assertApproxEqRel(l.due(ana), (theirs * 6000) / 10_000, 0.0001e18);
        uint256 waits = pot(token);
        assertLt(waits, (theirs * 4000) / 10_000, "a part of it is already used");
        assertEq(weth.balanceOf(address(l)), waits, "it waits wrapped");
        assertEq(address(l).balance, l.due(ana) + l.due(till));
        uint256 supply = FortToken(token).totalSupply();
        l.collect(token);
        assertEq(FortToken(token).totalSupply(), supply, "not twice in ten minutes");
        vm.warp(block.timestamp + 10 minutes);
        uint256 price = priceOf(pool);
        l.collect(token);
        assertLt(FortToken(token).totalSupply(), supply, "destroyed");
        assertGt(priceOf(pool), price);
        assertLe(priceOf(pool), (price * 1011) / 1000, "the price moves by one percent at most");
        assertEq(FortToken(token).balanceOf(address(l)), 0);
    }

    function test_AllOfItBuysBack_NobodyReceivesCoins() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.back = 10_000;
        (address token, address pool,) = go(ana, w, 0);
        assertEq(l.sharesOf(token).length, 0);
        t.buy(pool, 3 ether);
        l.collect(token);
        assertEq(l.due(ana), 0);
        assertEq(l.take(ana, one(token)), 0);
        assertEq(address(l).balance, l.due(till));
        vm.prank(ana);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(token, 0, bob);
        for (uint256 i; i < 40; i++) {
            vm.warp(block.timestamp + 10 minutes);
            l.collect(token);
        }
        assertLt(pot(token), 1e15, "in the end the pot is empty, but for what each purchase brings back");
        assertEq(weth.balanceOf(address(l)), pot(token));
    }

    /// below the first price our own liquidity is not there: what others put there is thin, and the purchase that destroys still moves it by one percent at most
    function test_BelowTheFirstPrice_OnePercentAtMost() public {
        (FortLaunch.Want memory w,) = base(ana);
        w.back = 10_000;
        w.size = 1;
        (address token, address pool,) = go(ana, w, 0);
        (uint160 first,,,,,,) = IPoolView(pool).slot0();
        t.sell(pool, token, t.buy(pool, 20 ether));
        l.collect(token);
        uint256 waits = pot(token);
        assertGt(waits, 0.1 ether);
        vm.deal(address(this), 10 ether);
        Mallory m = new Mallory{value: 10 ether}(weth, l);
        m.place(pool, 200_400, 204_400, 1e21);
        deal(token, address(m), 5e26); // tokens that were set aside, and that their owner sells
        m.sellTo(pool, uint160(uint256(first) * 11 / 10));
        for (uint256 i; i < 5; i++) {
            vm.warp(block.timestamp + 10 minutes);
            (uint160 a,,,,,,) = IPoolView(pool).slot0();
            assertGt(a, first, "below the first price");
            uint256 had = FortToken(token).balanceOf(pool);
            l.collect(token);
            (uint160 b,,,,,,) = IPoolView(pool).slot0();
            assertLt(b, a);
            assertGe(uint256(b), uint256(a) * 995 / 1000, "one percent of the price at most");
            assertLt(FortToken(token).balanceOf(pool), had);
        }
        assertGt(pot(token), waits * 9 / 10, "nearly all of it still waits");
    }

    /// what somebody gains or loses when they play with the purchase that destroys. Buying before it and selling after it is always a loss
    function play(uint256 trades, uint256 push, uint128 more, uint256 width) internal returns (uint256 had, uint256 has, uint256 spent) {
        (FortLaunch.Want memory w,) = base(ana);
        w.back = 10_000;
        (address token, address pool,) = go(ana, w, 0);
        for (uint256 i; i < 6; i++) {
            uint256 got = t.buy(pool, trades);
            t.sell(pool, token, got);
        }
        t.buy(pool, trades);
        l.collect(token); // the first purchase; a large pot waits for the next ones
        vm.warp(block.timestamp + 10 minutes);
        vm.deal(address(this), 5000 ether);
        Mallory m = new Mallory{value: 5000 ether}(weth, l);
        had = weth.balanceOf(address(m));
        uint256 supply = FortToken(token).totalSupply();
        spent = pot(token);
        m.attack(token, pool, push, more, width);
        uint256 left = pot(token); // their own trades pay a fee, which comes here too
        spent = spent > left ? spent - left : 0;
        assertLt(FortToken(token).totalSupply(), supply, "there was something to win");
        has = weth.balanceOf(address(m));
    }

    function test_BuyingBeforeAndSellingAfterLosesMoney() public {
        uint256[6] memory push = [uint256(0.001 ether), 0.01 ether, 0.1 ether, 1 ether, 20 ether, 1000 ether];
        for (uint256 i; i < 6; i++) {
            (uint256 had, uint256 has,) = play(5 ether, push[i], 0, 0);
            assertLt(has, had);
        }
    }

    /// somebody who lends money to the pool for this one purchase earns a part of its exchange fee, as anybody who lends there does: less than 0.5 % of the purchase, out of what it destroys
    function testFuzz_EvenWithLiquidityOfTheirOwn(uint96 trades, uint96 push, uint96 more, uint8 width) public {
        uint256 x = bound(push, 1e9, 200 ether);
        // the liquidity that they bring needs tokens: as much as the push gave them, at most. What they cannot pay is not an attack
        (bool ok, bytes memory out) = address(this).call(abi.encodeCall(this.tryPlay, (bound(trades, 0.01 ether, 100 ether), x, uint128(bound(more, 1e9, 5e24)), bound(width, 0, 60))));
        vm.assume(ok);
        (uint256 had, uint256 has, uint256 spent) = abi.decode(out, (uint256, uint256, uint256));
        assertLe(has, had + spent / 200 + 2, "never more than a crumb");
    }

    function tryPlay(uint256 a, uint256 b, uint128 c, uint256 d) external returns (uint256, uint256, uint256) {
        return play(a, b, c, d);
    }

    // ---------------------------------------------------------------- set aside

    function test_SetAsideAndLocked() public {
        (FortLaunch.Want memory w, address spot) = base(ana);
        uint64 day = uint64(block.timestamp);
        w.asides = new FortLaunch.Aside[](2);
        w.asides[0] = FortLaunch.Aside(ana, 500, day + 30 days, day + 390 days, 12);
        w.asides[1] = FortLaunch.Aside(bob, 1000, day + 90 days, day + 90 days, 0);
        vm.expectEmit(address(l));
        emit FortLaunch.SetAside(spot, 0, 2, 1.5e26);
        (address token, address pool, uint256 bought) = go(ana, w, 0.1 ether);
        FortToken k = FortToken(token);
        assertEq(k.balanceOf(address(lock)), 1.5e26);
        assertApproxEqAbs(k.balanceOf(pool) + bought, 8.5e26, 1e7);
        assertEq(k.balanceOf(address(l)), 0);
        assertEq(k.allowance(address(l), address(lock)), 0);
        FortLock.Lock memory a = lock.get(0);
        assertEq(a.to, ana);
        assertEq(a.amount, 5e25);
        assertEq(a.parts, 12);
        assertEq(lock.get(1).to, bob);
        vm.warp(day + 30 days);
        vm.expectRevert(FortLock.NothingYet.selector);
        lock.claim(0, type(uint256).max);
        vm.warp(day + 60 days);
        lock.claim(0, type(uint256).max);
        assertApproxEqAbs(k.balanceOf(ana), bought + uint256(5e25) / 12, 1);
        vm.expectRevert(FortLock.NothingYet.selector);
        lock.claim(1, type(uint256).max);
        vm.warp(day + 390 days);
        lock.claim(0, type(uint256).max);
        lock.claim(1, type(uint256).max);
        assertEq(k.balanceOf(bob), 1e26);
        assertEq(k.balanceOf(ana), bought + 5e25);
        // the first price is the same, whatever is set aside
        assertApproxEqRel(bought, 3.177e25, 0.02e18);
    }

    function test_WhatCannotBeSetAside() public {
        (FortLaunch.Want memory w,) = base(ana);
        uint64 day = uint64(block.timestamp + 30 days);
        w.asides = new FortLaunch.Aside[](1);
        w.asides[0] = FortLaunch.Aside(ana, 2001, day, day, 0);
        no(ana, w, 0, FortLaunch.TooMuch.selector);
        w.asides[0] = FortLaunch.Aside(ana, 100, day - 1, day, 0);
        no(ana, w, 0, FortLaunch.BadDate.selector);
        w.asides[0] = FortLaunch.Aside(ana, 100, 0, day, 0);
        no(ana, w, 0, FortLaunch.BadDate.selector);
        w.asides[0] = FortLaunch.Aside(ana, 100, day + 2, day + 1, 0);
        no(ana, w, 0, FortLock.BadDate.selector);
        w.asides[0] = FortLaunch.Aside(address(0), 100, day, day, 0);
        no(ana, w, 0, FortLock.BadPlan.selector);
        w.asides[0] = FortLaunch.Aside(ana, 0, day, day, 0);
        no(ana, w, 0, FortLock.BadAmount.selector);
        w.asides = new FortLaunch.Aside[](6);
        for (uint256 i; i < 6; i++) w.asides[i] = FortLaunch.Aside(ana, 10, day, day, 0);
        no(ana, w, 0, FortLaunch.TooMuch.selector);
        w.asides = new FortLaunch.Aside[](5);
        for (uint256 i; i < 5; i++) w.asides[i] = FortLaunch.Aside(ana, 400, day, day, 0);
        go(ana, w, 0);
    }

    function test_TheFirstPurchaseLeavesLittleByLittle() public {
        (FortLaunch.Want memory w,) = base(ana);
        uint64 day = uint64(block.timestamp);
        (w.from, w.until, w.parts) = (day + 10 days, day + 110 days, 10);
        (address token,, uint256 bought) = go(ana, w, 0.2 ether);
        vm.warp(day + 20 days);
        lock.claim(0, type(uint256).max);
        assertApproxEqAbs(FortToken(token).balanceOf(ana), bought / 10, 1);
        vm.warp(day + 110 days);
        lock.claim(0, type(uint256).max);
        assertEq(FortToken(token).balanceOf(ana), bought);
        (w,) = base(ana);
        (w.from, w.until) = (day + 300 days, day + 200 days);
        no(ana, w, 0.2 ether, FortLock.BadDate.selector);
    }

    // ---------------------------------------------------------------- all together

    struct Mix {
        uint8 size;
        uint32 wait;
        uint32 calm;
        uint16 most;
        uint16 back;
        uint8 people;
        uint8 asides;
        uint96 first;
        uint96 buy;
        bool keep;
    }

    function testFuzz_AllTheOptions(Mix memory m) public {
        (FortLaunch.Want memory w,) = base(ana);
        w.size = m.size % 6;
        w.opens = m.wait % 3 == 0 ? 0 : uint40(block.timestamp + m.wait % 7 days);
        w.calm = m.calm % 2 == 0 ? 0 : uint32(1 + m.calm % 1 days);
        w.most = w.calm == 0 ? 0 : uint16(10 + m.most % 491);
        w.back = m.back % 10_001;
        uint256 n = m.people % 7;
        uint256 rest = 10_000 - w.back;
        if (rest < 7) n = 0;
        w.people = new FortLaunch.Share[](n);
        for (uint256 i; i < n; i++) w.people[i] = FortLaunch.Share(address(uint160(0x9000 + i)), uint16(i == n - 1 ? rest - (rest / n) * (n - 1) : rest / n));
        w.asides = new FortLaunch.Aside[](m.asides % 6);
        for (uint256 i; i < w.asides.length; i++) w.asides[i] = FortLaunch.Aside(address(uint160(0xA000 + i)), uint16(1 + (m.most * (i + 1)) % 400), uint64(block.timestamp + 30 days + m.calm % 100 days), uint64(block.timestamp + 200 days), uint32(m.asides % 13));
        uint256 coins = uint256(m.first) % 0.09 ether;
        if (coins < 1e9) coins = 0;
        if (m.keep && coins != 0) w.until = uint64(block.timestamp + 1 + m.wait % 3650 days);
        (address token, address pool, uint256 bought) = go(ana, w, coins);
        FortToken k = FortToken(token);
        assertEq(k.balanceOf(pool) + k.balanceOf(address(lock)) + k.balanceOf(ana), k.totalSupply());
        assertEq(k.balanceOf(address(l)), 0);
        assertLe(bought, 1e26);
        vm.warp(k.calm());
        uint256 got = t.buy(pool, bound(m.buy, 1e12, 100 ether));
        t.sell(pool, token, got / 3);
        for (uint256 i; i < 3; i++) {
            l.collect(token);
            vm.warp(block.timestamp + 10 minutes);
        }
        uint256 owed = l.due(ana) + l.due(till);
        for (uint256 i; i < n; i++) owed += l.due(address(uint160(0x9000 + i)));
        assertEq(address(l).balance, owed, "it can pay what it owes, and holds nothing else");
        assertEq(weth.balanceOf(address(l)), pot(token));
        assertEq(k.balanceOf(address(l)), 0);
        assertEq(k.balanceOf(pool) + k.balanceOf(address(lock)) + k.balanceOf(ana) + k.balanceOf(address(t)), k.totalSupply());
    }
}

/// anything, in any order, on tokens that have every option
contract PlayAll is Test {
    FortLaunch internal l;
    Trader internal t;
    address[] internal tokens;
    address[] internal people;

    constructor(FortLaunch l_, Trader t_, address[] memory k, address[] memory p) {
        l = l_;
        t = t_;
        tokens = k;
        people = p;
    }

    function _pool(address k) internal view returns (address pool) {
        (, pool,,,,,) = l.places(k);
    }

    function buy(uint256 i, uint96 v) external {
        try t.buy(_pool(tokens[i % tokens.length]), bound(v, 1e10, 20 ether)) {} catch {} // refused in the first minutes
    }

    function sell(uint256 i, uint96 v) external {
        address k = tokens[i % tokens.length];
        uint256 has = FortToken(k).balanceOf(address(t));
        if (has > 1e9) t.sell(_pool(k), k, bound(v, 1e9, has));
    }

    function collect(uint256 i) external {
        l.collect(tokens[i % tokens.length]);
    }

    function take(uint256 i, uint256 who) external {
        address[] memory a = new address[](1);
        a[0] = tokens[i % tokens.length];
        l.take(people[who % people.length], a);
    }

    function wait_(uint32 s) external {
        vm.warp(block.timestamp + bound(s, 1, 2 hours));
    }

    function give(uint256 i, uint256 place, uint256 to) external {
        address k = tokens[i % tokens.length];
        FortLaunch.Share[] memory s = l.sharesOf(k);
        if (s.length == 0) return;
        place = place % s.length;
        address p = people[to % people.length];
        if (s[place].to == address(0)) return; // it was given up
        vm.prank(s[place].to);
        l.offer(k, place, p);
        vm.prank(p);
        l.accept(k, place);
    }

    function giveUp(uint256 i, uint256 place, uint8 luck) external {
        address k = tokens[i % tokens.length];
        FortLaunch.Share[] memory s = l.sharesOf(k);
        if (s.length == 0 || luck > 8) return;
        place = place % s.length;
        if (s[place].to == address(0)) return;
        vm.prank(s[place].to);
        l.giveUp(k, place);
    }
}

abstract contract LaunchOptionsBaseForInvariants is LaunchBase {
    address[] internal tokens;
    address[] internal people;
    uint128[] internal first;
    int24[] internal high;

    function setUp() public override {
        super.setUp();
        people = [ana, bob, till];
        int24[6] memory ticks = [int24(207200), 200400, 196200, 189400, 182400, 173200];
        for (uint8 i; i < 4; i++) {
            (bytes32 salt,) = find(ana, "A", "A", "u");
            FortLaunch.Want memory w = asked("A", "A", "u", salt, 0);
            w.size = i + 1;
            w.back = [uint16(0), 2500, 10_000, 5000][i];
            if (i == 1) (w.calm, w.most) = (1 hours, 100);
            if (i == 3) w.opens = uint40(block.timestamp + 1 hours);
            if (i != 2) {
                w.people = new FortLaunch.Share[](2);
                w.people[0] = FortLaunch.Share(ana, (10_000 - w.back) / 2);
                w.people[1] = FortLaunch.Share(bob, 10_000 - w.back - (10_000 - w.back) / 2);
            }
            vm.prank(ana);
            (address k,) = l.launch{value: 0.05 ether}(w, 0, address(0));
            tokens.push(k);
            high.push(ticks[i + 1]);
            (uint128 liq,,,,) = IPoolView(poolOf(k)).positions(keccak256(abi.encodePacked(address(l), int24(-887200), high[i])));
            first.push(liq);
        }
        targetContract(address(new PlayAll(l, t, tokens, people)));
    }
}

contract LaunchOptionsInvariants is LaunchOptionsBaseForInvariants {
    function invariant_LiquidityNeverMoves() public view {
        for (uint256 i; i < tokens.length; i++) {
            (uint128 now_,,,,) = IPoolView(poolOf(tokens[i])).positions(keccak256(abi.encodePacked(address(l), int24(-887200), high[i])));
            assertEq(now_, first[i]);
        }
    }

    function invariant_CanAlwaysPay() public view {
        uint256 owed;
        for (uint256 i; i < people.length; i++) owed += l.due(people[i]);
        assertEq(address(l).balance, owed);
        assertEq(l.due(address(0)), 0);
        for (uint256 i; i < tokens.length; i++) {
            (,,, uint256 sum,,,) = l.places(tokens[i]);
            FortLaunch.Share[] memory s = l.sharesOf(tokens[i]);
            for (uint256 k; k < s.length; k++) sum += s[k].part;
            assertEq(sum, 10_000, "the shares always make a whole");
        }
        uint256 pots;
        for (uint256 i; i < tokens.length; i++) {
            (,,,,, uint256 p,) = l.places(tokens[i]);
            pots += p;
        }
        assertEq(weth.balanceOf(address(l)), pots);
    }

    function invariant_NoTokenStaysHere() public view {
        for (uint256 i; i < tokens.length; i++) assertEq(FortToken(tokens[i]).balanceOf(address(l)), 0);
    }
}
