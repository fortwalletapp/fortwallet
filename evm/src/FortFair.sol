// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {IPoolFactory, IPool, IWrapped, ILocker} from "./FortLaunch.sol";

/// @title A token made with Fort Wallet, whose market opens at one price
/// @notice The same code for every one of them. A billion exist from the first second. Nobody can make more, freeze them, take a tax or change anything: there is no
///   owner. Anyone can destroy their own. Until its market opens it does not move: no market, no fund and no robot can hold any. Once it is open, it is for ever.
contract FairToken {
    string public name;
    string public symbol;
    string public contractURI; // its picture and its words (ERC-7572)
    uint8 public constant decimals = 18;
    uint256 public totalSupply = 1e27;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    address public pool; // its market
    uint40 public opened; // since when it moves. 0: not yet
    address internal immutable maker = msg.sender;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error TooMuch();
    error NoAddress(); // to nobody, or to the token itself: they would be lost
    error NotOpenYet();
    error NotAllowed();

    constructor(string memory name_, string memory symbol_, string memory uri) {
        name = name_;
        symbol = symbol_;
        contractURI = uri;
        balanceOf[msg.sender] = 1e27;
        emit Transfer(address(0), msg.sender, 1e27);
    }

    /// @notice Its market is open. Once, by the contract that makes the token, in the transaction that fills this market.
    function open(address pool_) external {
        if (msg.sender != maker || opened != 0) revert NotAllowed();
        (pool, opened) = (pool_, uint40(block.timestamp));
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 may = allowance[from][msg.sender];
        if (may != type(uint256).max) {
            if (may < value) revert TooMuch();
            unchecked {
                allowance[from][msg.sender] = may - value;
            }
        }
        _move(from, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /// @notice Destroys some of one's own tokens, for good.
    function burn(uint256 value) external {
        uint256 has = balanceOf[msg.sender];
        if (has < value) revert TooMuch();
        unchecked {
            balanceOf[msg.sender] = has - value;
            totalSupply -= value;
        }
        emit Transfer(msg.sender, address(0), value);
    }

    function _move(address from, address to, uint256 value) internal {
        if (to == address(0) || to == address(this)) revert NoAddress();
        if (opened == 0 && from != maker && to != maker) revert NotOpenYet();
        uint256 has = balanceOf[from];
        if (has < value) revert TooMuch();
        unchecked {
            balanceOf[from] = has - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }
}

/// @title Fort Wallet: a token that opens at one price, the same for everybody
/// @notice Nobody is first, so nobody can be first with twenty wallets. For some time, anybody puts coins in, and can take them back. In the last minutes, coins can
///   only come. Then the market opens, once: all those who are still in receive tokens at the same price, whatever the moment and the number of their wallets, and
///   all their coins go in the market, with as many tokens, in the name of this contract, which has no way to take them out: not for the creator, not for Fort Wallet.
///   Each one can say the most that all of it may make together: when it makes more, their coins come back to them.
///   When too little came, or when nobody opened it in a week, everybody takes their coins back.
///   Each exchange pays 1% to the pool. What was paid in tokens is destroyed. What was paid in the coin of the network is shared: a part for Fort Wallet, written
///   here on the first day; the rest for the people that the creator named, and, when the creator chose it, to buy the token back and destroy it.
/// @dev No owner, no pause, no upgrade. The only thing that can change is who receives a share, and only that person can give their place, or give it up.
///   Every address begins with F027, for FORT. It is above the one of the wrapped coin, so the token is always the second one of its pool.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortFair {
    /// who receives a part of what the creators receive, in ten-thousandths of it
    struct Share {
        address to;
        uint16 part;
    }

    /// tokens set aside: for whom, how many (ten-thousandths of the billion), and the dates of the locker
    struct Aside {
        address to;
        uint16 part;
        uint64 from;
        uint64 until;
        uint32 parts;
    }

    /// what someone asks for. salt: it begins with their own address, so nobody else can use it, and it was searched so that the token begins with F027.
    struct Want {
        string name;
        string symbol;
        string uri;
        bytes32 salt;
        uint40 from; // when one can begin to put coins in: a moment in the seven days to come. 0: at once
        uint40 until; // when the market can open: between ten minutes and seven days after that
        uint8 least; // the number of a level: when less than that came, it does not open
        uint16 back; // the part of what the creators receive that buys the token back, in ten-thousandths. With the shares of the people, it makes 10,000
        uint64 keepFrom; // what the creator bought, in the locker: the dates and the parts of FortLock. keepUntil = 0: it goes to their wallet, as for the others
        uint64 keepUntil;
        uint32 keepParts;
        Share[] people; // empty: the one who launches receives all that does not buy back
        Aside[] asides;
    }

    /// what is known of a token
    struct Place {
        address creator;
        uint40 from;
        uint40 until;
        uint8 least;
        uint8 state; // 1: coins come. 2: the market is open. 3: it did not open, everybody takes their coins back
        address pool;
        uint16 back;
        uint40 last; // when it was bought back
        uint8 cut; // the level where the coins that bought stop: all those above bought, none of those under
        uint128 sold; // the tokens for those who put coins in, all together
        uint128 sum; // the coins that are in
        uint128 used; // the coins that bought
        uint128 cutIn; // of the coins of the level `cut`, those that bought
        uint128 pot; // the coins that wait to buy the token back
        uint128 liquidity; // what is in its pool, in our name
    }

    /// what one wallet put in
    struct Stake {
        uint128 coins;
        uint8 level;
        bool done; // it has received its tokens, and the coins that did not buy
    }

    /// the tokens of the creator, in the locker
    struct Keep {
        uint64 from;
        uint64 until;
        uint32 parts;
    }

    uint256 public constant LEVELS = 72; // the limits that one can choose: see level()
    uint256 public constant FREE = 72; // no limit
    uint256 public constant MOST_ASIDE = 2000; // what can be set aside, in ten-thousandths: a fifth
    uint256 public constant LEAST_WAIT = 30 days; // after the opening, before anything of it can leave
    uint256 public constant LATE = 7 days; // after this time, what nobody opened does not open any more
    uint256 internal constant MOST_PEOPLE = 6;
    uint256 internal constant MOST_ASIDES = 5;
    uint256 internal constant WHOLE = 10_000;
    uint256 internal constant MARK = 0xF027;
    uint24 internal constant FEE = 10000; // 1%
    int24 internal constant LOW = -887200; // every price
    int24 internal constant HIGH = 887200;
    uint160 internal constant BOTTOM = 4310618292; // the exact price of LOW
    uint160 internal constant TOP = 1456195216270955103206513029158776779468408838535; // and of HIGH
    uint160 internal constant LAST = 4295128740; // as far as the price can go
    uint128 internal constant GUARD = 1000; // eighteen thousand tokens that keep the price of the empty pool where it is: nobody can take one out, so nobody can move it
    uint256 internal constant LEAST_POT = 1e13; // under this, buying back is not worth the gas
    uint256 internal constant REST = 10 minutes; // between two times

    IPoolFactory public immutable factory;
    IWrapped public immutable wrapped;
    ILocker public immutable locker;
    uint256 public immutable creatorShare; // of the coins paid by the exchanges, in ten-thousandths

    address public treasury; // who receives the share of Fort Wallet
    address[] internal all;
    mapping(address => Place) public places;
    mapping(address => Keep) public keeps;
    mapping(address => Share[]) internal people;
    mapping(address => mapping(uint256 => uint256)) public coinsAt; // token -> level -> the coins that came with this limit
    mapping(address => mapping(address => Stake)) public stakes; // token -> wallet -> what it put in
    mapping(address => mapping(uint256 => address)) public offered; // token -> number of the share -> who may take this place. Token 0: the treasury
    mapping(address => uint256) public due; // coins that wait for somebody
    address internal waiting; // the only pool that may ask to be paid, while it is used
    uint256 internal busy = 1;

    event Announced(address indexed token, address indexed creator, address pool, string name, string symbol, string uri, uint40 from, uint40 until, uint8 least, uint16 back);
    event Shared(address indexed token, Share[] people);
    event SetAside(address indexed token, uint256 indexed lock, uint256 locks, uint256 amount); // the first number in the locker, and how many follow
    event Kept(address indexed token, uint64 from, uint64 until, uint32 parts); // what the creator buys goes in the locker, with these dates
    event Put(address indexed token, address indexed who, uint256 coins, uint8 level, uint256 theirs, uint256 sum);
    event Left(address indexed token, address indexed who, uint256 coins, uint256 theirs, uint256 sum);
    event Opened(address indexed token, uint256 coins, uint256 sold, uint8 cut, uint256 cutIn);
    event NotOpened(address indexed token, uint256 coins);
    event Given(address indexed token, address indexed who, uint256 tokens, uint256 coins);
    event Paid(address indexed token, address indexed to, uint256 amount);
    event Collected(address indexed token, uint256 coins, uint256 burned);
    event BoughtBack(address indexed token, uint256 coins, uint256 burned);
    event Taken(address indexed who, uint256 coins);
    event Offered(address indexed token, uint256 indexed share, address indexed to);
    event Passed(address indexed token, uint256 indexed share, address from, address indexed to);
    event GivenUp(address indexed token, uint256 indexed share, address indexed from, uint16 part);

    error Reentered();
    error BadWords();
    error BadAddress(); // the salt is not theirs, or the token does not begin with F027
    error BadDate();
    error BadLevel();
    error BadShares(); // they do not make a whole, or there are too many of them
    error NotNow(); // it has not begun, it is over, or these are the last minutes and coins can only come
    error NotPaid();
    error TooMuch();
    error NotAllowed();
    error Unknown();
    error Failed();

    modifier alone() {
        if (busy != 1) revert Reentered();
        busy = 2;
        _;
        busy = 1;
    }

    constructor(address treasury_, address factory_, address wrapped_, address locker_, uint256 creatorShare_) {
        if (treasury_ == address(0) || creatorShare_ > WHOLE) revert NotAllowed();
        if (uint160(wrapped_) >> 144 >= MARK || locker_.code.length == 0) revert BadAddress();
        factory = IPoolFactory(factory_);
        wrapped = IWrapped(wrapped_);
        locker = ILocker(locker_);
        creatorShare = creatorShare_;
        treasury = treasury_;
        emit Passed(address(0), 0, address(0), treasury_);
    }

    // ---------------------------------------------------------------- the announcement

    /// @notice Makes the token, sets aside and locks what was asked, and says when coins can come. What is sent above the price is the first amount that is put in,
    ///   at the price of all the others: the creator cannot take it back before the opening.
    /// @param price what the service that shows the token asks, in the coin of the network. It can be 0: the contract itself asks for nothing
    /// @param payTo who receives this price
    function announce(Want calldata w, uint256 price, address payTo) external payable alone returns (address token) {
        _words(w.name, 1, 40);
        _words(w.symbol, 1, 12);
        _words(w.uri, 0, 200);
        if (msg.value < price) revert NotPaid();
        if (address(bytes20(w.salt)) != msg.sender) revert BadAddress();
        if (w.least >= LEVELS) revert BadLevel();
        uint256 from = w.from > block.timestamp ? w.from : block.timestamp;
        if (from > block.timestamp + 7 days || w.until < from + 10 minutes || w.until > from + 7 days) revert BadDate();
        token = address(new FairToken{salt: w.salt}(w.name, w.symbol, w.uri));
        if (uint160(token) >> 144 != MARK) revert BadAddress();
        _share(token, w);
        uint256 aside = _aside(token, w);
        address pool = factory.createPool(address(wrapped), token, FEE); // refused when somebody made it before, at another price: another salt is enough
        IPool(pool).initialize(TOP); // a price where a pool only takes tokens, and nobody has any: it stays empty until we fill it
        waiting = pool;
        IPool(pool).mint(address(this), LOW, HIGH, GUARD, abi.encode(token));
        waiting = address(0);
        Place storage p = places[token];
        (p.creator, p.from, p.until, p.least, p.state, p.pool, p.back, p.sold) = (msg.sender, uint40(from), w.until, w.least, 1, pool, w.back, uint128((1e27 - aside) / 2));
        all.push(token);
        emit Announced(token, msg.sender, pool, w.name, w.symbol, w.uri, uint40(from), w.until, w.least, w.back);
        if (w.keepUntil != 0) {
            if (w.keepFrom > w.keepUntil || w.keepUntil < w.until + LATE || w.keepUntil > block.timestamp + 36500 days) revert BadDate();
            keeps[token] = Keep(w.keepFrom, w.keepUntil, w.keepParts);
            emit Kept(token, w.keepFrom, w.keepUntil, w.keepParts);
        }
        if (msg.value != price) _in(p, token, msg.value - price, uint8(FREE));
        if (price != 0) {
            emit Paid(token, payTo, price);
            _send(payTo, price);
        }
    }

    function _words(string calldata s, uint256 least, uint256 most) internal pure {
        uint256 n = bytes(s).length;
        if (n < least || n > most) revert BadWords();
    }

    /// who receives what the creators receive
    function _share(address token, Want calldata w) internal {
        uint256 n = w.people.length;
        uint256 sum = w.back;
        if (n > MOST_PEOPLE || sum > WHOLE) revert BadShares();
        if (n == 0 && sum != WHOLE) {
            people[token].push(Share(msg.sender, uint16(WHOLE - sum)));
            sum = WHOLE;
        }
        for (uint256 i; i < n; i++) {
            Share calldata s = w.people[i];
            if (s.to == address(0) || s.to == address(this) || s.to == token || s.part == 0) revert BadShares();
            sum += s.part;
            people[token].push(s);
        }
        if (sum != WHOLE) revert BadShares();
        emit Shared(token, people[token]);
    }

    /// what is set aside goes in the token locker, and nothing of it leaves for thirty days after the opening
    function _aside(address token, Want calldata w) internal returns (uint256 amount) {
        uint256 n = w.asides.length;
        if (n == 0) return 0;
        if (n > MOST_ASIDES) revert TooMuch();
        ILocker.Plan[] memory plans = new ILocker.Plan[](n);
        uint256 sum;
        for (uint256 i; i < n; i++) {
            Aside calldata a = w.asides[i];
            if (a.from < uint256(w.until) + LEAST_WAIT) revert BadDate();
            sum += a.part;
            plans[i] = ILocker.Plan(a.to, uint128(uint256(a.part) * 1e23), a.from, a.until, a.parts, 0, false);
        }
        if (sum > MOST_ASIDE) revert TooMuch();
        amount = sum * 1e23;
        FairToken(token).approve(address(locker), amount);
        emit SetAside(token, locker.lock(token, plans, ILocker.Price(address(0), 0, address(0))), n, amount);
    }

    // ---------------------------------------------------------------- coins come, and leave

    /// @notice The limits that one can choose: the most coins that all of it may make together. From 0.01 to 2,204 coins, each one 19% above the one before.
    function level(uint256 k) public pure returns (uint256) {
        if (k >= LEVELS) revert BadLevel();
        uint256 step = [uint256(1e18), 1189207115002721066, 1414213562373095048, 1681792830507429086][k & 3];
        return (step << (k >> 2)) / 100;
    }

    /// @notice From this moment until the opening, coins can only come: nobody leaves, and nobody lowers their limit. The last tenth of the time, two minutes at least
    ///   and an hour at most.
    function lastCall(address token) public view returns (uint256) {
        Place storage p = places[token];
        uint256 part = uint256(p.until - p.from) / 10;
        return p.until - (part < 2 minutes ? 2 minutes : part > 1 hours ? 1 hours : part);
    }

    /// @notice Puts coins in, or changes the limit of what one has put in.
    /// @param limit the number of a level: when everything together makes more than that, these coins do not buy. FREE: whatever it makes
    function put(address token, uint8 limit) external payable alone {
        Place storage p = places[token];
        if (p.state != 1 || block.timestamp < p.from || block.timestamp >= p.until) revert NotNow();
        if (limit > FREE) revert BadLevel();
        if (limit < stakes[token][msg.sender].level && (msg.sender == p.creator || block.timestamp >= lastCall(token))) revert NotNow(); // a lower limit is a way to leave
        _in(p, token, msg.value, limit);
    }

    function _in(Place storage p, address token, uint256 coins, uint8 limit) internal {
        Stake storage s = stakes[token][msg.sender];
        uint256 had = s.coins;
        uint256 has = had + coins;
        if (has == 0) revert NotPaid();
        if (has > type(uint96).max) revert TooMuch();
        if (had != 0) coinsAt[token][s.level] -= had;
        coinsAt[token][limit] += has;
        (s.coins, s.level) = (uint128(has), limit);
        p.sum += uint128(coins);
        emit Put(token, msg.sender, coins, limit, has, p.sum);
    }

    /// @notice Takes coins back, until the last minutes. The creator cannot: what they put in stays, in sight of everybody.
    function withdraw(address token, uint256 coins) external alone {
        Place storage p = places[token];
        if (p.state != 1 || block.timestamp >= lastCall(token)) revert NotNow();
        if (msg.sender == p.creator) revert NotAllowed();
        Stake storage s = stakes[token][msg.sender];
        if (coins == 0 || coins > s.coins) revert TooMuch();
        s.coins -= uint128(coins);
        coinsAt[token][s.level] -= coins;
        p.sum -= uint128(coins);
        emit Left(token, msg.sender, coins, s.coins, p.sum);
        _send(msg.sender, coins);
    }

    // ---------------------------------------------------------------- the opening

    /// @notice What would happen if it opened now: the coins that buy, the level where they stop, and how many coins of this level buy.
    function clear(address token) public view returns (uint256 coins, uint256 cut, uint256 cutIn) {
        mapping(uint256 => uint256) storage a = coinsAt[token];
        coins = a[FREE];
        for (uint256 k = LEVELS; k != 0;) {
            k--;
            uint256 most = level(k);
            uint256 here = a[k];
            if (coins >= most) return (coins, k, 0); // those who wanted more than this level already make more than it accepts
            if (coins + here > most) return (most, k, most - coins); // a part of these coins is enough to reach it: everybody of this level buys the same part
            coins += here;
            cutIn = here;
        }
        // all of them
    }

    /// @notice Opens the market, once the time has come. Anyone may ask.
    function open(address token) external alone {
        _open(token);
    }

    function _open(address token) internal {
        Place storage p = places[token];
        if (p.state != 1 || block.timestamp < p.until) revert NotNow();
        (uint256 coins, uint256 cut, uint256 cutIn) = clear(token);
        if (coins < level(p.least) || block.timestamp > p.until + LATE) {
            p.state = 3;
            FairToken(token).burn(FairToken(token).balanceOf(address(this)));
            emit NotOpened(token, coins);
            return;
        }
        address pool = p.pool;
        uint256 sold = p.sold;
        IPool(pool).burn(LOW, HIGH, GUARD);
        IPool(pool).collect(address(this), LOW, HIGH, type(uint128).max, type(uint128).max);
        uint256 rest = FairToken(token).balanceOf(address(this)) - sold; // as many tokens in the market as for those who put coins in
        uint160 price = uint160(_root((rest << 128) / coins) << 32);
        waiting = pool;
        IPool(pool).swap(address(this), true, 1, price, ""); // nothing is in this pool: its price moves, and nothing is exchanged
        uint256 most0 = coins * price >> 96;
        uint256 most1 = (rest << 96) / (price - BOTTOM);
        uint128 liquidity = uint128(most0 < most1 ? most0 : most1);
        wrapped.deposit{value: coins}();
        (uint256 paid,) = IPool(pool).mint(address(this), LOW, HIGH, liquidity, abi.encode(token));
        waiting = address(0);
        (p.state, p.cut, p.used, p.cutIn, p.liquidity, p.pot) = (2, uint8(cut), uint128(coins), uint128(cutIn), liquidity, uint128(coins - paid));
        uint256 dust = FairToken(token).balanceOf(address(this)) - sold;
        if (dust != 0) FairToken(token).burn(dust); // a few billionths of a token, lost in the rounding
        FairToken(token).open(pool);
        emit Opened(token, coins, sold, uint8(cut), cutIn);
    }

    function _root(uint256 x) internal pure returns (uint256 y) {
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }

    /// @notice What a wallet receives once it is open: its tokens, and the coins that did not buy. Before the opening: what it would receive if it opened now.
    function mine(address token, address who) public view returns (uint256 tokens, uint256 coins) {
        Place storage p = places[token];
        Stake storage s = stakes[token][who];
        if (s.done) return (0, 0);
        if (p.state == 3) return (0, s.coins);
        (uint256 used, uint256 cut, uint256 cutIn) = p.state == 2 ? (p.used, p.cut, p.cutIn) : clear(token);
        uint256 in_ = s.coins;
        if (s.level == cut) {
            uint256 whole = coinsAt[token][cut];
            if (whole == 0) return (0, 0);
            coins = in_ * (whole - cutIn) / whole;
            in_ = in_ * cutIn / whole;
        } else if (s.level < cut) {
            (coins, in_) = (in_, 0);
        }
        tokens = used == 0 ? 0 : p.sold * in_ / used;
    }

    /// @notice Gives to these wallets what is theirs. Anyone may ask: it always goes to the right person. The first one who asks opens the market.
    function give(address token, address[] calldata who) external alone {
        Place storage p = places[token];
        if (p.state == 1) _open(token);
        else if (p.state == 0) revert Unknown();
        for (uint256 i; i < who.length; i++) {
            (uint256 tokens, uint256 coins) = mine(token, who[i]);
            if (tokens == 0 && coins == 0) continue;
            stakes[token][who[i]].done = true;
            emit Given(token, who[i], tokens, coins);
            if (tokens != 0) _deliver(p, token, who[i], tokens);
            if (coins != 0) {
                (bool ok,) = who[i].call{value: coins}("");
                if (!ok) due[who[i]] += coins; // a contract that refuses coins: they wait for it, and the others are not held up
            }
        }
    }

    /// the tokens go to the wallet. Those of the creator go in the locker when this was announced
    function _deliver(Place storage p, address token, address who, uint256 tokens) internal {
        Keep memory k = keeps[token];
        if (who != p.creator || k.until <= block.timestamp) {
            FairToken(token).transfer(who, tokens);
            return;
        }
        FairToken(token).approve(address(locker), tokens);
        ILocker.Plan[] memory plans = new ILocker.Plan[](1);
        plans[0] = ILocker.Plan(who, uint128(tokens), k.from == 0 ? k.until : k.from, k.until, k.parts, 0, false);
        locker.lock(token, plans, ILocker.Price(address(0), 0, address(0)));
    }

    /// the pool asks for the tokens that were promised to it, and for the coins
    function uniswapV3MintCallback(uint256 owed0, uint256 owed1, bytes calldata data) external {
        if (msg.sender != waiting) revert NotAllowed();
        if (owed0 != 0 && !wrapped.transfer(msg.sender, owed0)) revert Failed();
        if (owed1 != 0) FairToken(abi.decode(data, (address))).transfer(msg.sender, owed1);
    }

    /// the pool asks for the coins of a purchase
    function uniswapV3SwapCallback(int256 delta0, int256, bytes calldata) external {
        if (msg.sender != waiting) revert NotAllowed();
        if (delta0 > 0 && !wrapped.transfer(msg.sender, uint256(delta0))) revert Failed();
    }

    // ---------------------------------------------------------------- what the exchanges paid

    /// @notice Brings here what the exchanges of a token paid since the last time, and buys it back when that was chosen. Anyone may ask: the coins are
    ///   shared as always, the tokens are destroyed.
    function collect(address token) external alone {
        _collect(token);
        _buyBack(token);
    }

    /// @notice Collects these tokens, then sends to this person all the coins that wait for them. Anyone may ask: it always pays the right person.
    function take(address who, address[] calldata tokens) external alone returns (uint256 coins) {
        for (uint256 i; i < tokens.length; i++) {
            _collect(tokens[i]);
            _buyBack(tokens[i]);
        }
        coins = due[who];
        if (coins == 0) return 0;
        due[who] = 0;
        emit Taken(who, coins);
        _send(who, coins);
    }

    function _collect(address token) internal {
        Place storage p = places[token];
        if (p.state != 2) revert Unknown();
        IPool(p.pool).burn(LOW, HIGH, 0); // takes nothing out: the pool only counts what it owes
        (uint128 coins, uint128 tokens) = IPool(p.pool).collect(address(this), LOW, HIGH, type(uint128).max, type(uint128).max);
        if (tokens != 0) FairToken(token).burn(tokens);
        if (coins != 0) {
            uint256 theirs = uint256(coins) * creatorShare / WHOLE;
            uint256 given = theirs * p.back / WHOLE;
            p.pot += uint128(given); // it stays wrapped, ready to be used
            wrapped.withdraw(coins - given);
            Share[] storage s = people[token];
            for (uint256 i; i < s.length; i++) {
                uint256 one = theirs * s[i].part / WHOLE;
                due[s[i].to] += one;
                given += one;
            }
            due[treasury] += coins - given; // with the few units lost in the rounding
        }
        emit Collected(token, coins, tokens);
    }

    /// uses the coins that wait to buy the token, and destroys what they bought. Once every ten minutes, and never more than what moves our own liquidity by
    /// 1%: whoever pushes the price up before and sells after pays 1% twice on a way that is always longer than what they could take here, even when they
    /// bring liquidity of their own for that moment
    function _buyBack(address token) internal {
        Place storage p = places[token];
        uint256 pot = p.pot;
        if (pot < LEAST_POT || block.timestamp < p.last + REST) return;
        address pool = p.pool;
        (uint160 price,,,,,,) = IPool(pool).slot0();
        uint256 limit = uint256(price) * 995 / 1000;
        if (limit <= LAST) return;
        uint256 most = (uint256(p.liquidity) << 96) / price / 199; // the coins that move it by half a percent of its square root
        p.last = uint40(block.timestamp);
        waiting = pool;
        (int256 spent, int256 out) = IPool(pool).swap(address(this), true, int256(pot < most ? pot : most), uint160(limit), "");
        waiting = address(0);
        p.pot = uint128(pot - uint256(spent));
        if (out != 0) FairToken(token).burn(uint256(-out));
        emit BoughtBack(token, uint256(spent), uint256(-out));
    }

    function _send(address to, uint256 coins) internal {
        if (to == address(0)) revert NotPaid();
        (bool ok,) = to.call{value: coins}("");
        if (!ok) revert Failed();
    }

    // ---------------------------------------------------------------- places

    /// @notice Whoever receives a share offers their place. The other one has to accept it: a wrong address loses nothing.
    /// @param token address(0): the share of Fort Wallet
    /// @param share its number in the list of the token
    /// @param to address(0): the offer is taken back
    function offer(address token, uint256 share, address to) external {
        if (msg.sender != _at(token, share)) revert NotAllowed();
        offered[token][share] = to;
        emit Offered(token, share, to);
    }

    /// @notice Takes the place that was offered. What the exchanges paid until now is for the one who leaves.
    function accept(address token, uint256 share) external alone {
        if (msg.sender != offered[token][share] || msg.sender == address(0)) revert NotAllowed();
        if (places[token].state == 2) _collect(token);
        emit Passed(token, share, _at(token, share), msg.sender);
        if (token == address(0)) treasury = msg.sender;
        else people[token][share].to = msg.sender;
        delete offered[token][share];
    }

    /// @notice Whoever receives a share gives it up, for good: from now on, it buys the token back.
    function giveUp(address token, uint256 share) external alone {
        if (token == address(0) || msg.sender != _at(token, share)) revert NotAllowed();
        if (places[token].state == 2) _collect(token);
        uint16 part = people[token][share].part;
        people[token][share] = Share(address(0), 0);
        delete offered[token][share];
        places[token].back += part;
        emit GivenUp(token, share, msg.sender, part);
    }

    function _at(address token, uint256 share) internal view returns (address) {
        if (token == address(0)) return share == 0 ? treasury : address(0);
        return share < people[token].length ? people[token][share].to : address(0);
    }

    // ---------------------------------------------------------------- reading

    function count() external view returns (uint256) {
        return all.length;
    }

    function tokenAt(uint256 i) external view returns (address) {
        return all[i];
    }

    /// @notice The coins that are in, by limit. The last one: those without any.
    function levels(address token) external view returns (uint256[73] memory list) {
        for (uint256 k; k <= FREE; k++) list[k] = coinsAt[token][k];
    }

    /// @notice Who shares what the creators of this token receive.
    function sharesOf(address token) external view returns (Share[] memory) {
        return people[token];
    }

    /// only the wrapped coin sends coins here, when it is unwrapped
    receive() external payable {
        if (msg.sender != address(wrapped)) revert NotAllowed();
    }
}
