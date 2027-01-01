// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortLaunch, FortToken, IPool} from "../src/FortLaunch.sol";
import {FortLock} from "../src/FortLock.sol";
import {MockToken} from "./MockToken.sol";
import {UniV3, Weth9} from "./UniV3.sol";

interface IPoolView {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
    function liquidity() external view returns (uint128);
    function positions(bytes32) external view returns (uint128, uint256, uint256, uint128, uint128);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
}

interface IFactoryView {
    function createPool(address, address, uint24) external returns (address);
    function getPool(address, address, uint24) external view returns (address);
}

/// somebody who buys and sells in a pool of Uniswap v3
contract Trader {
    Weth9 public weth;
    uint160 internal constant LOWEST = 4295128740;
    uint160 internal constant HIGHEST = 1461446703485210103287273052203988822378723970341;

    constructor(Weth9 w) {
        weth = w;
    }

    receive() external payable {}

    function buy(address pool, uint256 coins) external returns (uint256) {
        weth.deposit{value: coins}();
        (, int256 out) = IPool(pool).swap(address(this), true, int256(coins), LOWEST, abi.encode(address(weth)));
        return uint256(-out);
    }

    function sell(address pool, address token, uint256 amount) external returns (uint256) {
        (int256 out,) = IPool(pool).swap(address(this), false, int256(amount), HIGHEST, abi.encode(token));
        weth.withdraw(uint256(-out));
        return uint256(-out);
    }

    function uniswapV3SwapCallback(int256 a, int256 b, bytes calldata d) external {
        address t = abi.decode(d, (address));
        MockToken(t).transfer(msg.sender, uint256(a > 0 ? a : b));
    }
}

/// what someone asks for when they choose nothing: the size of the first contract, no rule, no share, nothing aside
function asked(string memory n, string memory y, string memory uri, bytes32 salt, uint64 until) pure returns (FortLaunch.Want memory w) {
    w.name = n;
    w.symbol = y;
    w.uri = uri;
    w.salt = salt;
    w.size = 2;
    w.until = until;
}

/// a creator that is a contract, and calls back while it is being paid
contract Greedy {
    FortLaunch internal l;
    address internal t;
    uint256 public tries;
    bool public refuse;

    constructor(FortLaunch l_) {
        l = l_;
    }

    function go(FortLaunch.Want calldata w) external payable returns (address) {
        (t,) = l.launch{value: msg.value}(w, 0, address(0));
        return t;
    }

    function set(bool r) external {
        refuse = r;
    }

    function _one() internal view returns (address[] memory a) {
        a = new address[](1);
        a[0] = t;
    }

    function take() external returns (uint256) {
        return l.take(address(this), _one());
    }

    receive() external payable {
        if (refuse) revert("no");
        tries++;
        try l.take(address(this), _one()) {
            revert("it came in twice");
        } catch {}
        try l.collect(t) {
            revert("it came in twice");
        } catch {}
        try l.accept(t, 0) {
            revert("it came in twice");
        } catch {}
    }
}

/// receives the price, and tries to launch another one at that moment
contract Eager {
    FortLaunch internal l;

    constructor(FortLaunch l_) {
        l = l_;
    }

    receive() external payable {
        FortLaunch.Want memory w = asked("x", "x", "", bytes32(bytes20(address(this))), 0);
        try l.launch(w, 0, address(0)) {
            revert("it came in twice");
        } catch (bytes memory why) {
            require(bytes4(why) == FortLaunch.Reentered.selector, "for another reason");
        }
    }
}

abstract contract LaunchBase is Test {
    FortLaunch internal l;
    Weth9 internal weth;
    FortLock internal lock;
    Trader internal t;
    address internal till = makeAddr("till");
    address internal shop = makeAddr("shop");
    address internal ana = makeAddr("ana");
    address internal bob = makeAddr("bob");
    uint256 internal seed;

    function setUp() public virtual {
        vm.warp(1_800_000_000); // a real moment: what never happened, happened long ago
        vm.etch(UniV3.AT, UniV3.CODE);
        vm.store(UniV3.AT, bytes32(uint256(3)), bytes32(uint256(uint160(address(0xBEEF)))));
        vm.store(UniV3.AT, keccak256(abi.encode(uint256(10000), uint256(4))), bytes32(uint256(200)));
        weth = Weth9(payable(address(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73)));
        vm.etch(address(weth), address(new Weth9()).code);
        lock = new FortLock();
        l = new FortLaunch(till, UniV3.AT, address(weth), address(lock), 7000);
        t = new Trader(weth);
        vm.deal(address(t), 10_000 ether);
        vm.deal(ana, 100 ether);
        vm.deal(bob, 100 ether);
    }

    /// what the page does on the device of the creator: tries numbers until the address begins with F027
    function find(address who, string memory n, string memory s, string memory uri) internal returns (bytes32 salt, address spot) {
        bytes32 code = keccak256(abi.encodePacked(type(FortToken).creationCode, abi.encode(n, s, uri)));
        address from = address(l);
        uint256 i = uint96(uint256(keccak256(abi.encode(who, n, s, uri, seed++)))) | (uint256(uint160(who)) << 96);
        // written by hand: tens of thousands of tries, without filling the memory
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

    function make(address who, string memory n, string memory s, uint256 value, uint64 until) internal returns (address token, uint256 bought) {
        (bytes32 salt, address spot) = find(who, n, s, "u");
        vm.prank(who);
        (token, bought) = l.launch{value: value + 0.0026 ether}(asked(n, s, "u", salt, until), 0.0026 ether, shop);
        assertEq(token, spot, "the address that the page found");
    }

    function poolOf(address token) internal view returns (address pool) {
        (, pool,,,,,) = l.places(token);
    }

    function mine(address pool) internal view returns (uint128 liq) {
        (liq,,,,) = IPoolView(pool).positions(keccak256(abi.encodePacked(address(l), int24(-887200), int24(196200))));
    }

    function one(address a) internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = a;
    }
}

contract LaunchTest is LaunchBase {
    function test_LaunchedInOneTransaction() public {
        (address token, uint256 bought) = make(ana, "Moon Cat", "MOON", 0, 0);
        address pool = poolOf(token);
        FortToken k = FortToken(token);
        assertEq(uint160(token) >> 144, 0xF027);
        assertEq(k.name(), "Moon Cat");
        assertEq(k.symbol(), "MOON");
        assertEq(k.contractURI(), "u");
        assertEq(bought, 0);
        assertEq(k.balanceOf(pool), k.totalSupply(), "every token is in the pool");
        assertLt(1e27 - k.totalSupply(), 1e6, "less than a billionth of a token was lost in the rounding, and destroyed");
        assertEq(k.balanceOf(address(l)), 0);
        assertEq(IPoolView(pool).token0(), address(weth));
        assertEq(IPoolView(pool).token1(), token);
        assertEq(IPoolView(pool).fee(), 10000);
        (uint160 first, int24 tick,,,,,) = IPoolView(pool).slot0();
        assertEq(first, 1442432316961625490732652291379981, "the first price, to the last unit");
        assertEq(tick, 196200, "the constant of the first price is the one of Uniswap");
        assertEq(IFactoryView(UniV3.AT).getPool(address(weth), token, 10000), pool);
        assertEq(shop.balance, 0.0026 ether, "the price is paid at once");
        assertEq(l.count(), 1);
        assertEq(l.tokenAt(0), token);
        assertEq(address(l).balance, 0);
        (address creator,,,,,,) = l.places(token);
        assertEq(creator, ana);
    }

    function test_TheFirstPrice() public {
        (address token,) = make(ana, "A", "A", 0, 0);
        // a millionth of a coin buys what it must at the first price: all of them together are worth about 3.017 coins
        uint256 got = t.buy(poolOf(token), 1e12);
        assertApproxEqRel(uint256(1e27) * 0.99e12 / got, 3.017 ether, 0.001e18);
    }

    function test_FirstPurchaseOfTheCreator() public {
        vm.expectEmit(false, true, false, false);
        emit FortLaunch.Launched(address(0), ana, address(0), "", "", "", 0, 0, 0);
        (address token, uint256 bought) = make(ana, "Moon Cat", "MOON", 0.1 ether, 0);
        assertEq(FortToken(token).balanceOf(ana), bought);
        assertApproxEqRel(bought, 3.177e25, 0.002e18);
        assertEq(lock.count(), 0);
        assertEq(weth.balanceOf(address(l)), 0);
        assertEq(address(l).balance, 0);
    }

    function test_FirstPurchaseIsATenthAtMost() public {
        (bytes32 salt,) = find(ana, "A", "A", "u");
        vm.prank(ana);
        vm.expectRevert(FortLaunch.TooMuch.selector);
        l.launch{value: 0.35 ether}(asked("A", "A", "u", salt, 0), 0, address(0));
        (, uint256 bought) = make(ana, "A", "A", 0.33 ether, 0);
        assertLe(bought, 1e26);
        assertGt(bought, 9.6e25);
    }

    function test_FirstPurchaseLockedUntilADate() public {
        uint64 day = uint64(block.timestamp + 90 days);
        (address token, uint256 bought) = make(ana, "A", "A", 0.2 ether, day);
        FortToken k = FortToken(token);
        assertEq(k.balanceOf(ana), 0);
        assertEq(k.balanceOf(address(l)), 0);
        assertEq(k.balanceOf(address(lock)), bought);
        assertEq(k.allowance(address(l), address(lock)), 0);
        FortLock.Lock memory x = lock.get(0);
        assertEq(x.to, ana);
        assertEq(x.token, token);
        assertEq(x.by, address(l));
        assertEq(x.amount, bought);
        assertEq(x.until, day);
        assertEq(x.from, day);
        vm.warp(day - 1);
        vm.expectRevert(FortLock.NothingYet.selector);
        lock.claim(0, type(uint256).max);
        vm.warp(day);
        vm.prank(bob);
        lock.claim(0, type(uint256).max);
        assertEq(k.balanceOf(ana), bought, "to the creator, whoever asks");
    }

    function test_DatesThatMakeNoSense() public {
        (bytes32 salt,) = find(ana, "A", "A", "u");
        uint64[3] memory bad = [uint64(block.timestamp), uint64(1), uint64((block.timestamp + 90 days) * 1000)];
        for (uint256 i; i < 3; i++) {
            vm.prank(ana);
            vm.expectRevert(FortLock.BadDate.selector);
            l.launch{value: 0.1 ether}(asked("A", "A", "u", salt, bad[i]), 0, address(0));
        }
        vm.prank(ana);
        vm.expectRevert(FortLaunch.BadDate.selector); // nothing to lock
        l.launch(asked("A", "A", "u", salt, uint64(block.timestamp + 9 days)), 0, address(0));
    }

    function test_ThePrice() public {
        (bytes32 salt, address token) = find(ana, "A", "A", "u");
        FortLaunch.Want memory w = asked("A", "A", "u", salt, 0);
        vm.startPrank(ana);
        vm.expectRevert(FortLaunch.NotPaid.selector);
        l.launch{value: 0.0026 ether - 1}(w, 0.0026 ether, shop);
        vm.expectRevert(FortLaunch.NotPaid.selector); // to nobody
        l.launch{value: 0.0026 ether}(w, 0.0026 ether, address(0));
        vm.expectRevert(FortLaunch.Failed.selector); // to a contract that refuses it
        l.launch{value: 0.0026 ether}(w, 0.0026 ether, address(lock));
        vm.expectEmit(address(l)); // the site reads the price in it
        emit FortLaunch.Paid(token, shop, 0.0026 ether);
        l.launch{value: 0.003 ether}(w, 0.0026 ether, shop);
        vm.stopPrank();
        assertEq(shop.balance, 0.0026 ether);
        assertGt(FortToken(l.tokenAt(0)).balanceOf(ana), 0, "the rest buys the first tokens");
    }

    function test_ExchangesPayTheCreatorAndTheTillInCoins_TokensAreDestroyed() public {
        (address token,) = make(ana, "A", "A", 0, 0);
        address pool = poolOf(token);
        FortToken k = FortToken(token);
        uint256 got = t.buy(pool, 2 ether);
        uint256 before = k.totalSupply();
        t.sell(pool, token, got / 2);
        l.collect(token);
        assertApproxEqRel(before - k.totalSupply(), got / 200, 0.0001e18, "1% of what was sold");
        assertApproxEqRel(l.due(ana), 0.02 ether * 70 / 100, 0.0001e18);
        assertApproxEqRel(l.due(till), 0.02 ether * 30 / 100, 0.0001e18);
        assertEq(k.balanceOf(address(l)), 0);
        assertEq(weth.balanceOf(address(l)), 0);
        uint256 had = ana.balance;
        uint256 waits = l.due(ana);
        vm.prank(bob); // anyone may ask, the right person is paid
        assertEq(l.take(ana, one(token)), waits);
        assertEq(ana.balance, had + waits);
        assertEq(l.due(ana), 0);
        l.take(till, new address[](0));
        assertEq(address(l).balance, 0, "nothing stays behind");
        assertEq(l.take(ana, one(token)), 0, "nothing more, and no error");
    }

    function test_UniswapKeepsItsSixth() public {
        (address token,) = make(ana, "A", "A", 0, 0);
        address pool = poolOf(token);
        vm.prank(address(0xBEEF)); // the owner of the factory, as set in setUp
        (bool ok,) = pool.call(abi.encodeWithSignature("setFeeProtocol(uint8,uint8)", 6, 6));
        assertTrue(ok);
        t.buy(pool, 6 ether);
        l.collect(token);
        assertApproxEqRel(l.due(ana) + l.due(till), 0.05 ether, 0.0001e18);
        assertApproxEqRel(l.due(ana), 0.035 ether, 0.0001e18);
    }

    function test_NobodyTakesTheLiquidityOut() public {
        (address token,) = make(ana, "A", "A", 0, 0);
        address pool = poolOf(token);
        uint128 was = mine(pool);
        assertApproxEqRel(was, 54926779983099980573321, 1e12);
        address[5] memory who = [ana, till, shop, bob, address(t)];
        for (uint256 i; i < 5; i++) {
            vm.startPrank(who[i]);
            vm.expectRevert();
            IPool(pool).burn(-887200, 196200, 1);
            l.collect(token);
            l.take(who[i], one(token));
            vm.stopPrank();
        }
        t.buy(pool, 50 ether);
        t.sell(pool, token, FortToken(token).balanceOf(address(t)));
        l.collect(token);
        assertEq(mine(pool), was);
        assertEq(IPoolView(pool).liquidity(), was);
    }

    function test_EverybodyCanSellEverythingBack() public {
        (address token,) = make(ana, "A", "A", 0.3 ether, 0);
        address pool = poolOf(token);
        uint256 in_ = 1000 ether;
        uint256 got = t.buy(pool, in_);
        assertGt(got, 8.9e26, "a thousand coins buy almost all of them, never the last one");
        uint256 out = t.sell(pool, token, got);
        assertGt(out, in_ * 979 / 1000, "what was put comes back, minus the two fees");
        uint256 last = FortToken(token).balanceOf(ana);
        vm.prank(ana);
        FortToken(token).transfer(address(t), last);
        assertGt(t.sell(pool, token, last), 0.29 ether, "the last one too");
    }

    function test_TheAddressBelongsToWhoFoundIt() public {
        (bytes32 salt,) = find(ana, "A", "A", "u");
        vm.prank(bob);
        vm.expectRevert(FortLaunch.BadAddress.selector); // another person
        l.launch(asked("A", "A", "u", salt, 0), 0, address(0));
        bytes32 his = bytes32(bytes20(bob)) | (salt & bytes32(uint256(type(uint96).max)));
        vm.prank(bob);
        vm.expectRevert(FortLaunch.BadAddress.selector); // the same number in his name: another address
        l.launch(asked("A", "A", "u", his, 0), 0, address(0));
        vm.prank(ana);
        vm.expectRevert(FortLaunch.BadAddress.selector); // another name, another address
        l.launch(asked("B", "A", "u", salt, 0), 0, address(0));
        vm.startPrank(ana);
        l.launch(asked("A", "A", "u", salt, 0), 0, address(0));
        vm.expectRevert(); // the same one twice
        l.launch(asked("A", "A", "u", salt, 0), 0, address(0));
        vm.stopPrank();
    }

    function test_APoolMadeBeforeByATroublemaker() public {
        (bytes32 salt, address spot) = find(ana, "A", "A", "u");
        address pool = IFactoryView(UniV3.AT).createPool(address(weth), spot, 10000);
        IPool(pool).initialize(1 << 96);
        vm.prank(ana);
        vm.expectRevert();
        l.launch{value: 1 ether}(asked("A", "A", "u", salt, 0), 0, address(0));
        make(ana, "A", "A", 0, 0); // another number is enough
    }

    function uniswapV3SwapCallback(int256 a, int256 b, bytes calldata) external pure {
        assertEq(a, 0);
        assertEq(b, 0);
    }

    /// somebody can push the price of an empty pool anywhere, for nothing: the next purchase still pays the right price
    function test_ThePriceOfAnEmptyPool() public {
        (address token,) = make(ana, "A", "A", 0, 0);
        address pool = poolOf(token);
        IPool(pool).swap(address(this), false, 1, 1461446703485210103287273052203988822378723970341, "");
        (, int24 tick,,,,,) = IPoolView(pool).slot0();
        assertGt(tick, 800000);
        uint256 got = t.buy(pool, 0.1 ether);
        assertApproxEqRel(got, 3.177e25, 0.002e18);
        (, tick,,,,,) = IPoolView(pool).slot0();
        assertLt(tick, 196200);
    }

    function test_Words() public {
        string[5] memory names = ["", "12345678901234567890123456789012345678901", "ok", "ok", "ok"];
        string[5] memory symbols = ["ok", "ok", "1234567890123", "", "ok"];
        for (uint256 i; i < 5; i++) {
            string memory uri = i == 4 ? string(new bytes(201)) : "";
            vm.prank(ana);
            vm.expectRevert(FortLaunch.BadWords.selector);
            l.launch{value: 1 ether}(asked(names[i], symbols[i], uri, bytes32(0), 0), 0, address(0));
        }
        string memory whole = string(new bytes(200));
        (bytes32 salt,) = find(ana, "1234567890123456789012345678901234567890", "123456789012", whole);
        vm.prank(ana);
        l.launch(asked("1234567890123456789012345678901234567890", "123456789012", whole, salt, 0), 0, address(0));
        (salt,) = find(ana, "a", "b", "");
        vm.prank(ana);
        l.launch(asked("a", "b", "", salt, 0), 0, address(0));
    }

    function test_StrangersCannotPlayThePool() public {
        (address token,) = make(ana, "A", "A", 0.1 ether, 0);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.uniswapV3MintCallback(0, 1, abi.encode(token));
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.uniswapV3SwapCallback(1, 0, "");
        vm.startPrank(poolOf(token)); // not even the pool, once the launch is over
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.uniswapV3MintCallback(0, 1, abi.encode(token));
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.uniswapV3SwapCallback(1, 0, "");
        vm.stopPrank();
        vm.prank(address(0)); // the pool that nobody waits for has the address zero
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.uniswapV3SwapCallback(0, 1, "");
        (bool sent,) = address(l).call{value: 1}("");
        assertFalse(sent, "no coins by mistake");
        vm.expectRevert(FortLaunch.Unknown.selector);
        l.collect(address(weth));
        vm.expectRevert(FortLaunch.Unknown.selector);
        l.collect(address(0));
        vm.expectRevert(FortLaunch.Unknown.selector);
        l.take(till, one(address(0)));
    }

    function test_ACreatorThatCallsBack() public {
        Greedy g = new Greedy(l);
        (bytes32 salt,) = find(address(g), "A", "A", "u");
        vm.prank(ana);
        address token = g.go(asked("A", "A", "u", salt, 0));
        t.buy(poolOf(token), 1 ether);
        uint256 v = g.take();
        assertApproxEqRel(v, 0.007 ether, 0.0001e18);
        assertEq(g.tries(), 1);
        assertEq(address(g).balance, v);
        t.buy(poolOf(token), 1 ether);
        g.set(true);
        vm.expectRevert(FortLaunch.Failed.selector);
        g.take();
        uint256 was = l.due(till);
        l.collect(token);
        assertGt(l.due(till), was, "who refuses coins stops nobody else");
        l.take(till, one(token));
        assertGt(till.balance, 0);
    }

    function test_ThePersonWhoIsPaidThePriceCannotComeBackIn() public {
        Eager e = new Eager(l);
        (bytes32 salt,) = find(ana, "A", "A", "u");
        vm.prank(ana);
        l.launch{value: 1}(asked("A", "A", "u", salt, 0), 1, address(e));
        assertEq(address(e).balance, 1);
        assertEq(l.count(), 1);
    }

    function test_GivingOnesPlace() public {
        (address token, uint256 bought) = make(ana, "A", "A", 0.1 ether, uint64(block.timestamp + 5 days));
        vm.prank(bob);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(token, 0, bob);
        vm.prank(ana);
        l.offer(token, 0, bob);
        assertEq(l.offered(token, 0), bob);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.accept(token, 0);
        vm.prank(ana);
        l.offer(token, 0, address(0)); // changed her mind
        vm.prank(bob);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.accept(token, 0);
        vm.prank(ana);
        l.offer(token, 0, bob);
        vm.prank(bob);
        l.accept(token, 0);
        address pool = poolOf(token);
        address now_ = l.sharesOf(token)[0].to;
        assertEq(now_, bob);
        assertEq(l.offered(token, 0), address(0));
        assertApproxEqRel(l.due(ana), 0.0007 ether, 0.0001e18, "what came before is for the first one");
        vm.prank(ana);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(token, 0, ana);
        t.buy(pool, 1 ether);
        l.collect(token);
        assertApproxEqRel(l.due(ana), 0.0007 ether, 0.0001e18);
        assertApproxEqRel(l.due(bob), 0.007 ether, 0.0001e18);
        vm.warp(block.timestamp + 5 days);
        lock.claim(0, type(uint256).max);
        assertEq(FortToken(token).balanceOf(ana), bought, "her locked tokens stay hers");
        vm.prank(ana);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        l.offer(address(0), 0, ana);
    }

    function test_TheShareOfFortWalletChangesHandsTheSameWay() public {
        (address token,) = make(ana, "A", "A", 0.1 ether, 0);
        l.collect(token);
        uint256 old = l.due(till);
        assertGt(old, 0);
        vm.prank(till);
        l.offer(address(0), 0, bob);
        vm.prank(bob);
        l.accept(address(0), 0);
        t.buy(poolOf(token), 1 ether);
        l.collect(token);
        assertEq(l.due(till), old);
        assertApproxEqRel(l.due(bob), 0.003 ether, 0.0001e18);
        (address creator,,,,,,) = l.places(token);
        assertEq(creator, ana);
    }

    function test_BadSettingsAtTheBirth() public {
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        new FortLaunch(address(0), UniV3.AT, address(weth), address(lock), 7000);
        vm.expectRevert(FortLaunch.NotAllowed.selector);
        new FortLaunch(till, UniV3.AT, address(weth), address(lock), 10001);
        vm.expectRevert(FortLaunch.BadAddress.selector);
        new FortLaunch(till, UniV3.AT, address(uint160(0xF027) << 144), address(lock), 7000);
        vm.expectRevert(FortLaunch.BadAddress.selector);
        new FortLaunch(till, UniV3.AT, address(weth), address(0x1234), 7000);
        new FortLaunch(till, UniV3.AT, address(uint160(0xF026) << 144), address(lock), 10000);
    }

    function test_TheTokenItself() public {
        (address token, uint256 b) = make(ana, "A", "A", 0.1 ether, 0);
        FortToken k = FortToken(token);
        vm.startPrank(ana);
        k.transfer(bob, 100);
        k.approve(bob, 50);
        vm.expectRevert(FortToken.NoAddress.selector);
        k.transfer(address(0), 1);
        vm.expectRevert(FortToken.NoAddress.selector);
        k.transfer(token, 1);
        vm.expectRevert(FortToken.TooMuch.selector);
        k.transfer(bob, b - 99);
        uint256 sum = k.totalSupply();
        k.burn(7);
        assertEq(k.totalSupply(), sum - 7);
        vm.stopPrank();
        vm.startPrank(bob);
        k.transferFrom(ana, bob, 50);
        assertEq(k.allowance(ana, bob), 0);
        vm.expectRevert(FortToken.TooMuch.selector);
        k.transferFrom(ana, bob, 1);
        vm.expectRevert(FortToken.TooMuch.selector);
        k.burn(151);
        vm.stopPrank();
        assertEq(k.balanceOf(bob), 150);
        assertEq(k.balanceOf(ana), b - 157);
        vm.prank(ana);
        k.approve(bob, type(uint256).max);
        vm.prank(bob);
        k.transferFrom(ana, bob, 1);
        assertEq(k.allowance(ana, bob), type(uint256).max);
        k.transfer(address(this), 0);
        vm.prank(ana);
        k.transfer(ana, 5);
        assertEq(k.balanceOf(ana), b - 158, "to oneself: nothing is made");
        vm.prank(ana);
        k.transfer(bob, b - 158);
        assertEq(k.balanceOf(ana), 0, "all of it can leave");
    }

    function testFuzz_SharesAddUp(uint96 a, uint96 s, uint16 share) public {
        share = uint16(bound(share, 0, 10_000));
        l = new FortLaunch(till, UniV3.AT, address(weth), address(lock), share);
        (address token,) = make(ana, "A", "A", 0, 0);
        address pool = poolOf(token);
        uint256 got = t.buy(pool, bound(a, 1e9, 5000 ether));
        if (got > 1e6) t.sell(pool, token, bound(s, 1e6, got));
        uint256 supply = FortToken(token).totalSupply();
        l.collect(token);
        uint256 both = l.due(ana) + l.due(till);
        assertEq(address(l).balance, both);
        assertEq(l.due(ana), both * share / 10_000);
        assertLe(FortToken(token).totalSupply(), supply);
        l.collect(token);
        assertEq(l.due(ana) + l.due(till), both, "nothing twice");
    }

    function testFuzz_FirstPurchase(uint96 v, bool keep) public {
        uint256 value = bound(v, 0, 0.33 ether);
        uint64 until = keep && value > 1e9 ? uint64(block.timestamp + 30 days) : 0;
        if (value <= 1e9) value = 0;
        (address token, uint256 bought) = make(ana, "A", "A", value, until);
        FortToken k = FortToken(token);
        assertEq(k.balanceOf(until == 0 ? ana : address(lock)), bought);
        assertEq(k.balanceOf(poolOf(token)) + bought, k.totalSupply());
        assertLe(bought, 1e26);
        assertEq(address(l).balance, 0);
        assertEq(weth.balanceOf(address(l)), 0);
    }
}

/// anything, in any order: the liquidity never moves, nobody takes more than what is theirs, and the contract can always pay what it owes
contract Play is Test {
    FortLaunch internal l;
    Trader internal t;
    address[] internal tokens;
    address[] internal people;
    uint256 public paid;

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
        t.buy(_pool(tokens[i % tokens.length]), bound(v, 1e10, 20 ether));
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

    function give(uint256 i, uint256 to, uint32 wait) external {
        vm.warp(block.timestamp + bound(wait, 0, 10 days));
        address k = tokens[i % tokens.length];
        address p = people[to % people.length];
        address from = l.sharesOf(k)[0].to;
        vm.prank(from);
        l.offer(k, 0, p);
        vm.prank(p);
        l.accept(k, 0);
    }

    function burn(uint256 i, uint96 v) external {
        address k = tokens[i % tokens.length];
        uint256 has = FortToken(k).balanceOf(address(t));
        vm.prank(address(t));
        FortToken(k).burn(bound(v, 0, has));
    }
}

contract LaunchInvariants is LaunchBase {
    address[] internal tokens;
    address[] internal people;
    uint128[] internal first;

    function setUp() public override {
        super.setUp();
        (address a,) = make(ana, "A", "A", 0.1 ether, 0);
        (address b,) = make(bob, "B", "B", 0.2 ether, uint64(block.timestamp + 20 days));
        (address c,) = make(ana, "C", "C", 0, 0);
        tokens = [a, b, c];
        people = [ana, bob, till];
        for (uint256 i; i < 3; i++) first.push(mine(poolOf(tokens[i])));
        Play p = new Play(l, t, tokens, people);
        targetContract(address(p));
    }

    function invariant_LiquidityNeverMoves() public view {
        for (uint256 i; i < tokens.length; i++) assertEq(mine(poolOf(tokens[i])), first[i]);
    }

    function invariant_CanAlwaysPay() public view {
        assertEq(address(l).balance, l.due(ana) + l.due(bob) + l.due(till));
    }

    function invariant_TokensAddUp() public view {
        for (uint256 i; i < tokens.length; i++) {
            FortToken k = FortToken(tokens[i]);
            address pool = poolOf(tokens[i]);
            assertEq(k.balanceOf(address(l)), 0, "no token stays here");
            assertEq(k.balanceOf(pool) + k.balanceOf(address(lock)) + k.balanceOf(address(t)) + k.balanceOf(ana) + k.balanceOf(bob), k.totalSupply());
        }
    }
}
