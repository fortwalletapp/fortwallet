// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test, Vm, stdError} from "forge-std/Test.sol";
import {FortTrader, FortTraders, IPoolManager} from "../src/FortTrader.sol";

// TESTS ONLY. Small exchanges that do what the real ones do for a trade: the real ones are tried on copies of the real networks (web/tools/try-traders.js).

contract Coin9 {
    mapping(address => uint256) public balanceOf;
    bool public broken;

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 v) external {
        balanceOf[msg.sender] -= v;
        (bool ok,) = msg.sender.call{value: v}("");
        require(ok);
    }

    function transfer(address to, uint256 v) external returns (bool) {
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }
}

contract Cat {
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    uint256 public tax; // in hundredths
    bool public shut; // nobody can send it any more
    address public caller; // who is called when it moves
    bytes public call_;
    bool public tried;
    bool public passed;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function set(uint256 tax_, bool shut_) external {
        (tax, shut) = (tax_, shut_);
    }

    address internal held;

    function jail(address who) external {
        held = who;
    }

    function onMove(address who, bytes calldata data) external {
        (caller, call_) = (who, data);
    }

    function transfer(address to, uint256 v) external virtual returns (bool) {
        require(!shut, "shut");
        if (msg.sender == held) return false;
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v - (v * tax) / 100;
        if (caller != address(0)) {
            tried = true;
            (passed,) = caller.call(call_);
        }
        return true;
    }
}

/// it burns all the gas that it gets, when somebody asks or when it moves
contract Sand {
    uint256 public how;

    function set(uint256 h) external {
        how = h;
    }

    function balanceOf(address) external view returns (uint256) {
        if (how == 1) revert("no");
        if (how == 2) while (true) {}
        if (how == 3) {
            assembly {
                return(0, 1000000)
            }
        }
        return 7;
    }

    function transfer(address, uint256) external view returns (bool) {
        if (how == 4) while (true) {}
        if (how == 5) {
            assembly {
                mstore(0, 1)
                return(0, 300000)
            }
        }
        if (how == 6) {
            assembly {
                mstore(0, 1)
                return(0, 31)
            }
        }
        if (how == 7) {
            assembly {
                mstore(0, 2)
                return(0, 32)
            }
        }
        if (how == 8) {
            assembly {
                return(0, 0)
            }
        }
        return how == 9 ? false : true;
    }
}

interface IT {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// x * y = k, as Uniswap v2. own: it says itself what it gives, as Aerodrome
contract Pair {
    address public token0;
    address public token1;
    uint256 internal r0;
    uint256 internal r1;
    uint256 public fee = 3000;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function sync() public {
        (r0, r1) = (IT(token0).balanceOf(address(this)), IT(token1).balanceOf(address(this)));
    }

    function getReserves() external view returns (uint256, uint256, uint256) {
        return (r0, r1, block.timestamp);
    }

    function getAmountOut(uint256 a, address t) external view returns (uint256) {
        (uint256 i, uint256 o) = t == token0 ? (r0, r1) : (r1, r0);
        uint256 x = (a * (1e6 - fee)) / 1e6;
        return (x * o) / (i + x);
    }

    function swap(uint256 a, uint256 b, address to, bytes calldata) external {
        uint256 k = r0 * r1;
        if (a != 0) IT(token0).transfer(to, a);
        if (b != 0) IT(token1).transfer(to, b);
        (uint256 n0, uint256 n1) = (IT(token0).balanceOf(address(this)), IT(token1).balanceOf(address(this)));
        uint256 i0 = n0 + a > r0 ? n0 + a - r0 : 0;
        uint256 i1 = n1 + b > r1 ? n1 + b - r1 : 0;
        require((n0 * 1e6 - i0 * fee) * (n1 * 1e6 - i1 * fee) >= k * 1e12, "K");
        (r0, r1) = (n0, n1);
    }
}

interface IBack {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
    function pancakeV3SwapCallback(int256, int256, bytes calldata) external;
    function algebraSwapCallback(int256, int256, bytes calldata) external;
}

/// gives first and asks for its money in the middle, as Uniswap v3. One fixed price. mood: what it tries besides
contract Range {
    address public token0;
    address public token1;
    uint256 public price; // token1 for one token0, 1e18
    uint256 public room = type(uint256).max; // the most that it takes
    uint256 public mood;
    bool public second;

    constructor(address a, address b, uint256 p) {
        (token0, token1, price) = a < b ? (a, b, p) : (b, a, 1e36 / p);
    }

    function set(uint256 mood_, uint256 room_) external {
        (mood, room) = (mood_, room_);
    }

    function swap(address to, bool zero, int256 amount, uint160, bytes calldata data) external returns (int256, int256) {
        uint256 x = uint256(amount) > room ? room : uint256(amount);
        uint256 y = zero ? (x * price) / 1e18 : (x * 1e18) / price;
        y -= y / 100;
        IT(zero ? token1 : token0).transfer(to, y);
        if (mood == 1) x = uint256(amount) + 1; // it asks for more
        (int256 a, int256 b) = zero ? (int256(x), -int256(y)) : (-int256(y), int256(x));
        if (mood == 2) IBack(msg.sender).pancakeV3SwapCallback(a, b, data);
        else if (mood == 4) IBack(msg.sender).algebraSwapCallback(a, b, data);
        else IBack(msg.sender).uniswapV3SwapCallback(a, b, data);
        if (mood == 3) {
            second = true;
            IBack(msg.sender).uniswapV3SwapCallback(a, b, data); // it asks twice
        }
        return (a, b);
    }
}

interface IUn {
    function unlockCallback(bytes calldata) external returns (bytes memory);
}

/// one place for all the pools, as Uniswap v4: what is owed is counted, and must be nothing at the end
contract Manager {
    mapping(address => int256) public owes; // money -> what the caller owes (positive: to us)
    address internal synced;
    uint256 internal had;
    uint256 public price = 1000e18; // currency1 for one currency0
    uint256 public room = type(uint256).max;
    IPoolManager.Key public last;
    bool internal open;
    uint256 public mood; // 1: it says that it owes what it was given. 2: it asks for what it should give

    receive() external payable {}

    function set(uint256 price_, uint256 room_) external {
        (price, room) = (price_, room_);
    }

    function lie(uint256 mood_) external {
        mood = mood_;
    }

    function unlock(bytes calldata data) external returns (bytes memory r) {
        open = true;
        r = IUn(msg.sender).unlockCallback(data);
        open = false;
        require(owes[last.currency0] == 0 && owes[last.currency1] == 0, "CurrencyNotSettled");
    }

    function sync(address t) external {
        (synced, had) = (t, IT(t).balanceOf(address(this)));
    }

    function settle() external payable returns (uint256 v) {
        if (msg.value != 0) {
            v = msg.value;
            owes[address(0)] -= int256(v);
        } else {
            v = IT(synced).balanceOf(address(this)) - had;
            owes[synced] -= int256(v);
        }
    }

    function take(address t, address to, uint256 v) external {
        owes[t] += int256(v);
        if (t == address(0)) {
            (bool ok,) = to.call{value: v}("");
            require(ok);
        } else {
            IT(t).transfer(to, v);
        }
    }

    function swap(IPoolManager.Key calldata k, IPoolManager.Swap calldata s, bytes calldata) external returns (int256) {
        require(open && k.currency0 < k.currency1 && s.amountSpecified < 0, "bad");
        last = k;
        uint256 x = uint256(-s.amountSpecified);
        if (x > room) x = room;
        uint256 y = s.zeroForOne ? (x * price) / 1e18 : (x * 1e18) / price;
        y -= (y * k.fee) / 1e6;
        (address i, address o) = s.zeroForOne ? (k.currency0, k.currency1) : (k.currency1, k.currency0);
        owes[i] += int256(x);
        owes[o] -= int256(y);
        (int128 given, int128 out) = (mood == 1 ? int128(int256(x)) : -int128(int256(x)), mood == 2 ? -int128(int256(y)) : int128(int256(y)));
        (int128 a, int128 b) = s.zeroForOne ? (given, out) : (out, given);
        return int256((uint256(uint128(a)) << 128) | uint256(uint128(b)));
    }
}

/// a pool that gives some money, or none, and does not ask for its price: it tries to take it later
contract Late {
    address internal money;
    uint256 internal gift;
    address internal who;
    uint256 internal sum;
    bool public paid;

    constructor(address m, uint256 v) {
        (money, gift) = (m, v);
    }

    function swap(address to, bool, int256 amount, uint160, bytes calldata) external returns (int256, int256) {
        (who, sum) = (msg.sender, uint256(amount));
        if (gift != 0) IT(money).transfer(to, gift);
        return (0, 0);
    }

    function ask() external {
        try IBack(who).uniswapV3SwapCallback(int256(sum), int256(sum), "") {
            paid = true;
        } catch {}
    }
}

/// its friend, that looks like a pair, and tells it when to ask
contract Friend {
    Late internal late;
    address internal money;

    constructor(Late l, address m) {
        (late, money) = (l, m);
    }

    function getReserves() external pure returns (uint256, uint256, uint256) {
        return (1 ether, 1 ether, 0);
    }

    function swap(uint256, uint256, address to, bytes calldata) external {
        late.ask();
        IT(money).transfer(to, 1 ether);
    }
}

/// a wallet that refuses coin, or calls back when it receives some
contract Odd {
    address public who;
    bytes public data;
    bool public passed;
    bool public tried;

    function set(address w, bytes calldata d) external {
        (who, data) = (w, d);
    }

    receive() external payable {
        require(who != address(0), "no");
        tried = true;
        (passed,) = who.call(data);
    }

    function open(FortTraders shop, FortTrader.Rules calldata r) external payable returns (address) {
        return shop.open{value: msg.value}(1, r, 0);
    }

    function run(address at, bytes calldata d) external returns (bool ok) {
        (ok,) = at.call(d);
    }
}

abstract contract TraderBase is Test {
    FortTraders internal shop;
    FortTrader internal p;
    Coin9 internal weth;
    Cat internal cat;
    Cat internal usd;
    Pair internal pool; // coin and cat
    Pair internal dollars; // coin and usd
    Pair internal far; // usd and cat
    Range internal wide;
    Manager internal manager;
    address internal owner = makeAddr("owner");
    address internal bob = makeAddr("bob");
    address internal till = makeAddr("till");
    address internal bot = makeAddr("bot");
    uint256 internal number;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        weth = new Coin9();
        cat = new Cat();
        usd = new Cat();
        manager = new Manager();
        shop = new FortTraders(address(weth), address(manager), till);
        pool = pair(address(weth), address(cat), 100 ether, 1_000_000 ether);
        dollars = pair(address(weth), address(usd), 100 ether, 300_000 ether);
        far = pair(address(usd), address(cat), 300_000 ether, 1_000_000 ether);
        wide = new Range(address(weth), address(cat), 10_000e18);
        cat.mint(address(wide), 1_000_000 ether);
        give(address(wide), 50 ether);
        cat.mint(address(manager), 1_000_000 ether);
        vm.deal(address(manager), 50 ether);
        give(address(manager), 50 ether);
        vm.deal(owner, 1000 ether);
        p = open(rules(0.1 ether, 0.5 ether, 0.001 ether), 2 ether);
    }

    function give(address to, uint256 v) internal {
        vm.deal(address(this), v);
        weth.deposit{value: v}();
        weth.transfer(to, v);
    }

    function pair(address a, address b, uint256 x, uint256 y) internal returns (Pair q) {
        q = new Pair(a, b);
        if (a == address(weth)) give(address(q), x);
        else Cat(a).mint(address(q), x);
        Cat(b).mint(address(q), y);
        q.sync();
    }

    function rules(uint128 each, uint128 day, uint128 fee) internal view returns (FortTrader.Rules memory) {
        return FortTrader.Rules(bot, 0, each, day, fee);
    }

    function open(FortTrader.Rules memory r, uint256 coin) internal returns (FortTrader) {
        vm.prank(owner);
        return FortTrader(payable(shop.open{value: coin}(++number, r, 0)));
    }

    function step(uint8 kind, address at, address out, uint24 fee) internal pure returns (FortTrader.Step memory) {
        return FortTrader.Step(kind, at, out, fee, 60);
    }

    function one(FortTrader.Step memory s) internal pure returns (FortTrader.Step[] memory w) {
        w = new FortTrader.Step[](1);
        w[0] = s;
    }

    function two(FortTrader.Step memory s, FortTrader.Step memory t) internal pure returns (FortTrader.Step[] memory w) {
        w = new FortTrader.Step[](2);
        (w[0], w[1]) = (s, t);
    }

    function wayIn() internal view returns (FortTrader.Step[] memory) {
        return one(step(2, address(pool), address(cat), 3000));
    }

    function wayOut() internal view returns (FortTrader.Step[] memory) {
        return one(step(2, address(pool), address(weth), 3000));
    }

    function end() internal view returns (uint256) {
        return vm.getBlockTimestamp() + 60;
    }

    function buy(FortTrader.Step[] memory w, uint256 amount, uint256 least, uint256 fee) internal returns (uint256) {
        vm.prank(bot);
        return p.buy(w, amount, least, fee, end());
    }

    function sell(FortTrader.Step[] memory w, uint256 amount, uint256 least, uint256 fee) internal returns (uint256) {
        vm.prank(bot);
        return p.sell(w, address(cat), amount, least, fee, end());
    }

    function buyFails(FortTrader.Step[] memory w, uint256 amount, uint256 least, uint256 fee, bytes4 why) internal {
        vm.prank(bot);
        vm.expectRevert(why);
        p.buy(w, amount, least, fee, end());
    }

    function sellFails(FortTrader.Step[] memory w, uint256 amount, uint256 least, uint256 fee, bytes4 why) internal {
        vm.prank(bot);
        vm.expectRevert(why);
        p.sell(w, address(cat), amount, least, fee, end());
    }

    function gives(uint256 a, uint256 x, uint256 y) internal pure returns (uint256) {
        uint256 b = a * 997_000;
        return (b * y) / (x * 1e6 + b);
    }
}

contract TraderTest is TraderBase {
    uint256 internal constant ALL = type(uint256).max;

    // ---------------------------------------------------------------- the pocket is made

    function test_EachBotHasItsOwnContract_AtAnAddressKnownBefore() public {
        address there = shop.addressOf(owner, 77);
        vm.prank(owner);
        FortTrader q = FortTrader(payable(shop.open{value: 1.01 ether}(77, rules(1 ether, 2 ether, 3), 0.01 ether)));
        assertEq(bot.balance, 0.01 ether); // its first network fees
        assertEq(address(q), there);
        assertEq(there.code.length, 45);
        assertTrue(shop.made(there));
        assertEq(weth.balanceOf(there), 1 ether);
        address[] memory l = new address[](1);
        l[0] = address(cat);
        (address o, address b, uint40 u, bool s, uint256[3] memory m, uint256 spent, uint256 coin, uint256[] memory h) = q.look(l);
        assertEq(o, owner);
        assertEq(b, bot);
        assertEq(u, 0);
        assertFalse(s);
        assertEq(m[0], 1 ether);
        assertEq(m[1], 2 ether);
        assertEq(m[2], 3);
        assertEq(spent, 0);
        assertEq(coin, 1 ether);
        assertEq(h[0], 0);
        vm.prank(owner);
        vm.expectRevert(FortTraders.NotMade.selector); // one number, one pocket
        shop.open(77, rules(1, 2, 3), 0);
        vm.prank(bob);
        assertTrue(shop.open(77, rules(1, 2, 3), 0) != there);
    }

    function test_TheFirstNetworkFees() public {
        vm.startPrank(owner);
        FortTrader.Rules memory r = rules(1, 2, 3);
        vm.expectRevert(); // more than what was sent
        shop.open{value: 1}(5, r, 2);
        r.bot = address(0);
        vm.expectRevert(FortTraders.BadFuel.selector); // to nobody
        shop.open{value: 2}(5, r, 1);
        r.bot = address(pool);
        vm.expectRevert(FortTraders.BadFuel.selector); // it refuses them
        shop.open{value: 2}(5, r, 1);
        r.bot = bot;
        address q = shop.open{value: 2}(5, r, 2);
        assertEq(bot.balance, 2);
        assertEq(weth.balanceOf(q), 0);
        vm.stopPrank();
    }

    function test_NobodyBeginsItAgain() public {
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.begin(bob, rules(1, 2, 3));
        FortTrader model = FortTrader(payable(shop.model()));
        vm.expectRevert(FortTrader.NotAllowed.selector);
        model.begin(bob, rules(1, 2, 3));
        bytes memory code = abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", address(model), hex"5af43d82803e903d91602b57fd5bf3");
        address q;
        assembly {
            q := create(0, add(code, 32), mload(code))
        }
        vm.expectRevert(FortTrader.NotAllowed.selector);
        FortTrader(payable(q)).begin(address(0), rules(1, 2, 3));
        vm.expectRevert(FortTrader.BadPerson.selector);
        new FortTraders(bob, address(0), till);
        vm.expectRevert(FortTrader.BadPerson.selector);
        new FortTraders(address(weth), address(0), address(0));
    }

    // ---------------------------------------------------------------- the trades

    function test_ItBuys_ThenSells_AndEverybodyHasTheirPart() public {
        uint256 want = gives(0.0995 ether, 100 ether, 1_000_000 ether);
        uint256 got = buy(wayIn(), 0.1 ether, want, 0.0005 ether);
        assertEq(got, want);
        assertEq(cat.balanceOf(address(p)), want);
        assertEq(till.balance, 0.0005 ether); // 0.5 %
        assertEq(bot.balance, 0.0005 ether);
        assertEq(weth.balanceOf(address(p)), 2 ether - 0.1005 ether);
        assertEq(p.spent(), 0.1005 ether);
        uint256 back = gives(want, 1_000_000 ether - want, 100.0995 ether);
        uint256 got2 = sell(wayOut(), ALL, back, 0.0004 ether);
        assertEq(got2, back);
        assertEq(cat.balanceOf(address(p)), 0);
        assertEq(till.balance, 0.0005 ether + back / 200);
        assertEq(bot.balance, 0.0009 ether);
        assertEq(weth.balanceOf(address(p)), 2 ether - 0.1005 ether + back - back / 200 - 0.0004 ether);
        assertEq(p.spent(), 0.1005 ether); // a sale takes nothing from what may be bought
        assertEq(p.home(address(cat)), 0);
    }

    function test_APartOfIt_ThenTheRest() public {
        uint256 got = buy(wayIn(), 0.1 ether, 1, 0);
        sell(wayOut(), got / 2, 1, 0);
        assertEq(cat.balanceOf(address(p)), got - got / 2);
        sell(wayOut(), ALL, 1, 0);
        assertEq(cat.balanceOf(address(p)), 0);
        sellFails(wayOut(), ALL, 1, 0, FortTrader.OtherPool.selector); // nothing was bought any more
        buy(wayIn(), 0.1 ether, 1, 0);
        sellFails(wayOut(), 0, 0, 0, FortTrader.BadAmount.selector);
    }

    function test_ThePoolsThatAskInTheMiddle() public {
        FortTrader.Step[] memory w = one(step(3, address(wide), address(cat), 0));
        uint256 got = buy(w, 0.1 ether, 1, 0);
        assertEq(got, 0.0995 ether * 10_000 - (0.0995 ether * 10_000) / 100);
        assertEq(sell(one(step(3, address(wide), address(weth), 0)), ALL, 1, 0), got / 10_000 - got / 1_000_000);
        wide.set(2, ALL); // the same one, with the word of PancakeSwap, then with the one of Algebra
        assertGt(buy(w, 0.1 ether, 1, 0), 0);
        wide.set(4, ALL);
        assertGt(buy(w, 0.1 ether, 1, 0), 0);
    }

    function test_APoolThatCannotTakeItAll() public {
        wide.set(0, 0.04 ether);
        vm.expectEmit(address(p)); // what it says it paid is what left, our part included
        emit FortTrader.Bought(address(cat), 0.0405 ether, 0.04 ether * 10_000 - (0.04 ether * 10_000) / 100, 0);
        uint256 got = buy(one(step(3, address(wide), address(cat), 0)), 0.1 ether, 1, 0);
        assertEq(got, 0.04 ether * 10_000 - (0.04 ether * 10_000) / 100);
        assertEq(weth.balanceOf(address(p)), 2 ether - 0.0405 ether); // the rest stayed here, and our part was of the whole
        manager.set(1000e18, 0.04 ether);
        FortTrader.Step[] memory w = one(step(6, address(0), address(usd), 3000));
        usd.mint(address(manager), 1e30);
        buy(w, 0.1 ether, 1, 0);
        assertEq(address(p).balance, 0); // the coin that came back is wrapped again
        assertEq(weth.balanceOf(address(p)), 2 ether - 0.081 ether);
    }

    function test_ThePoolsOfV4() public {
        // with the coin of the network, as it is
        FortTrader.Step[] memory w = one(step(6, bob, address(cat), 3000));
        uint256 got = buy(w, 0.1 ether, 1, 0.0001 ether);
        assertEq(got, 99.5 ether - (99.5 ether * 3000) / 1e6);
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = manager.last();
        assertEq(c0, address(0));
        assertEq(c1, address(cat));
        assertEq(fee, 3000);
        assertEq(spacing, 60);
        assertEq(hooks, bob);
        uint256 back = sell(one(step(6, bob, address(weth), 3000)), ALL, 1, 0);
        assertEq(back, got / 1000 - ((got / 1000) * 3000) / 1e6);
        assertEq(address(p).balance, 0);
        // with the wrapped one
        bool first = address(weth) < address(cat);
        manager.set(first ? 1000e18 : 1e15, ALL);
        got = buy(one(step(4, address(0), address(cat), 500)), 0.1 ether, 1, 0);
        assertEq(got, 99.5 ether - (99.5 ether * 500) / 1e6);
        assertGt(sell(one(step(4, address(0), address(weth), 500)), ALL, 1, 0), 0.098 ether);
    }

    function test_ThroughAnotherMoney() public {
        FortTrader.Step[] memory w = two(step(2, address(dollars), address(usd), 3000), step(5, address(far), address(cat), 0));
        uint256 got = buy(w, 0.1 ether, 1, 0);
        uint256 m = gives(0.0995 ether, 100 ether, 300_000 ether);
        uint256 x = (m * 997_000) / 1e6;
        assertEq(got, (x * 1_000_000 ether) / (300_000 ether + x));
        assertEq(usd.balanceOf(address(p)), 0);
        sellFails(wayOut(), ALL, 1, 0, FortTrader.OtherPool.selector); // it goes back by the way it came
        sellFails(two(step(2, address(dollars), address(usd), 3000), step(5, address(far), address(weth), 0)), ALL, 1, 0, FortTrader.OtherPool.selector);
        assertGt(sell(two(step(5, address(far), address(usd), 0), step(2, address(dollars), address(weth), 3000)), ALL, 1, 0), 0.098 ether);
        assertEq(cat.balanceOf(address(p)), 0);
    }

    function test_ATokenThatTakesAPart() public {
        cat.set(5, false);
        uint256 got = buy(wayIn(), 0.1 ether, 1, 0);
        uint256 full = gives(0.0995 ether, 100 ether, 1_000_000 ether);
        assertEq(got, full - (full * 5) / 100);
        assertGt(sell(wayOut(), ALL, 1, 0), 0.088 ether);
    }

    function test_ThePriceMovedTooMuch() public {
        uint256 want = gives(0.0995 ether, 100 ether, 1_000_000 ether);
        buyFails(wayIn(), 0.1 ether, want + 1, 0, FortTrader.TooLittle.selector);
        uint256 got = buy(wayIn(), 0.1 ether, want, 0);
        uint256 back = gives(got, 1_000_000 ether - got, 100.0995 ether);
        sellFails(wayOut(), ALL, back + 1, 0, FortTrader.TooLittle.selector);
        assertEq(sell(wayOut(), ALL, back, 0), back);
    }

    function test_TheRehearsal_ThatNeverHappens() public {
        uint256 got = gives(0.1 ether, 100 ether, 1_000_000 ether);
        uint256 back = gives(got, 1_000_000 ether - got, 100.1 ether);
        vm.startPrank(bot);
        vm.expectRevert(abi.encodeWithSelector(FortTrader.Rehearsed.selector, got, back));
        p.rehearse(wayIn(), wayOut(), 0.1 ether);
        assertEq(weth.balanceOf(address(p)), 2 ether);
        cat.set(10, false); // a part of each transfer
        vm.expectRevert(abi.encodeWithSelector(FortTrader.Rehearsed.selector, got - got / 10, gives((got - got / 10) - (got - got / 10) / 10, 1_000_000 ether - got, 100.1 ether)));
        p.rehearse(wayIn(), wayOut(), 0.1 ether);
        vm.expectRevert(abi.encodeWithSelector(FortTrader.Rehearsed.selector, uint256(99.7 ether) - 9.97 ether, uint256(80.757 ether - 0.242271 ether) / 1000)); // with the coin as it is: what comes back is wrapped in between
        p.rehearse(one(step(6, bob, address(cat), 3000)), one(step(6, bob, address(weth), 3000)), 0.1 ether);
        cat.jail(address(p)); // whoever buys it can never send it: the trap that this question finds
        vm.expectRevert(FortTrader.TransferFailed.selector);
        p.rehearse(wayIn(), wayOut(), 0.1 ether);
        vm.expectRevert(stdError.arithmeticError);
        p.rehearse(new FortTrader.Step[](0), wayOut(), 0.1 ether);
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.rehearse(wayIn(), wayOut(), 0.1 ether);
    }

    // ---------------------------------------------------------------- its limits

    function test_NeverMoreThanWhatItsOwnerWrote() public {
        buyFails(wayIn(), 0.1 ether + 1, 1, 0, FortTrader.OverEach.selector);
        buyFails(wayIn(), 0.1 ether, 1, 0.001 ether + 1, FortTrader.FeeTooHigh.selector);
        buyFails(wayIn(), 199, 1, 0, FortTrader.BadAmount.selector);
        for (uint256 i; i < 4; i++) {
            buy(wayIn(), 0.1 ether, 1, 0);
        }
        buyFails(wayIn(), 0.1 ether, 1, 1, FortTrader.OverDay.selector); // the fee counts too
        buy(wayIn(), 0.1 ether, 1, 0);
        buyFails(wayIn(), 200, 1, 0, FortTrader.OverDay.selector);
        sellFails(wayOut(), ALL, 1, 0.001 ether + 1, FortTrader.FeeTooHigh.selector);
        sellFails(wayOut(), 1 ether, 1, 0.001 ether, FortTrader.FeeTooHigh.selector); // not more than what the sale brings
        sell(wayOut(), ALL, 1, 0.001 ether); // and it can always sell
    }

    function test_TwentyFourHours() public {
        uint256 s = (uint256(1_800_000_000) / 8 hours) * 8 hours;
        vm.warp(s + 8 hours - 1); // the last second of a step
        for (uint256 i; i < 5; i++) {
            buy(wayIn(), 0.1 ether, 1, 0);
        }
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        buyFails(wayIn(), 0.1 ether, 1, 0, FortTrader.OverDay.selector);
        vm.warp(vm.getBlockTimestamp() + 1);
        assertEq(p.spent(), 0);
        buy(wayIn(), 0.1 ether, 1, 0);
        for (uint256 n = 1; n < 4; n++) {
            vm.warp(vm.getBlockTimestamp() + 8 hours);
            buy(wayIn(), 0.1 ether, 1, 0);
            assertEq(p.spent(), 0.1 ether * (n + 1));
        }
        vm.warp(vm.getBlockTimestamp() + 8 hours);
        assertEq(p.spent(), 0.3 ether);
        vm.warp(vm.getBlockTimestamp() + 8 hours);
        assertEq(p.spent(), 0.2 ether);
        vm.warp(vm.getBlockTimestamp() + 8 hours);
        assertEq(p.spent(), 0.1 ether);
        vm.warp(vm.getBlockTimestamp() + 8 hours);
        assertEq(p.spent(), 0);
    }

    /// whatever the hours and the amounts, no window of 24 hours holds more than the limit
    function testFuzz_InAny24Hours(uint32[20] memory waits, uint64[20] memory sums) public {
        uint256[20] memory when;
        uint256[20] memory left;
        for (uint256 i; i < 20; i++) {
            vm.warp(vm.getBlockTimestamp() + (waits[i] % 14 hours));
            uint256 v = 200 + (uint256(sums[i]) % 0.1 ether);
            when[i] = vm.getBlockTimestamp();
            vm.prank(bot);
            try p.buy(wayIn(), v, 1, 1 gwei, end()) returns (uint256) {
                left[i] = v + 1 gwei;
            } catch {}
            uint256 sum;
            for (uint256 k; k <= i; k++) {
                if (when[k] > vm.getBlockTimestamp() - 24 hours) sum += left[k];
            }
            assertLe(sum, 0.5 ether);
            assertLe(sum, p.spent());
        }
    }

    // ---------------------------------------------------------------- who asks

    function test_OnlyTheProgramTrades() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        address[4] memory who = [owner, bob, till, address(shop)];
        for (uint256 i; i < 4; i++) {
            vm.startPrank(who[i]);
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.buy(wayIn(), 0.01 ether, 1, 0, end());
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.sell(wayOut(), address(cat), ALL, 1, 0, end());
            vm.stopPrank();
        }
        vm.startPrank(bot);
        vm.expectRevert(FortTrader.TooLate.selector);
        p.buy(wayIn(), 0.01 ether, 1, 0, vm.getBlockTimestamp() - 1);
        vm.expectRevert(FortTrader.TooLate.selector);
        p.sell(wayOut(), address(cat), ALL, 1, 0, vm.getBlockTimestamp() - 1);
        p.buy(wayIn(), 0.01 ether, 1, 0, vm.getBlockTimestamp());
        p.sell(wayOut(), address(cat), ALL, 1, 0, vm.getBlockTimestamp());
        vm.stopPrank();
    }

    function test_AnotherProgram_ItsLastDay_AndNone() public {
        FortTrader.Rules memory r = rules(0.1 ether, 0.5 ether, 0.001 ether);
        r.until = uint40(vm.getBlockTimestamp() + 1 days);
        vm.prank(owner);
        p.change(r);
        buy(wayIn(), 0.01 ether, 1, 0);
        vm.warp(r.until);
        buy(wayIn(), 0.01 ether, 1, 0);
        vm.warp(vm.getBlockTimestamp() + 1);
        buyFails(wayIn(), 0.01 ether, 1, 0, FortTrader.TooLate.selector);
        sellFails(wayOut(), ALL, 1, 0, FortTrader.TooLate.selector);
        (r.until, r.bot) = (0, bob);
        vm.prank(owner);
        p.change(r);
        buyFails(wayIn(), 0.01 ether, 1, 0, FortTrader.NotAllowed.selector);
        vm.prank(bob);
        p.buy(wayIn(), 0.01 ether, 1, 0, end());
        r.bot = address(0);
        vm.prank(owner);
        p.change(r);
        vm.prank(bob);
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.buy(wayIn(), 0.01 ether, 1, 0, end());
    }

    /// our part and the network fee are paid in coin. Whoever refuses it gets it wrapped, and stops nothing
    function test_NobodyBlocksASale_ByRefusingTheirPart() public {
        Sand no = new Sand(); // it takes no coin
        vm.etch(till, address(no).code);
        vm.etch(bot, address(no).code);
        buy(wayIn(), 0.1 ether, 1, 0.0002 ether);
        assertEq(weth.balanceOf(till), 0.0005 ether);
        assertEq(weth.balanceOf(bot), 0.0002 ether);
        uint256 back = sell(wayOut(), ALL, 1, 0.0001 ether);
        assertEq(weth.balanceOf(till), 0.0005 ether + back / 200);
        assertEq(weth.balanceOf(bot), 0.0003 ether);
        assertEq(address(p).balance, 0);
        // one that asks again when it is paid
        Odd o = new Odd();
        vm.etch(till, address(o).code);
        Odd(payable(till)).set(address(p), abi.encodeCall(FortTrader.quit, (new address[](0))));
        buy(wayIn(), 0.1 ether, 1, 0);
        assertTrue(Odd(payable(till)).tried());
        assertFalse(Odd(payable(till)).passed());
        // one that burns all the gas
        vm.etch(till, hex"5b5f56"); // it turns in a circle
        vm.prank(bot);
        p.sell{gas: 860_000}(wayOut(), address(cat), ALL, 1, 0, end());
        assertEq(cat.balanceOf(address(p)), 0);
    }

    // ---------------------------------------------------------------- where a token is sold

    function test_WhatItHoldsIsNeverSoldInAPoolMadeForIt() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        uint256 had = cat.balanceOf(address(p));
        Pair fake = pair(address(weth), address(cat), 0.000001 ether, 1_000_000 ether); // somebody has the key, and makes a pool that pays nothing
        FortTrader.Step[] memory out = one(step(2, address(fake), address(weth), 3000));
        sellFails(out, ALL, 1, 0, FortTrader.OtherPool.selector);
        buyFails(one(step(2, address(fake), address(cat), 3000)), 0.001 ether, 1, 0, FortTrader.OtherPool.selector); // nor after a small purchase there
        out[0].pool = address(pool);
        out[0].fee = 2999;
        sellFails(out, ALL, 1, 0, FortTrader.OtherPool.selector);
        assertEq(cat.balanceOf(address(p)), had);
        vm.prank(owner);
        p.take(address(cat), ALL, address(0)); // its owner took the tokens: nothing is left here either
        assertGt(buy(one(step(2, address(dollars), address(usd), 3000)), 0.001 ether, 1, 0), 0);
        buy(two(step(2, address(dollars), address(usd), 3000), step(2, address(far), address(cat), 3000)), 0.001 ether, 1, 0);
        sell(two(step(2, address(far), address(usd), 3000), step(2, address(dollars), address(weth), 3000)), ALL, 1, 0);
        assertGt(buy(one(step(2, address(fake), address(cat), 3000)), 0.001 ether, 1, 0), 0); // once nothing is left, another pool can be the good one
    }

    // ---------------------------------------------------------------- pools and tokens that cheat

    function test_APoolThatAsksForMore_OrTwice_OrForNothing() public {
        FortTrader.Step[] memory w = one(step(3, address(wide), address(cat), 0));
        wide.set(1, ALL);
        buyFails(w, 0.1 ether, 1, 0, FortTrader.BadAmount.selector);
        wide.set(3, ALL);
        buyFails(w, 0.1 ether, 1, 0, FortTrader.NotAllowed.selector);
        assertEq(weth.balanceOf(address(p)), 2 ether);
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.uniswapV3SwapCallback(1, 1, "");
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.pancakeV3SwapCallback(1, 1, "");
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.algebraSwapCallback(1, 1, "");
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.unlockCallback("");
        vm.prank(address(0));
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.uniswapV3SwapCallback(0, 0, "");
    }

    function test_APoolThatAsksLater() public {
        Late late = new Late(address(usd), 2 ether);
        usd.mint(address(late), 2 ether);
        Friend friend = new Friend(late, address(cat));
        usd.mint(address(friend), 1 ether); // what it says that it holds
        cat.mint(address(friend), 1 ether);
        assertEq(buy(two(step(3, address(late), address(usd), 0), step(2, address(friend), address(cat), 0)), 0.1 ether, 1, 0), 1 ether);
        assertFalse(late.paid()); // its turn was over
        assertEq(weth.balanceOf(address(p)), 2 ether - 0.0005 ether);
    }

    function test_APoolThatGivesNothing() public {
        Late none = new Late(address(usd), 0);
        Late free = new Late(address(cat), 1 ether);
        cat.mint(address(free), 1 ether);
        buyFails(one(step(3, address(none), address(cat), 0)), 0.1 ether, 0, 0, FortTrader.TooLittle.selector);
        buyFails(two(step(3, address(none), address(usd), 0), step(3, address(free), address(cat), 0)), 0.1 ether, 1, 0, FortTrader.TooLittle.selector); // nothing goes into the next one
        assertEq(weth.balanceOf(address(p)), 2 ether);
    }

    function test_AManagerThatLies() public {
        FortTrader.Step[] memory w = one(step(6, address(0), address(cat), 3000));
        for (uint256 i = 1; i < 3; i++) {
            manager.lie(i);
            buyFails(w, 0.1 ether, 1, 0, FortTrader.BadAmount.selector);
        }
        manager.lie(0);
        assertGt(buy(w, 0.1 ether, 1, 0), 0);
    }

    function test_ASaleOfNothing() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        sellFails(wayOut(), 0, 0, 0, FortTrader.BadAmount.selector);
    }

    function test_ATokenThatCallsBack() public {
        // the token is itself the program here: the worst case
        FortTrader.Rules memory r = rules(0.1 ether, 0.5 ether, 0.001 ether);
        r.bot = address(cat);
        vm.prank(owner);
        p.change(r);
        bytes memory inner = abi.encodeCall(FortTrader.buy, (one(step(2, address(dollars), address(usd), 3000)), 0.1 ether, 1, 0, end()));
        cat.onMove(address(p), inner);
        vm.prank(address(cat));
        p.buy(wayIn(), 0.1 ether, 1, 0, end());
        assertTrue(cat.tried());
        assertFalse(cat.passed()); // one thing at a time
        assertEq(usd.balanceOf(address(p)), 0);
        vm.prank(address(cat));
        (bool ok,) = address(p).call(inner);
        assertTrue(ok); // after it, yes
    }

    function test_ATokenThatNobodyCanSellAnyMore() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        cat.set(0, true);
        sellFails(wayOut(), ALL, 1, 0, FortTrader.TransferFailed.selector);
        address[] memory l = new address[](2);
        (l[0], l[1]) = (address(cat), address(usd));
        usd.mint(address(p), 5);
        uint256 had = owner.balance;
        vm.expectEmit(address(p));
        emit FortTrader.Kept(address(cat));
        vm.prank(owner);
        p.quit(l); // it stays there, and stops nothing
        assertEq(owner.balance - had, 1.9 ether);
        assertEq(usd.balanceOf(owner), 5);
        assertTrue(p.stopped());
    }

    function test_TokensThatWantToBlockTheWayOut() public {
        uint256 n = 12;
        address[] memory l = new address[](n);
        for (uint256 i; i < n; i++) {
            Sand x = new Sand();
            x.set(i);
            l[i] = address(x);
        }
        l[10] = bob; // no contract at all
        l[11] = address(0);
        (,,,,,,, uint256[] memory h) = p.look(l);
        for (uint256 i; i < n; i++) {
            assertEq(h[i], i == 1 || i == 2 || i == 3 || i > 9 ? 0 : 7);
        }
        uint256 had = owner.balance;
        vm.recordLogs();
        vm.prank(owner);
        p.quit{gas: 8_000_000}(l);
        assertEq(owner.balance - had, 2 ether);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 went;
        uint256 stayed;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == FortTrader.Taken.selector && logs[i].topics[1] != 0) went++;
            if (logs[i].topics[0] == FortTrader.Kept.selector) stayed++;
        }
        assertEq(went, 3); // 0, 5 and 8 said yes
        assertEq(stayed, 4); // 4, 6, 7 and 9 did not
    }

    function test_WaysThatCannotBe() public {
        bytes4 no = FortTrader.BadWay.selector;
        buyFails(new FortTrader.Step[](0), 0.01 ether, 1, 0, no);
        buyFails(new FortTrader.Step[](5), 0.01 ether, 1, 0, no);
        FortTrader.Step[] memory long = new FortTrader.Step[](5); // each of its pools is a good one: only their number is wrong
        long[0] = step(2, address(dollars), address(usd), 3000);
        for (uint256 i = 1; i < 5; i++) {
            long[i] = step(2, address(far), i % 2 == 1 ? address(cat) : address(usd), 3000);
        }
        buyFails(long, 0.01 ether, 1, 0, no);
        buyFails(one(step(2, address(pool), address(weth), 3000)), 0.01 ether, 1, 0, no);
        buyFails(two(wayIn()[0], wayOut()[0]), 0.01 ether, 1, 0, no); // there and back is not a purchase
        buyFails(one(step(2, address(pool), address(0), 3000)), 0.01 ether, 1, 0, no);
        buyFails(one(step(2, address(pool), address(p), 3000)), 0.01 ether, 1, 0, no);
        buyFails(one(step(7, address(pool), address(cat), 3000)), 0.01 ether, 1, 0, no);
        buyFails(one(step(2, address(pool), address(cat), 1e6)), 0.01 ether, 1, 0, no);
        buyFails(two(step(2, address(pool), address(cat), 3000), step(2, address(pool), address(cat), 3000)), 0.01 ether, 1, 0, no);
        buyFails(two(step(2, address(dollars), address(usd), 3000), step(6, address(0), address(cat), 3000)), 0.01 ether, 1, 0, no); // the coin is not there
        FortTraders bare = new FortTraders(address(weth), address(0), till); // a network without v4
        vm.prank(owner);
        p = FortTrader(payable(bare.open{value: 1 ether}(1, rules(0.1 ether, 0.5 ether, 0), 0)));
        buyFails(one(step(6, address(0), address(cat), 3000)), 0.01 ether, 1, 0, no);
        assertEq(weth.balanceOf(address(p)), 1 ether);
    }

    // ---------------------------------------------------------------- its owner

    function test_OnlyTheOwnerChangesAnything() public {
        address[3] memory who = [bob, bot, till];
        for (uint256 i; i < 3; i++) {
            vm.startPrank(who[i]);
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.change(rules(1, 1, 1));
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.stop(true);
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.take(address(0), 1, who[i]);
            vm.expectRevert(FortTrader.NotAllowed.selector);
            p.quit(new address[](0));
            vm.stopPrank();
        }
    }

    function test_TheOwnerTakesEverythingBack_AtAnyMoment() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        uint256 cats = cat.balanceOf(address(p));
        vm.deal(address(p), 0.3 ether); // coin sent to it, not wrapped yet
        (,,,,,, uint256 seen,) = p.look(new address[](0));
        assertEq(seen, 2.2 ether); // both are counted
        vm.startPrank(owner);
        p.take(address(0), 0.5 ether, bob); // a part, to somebody: what is not wrapped first
        assertEq(bob.balance, 0.5 ether);
        assertEq(weth.balanceOf(address(p)), 1.7 ether);
        p.take(address(weth), 0.1 ether, address(0));
        assertEq(weth.balanceOf(owner), 0.1 ether);
        p.take(address(cat), 1 ether, bob);
        vm.expectRevert(FortTrader.BadAmount.selector);
        p.take(address(usd), 1, address(0));
        vm.expectRevert(FortTrader.BadPerson.selector);
        p.take(address(cat), 1, address(cat));
        vm.expectRevert(FortTrader.BadPerson.selector);
        p.take(address(cat), 1, address(p));
        uint256 had = owner.balance;
        address[] memory l = new address[](1);
        l[0] = address(cat);
        p.quit(l);
        assertEq(owner.balance - had, 1.6 ether);
        assertEq(cat.balanceOf(owner), cats - 1 ether);
        p.quit(l); // once more: nothing happens, nothing breaks
        vm.stopPrank();
        buyFails(wayIn(), 0.01 ether, 1, 0, FortTrader.IsStopped.selector);
        vm.prank(owner);
        p.stop(false);
        vm.deal(address(p), 1 ether); // coin again, from anywhere: the next trade wraps it
        buy(wayIn(), 0.01 ether, 1, 0);
        assertEq(weth.balanceOf(address(p)), 0.99 ether);
    }

    function test_ItsOwnerStopsIt() public {
        buy(wayIn(), 0.1 ether, 1, 0);
        vm.prank(owner);
        p.stop(true);
        buyFails(wayIn(), 0.01 ether, 1, 0, FortTrader.IsStopped.selector);
        sellFails(wayOut(), ALL, 1, 0, FortTrader.IsStopped.selector);
        vm.prank(owner);
        p.stop(false);
        sell(wayOut(), ALL, 1, 0);
    }

    function test_WhatCannotBeWritten() public {
        vm.startPrank(owner);
        FortTrader.Rules memory r = rules(1, 1, 1);
        r.bot = address(p);
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.change(r);
        r = rules(1, 1, 1);
        r.until = uint40(vm.getBlockTimestamp());
        vm.expectRevert(FortTrader.NotAllowed.selector);
        p.change(r);
        r = rules(type(uint128).max, type(uint128).max, 1);
        vm.expectRevert(FortTrader.BadAmount.selector);
        p.change(r);
        r.day = uint128(type(uint56).max) * 1 gwei;
        p.change(r);
        vm.stopPrank();
    }

    function test_AnOwnerThatRefusesCoin_OrCallsBack() public {
        Odd o = new Odd();
        vm.deal(address(this), 1 ether);
        FortTrader q = FortTrader(payable(o.open{value: 1 ether}(shop, rules(0.1 ether, 0.5 ether, 0))));
        assertFalse(o.run(address(q), abi.encodeCall(FortTrader.take, (address(0), 1 ether, address(0))))); // it does not take coin: nothing is lost
        assertEq(weth.balanceOf(address(q)), 1 ether);
        o.set(address(q), abi.encodeCall(FortTrader.take, (address(0), 1 ether, address(0)))); // it asks again in the middle
        assertTrue(o.run(address(q), abi.encodeCall(FortTrader.take, (address(0), 0.4 ether, address(0)))));
        assertTrue(o.tried());
        assertFalse(o.passed());
        assertEq(weth.balanceOf(address(q)), 0.6 ether);
        o.set(address(q), abi.encodeCall(FortTrader.quit, (new address[](0)))); // the same with the way out
        assertTrue(o.run(address(q), abi.encodeCall(FortTrader.take, (address(0), 0.1 ether, address(0)))));
        assertFalse(o.passed());
        assertFalse(q.stopped());
        assertEq(weth.balanceOf(address(q)), 0.5 ether);
    }

    function test_TheGasOfEachStep() public {
        uint256 g = gasleft();
        open(rules(0.1 ether, 0.5 ether, 0.001 ether), 1 ether);
        emit log_named_uint("a pocket", g - gasleft());
        g = gasleft();
        buy(wayIn(), 0.1 ether, 1, 0.0001 ether);
        emit log_named_uint("a purchase", g - gasleft());
        g = gasleft();
        sell(wayOut(), ALL, 1, 0.0001 ether);
        emit log_named_uint("a sale", g - gasleft());
    }
}

/// anything, in any order, for weeks: what must always be true
contract TraderHands is Test {
    FortTrader internal p;
    Coin9 internal weth;
    Cat internal cat;
    Pair internal pool;
    address internal owner;
    address internal bot;
    uint256[] internal when;
    uint256[] internal out;
    uint256 public put;
    uint256 public taken;

    constructor(FortTrader p_, Coin9 w, Cat c, Pair q, address o, address b, uint256 put_) {
        (p, weth, cat, pool, owner, bot, put) = (p_, w, c, q, o, b, put_);
    }

    function _way(address to) internal view returns (FortTrader.Step[] memory w) {
        w = new FortTrader.Step[](1);
        w[0] = FortTrader.Step(2, address(pool), to, 3000, 60);
    }

    function buy(uint64 v, uint32 f) external {
        (uint256 amount, uint256 fee) = (uint256(v) % 0.15 ether, uint256(f) * 1e6);
        vm.prank(bot);
        try p.buy(_way(address(cat)), amount, 1, fee, vm.getBlockTimestamp()) {
            when.push(vm.getBlockTimestamp());
            out.push(amount + fee);
        } catch {}
    }

    function sell(uint128 v, uint32 f) external {
        vm.prank(bot);
        try p.sell(_way(address(weth)), address(cat), v, 1, uint256(f) * 1e6, vm.getBlockTimestamp()) {} catch {}
    }

    function wait(uint32 s) external {
        vm.warp(vm.getBlockTimestamp() + (s % 20 hours));
    }

    function add(uint64 v) external {
        vm.deal(address(this), v);
        (bool ok,) = address(p).call{value: v}("");
        if (ok) put += v;
    }

    function take(uint64 v) external {
        uint256 had = owner.balance;
        vm.prank(owner);
        try p.take(address(0), v, address(0)) {
            taken += owner.balance - had;
        } catch {}
    }

    function most() external view returns (uint256 m) {
        for (uint256 i; i < when.length; i++) {
            uint256 sum;
            for (uint256 k; k <= i; k++) {
                if (when[k] > when[i] - 24 hours) sum += out[k];
            }
            if (sum > m) m = sum;
        }
    }
}

contract TraderInvariants is TraderBase {
    TraderHands internal hands;
    uint256 internal all; // the coin of this little world that can be in the pocket, in the pool, in the till, with the desk

    function setUp() public override {
        super.setUp();
        vm.deal(owner, 0);
        hands = new TraderHands(p, weth, cat, pool, owner, bot, 2 ether);
        targetContract(address(hands));
        bytes4[] memory f = new bytes4[](5);
        (f[0], f[1], f[2], f[3], f[4]) = (TraderHands.buy.selector, TraderHands.sell.selector, TraderHands.wait.selector, TraderHands.add.selector, TraderHands.take.selector);
        targetSelector(FuzzSelector(address(hands), f));
        all = 100 ether;
    }

    function invariant_EveryCoinIsSomewhere() public view {
        uint256 here = weth.balanceOf(address(p)) + address(p).balance + weth.balanceOf(address(pool)) + till.balance + bot.balance;
        assertEq(here, all + hands.put() - hands.taken());
    }

    function invariant_NeverMoreInADay() public view {
        assertLe(hands.most(), 0.5 ether);
    }

    function invariant_TheTillTakesItsPartOnly() public view {
        // what went to the pool and came back is at least two hundred times what we took
        assertLe(till.balance * 199, (hands.put() + 100 ether) * 400);
    }
}
