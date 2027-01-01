// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface ITradeToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

interface IWrappedCoin {
    function deposit() external payable;
    function withdraw(uint256) external;
}

/// Uniswap v2 and its copies. `getAmountOut` is only there on those that have their own sum (Aerodrome)
interface IPairPool {
    function getReserves() external view returns (uint256, uint256, uint256);
    function getAmountOut(uint256 amountIn, address tokenIn) external view returns (uint256);
    function swap(uint256 out0, uint256 out1, address to, bytes calldata data) external;
}

/// Uniswap v3 and its copies
interface IRangePool {
    function swap(address to, bool zeroForOne, int256 amount, uint160 limit, bytes calldata data) external returns (int256, int256);
}

/// Uniswap v4: one contract for all the pools
interface IPoolManager {
    struct Key {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct Swap {
        bool zeroForOne;
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
    }

    function unlock(bytes calldata) external returns (bytes memory);
    function swap(Key calldata, Swap calldata, bytes calldata) external returns (int256);
    function sync(address) external;
    function settle() external payable returns (uint256);
    function take(address, address, uint256) external;
}

/// @title Fort Wallet: the pocket of a token bot
/// @notice Somebody lets a program buy and sell tokens for them, with the coin that they put in this contract and nothing else of theirs. The program never holds the key of
///   their wallet. It has a small wallet of its own, which can do two things here, and only so far:
///   1. buy a token with the coin of this pocket, on the pools of the exchanges: no more than `each` at a time, no more than `day` in any 24 hours;
///   2. sell it back into coin, through the pools where it was bought and no others. The coin comes back here.
///   Each trade gives 0.5 % to Fort Wallet, a part that is written in this code and that nobody can change, and pays the program back for the network fee, below the most that
///   the owner wrote.
///   What is here can only leave for a trade, or to where the owner says. The owner can stop the program, give it another wallet, change its limits and take everything back,
///   at any moment, in one transaction. Nobody else can: there is no administrator and no upgrade.
///   At worst, somebody who steals the key of the program can take, through false pools, what it could spend in a day, and sell badly what is here, until the owner stops it.
///   This is why `day` is small, and why only a little is put here.
/// @dev Each pocket is a small copy (ERC-1167) of one contract that holds the code. It never gives a permission on its money to anybody: it pays the pools itself.
///   A token can be worth nothing the minute after it was bought. No contract protects from that.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortTrader {
    /// what the owner writes, in the coin of the network
    struct Rules {
        address bot; // the wallet of the program. address(0): none
        uint40 until; // its last second. 0: no end
        uint128 each; // the most that one purchase takes, our part included
        uint128 day; // the most that all of them take in any 24 hours, their network fees included
        uint128 fee; // the most that one trade gives back to the program for the network
    }

    /// one pool that a trade goes through
    struct Step {
        uint8 kind; // 2: Uniswap v2 and its copies. 3: v3 and its copies. 4: v4. 5: a pair that has its own sum. 6: v4, with the coin of the network as it is
        address pool; // for v4, the program of the pool (its hook), or address(0)
        address out; // what comes out of it
        uint24 fee; // in millionths, for 2, 4 and 6
        int24 spacing; // for 4 and 6
    }

    /// what left in each step of eight hours: the one that runs, and the three before it. In billionths of a coin, so that all of it holds in one place
    struct Log {
        uint32 step;
        uint56 a;
        uint56 b;
        uint56 c;
        uint56 d;
    }

    uint256 public constant CUT = 200; // one part in so many is ours: 0.5 %
    uint256 public constant STEP = 8 hours;
    uint256 public constant MOST = 4; // pools in one trade
    uint256 internal constant SLOW = 500_000; // the gas that one token may use when everything leaves, or somebody who is paid

    /// the same for all the pockets of a network
    address public immutable base; // the wrapped coin of the network: what this pocket holds between two trades
    address public immutable manager; // where the pools of Uniswap v4 live. address(0): none here
    address public immutable till; // where our part goes

    address public owner;
    uint40 public until;
    bool public stopped;
    address public bot;
    uint128 public each;
    uint128 public day;
    uint128 public fee;
    Log internal log;
    mapping(address => bytes32) public home; // token -> the way back to the coin: the pools where it was bought

    address internal transient busy; // who runs something here
    address internal transient asker; // the pool that may ask for its money, once
    address internal transient owed; // in what
    uint256 internal transient most; // and how much at most

    event Changed(address indexed bot, uint40 until, uint128 each, uint128 day, uint128 fee);
    event Stopped(bool yes);
    event Bought(address indexed token, uint256 paid, uint256 got, uint256 fee);
    event Sold(address indexed token, uint256 amount, uint256 got, uint256 fee);
    event Taken(address indexed token, address indexed to, uint256 amount);
    event Kept(address indexed token); // a token that did not want to leave

    error NotAllowed(); // neither the owner nor the program, for what is theirs to do
    error IsStopped();
    error TooLate(); // this trade is too old, or the time of the program is over
    error BadAmount();
    error BadWay();
    error BadPerson();
    error OverEach(); // more than one purchase can take
    error OverDay(); // more than what is left for these 24 hours
    error FeeTooHigh();
    error OtherPool(); // a token is sold where it was bought
    error TooLittle(); // the price moved too much
    error TransferFailed();
    error Rehearsed(uint256 got, uint256 back); // not a mistake: the answer of a rehearsal

    modifier alone() {
        if (busy != address(0)) revert NotAllowed();
        busy = msg.sender;
        _;
        busy = address(0);
    }

    modifier mine() {
        if (msg.sender != owner) revert NotAllowed();
        _;
    }

    /// the one that holds the code serves as a model, and is nobody's pocket
    constructor(address base_, address manager_, address till_) {
        if (base_.code.length == 0 || till_ == address(0)) revert BadPerson();
        (base, manager, till, owner) = (base_, manager_, till_, address(1));
    }

    /// @notice Called once, by the contract that makes the pocket, in the same transaction.
    function begin(address owner_, Rules calldata rules) external payable {
        if (owner != address(0) || owner_ == address(0)) revert NotAllowed();
        owner = owner_;
        _change(rules);
        _wrap();
    }

    // ---------------------------------------------------------------- the program

    /// @notice A purchase, which only the program can ask for.
    /// @param way the pools, in order, from the coin to the token
    /// @param amount what it takes here, in coin, our part included
    /// @param least the fewest tokens that must come, or nothing happens
    /// @param fee_ what the program gets back for the network
    /// @param deadline its last second
    function buy(Step[] calldata way, uint256 amount, uint256 least, uint256 fee_, uint256 deadline) external alone returns (uint256 got) {
        _may(deadline);
        if (way.length == 0 || way.length > MOST) revert BadWay();
        address token = way[way.length - 1].out;
        if (token == base || token == address(0) || token == address(this)) revert BadWay();
        if (amount < CUT) revert BadAmount();
        if (amount > each) revert OverEach();
        if (fee_ > fee) revert FeeTooHigh();
        _count(amount + fee_);
        bytes32 back = _back(way);
        bytes32 was = home[token];
        if (was != back) {
            // it may come from elsewhere only when nothing of it is left here: what one holds is never sold in a pool that somebody made for it
            if (was != 0 && _bal(token) != 0) revert OtherPool();
            home[token] = back;
        }
        _wrap();
        uint256 cut = amount / CUT;
        _parts(cut, fee_);
        uint256 had = _bal(base);
        uint256 before = _bal(token);
        _go(way, base, amount - cut);
        _wrap(); // a pool of v4 gives back the coin that it could not take
        got = _bal(token) - before;
        if (got == 0 || got < least) revert TooLittle();
        emit Bought(token, had + cut - _bal(base), got, fee_); // less than what was asked when a pool could not take it all
    }

    /// @notice A sale, which only the program can ask for.
    /// @param way the pools where it was bought, the other way round
    /// @param amount how many tokens. All of them when it is more than what is here
    /// @param least the least coin that must come, or nothing happens
    /// @param fee_ what the program gets back for the network, out of what the sale brings
    function sell(Step[] calldata way, address token, uint256 amount, uint256 least, uint256 fee_, uint256 deadline) external alone returns (uint256 got) {
        _may(deadline);
        if (keccak256(abi.encode(way)) != home[token]) revert OtherPool();
        uint256 here = _bal(token);
        if (amount > here) amount = here;
        if (amount == 0) revert BadAmount();
        _wrap();
        uint256 before = _bal(base);
        _go(way, token, amount);
        got = _bal(base) - before;
        if (got == 0 || got < least) revert TooLittle();
        uint256 cut = got / CUT;
        if (fee_ > fee || fee_ > got - cut) revert FeeTooHigh();
        _parts(cut, fee_);
        uint256 left = _bal(token);
        if (left == 0) delete home[token];
        emit Sold(token, here - left, got, fee_);
    }

    /// @notice What a purchase, then the sale of all of it, would give now. It always ends with an error, which carries the answer: nothing of it ever happens.
    ///   The program asks this question to the network before each purchase: a token that cannot be sold again is not bought.
    function rehearse(Step[] calldata way, Step[] calldata back, uint256 amount) external alone {
        if (msg.sender != bot) revert NotAllowed();
        address token = way[way.length - 1].out;
        _wrap();
        uint256 before = _bal(token);
        _go(way, base, amount);
        _wrap();
        uint256 got = _bal(token) - before;
        before = _bal(base);
        _go(back, token, got);
        revert Rehearsed(got, _bal(base) - before);
    }

    function _may(uint256 deadline) internal view {
        if (msg.sender != bot) revert NotAllowed();
        if (stopped) revert IsStopped();
        if (block.timestamp > deadline || (until != 0 && block.timestamp > until)) revert TooLate();
    }

    /// our part, and the network fee of the program: in the coin itself
    function _parts(uint256 cut, uint256 fee_) internal {
        if (cut + fee_ == 0) return;
        IWrappedCoin(base).withdraw(cut + fee_);
        _coin(till, cut);
        _coin(msg.sender, fee_);
    }

    /// whoever refuses the coin receives it wrapped: nobody can block a sale like this
    function _coin(address to, uint256 amount) internal {
        if (amount == 0 || _try(address(0), to, amount, SLOW)) return;
        IWrappedCoin(base).deposit{value: amount}();
        _send(base, to, amount);
    }

    /// what a purchase takes counts for 24 hours at least, and 32 at most
    function _count(uint256 amount) internal {
        Log memory l = _log();
        uint256 more = (amount + 1 gwei - 1) / 1 gwei;
        if ((uint256(l.a) + l.b + l.c + l.d + more) * 1 gwei > day) revert OverDay();
        l.a = uint56(l.a + more);
        log = l;
    }

    /// the same lines, moved to the step that runs now
    function _log() internal view returns (Log memory l) {
        l = log;
        uint256 now_ = block.timestamp / STEP;
        uint256 n = now_ - l.step;
        if (n == 0) return l;
        if (n == 1) (l.d, l.c, l.b, l.a) = (l.c, l.b, l.a, 0);
        else if (n == 2) (l.d, l.c, l.b, l.a) = (l.b, l.a, 0, 0);
        else if (n == 3) (l.d, l.c, l.b, l.a) = (l.a, 0, 0, 0);
        else (l.d, l.c, l.b, l.a) = (0, 0, 0, 0);
        l.step = uint32(now_);
    }

    // ---------------------------------------------------------------- the pools

    /// from one pool to the next: what comes out of one goes into the other
    function _go(Step[] calldata way, address what, uint256 amount) internal {
        for (uint256 i; i < way.length; i++) {
            Step calldata s = way[i];
            if (s.out == what || s.out == address(0)) revert BadWay();
            uint256 before = _bal(s.out);
            if (s.kind == 2 || s.kind == 5) _pair(s, what, amount);
            else if (s.kind == 3) _range(s, what, amount);
            else if (s.kind == 4 || s.kind == 6) _four(s, what, amount);
            else revert BadWay();
            if (s.kind == 6 && s.out == base) _wrap();
            amount = _bal(s.out) - before;
            if (amount == 0) revert TooLittle();
            what = s.out;
        }
    }

    /// paid first, then traded for what the pair really received: a token may keep a part of each transfer
    function _pair(Step calldata s, address what, uint256 amount) internal {
        bool zero = what < s.out;
        (uint256 r0, uint256 r1,) = IPairPool(s.pool).getReserves();
        (uint256 in_, uint256 out_) = zero ? (r0, r1) : (r1, r0);
        _send(what, s.pool, amount);
        amount = ITradeToken(what).balanceOf(s.pool) - in_;
        uint256 y;
        if (s.kind == 5) {
            y = IPairPool(s.pool).getAmountOut(amount, what);
        } else {
            if (s.fee >= 1e6) revert BadWay();
            uint256 x = amount * (1e6 - s.fee);
            y = (x * out_) / (in_ * 1e6 + x);
        }
        IPairPool(s.pool).swap(zero ? 0 : y, zero ? y : 0, address(this), "");
    }

    /// this one gives first, and asks for its money in the middle
    function _range(Step calldata s, address what, uint256 amount) internal {
        bool zero = what < s.out;
        (asker, owed, most) = (s.pool, what, amount);
        IRangePool(s.pool).swap(address(this), zero, int256(amount), zero ? 4295128740 : 1461446703485210103287273052203988822378723970341, "");
        (asker, owed, most) = (address(0), address(0), 0);
    }

    function uniswapV3SwapCallback(int256 a, int256 b, bytes calldata) external {
        _pay(a, b);
    }

    function pancakeV3SwapCallback(int256 a, int256 b, bytes calldata) external {
        _pay(a, b);
    }

    function algebraSwapCallback(int256 a, int256 b, bytes calldata) external {
        _pay(a, b);
    }

    function _asked() internal {
        address who = asker;
        if (who == address(0) || msg.sender != who) revert NotAllowed();
        asker = address(0);
    }

    /// only the pool that is being used, only once, only what this trade was about, and no more than its amount
    function _pay(int256 a, int256 b) internal {
        _asked();
        uint256 amount = uint256(a > 0 ? a : b);
        if (amount > most) revert BadAmount();
        _send(owed, msg.sender, amount);
    }

    function _four(Step calldata s, address what, uint256 amount) internal {
        if (manager == address(0)) revert BadWay();
        // the coin of the network has no address there, and comes before every token
        (address x, address y) = (what, s.out);
        if (s.kind == 6) {
            if (what == base) (x, y) = (address(0), s.out);
            else if (s.out == base) (x, y) = (what, address(0));
            else revert BadWay();
        }
        if (x == address(0)) IWrappedCoin(base).withdraw(amount);
        asker = manager;
        IPoolManager(manager).unlock(abi.encode(x, y, amount, s.fee, s.spacing, s.pool));
        asker = address(0);
    }

    /// what the manager of v4 calls: everything happens there, and it checks that nobody owes anything at the end
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        _asked();
        (address x, address y, uint256 amount, uint24 fee_, int24 spacing, address hooks) = abi.decode(data, (address, address, uint256, uint24, int24, address));
        IPoolManager m = IPoolManager(manager);
        uint256 credit;
        if (x == address(0)) {
            credit = m.settle{value: amount}();
        } else {
            m.sync(x);
            _send(x, address(m), amount);
            credit = m.settle();
        }
        bool zero = x < y;
        int256 delta = m.swap(
            IPoolManager.Key(zero ? x : y, zero ? y : x, fee_, spacing, hooks),
            IPoolManager.Swap(zero, -int256(credit), zero ? 4295128740 : 1461446703485210103287273052203988822378723970341),
            ""
        );
        (int128 d0, int128 d1) = (int128(delta >> 128), int128(delta));
        (int128 i, int128 o) = zero ? (d0, d1) : (d1, d0);
        if (i > 0 || o < 0) revert BadAmount();
        uint256 took = uint256(uint128(-i));
        if (took < credit) m.take(x, address(this), credit - took);
        if (o > 0) m.take(y, address(this), uint256(uint128(o)));
        return "";
    }

    /// the way back of a purchase: the same pools from the end to the start
    function _back(Step[] calldata way) internal view returns (bytes32) {
        uint256 n = way.length;
        Step[] memory r = new Step[](n);
        for (uint256 i; i < n; i++) {
            Step calldata s = way[n - 1 - i];
            r[i] = Step(s.kind, s.pool, i == n - 1 ? base : way[n - 2 - i].out, s.fee, s.spacing);
        }
        return keccak256(abi.encode(r));
    }

    // ---------------------------------------------------------------- the owner

    /// @notice The wallet of the program, its last day, its limits: all at once.
    function change(Rules calldata rules) external mine {
        _change(rules);
    }

    /// @notice Stops everything, purchases and sales, until the owner says otherwise.
    function stop(bool yes) external mine {
        stopped = yes;
        emit Stopped(yes);
    }

    /// @notice Takes money back, or sends it to somebody: all of it when `amount` is more than what is here.
    /// @param token address(0): the coin of the network, unwrapped
    /// @param to address(0): the owner
    function take(address token, uint256 amount, address to) external mine alone {
        _take(token, amount, to == address(0) ? owner : to);
    }

    /// @notice Stops it and takes everything back at once: the coin, and these tokens. A token that refuses to leave stays, and stops nothing.
    function quit(address[] calldata tokens) external mine alone {
        stopped = true;
        emit Stopped(true);
        address to = owner;
        for (uint256 i; i < tokens.length; i++) {
            uint256 here = _peek(tokens[i]);
            if (here == 0) continue;
            if (_try(tokens[i], to, here, SLOW)) emit Taken(tokens[i], to, here);
            else emit Kept(tokens[i]);
        }
        if (_bal(base) + address(this).balance != 0) _take(address(0), type(uint256).max, to);
    }

    function _take(address token, uint256 amount, address to) internal {
        if (to == address(this) || to == token) revert BadPerson();
        uint256 here;
        if (token == address(0)) {
            here = address(this).balance + _bal(base);
            if (amount > here) amount = here;
            if (amount > address(this).balance) IWrappedCoin(base).withdraw(amount - address(this).balance);
        } else {
            here = _bal(token);
            if (amount > here) amount = here;
        }
        if (amount == 0) revert BadAmount();
        emit Taken(token, to, amount);
        _send(token, to, amount);
    }

    function _change(Rules calldata r) internal {
        if (r.bot == address(this) || (r.until != 0 && r.until <= block.timestamp)) revert NotAllowed();
        if (r.day / 1 gwei > type(uint56).max) revert BadAmount();
        (bot, until, each, day, fee) = (r.bot, r.until, r.each, r.day, r.fee);
        emit Changed(r.bot, r.until, r.each, r.day, r.fee);
    }

    /// @notice Coin for the pocket, from anybody. It is wrapped with the next trade.
    receive() external payable {}

    // ---------------------------------------------------------------- reading

    /// @notice What the purchases took in the last 24 hours, network fees included. Counted by steps of eight hours, so never less than the truth.
    function spent() public view returns (uint256) {
        Log memory l = _log();
        return (uint256(l.a) + l.b + l.c + l.d) * 1 gwei;
    }

    /// @notice All that a page needs, in one question.
    function look(address[] calldata tokens)
        external
        view
        returns (address owner_, address bot_, uint40 until_, bool stopped_, uint256[3] memory limits, uint256 spent_, uint256 coin, uint256[] memory held)
    {
        (owner_, bot_, until_, stopped_, limits, spent_) = (owner, bot, until, stopped, [uint256(each), day, fee], spent());
        coin = address(this).balance + _bal(base);
        held = new uint256[](tokens.length);
        for (uint256 i; i < tokens.length; i++) {
            held[i] = _peek(tokens[i]);
        }
    }

    // ---------------------------------------------------------------- inside

    function _bal(address token) internal view returns (uint256) {
        return ITradeToken(token).balanceOf(address(this));
    }

    /// the same for a token that may be broken: nothing when it does not answer
    function _peek(address token) internal view returns (uint256 here) {
        bytes memory data = abi.encodeCall(ITradeToken.balanceOf, (address(this)));
        assembly {
            let ok := staticcall(SLOW, token, add(data, 32), mload(data), 0, 32)
            if and(ok, gt(returndatasize(), 31)) { here := mload(0) }
        }
    }

    function _wrap() internal {
        if (address(this).balance != 0) IWrappedCoin(base).deposit{value: address(this).balance}();
    }

    function _send(address what, address to, uint256 amount) internal {
        if (!_try(what, to, amount, gasleft())) revert TransferFailed();
    }

    /// the answer is read on 32 bytes and no more: it could be made huge to waste gas
    function _try(address what, address to, uint256 amount, uint256 gas_) internal returns (bool ok) {
        if (what == address(0)) {
            assembly {
                ok := call(gas_, to, amount, 0, 0, 0, 0)
            }
            return ok;
        }
        bytes memory data = abi.encodeCall(ITradeToken.transfer, (to, amount));
        uint256 size;
        uint256 answer;
        assembly {
            ok := call(gas_, what, 0, add(data, 32), mload(data), 0, 32)
            size := returndatasize()
            answer := mload(0)
        }
        // tokens that answer nothing are accepted; "false", an error, or no contract at all are not
        if (ok) ok = size == 0 ? what.code.length != 0 : (size > 31 && answer == 1);
    }
}

/// @title Fort Wallet: where the pockets of the token bots are made
/// @notice Makes one contract for each bot, which belongs to whoever asked for it. It holds no money, has no owner and no setting.
contract FortTraders {
    address public immutable model;

    /// a pocket made here runs the code above, and nothing else
    mapping(address => bool) public made;

    event Opened(address indexed pocket, address indexed owner, uint256 number, uint256 fuel);

    error NotMade();
    error BadFuel();

    constructor(address base, address manager, address till) {
        model = address(new FortTrader(base, manager, till));
    }

    /// @notice Makes the pocket of a bot, with its rules. Coin sent with this call goes into it.
    /// @param number any one that this owner did not use yet
    /// @param fuel the part of this coin that goes to the wallet of the program, for its first network fees. Each trade then pays them back
    function open(uint256 number, FortTrader.Rules calldata rules, uint256 fuel) external payable returns (address pocket) {
        bytes memory code = _code();
        bytes32 salt = keccak256(abi.encode(msg.sender, number));
        assembly {
            pocket := create2(0, add(code, 32), mload(code), salt)
        }
        if (pocket == address(0)) revert NotMade(); // this number was used
        made[pocket] = true;
        emit Opened(pocket, msg.sender, number, fuel);
        FortTrader(payable(pocket)).begin{value: msg.value - fuel}(msg.sender, rules);
        if (fuel != 0) {
            if (rules.bot == address(0)) revert BadFuel();
            (bool ok,) = rules.bot.call{value: fuel}("");
            if (!ok) revert BadFuel();
        }
    }

    /// @notice Where the pocket of this owner with this number is, or will be.
    function addressOf(address owner, uint256 number) external view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), keccak256(abi.encode(owner, number)), keccak256(_code()))))));
    }

    /// the smallest contract that hands everything over to another one (ERC-1167)
    function _code() internal view returns (bytes memory) {
        return abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", model, hex"5af43d82803e903d91602b57fd5bf3");
    }
}
