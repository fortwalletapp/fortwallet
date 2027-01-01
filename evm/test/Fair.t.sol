// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortFair, FairToken} from "../src/FortFair.sol";
import {IPool} from "../src/FortLaunch.sol";
import {FortLock} from "../src/FortLock.sol";
import {UniV3, Weth9} from "./UniV3.sol";
import {Trader, IPoolView, IFactoryView} from "./Launch.t.sol";

interface ITickMathLike {
    function getSqrtRatioAtTick(int24) external pure returns (uint160);
}

/// what someone asks for when they choose nothing: an hour, from now, and at least 0.1 coin
function asked(string memory n, string memory y, bytes32 salt) view returns (FortFair.Want memory w) {
    w.name = n;
    w.symbol = y;
    w.uri = "u";
    w.salt = salt;
    w.until = uint40(block.timestamp + 1 hours);
    w.least = 14; // 0.113 coin
}

/// somebody who tries to put liquidity of their own in a pool
contract Maker {
    Weth9 internal weth;

    constructor(Weth9 w) {
        weth = w;
    }

    receive() external payable {}

    function add(address pool, int24 low, int24 high, uint128 liquidity) external {
        weth.deposit{value: address(this).balance}();
        IPool(pool).mint(address(this), low, high, liquidity, "");
    }

    function push(address pool, bool down, uint160 limit, int256 amount) external returns (int256, int256) {
        if (address(this).balance != 0) weth.deposit{value: address(this).balance}();
        return IPool(pool).swap(address(this), down, amount, limit, "");
    }

    function uniswapV3MintCallback(uint256 a, uint256 b, bytes calldata) external {
        require(b == 0, "it asks for tokens that nobody has");
        weth.transfer(msg.sender, a);
    }

    function uniswapV3SwapCallback(int256 a, int256, bytes calldata) external {
        if (a > 0) weth.transfer(msg.sender, uint256(a));
    }
}

/// a wallet that is a contract: it calls back while it receives coins, or refuses them
contract Loud {
    FortFair internal f;
    address internal t;
    bool public refuse;
    uint256 public tries;

    constructor(FortFair f_, address t_) {
        f = f_;
        t = t_;
    }

    function set(bool r) external {
        refuse = r;
    }

    function put(uint256 v, uint8 limit) external {
        f.put{value: v}(t, limit);
    }

    function withdraw(uint256 v) external {
        f.withdraw(t, v);
    }

    receive() external payable {
        if (refuse) revert("no");
        if (msg.sender != address(f)) return;
        tries++;
        address[] memory me = new address[](1);
        me[0] = address(this);
        try f.give(t, me) {
            revert("it came in twice");
        } catch {}
        try f.withdraw(t, 1) {
            revert("it came in twice");
        } catch {}
        try f.take(address(this), me) {
            revert("it came in twice");
        } catch {}
        try f.put{value: 1}(t, 72) {
            revert("it came in twice");
        } catch {}
    }
}

/// somebody who has both moneys, and brings liquidity around the price of the moment
contract Deep {
    Weth9 internal weth;
    FairToken internal token;

    constructor(Weth9 w, address t) {
        weth = w;
        token = FairToken(t);
    }

    receive() external payable {}

    function add(address pool, int24 low, int24 high, uint128 liquidity) external {
        weth.deposit{value: address(this).balance}();
        IPool(pool).mint(address(this), low, high, liquidity, "");
    }

    function uniswapV3MintCallback(uint256 a, uint256 b, bytes calldata) external {
        if (a != 0) weth.transfer(msg.sender, a);
        if (b != 0) token.transfer(msg.sender, b);
    }
}

abstract contract FairBase is Test {
    FortFair internal f;
    Weth9 internal weth;
    FortLock internal lock;
    Trader internal t;
    address internal till = makeAddr("till");
    address internal shop = makeAddr("shop");
    address internal ana = makeAddr("ana");
    address internal bob = makeAddr("bob");
    address internal carl = makeAddr("carl");
    uint8 internal constant FREE = 72;
    uint160 internal constant TOP = 1456195216270955103206513029158776779468408838535;
    uint256 internal seed;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.etch(UniV3.AT, UniV3.CODE);
        vm.store(UniV3.AT, bytes32(uint256(3)), bytes32(uint256(uint160(address(0xBEEF)))));
        vm.store(UniV3.AT, keccak256(abi.encode(uint256(10000), uint256(4))), bytes32(uint256(200)));
        weth = Weth9(payable(address(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73)));
        vm.etch(address(weth), address(new Weth9()).code);
        lock = new FortLock();
        f = new FortFair(till, UniV3.AT, address(weth), address(lock), 7000);
        t = new Trader(weth);
        vm.deal(address(t), 10_000 ether);
        vm.deal(ana, 1000 ether);
        vm.deal(bob, 1000 ether);
        vm.deal(carl, 1000 ether);
    }

    function find(address who, string memory n, string memory s) internal returns (bytes32 salt, address spot) {
        bytes32 code = keccak256(abi.encodePacked(type(FairToken).creationCode, abi.encode(n, s, "u")));
        address from = address(f);
        uint256 i = uint96(uint256(keccak256(abi.encode(who, n, s, seed++)))) | (uint256(uint160(who)) << 96);
        assembly {
            let m := mload(0x40)
            mstore8(m, 0xff)
            mstore(add(m, 0x01), shl(96, from))
            mstore(add(m, 0x35), code)
            for {} 1 { i := add(i, 1) } {
                mstore(add(m, 0x15), i)
                spot := and(keccak256(m, 85), 0xffffffffffffffffffffffffffffffffffffffff)
                if eq(shr(144, spot), 0xF027) { break }
            }
        }
        salt = bytes32(i);
    }

    function make(address who, uint256 value) internal returns (address token) {
        (bytes32 salt, address spot) = find(who, "Moon Cat", "MOON");
        vm.prank(who);
        token = f.announce{value: value + 0.0026 ether}(asked("Moon Cat", "MOON", salt), 0.0026 ether, shop);
        assertEq(token, spot, "the address that the page found");
    }

    function put(address who, address token, uint256 coins, uint8 limit) internal {
        vm.prank(who);
        f.put{value: coins}(token, limit);
    }

    function place(address token) internal view returns (FortFair.Place memory p) {
        (p.creator, p.from, p.until, p.least, p.state, p.pool, p.back, p.last, p.cut, p.sold, p.sum, p.used, p.cutIn, p.pot, p.liquidity) = f.places(token);
    }

    function one(address a) internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = a;
    }

    function give(address token, address who) internal {
        f.give(token, one(who));
    }
}

contract FairTest is FairBase {
    function test_Announced_NothingMovesAndNobodyHoldsAny() public {
        address token = make(ana, 0);
        FairToken k = FairToken(token);
        FortFair.Place memory p = place(token);
        assertEq(uint160(token) >> 144, 0xF027);
        assertEq(k.totalSupply(), 1e27);
        assertEq(k.balanceOf(address(f)) + k.balanceOf(p.pool), 1e27, "all of them are here");
        assertApproxEqRel(k.balanceOf(p.pool), 18379.767 ether, 0.0001e18, "a few in the pool, to hold its price");
        assertEq(p.creator, ana);
        assertEq(p.state, 1);
        assertEq(p.sold, 5e26);
        assertEq(p.until, block.timestamp + 1 hours);
        assertEq(k.opened(), 0);
        assertEq(IFactoryView(UniV3.AT).getPool(address(weth), token, 10000), p.pool);
        (uint160 price,,,,,,) = IPoolView(p.pool).slot0();
        assertEq(price, TOP);
        assertEq(shop.balance, 0.0026 ether);
        assertEq(address(f).balance, 0);
        assertEq(f.count(), 1);
        assertEq(f.tokenAt(0), token);
        // the locker, a friend, the creator: nobody can receive any from anybody, but from the contract that made it
        vm.prank(p.pool);
        vm.expectRevert(FairToken.NotOpenYet.selector);
        k.transfer(bob, 1);
        vm.expectRevert(FairToken.NotAllowed.selector);
        k.open(p.pool);
    }

    function test_BeforeTheOpening_ThePoolCannotBeTouched() public {
        address token = make(ana, 0);
        address pool = place(token).pool;
        vm.expectRevert(); // nobody buys
        t.buy(pool, 1 ether);
        Maker m = new Maker(weth);
        vm.deal(address(m), 100 ether);
        // nobody moves its price, whatever the way
        vm.expectRevert(bytes("TF"));
        m.push(pool, true, 79228162514264337593543950336, 1 ether);
        vm.expectRevert(bytes("SPL"));
        m.push(pool, true, 1461446703485210103287273052203988822378723970341, 1 ether);
        m.push(pool, false, 1461446703485210103287273052203988822378723970341, 1 ether); // up: a place where no liquidity can be
        // nobody puts coins in it: every range is under its price, and asks for tokens
        vm.expectRevert("it asks for tokens that nobody has");
        m.add(pool, 200000, 210000, 1e18);
        vm.expectRevert("it asks for tokens that nobody has");
        m.add(pool, 887000, 887200, 1e18);
        vm.expectRevert(bytes("TUM"));
        m.add(pool, 887200, 887400, 1e18);
        // and it opens as if nothing had been tried
        put(bob, token, 10 ether, FREE);
        vm.warp(place(token).until);
        give(token, bob);
        _samePrice(token);
    }

    /// the price of the market is the one that everybody paid
    function _samePrice(address token) internal view {
        FortFair.Place memory p = place(token);
        (uint160 price, int24 tick,,,,,) = IPoolView(p.pool).slot0();
        uint256 market = uint256(price) * uint256(price) / 2 ** 96 * 1e18 / 2 ** 96; // tokens for a coin
        assertApproxEqRel(market, uint256(p.sold) * 1e18 / p.used, 1e9, "one price, to a billionth");
        assertEq(IPoolView(p.pool).liquidity(), p.liquidity);
        assertTrue(tick > -887200 && tick < 887200);
        assertApproxEqRel(weth.balanceOf(p.pool), p.used, 1e9, "all the coins are in the market");
        assertApproxEqRel(FairToken(token).balanceOf(p.pool), p.sold, 1e9, "with as many tokens");
        assertEq(IPool(p.pool).slot0.selector, IPoolView(p.pool).slot0.selector);
    }

    function test_OnePriceForEverybody() public {
        address token = make(ana, 1 ether);
        FairToken k = FairToken(token);
        (, uint8 limit,) = f.stakes(token, ana);
        assertEq(limit, FREE, "the first amount, the one of the creator, buys whatever it makes");
        put(bob, token, 3 ether, FREE);
        vm.warp(block.timestamp + 30 minutes);
        put(carl, token, 4 ether, FREE);
        put(bob, token, 2 ether, FREE);
        assertEq(place(token).sum, 10 ether);
        assertEq(address(f).balance, 10 ether);
        (uint256 a, uint256 b) = f.mine(token, bob);
        assertEq(a, 2.5e26, "what it would be now");
        assertEq(b, 0);
        vm.expectRevert(FortFair.NotNow.selector);
        f.open(token);
        vm.warp(place(token).until - 1);
        vm.expectRevert(FortFair.NotNow.selector);
        give(token, bob);
        vm.warp(place(token).until);
        vm.prank(carl); // the first one who asks opens the market, and everybody can be served by anybody
        give(token, bob);
        _samePrice(token);
        assertEq(k.balanceOf(bob), 2.5e26);
        give(token, ana);
        give(token, carl);
        assertEq(k.balanceOf(ana), 0.5e26, "the creator, at the same price");
        assertEq(k.balanceOf(carl), 2e26);
        assertEq(k.balanceOf(address(f)), 0);
        assertEq(address(f).balance, 0);
        assertLt(1e27 - k.totalSupply(), 1e12, "less than a millionth of a token was lost in the rounding");
        give(token, bob); // twice: nothing more
        assertEq(k.balanceOf(bob), 2.5e26);
        // it moves now, for ever
        vm.prank(bob);
        k.transfer(carl, 1 ether);
        assertEq(k.opened(), block.timestamp);
        assertEq(k.pool(), place(token).pool);
        uint256 got = t.buy(place(token).pool, 0.001 ether);
        assertApproxEqRel(got, uint256(0.99e15) * 5e26 / 10 ether, 0.001e18, "and who buys after pays that price, and the 1%");
        vm.expectRevert(FortFair.NotNow.selector);
        f.open(token);
        vm.expectRevert(FortFair.NotNow.selector);
        put(bob, token, 1 ether, FREE);
        vm.prank(bob);
        vm.expectRevert(FortFair.NotNow.selector);
        f.withdraw(token, 1);
    }

    /// the token that everybody will hold: moved, allowed, destroyed, and never more than what is there
    function test_TheTokenItself() public {
        address token = make(ana, 1 ether);
        vm.warp(place(token).until);
        give(token, ana);
        FairToken k = FairToken(token);
        (uint256 has, uint256 supply) = (k.balanceOf(ana), k.totalSupply());
        vm.prank(ana);
        assertTrue(k.transfer(bob, 100));
        assertEq(k.balanceOf(bob), 100);
        assertEq(k.balanceOf(ana), has - 100);
        vm.startPrank(bob);
        vm.expectRevert(FairToken.TooMuch.selector);
        k.transfer(carl, 101);
        vm.expectRevert(FairToken.NoAddress.selector); // it would be lost
        k.transfer(address(0), 1);
        vm.expectRevert(FairToken.NoAddress.selector);
        k.transfer(token, 1);
        vm.stopPrank();
        vm.prank(carl);
        vm.expectRevert(FairToken.TooMuch.selector); // nobody allowed it
        k.transferFrom(bob, carl, 1);
        vm.prank(bob);
        k.approve(carl, 60);
        vm.startPrank(carl);
        k.transferFrom(bob, carl, 40);
        assertEq(k.allowance(bob, carl), 20);
        vm.expectRevert(FairToken.TooMuch.selector);
        k.transferFrom(bob, carl, 21);
        vm.stopPrank();
        vm.prank(bob);
        k.approve(carl, type(uint256).max); // as much as one wants: this number does not move
        vm.startPrank(carl);
        k.transferFrom(bob, carl, 60);
        assertEq(k.allowance(bob, carl), type(uint256).max);
        vm.expectRevert(FairToken.TooMuch.selector); // but not what bob does not have
        k.transferFrom(bob, carl, 1);
        k.burn(30);
        assertEq(k.totalSupply(), supply - 30);
        assertEq(k.balanceOf(carl), 70);
        vm.expectRevert(FairToken.TooMuch.selector);
        k.burn(71);
        vm.stopPrank();
    }

    function test_TwentyWalletsReceiveWhatOneWould() public {
        address token = make(ana, 0);
        put(bob, token, 5 ether, FREE);
        address[] memory many = new address[](20);
        for (uint256 i; i < 20; i++) {
            many[i] = address(uint160(0xABC000 + i));
            vm.deal(many[i], 1 ether);
            put(many[i], token, 0.25 ether, FREE);
        }
        vm.warp(place(token).until);
        f.give(token, many);
        give(token, bob);
        uint256 sum;
        for (uint256 i; i < 20; i++) sum += FairToken(token).balanceOf(many[i]);
        assertEq(sum, FairToken(token).balanceOf(bob), "the same coins, the same tokens");
    }

    function test_LeaveUntilTheLastMinutes() public {
        address token = make(ana, 2 ether);
        put(bob, token, 3 ether, FREE);
        uint256 had = bob.balance;
        vm.startPrank(bob);
        f.withdraw(token, 1 ether);
        assertEq(bob.balance, had + 1 ether);
        assertEq(place(token).sum, 4 ether);
        vm.expectRevert(FortFair.TooMuch.selector);
        f.withdraw(token, 2 ether + 1);
        vm.expectRevert(FortFair.TooMuch.selector);
        f.withdraw(token, 0);
        vm.stopPrank();
        vm.prank(carl);
        vm.expectRevert(FortFair.TooMuch.selector);
        f.withdraw(token, 1);
        vm.prank(ana);
        vm.expectRevert(FortFair.NotAllowed.selector); // what the creator put in stays
        f.withdraw(token, 1);
        vm.prank(ana);
        vm.expectRevert(FortFair.NotNow.selector); // and a limit is not a way around it
        f.put(token, 3);
        uint256 bell = place(token).until;
        assertEq(f.lastCall(token), bell - 6 minutes);
        vm.warp(bell - 6 minutes - 1);
        vm.prank(bob);
        f.withdraw(token, 1 ether);
        vm.warp(bell - 6 minutes);
        vm.startPrank(bob);
        vm.expectRevert(FortFair.NotNow.selector);
        f.withdraw(token, 1);
        f.put{value: 1 ether}(token, FREE); // coins can still come
        vm.expectRevert(FortFair.NotNow.selector);
        f.put{value: 1 ether}(token, 30); // a limit cannot go down any more: it would be a way to leave
        vm.stopPrank();
        put(carl, token, 1 ether, 40);
        put(carl, token, 0, 41); // up, without coins
        vm.prank(carl);
        vm.expectRevert(FortFair.NotNow.selector);
        f.put(token, 40);
    }

    /// once the time has come, what is in is what opens: nobody adds coins, or changes a limit, while the others look for the first one to open it
    function test_NoCoinsOnceTheTimeHasCome() public {
        address token = make(ana, 1 ether);
        uint256 end = place(token).until;
        vm.warp(end - 1);
        put(bob, token, 1 ether, 50);
        uint256[2] memory late = [end, end + 1 days];
        for (uint256 i; i < 2; i++) {
            vm.warp(late[i]);
            vm.startPrank(bob);
            vm.expectRevert(FortFair.NotNow.selector);
            f.put{value: 1 ether}(token, 50);
            vm.expectRevert(FortFair.NotNow.selector);
            f.put(token, FREE);
            vm.stopPrank();
        }
        assertEq(place(token).sum, 2 ether);
    }

    function test_HowLongTheLastMinutesAre() public {
        uint40[4] memory span = [uint40(10 minutes), 1 hours, 10 hours, 7 days];
        uint256[4] memory last = [uint256(2 minutes), 6 minutes, 1 hours, 1 hours];
        for (uint256 i; i < 4; i++) {
            (bytes32 salt,) = find(ana, "A", "A");
            FortFair.Want memory w = asked("A", "A", salt);
            w.until = uint40(block.timestamp) + span[i];
            vm.prank(ana);
            address token = f.announce(w, 0, address(0));
            assertEq(w.until - f.lastCall(token), last[i]);
        }
    }

    function test_LimitsOfEachOne() public {
        address token = make(ana, 0);
        uint8 ten = 40; // 10.24 coins
        assertEq(f.level(ten), 10.24 ether);
        put(bob, token, 8 ether, FREE);
        put(carl, token, 4 ether, ten); // together they would make 12: carl accepts 10.24
        (uint256 coins, uint256 cut, uint256 cutIn) = f.clear(token);
        assertEq(coins, 10.24 ether);
        assertEq(cut, ten);
        assertEq(cutIn, 2.24 ether);
        vm.warp(place(token).until);
        uint256 had = carl.balance;
        give(token, carl);
        give(token, bob);
        assertEq(carl.balance, had + 1.76 ether, "the rest comes back");
        assertEq(FairToken(token).balanceOf(carl), uint256(5e26) * 2.24 ether / 10.24 ether);
        assertEq(FairToken(token).balanceOf(bob), uint256(5e26) * 8 ether / 10.24 ether);
        assertEq(address(f).balance, 0);
        _samePrice(token);
    }

    function test_LimitsPassed_TheCoinsComeBack() public {
        address token = make(ana, 0);
        put(bob, token, 20 ether, FREE);
        put(carl, token, 4 ether, 40); // not above 10.24: bob alone makes more
        vm.warp(place(token).until);
        uint256 had = carl.balance;
        address[] memory both = new address[](2);
        (both[0], both[1]) = (carl, bob);
        f.give(token, both);
        assertEq(carl.balance, had + 4 ether);
        assertEq(FairToken(token).balanceOf(carl), 0);
        assertEq(FairToken(token).balanceOf(bob), 5e26);
        assertEq(place(token).used, 20 ether);
        _samePrice(token);
    }

    function test_TooLittleCame_EverybodyTakesTheirCoinsBack() public {
        address token = make(ana, 0.05 ether);
        put(bob, token, 0.06 ether, FREE); // 0.11: under 0.113
        vm.warp(place(token).until);
        uint256 hadA = ana.balance;
        uint256 hadB = bob.balance;
        vm.expectEmit(true, false, false, true, address(f));
        emit FortFair.NotOpened(token, 0.11 ether);
        give(token, bob);
        give(token, ana);
        assertEq(place(token).state, 3);
        assertEq(ana.balance, hadA + 0.05 ether);
        assertEq(bob.balance, hadB + 0.06 ether);
        assertEq(address(f).balance, 0);
        assertEq(FairToken(token).balanceOf(address(f)), 0, "its tokens are destroyed");
        assertEq(FairToken(token).opened(), 0, "and it never moves");
        vm.expectRevert(FortFair.Unknown.selector);
        f.collect(token);
        vm.expectRevert(FortFair.NotNow.selector);
        f.open(token);
    }

    function test_NobodyOpensItInAWeek_EverybodyTakesTheirCoinsBack() public {
        address token = make(ana, 1 ether);
        put(bob, token, 9 ether, 50);
        uint256 bell = place(token).until;
        vm.warp(bell + 7 days + 1);
        uint256 hadB = bob.balance;
        give(token, bob);
        assertEq(place(token).state, 3);
        assertEq(bob.balance, hadB + 9 ether);
        address other = make(ana, 1 ether);
        vm.warp(place(other).until + 7 days);
        give(other, ana);
        assertEq(place(other).state, 2, "the last second");
    }

    function test_WhatCannotBeAsked() public {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        vm.startPrank(ana);
        w.until = uint40(block.timestamp + 10 minutes - 1);
        vm.expectRevert(FortFair.BadDate.selector);
        f.announce(w, 0, address(0));
        w.until = uint40(block.timestamp + 7 days + 1);
        vm.expectRevert(FortFair.BadDate.selector);
        f.announce(w, 0, address(0));
        w.from = uint40(block.timestamp + 7 days + 1);
        w.until = w.from + 1 hours;
        vm.expectRevert(FortFair.BadDate.selector);
        f.announce(w, 0, address(0));
        w = asked("A", "A", salt);
        w.least = 72;
        vm.expectRevert(FortFair.BadLevel.selector);
        f.announce(w, 0, address(0));
        w = asked("A", "A", salt);
        w.keepUntil = uint64(block.timestamp + 2 days);
        vm.expectRevert(FortFair.BadDate.selector); // it could be over before the opening
        f.announce(w, 0, address(0));
        w.keepUntil = uint64(block.timestamp + 90 days);
        w.keepFrom = w.keepUntil + 1;
        vm.expectRevert(FortFair.BadDate.selector);
        f.announce(w, 0, address(0));
        (w.keepFrom, w.keepUntil) = (0, uint64(block.timestamp + 36501 days)); // a hundred years and a day: the locker would refuse it, after the opening
        vm.expectRevert(FortFair.BadDate.selector);
        f.announce(w, 0, address(0));
        w = asked("", "A", salt);
        vm.expectRevert(FortFair.BadWords.selector);
        f.announce(w, 0, address(0));
        w = asked("A", "A", bytes32(uint256(salt) ^ 1));
        vm.expectRevert(FortFair.BadAddress.selector);
        f.announce(w, 0, address(0));
        w = asked("A", "A", salt);
        vm.expectRevert(FortFair.NotPaid.selector);
        f.announce{value: 1}(w, 2, shop);
        vm.stopPrank();
        vm.prank(bob); // the number of somebody else
        vm.expectRevert(FortFair.BadAddress.selector);
        f.announce(w, 0, address(0));
        address token = make(ana, 0);
        vm.startPrank(bob);
        vm.expectRevert(FortFair.BadLevel.selector);
        f.put{value: 1}(token, 73);
        vm.expectRevert(FortFair.NotPaid.selector);
        f.put(token, 72);
        vm.expectRevert(FortFair.NotNow.selector);
        f.put{value: 1}(address(this), 72);
        vm.expectRevert(FortFair.Unknown.selector);
        f.give(address(this), one(bob));
        (bool ok,) = address(f).call{value: 1}("");
        assertFalse(ok, "coins that come by themselves are refused");
        vm.stopPrank();
    }

    /// who shares what the creators receive: six people at most, real ones, who make a whole
    function test_SharesThatCannotBe() public {
        (bytes32 salt, address spot) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.people = new FortFair.Share[](7);
        for (uint256 i; i < 7; i++) w.people[i] = FortFair.Share(address(uint160(0x1000 + i)), i == 6 ? 1000 : 1500);
        _refused(w, "seven people");
        w.people = new FortFair.Share[](2);
        address[3] memory lost = [address(0), address(f), spot];
        for (uint256 i; i < 3; i++) {
            (w.people[0], w.people[1]) = (FortFair.Share(lost[i], 5000), FortFair.Share(bob, 5000));
            _refused(w, "a place that nobody could use");
        }
        (w.people[0], w.people[1]) = (FortFair.Share(carl, 0), FortFair.Share(bob, 10_000));
        _refused(w, "a share of nothing");
        (w.people[0], w.people[1]) = (FortFair.Share(carl, 4999), FortFair.Share(bob, 5000));
        _refused(w, "less than a whole");
        w.people[0].part = 5001;
        _refused(w, "more than a whole");
        w.people[0].part = 5000;
        vm.prank(ana);
        assertEq(f.announce(w, 0, address(0)), spot);
        assertEq(f.sharesOf(spot).length, 2);
    }

    function _refused(FortFair.Want memory w, string memory what) internal {
        vm.prank(ana);
        try f.announce(w, 0, address(0)) {
            revert(what);
        } catch (bytes memory e) {
            assertEq(bytes4(e), FortFair.BadShares.selector, what);
        }
    }

    function test_ItBeginsLater() public {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.from = uint40(block.timestamp + 1 days);
        w.until = w.from + 2 hours;
        vm.prank(ana);
        address token = f.announce{value: 0.5 ether}(w, 0, address(0));
        assertEq(place(token).sum, 0.5 ether, "only what the creator put in with the announcement");
        vm.prank(bob);
        vm.expectRevert(FortFair.NotNow.selector);
        f.put{value: 1 ether}(token, FREE);
        vm.warp(w.from);
        put(bob, token, 1 ether, FREE);
        vm.warp(w.until);
        give(token, bob);
        assertEq(FairToken(token).balanceOf(bob), uint256(5e26) * 2 / 3);
    }

    function test_SetAsideAndKept() public {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.keepFrom = uint64(block.timestamp + 60 days);
        w.keepUntil = uint64(block.timestamp + 90 days);
        w.keepParts = 3;
        w.asides = new FortFair.Aside[](1);
        w.asides[0] = FortFair.Aside(carl, 2000, uint64(w.until + 30 days - 1), uint64(w.until + 60 days), 0);
        vm.startPrank(ana);
        vm.expectRevert(FortFair.BadDate.selector); // too soon after the opening
        f.announce(w, 0, address(0));
        w.asides[0].from += 1;
        w.asides[0].part = 2001;
        vm.expectRevert(FortFair.TooMuch.selector);
        f.announce(w, 0, address(0));
        FortFair.Aside[] memory l = new FortFair.Aside[](6); // six people, even for very little
        for (uint256 i; i < 6; i++) l[i] = FortFair.Aside(address(uint160(0x1000 + i)), 10, uint64(w.until + 30 days), uint64(w.until + 60 days), 0);
        FortFair.Aside[] memory one_ = w.asides;
        w.asides = l;
        vm.expectRevert(FortFair.TooMuch.selector);
        f.announce(w, 0, address(0));
        w.asides = one_;
        w.asides[0].part = 2000;
        address token = f.announce{value: 1 ether}(w, 0, address(0));
        vm.stopPrank();
        FairToken k = FairToken(token);
        assertEq(k.balanceOf(address(lock)), 2e26);
        assertEq(place(token).sold, 4e26);
        put(bob, token, 3 ether, FREE);
        vm.warp(w.until);
        address[] memory both = new address[](2);
        (both[0], both[1]) = (ana, bob);
        f.give(token, both);
        _samePrice(token);
        assertEq(k.balanceOf(bob), 3e26);
        assertEq(k.balanceOf(ana), 0);
        FortLock.Lock memory x = lock.get(1);
        assertEq(x.to, ana);
        assertEq(x.amount, 1e26);
        assertEq(x.from, w.keepFrom);
        assertEq(x.until, w.keepUntil);
        assertEq(x.parts, 3);
        assertEq(k.balanceOf(address(f)), 0);
        vm.warp(w.keepUntil);
        lock.claim(1, type(uint256).max);
        assertEq(k.balanceOf(ana), 1e26);
    }

    function test_TheCreatorAsksAfterTheDatesAreOver() public {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.keepUntil = uint64(w.until + 7 days);
        vm.prank(ana);
        address token = f.announce{value: 1 ether}(w, 0, address(0));
        vm.warp(w.until);
        f.open(token);
        vm.warp(w.keepUntil);
        give(token, ana);
        assertEq(FairToken(token).balanceOf(ana), 5e26, "nothing to lock any more");
    }

    function test_FeesAreShared_TokensAreDestroyed_AndItIsBoughtBack() public {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.back = 5000;
        w.people = new FortFair.Share[](2);
        w.people[0] = FortFair.Share(ana, 3000);
        w.people[1] = FortFair.Share(carl, 2000);
        vm.prank(ana);
        address token = f.announce(w, 0, address(0));
        put(bob, token, 10 ether, FREE);
        vm.warp(w.until);
        give(token, bob);
        address pool = place(token).pool;
        FairToken k = FairToken(token);
        uint256 got = t.buy(pool, 2 ether);
        uint256 before = k.totalSupply();
        t.sell(pool, token, got / 2);
        f.collect(token);
        assertApproxEqRel(f.due(ana), 0.02 ether * 70 / 100 * 30 / 100, 0.0001e18);
        assertApproxEqRel(f.due(carl), 0.02 ether * 70 / 100 * 20 / 100, 0.0001e18);
        assertApproxEqRel(f.due(till), 0.02 ether * 30 / 100, 0.0001e18);
        assertGt(before - k.totalSupply(), got / 200, "1% of what was sold, and what was bought back");
        assertEq(k.balanceOf(address(f)), 0);
        assertLt(place(token).pot, 0.0001 ether, "the pot was used");
        uint256 had = carl.balance;
        f.take(carl, new address[](0));
        assertApproxEqRel(carl.balance - had, 0.0028 ether, 0.0001e18);
        // a place is given, another is given up
        vm.prank(ana);
        f.offer(token, 0, bob);
        vm.prank(bob);
        f.accept(token, 0);
        assertEq(f.sharesOf(token)[0].to, bob);
        vm.prank(carl);
        f.giveUp(token, 1);
        assertEq(place(token).back, 7000);
        vm.prank(carl);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.giveUp(token, 1);
        vm.prank(till);
        f.offer(address(0), 0, shop);
        vm.prank(shop);
        f.accept(address(0), 0);
        assertEq(f.treasury(), shop);
    }

    /// a token that is open: 30% of what its creators receive is for ana, 20% for carl, and half buys it back
    function _shared() internal returns (address token, address pool) {
        (bytes32 salt,) = find(ana, "A", "A");
        FortFair.Want memory w = asked("A", "A", salt);
        w.back = 5000;
        w.people = new FortFair.Share[](2);
        w.people[0] = FortFair.Share(ana, 3000);
        w.people[1] = FortFair.Share(carl, 2000);
        vm.prank(ana);
        token = f.announce(w, 0, address(0));
        put(bob, token, 10 ether, FREE);
        vm.warp(w.until);
        give(token, bob);
        pool = place(token).pool;
    }

    /// what was not yet collected is for the one who leaves. An offer serves once, and only the one it was made to
    function test_APlaceChangesHandsOnce() public {
        (address token, address pool) = _shared();
        vm.prank(bob);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.offer(token, 0, bob);
        vm.prank(ana);
        f.offer(token, 0, bob);
        vm.prank(carl);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.accept(token, 0);
        t.buy(pool, 1 ether);
        vm.prank(bob);
        f.accept(token, 0);
        assertApproxEqRel(f.due(ana), 0.0021 ether, 0.0001e18, "70% of 1%, and 30% of that: she had it until now");
        assertEq(f.due(bob), 0);
        vm.prank(bob);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.accept(token, 0);
        vm.prank(address(0));
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.accept(token, 0);
        // given up: what came before is still theirs, and the offer that was waiting is worth nothing
        uint256 had = f.due(carl);
        t.buy(pool, 1 ether);
        vm.prank(carl);
        f.offer(token, 1, bob);
        vm.prank(carl);
        f.giveUp(token, 1);
        assertApproxEqRel(f.due(carl) - had, 0.0014 ether, 0.0001e18);
        vm.prank(bob);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.accept(token, 1);
        assertEq(f.sharesOf(token)[1].to, address(0));
        // paid once
        had = carl.balance;
        uint256 sum = f.due(carl);
        f.take(carl, new address[](0));
        assertEq(carl.balance - had, sum);
        assertEq(f.take(carl, new address[](0)), 0);
        assertEq(carl.balance - had, sum);
    }

    /// the coins that wait here to buy a token back: only its pool can ask for them, and only while we speak to it
    function test_NobodyAsksForTheCoinsThatWait() public {
        (address token, address pool) = _shared();
        t.buy(pool, 1 ether);
        f.collect(token);
        t.buy(pool, 1 ether);
        f.collect(token);
        uint256 pot = place(token).pot;
        assertApproxEqRel(pot, 0.0035 ether, 0.01e18, "it bought back just before: this waits");
        assertEq(weth.balanceOf(address(f)), pot);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.uniswapV3SwapCallback(int256(pot), 0, "");
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.uniswapV3MintCallback(pot, 0, "");
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.uniswapV3MintCallback(0, 1, abi.encode(token));
        vm.prank(pool);
        vm.expectRevert(FortFair.NotAllowed.selector);
        f.uniswapV3SwapCallback(int256(pot), 0, "");
        assertEq(weth.balanceOf(address(f)), pot);
    }

    /// ten minutes between two purchases, and never more than what moves our own liquidity by half a percent, even when somebody brings theirs for that moment
    function test_ItBuysBackALittleAtATime() public {
        (address token, address pool) = _shared();
        t.buy(pool, 1 ether);
        f.collect(token);
        t.buy(pool, 1 ether);
        f.collect(token);
        uint256 pot = place(token).pot;
        vm.warp(vm.getBlockTimestamp() + 10 minutes - 1);
        f.collect(token);
        assertEq(place(token).pot, pot, "one second too early");
        vm.warp(vm.getBlockTimestamp() + 1);
        f.collect(token);
        assertLt(place(token).pot, pot / 100, "it was used");
        // a lot waits
        for (uint256 i; i < 9; i++) {
            uint256 got = t.buy(pool, 10 ether);
            t.sell(pool, token, got);
        }
        f.collect(token);
        vm.warp(vm.getBlockTimestamp() + 10 minutes);
        pot = place(token).pot;
        (uint160 price, int24 tick,,,,,) = IPool(pool).slot0();
        uint256 most = (uint256(place(token).liquidity) << 96) / price / 199;
        assertGt(pot, most * 3);
        Deep d = new Deep(weth, token);
        vm.deal(address(d), 100 ether);
        vm.startPrank(bob);
        FairToken(token).transfer(address(d), FairToken(token).balanceOf(bob));
        vm.stopPrank();
        d.add(pool, (tick / 200 - 2) * 200, (tick / 200 + 2) * 200, place(token).liquidity * 8);
        f.collect(token);
        uint256 spent = pot - place(token).pot;
        assertGt(spent, most * 9 / 10);
        assertLe(spent, most);
    }

    function test_PlacesBeforeTheOpening() public {
        address token = make(ana, 0);
        vm.prank(ana);
        f.offer(token, 0, bob);
        vm.prank(bob);
        f.accept(token, 0);
        vm.prank(bob);
        f.giveUp(token, 0);
        assertEq(place(token).back, 10_000);
        vm.expectRevert(FortFair.Unknown.selector);
        f.collect(token);
    }

    function test_AWalletThatCallsBack() public {
        address token = make(ana, 0);
        Loud w = new Loud(f, token);
        vm.deal(address(w), 10 ether);
        w.put(4 ether, 40);
        w.withdraw(1 ether);
        assertEq(w.tries(), 1);
        put(bob, token, 20 ether, FREE);
        vm.warp(place(token).until);
        give(token, address(w));
        assertEq(w.tries(), 2);
        assertEq(address(w).balance, 10 ether);
        assertEq(address(f).balance, 0);
    }

    function test_AWalletThatRefusesCoinsHoldsNobodyUp() public {
        address token = make(ana, 0);
        Loud w = new Loud(f, token);
        vm.deal(address(w), 10 ether);
        w.put(4 ether, 40);
        put(bob, token, 20 ether, FREE);
        w.set(true);
        vm.warp(place(token).until);
        address[] memory both = new address[](2);
        (both[0], both[1]) = (address(w), bob);
        f.give(token, both);
        assertEq(FairToken(token).balanceOf(bob), 5e26);
        assertEq(f.due(address(w)), 4 ether);
        vm.expectRevert(FortFair.Failed.selector);
        f.take(address(w), new address[](0));
        w.set(false);
        f.take(address(w), new address[](0));
        assertEq(address(w).balance, 10 ether);
        assertEq(address(f).balance, 0);
    }

    function test_TheLimits() public view {
        assertEq(f.level(0), 0.01 ether);
        assertEq(f.level(4), 0.02 ether);
        assertEq(f.level(71), uint256(1681792830507429086 << 17) / 100);
        for (uint256 k = 1; k < 72; k++) assertApproxEqRel(f.level(k) * 1e18 / f.level(k - 1), 1.189207115002721 ether, 1e6);
    }

    function test_TheGasOfEachStep() public {
        address token = make(ana, 0);
        put(bob, token, 1 ether, FREE);
        for (uint256 i; i < 72; i++) {
            address a = address(uint160(0xDD0000 + i));
            vm.deal(a, 1 ether);
            put(a, token, 0.01 ether, uint8(i));
        }
        vm.warp(place(token).until);
        uint256 g = gasleft();
        give(token, bob);
        g -= gasleft();
        assertLt(g, 900_000, "the one who opens the market");
        emit log_named_uint("gas of the opening", g);
    }

    /// one price, no coin lost, and each one within their limit: checked against a slow way that tries every answer
    function testFuzz_Clearing(uint96[12] memory coins, uint8[12] memory limits, uint8 n) public {
        address token = make(ana, 0);
        n = uint8(bound(n, 1, 12));
        uint256 sum;
        for (uint256 i; i < n; i++) {
            address a = address(uint160(0xEE0000 + i));
            uint256 c = bound(coins[i], 1, 400 ether);
            limits[i] = uint8(bound(limits[i], 0, 72));
            coins[i] = uint96(c);
            vm.deal(a, c);
            put(a, token, c, limits[i]);
            sum += c;
        }
        (uint256 best, uint256 cut, uint256 cutIn) = f.clear(token);
        // the most that can be in, tried one by one: every level, and every sum of those above a level
        uint256 slow;
        for (uint256 k; k <= 72; k++) {
            uint256 above;
            for (uint256 i; i < n; i++) if (limits[i] >= k) above += coins[i];
            uint256 e = k == 72 ? above : above < f.level(k) ? above : f.level(k);
            uint256 accept;
            for (uint256 i; i < n; i++) if (limits[i] == 72 || f.level(limits[i]) >= e) accept += coins[i];
            if (accept >= e && e > slow) slow = e;
        }
        assertEq(best, slow, "the most that everybody accepts");
        uint256 inside;
        for (uint256 i; i < n; i++) if (limits[i] > cut) inside += coins[i];
        assertEq(inside + cutIn, best);
        vm.warp(place(token).until);
        uint256 tokens;
        uint256 back;
        for (uint256 i; i < n; i++) {
            address a = address(uint160(0xEE0000 + i));
            give(token, a);
            uint256 got = FairToken(token).balanceOf(a);
            tokens += got;
            back += a.balance;
            assertLe(a.balance, coins[i]);
            if (place(token).state == 3) {
                assertEq(a.balance, coins[i]);
                continue;
            }
            if (limits[i] != 72 && f.level(limits[i]) < best) assertEq(got, 0, "not above what they accept");
            if (coins[i] - a.balance > 1e12) assertApproxEqRel((coins[i] - a.balance) * 1e18 / got, best * 1e18 / 5e26, 1e12, "one price, to a millionth, when it is not about a few units");
        }
        if (place(token).state == 3) {
            assertLt(best, f.level(14));
            assertEq(back, sum);
        } else {
            _samePrice(token);
            assertLe(tokens, 5e26);
            assertApproxEqAbs(tokens, 5e26, 5e26 / best * 20 + 20);
            assertLe(back + place(token).used, sum);
            assertApproxEqAbs(back + place(token).used, sum, 20, "no coin is lost");
        }
        assertLe(address(f).balance, 20);
    }
}
