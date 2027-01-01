// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IPoolFactory {
    function createPool(address a, address b, uint24 fee) external returns (address);
}

interface IPool {
    function initialize(uint160 sqrtPriceX96) external;
    function mint(address to, int24 low, int24 high, uint128 liquidity, bytes calldata data) external returns (uint256, uint256);
    function burn(int24 low, int24 high, uint128 liquidity) external returns (uint256, uint256);
    function collect(address to, int24 low, int24 high, uint128 most0, uint128 most1) external returns (uint128, uint128);
    function swap(address to, bool zeroForOne, int256 amount, uint160 limit, bytes calldata data) external returns (int256, int256);
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
}

interface IWrapped {
    function deposit() external payable;
    function withdraw(uint256) external;
    function transfer(address, uint256) external returns (bool);
}

/// FortLock.sol: the contract that keeps tokens until a date
interface ILocker {
    struct Plan {
        address to;
        uint128 amount;
        uint64 from;
        uint64 until;
        uint32 parts;
        uint32 first;
        bool fixedTo;
    }

    struct Price {
        address token;
        uint256 amount;
        address to;
    }

    function lock(address token, Plan[] calldata plans, Price calldata price) external payable returns (uint256);
}

/// @title A token made with Fort Wallet
/// @notice The same code for every token. A billion of them exist from the first second. Nobody can make more, freeze them, take a tax or change anything:
///   there is no owner. Anyone can destroy their own.
///   Its first minutes can have two rules, written in the transaction that makes it, that nobody can change and that end by themselves: nobody buys before a
///   moment, and one wallet cannot buy more than a small part. They speak of purchases only: selling, sending and burning are free from the first second.
contract FortToken {
    string public name;
    string public symbol;
    string public contractURI; // its picture and its words (ERC-7572)
    uint8 public constant decimals = 18;
    uint256 public totalSupply = 1e27;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    address public pool; // the market that the two rules speak of
    uint40 public opens; // nobody buys in it before this moment
    uint40 public calm; // until this moment, a wallet that buys cannot hold more than `most`. After it, there is no rule left
    uint16 public most; // in ten-thousandths of the billion
    address internal immutable maker = msg.sender;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error TooMuch();
    error NoAddress(); // to nobody, or to the token itself: they would be lost
    error NotOpenYet();
    error TooMuchForNow();
    error NotAllowed();

    constructor(string memory name_, string memory symbol_, string memory uri) {
        name = name_;
        symbol = symbol_;
        contractURI = uri;
        balanceOf[msg.sender] = 1e27;
        emit Transfer(address(0), msg.sender, 1e27);
    }

    /// @notice Writes the rules of the first minutes. Once, by the contract that makes the token, in the same transaction.
    function begin(address pool_, uint40 opens_, uint40 calm_, uint16 most_) external {
        if (msg.sender != maker || pool != address(0)) revert NotAllowed();
        (pool, opens, calm, most) = (pool_, opens_, calm_, most_);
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
        uint256 has = balanceOf[from];
        if (has < value) revert TooMuch();
        if (from == pool && block.timestamp < calm && to != maker) {
            if (block.timestamp < opens) revert NotOpenYet();
            if (balanceOf[to] + value > uint256(most) * 1e23) revert TooMuchForNow();
        }
        unchecked {
            balanceOf[from] = has - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }
}

/// @title Fort Wallet: a token launched in one transaction, whose liquidity can never be taken out
/// @notice The tokens go in a pool of Uniswap v3, in the name of this contract, which has no way to take them back: not for the creator, not for Fort Wallet.
///   Each exchange pays 1% to the pool. What was paid in tokens is destroyed: nobody receives tokens that they could sell on the others. What was paid in
///   the coin of the network is shared: a part for Fort Wallet, written here on the first day; the rest for the people that the creator named, and, when the
///   creator chose it, to buy the token back and destroy it.
///   The creator may buy first, in the same transaction, a tenth of the tokens at most. A fifth at most can be set aside before the sale, and all of that is
///   locked for thirty days or more in the token locker (FortLock), in sight of everybody.
/// @dev No owner, no pause, no upgrade. The only thing that can change is who receives a share, and only that person can give their place, or give it up.
///   Every address begins with F027, for FORT. It is above the one of the wrapped coin, so the token is always the second one of its pool.
///   Uniswap can decide to keep a part of the 1% for itself (a sixth, on 29 Dec 2026): what is shared here is the rest.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortLaunch {
    /// who receives a part of what the creators receive, in ten-thousandths of it
    struct Share {
        address to;
        uint16 part;
    }

    /// tokens set aside before the sale: for whom, how many (ten-thousandths of the billion), and the dates of the locker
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
        uint8 size; // what all the tokens are worth at the first second: see _start
        uint40 opens; // when everybody can buy: a moment in the seven days to come. 0: at once
        uint32 calm; // for so many seconds after that, one wallet cannot hold more than `most` of what it buys. A day at most. 0: no such rule
        uint16 most; // between a thousandth and a twentieth of the tokens, in ten-thousandths
        uint16 back; // the part of what the creators receive that buys the token back, in ten-thousandths. With the shares of the people, it makes 10,000
        uint64 from; // the first purchase, in the locker: the dates and the parts of FortLock. until = 0: it goes to their wallet at once
        uint64 until;
        uint32 parts;
        Share[] people; // empty: the one who launches receives all that does not buy back
        Aside[] asides;
    }

    /// what is known of a token. pot: the coins that wait to buy it back. last: when it was bought back. liquidity: what is in its pool in our name
    struct Place {
        address creator;
        address pool;
        uint8 size;
        uint16 back;
        uint40 last;
        uint128 pot;
        uint128 liquidity;
    }

    uint256 public constant MOST_FIRST = 1e26; // what the creator may buy in the launch: a tenth of the billion
    uint256 public constant MOST_ASIDE = 2000; // what can be set aside, in ten-thousandths: a fifth
    uint256 public constant LEAST_WAIT = 30 days; // before anything of it can leave
    uint256 internal constant MOST_PEOPLE = 6;
    uint256 internal constant MOST_ASIDES = 5;
    uint256 internal constant WHOLE = 10_000;
    uint256 internal constant MARK = 0xF027;
    uint24 internal constant FEE = 10000; // 1%
    int24 internal constant LOW = -887200; // every token between the price of the first second and an infinite one
    uint160 internal constant BOTTOM = 4310618292; // the exact price of LOW
    uint160 internal constant LAST = 4295128740; // as far as the price can go
    uint256 internal constant LEAST_POT = 1e13; // under this, buying back is not worth the gas
    uint256 internal constant REST = 10 minutes; // between two times

    IPoolFactory public immutable factory;
    IWrapped public immutable wrapped;
    ILocker public immutable locker;
    uint256 public immutable creatorShare; // of the coins paid by the exchanges, in ten-thousandths

    address public treasury; // who receives the share of Fort Wallet
    address[] internal all;
    mapping(address => Place) public places;
    mapping(address => Share[]) internal people;
    mapping(address => mapping(uint256 => address)) public offered; // token -> number of the share -> who may take this place. Token 0: the treasury
    mapping(address => uint256) public due; // coins that wait for somebody
    address internal waiting; // the only pool that may ask to be paid, while it is used
    uint256 internal busy = 1;

    event Launched(address indexed token, address indexed creator, address pool, string name, string symbol, string uri, uint256 spent, uint256 bought, uint64 until);
    event Rules(address indexed token, uint8 size, uint40 opens, uint40 calm, uint16 most, uint16 back);
    event Shared(address indexed token, Share[] people);
    event SetAside(address indexed token, uint256 indexed lock, uint256 locks, uint256 amount); // the first number in the locker, and how many follow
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
    error BadDate(); // there is a date but nothing was bought, what is set aside leaves too soon, or it opens too late
    error BadSize();
    error BadRule();
    error BadShares(); // they do not make a whole, or there are too many of them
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

    // ---------------------------------------------------------------- launching

    /// @notice Makes the token, sets aside and locks what was asked, puts all the rest in its pool for ever, and buys the first ones for the creator with the
    ///   coins left after the price.
    /// @param price what the service that shows the token asks, in the coin of the network. It can be 0: the contract itself asks for nothing
    /// @param payTo who receives this price
    function launch(Want calldata w, uint256 price, address payTo) external payable alone returns (address token, uint256 bought) {
        _words(w.name, 1, 40);
        _words(w.symbol, 1, 12);
        _words(w.uri, 0, 200);
        if (msg.value < price) revert NotPaid();
        if (address(bytes20(w.salt)) != msg.sender) revert BadAddress();
        token = address(new FortToken{salt: w.salt}(w.name, w.symbol, w.uri));
        if (uint160(token) >> 144 != MARK) revert BadAddress();
        _share(token, w);
        (address pool, uint128 liquidity) = _open(token, w.size, 1e27 - _aside(token, w.asides));
        places[token] = Place(msg.sender, pool, w.size, w.back, 0, 0, liquidity);
        all.push(token);
        uint256 spent = msg.value - price;
        if (spent != 0) {
            wrapped.deposit{value: spent}();
            bought = _buy(pool, w.until == 0 ? msg.sender : address(this), spent, LAST);
            if (bought > MOST_FIRST) revert TooMuch();
        }
        emit Launched(token, msg.sender, pool, w.name, w.symbol, w.uri, spent, bought, w.until);
        if (w.until != 0) _keep(token, bought, w);
        _rules(token, pool, w); // the last thing: the first purchase of the creator does not follow them, those of all the others do
        if (price != 0) {
            emit Paid(token, payTo, price);
            _send(payTo, price);
        }
    }

    function _words(string calldata s, uint256 least, uint256 most) internal pure {
        uint256 n = bytes(s).length;
        if (n < least || n > most) revert BadWords();
    }

    /// what all the tokens are worth at the first second: about 1, 2, 3, 6, 12 or 30 coins. The ticks and the exact prices of Uniswap
    function _start(uint8 size) internal pure returns (int24, uint160) {
        if (size == 0) return (207200, 2500031419217008302293562112940196);
        if (size == 1) return (200400, 1779478419032188924193855251423147);
        if (size == 2) return (196200, 1442432316961625490732652291379981);
        if (size == 3) return (189400, 1026697968360616260456004021582340);
        if (size == 4) return (182400, 723514490590902422466588638939286);
        if (size == 5) return (173200, 456753369703717676765742555242947);
        revert BadSize();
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

    /// what is set aside goes in the token locker, and nothing of it leaves for thirty days
    function _aside(address token, Aside[] calldata list) internal returns (uint256 amount) {
        uint256 n = list.length;
        if (n == 0) return 0;
        if (n > MOST_ASIDES) revert TooMuch();
        ILocker.Plan[] memory plans = new ILocker.Plan[](n);
        uint256 sum;
        for (uint256 i; i < n; i++) {
            Aside calldata a = list[i];
            if (a.from < block.timestamp + LEAST_WAIT) revert BadDate();
            sum += a.part;
            plans[i] = ILocker.Plan(a.to, uint128(uint256(a.part) * 1e23), a.from, a.until, a.parts, 0, false);
        }
        if (sum > MOST_ASIDE) revert TooMuch();
        amount = sum * 1e23;
        FortToken(token).approve(address(locker), amount);
        emit SetAside(token, locker.lock(token, plans, ILocker.Price(address(0), 0, address(0))), n, amount);
    }

    /// the pool, with these tokens in it, in the name of this contract
    function _open(address token, uint8 size, uint256 amount) internal returns (address pool, uint128 liquidity) {
        (int24 high, uint160 start) = _start(size);
        liquidity = uint128((amount << 96) / (start - BOTTOM));
        pool = factory.createPool(address(wrapped), token, FEE); // refused when somebody made it before, at another price: another salt is enough
        IPool(pool).initialize(start);
        waiting = pool;
        IPool(pool).mint(address(this), LOW, high, liquidity, abi.encode(token));
        waiting = address(0);
        uint256 dust = FortToken(token).balanceOf(address(this));
        if (dust != 0) FortToken(token).burn(dust); // a few billionths of a token, lost in the rounding
    }

    /// buys in a pool with the wrapped coins that are here
    function _buy(address pool, address to, uint256 coins, uint160 limit) internal returns (uint256 bought) {
        waiting = pool;
        (, int256 out) = IPool(pool).swap(to, true, int256(coins), limit, "");
        waiting = address(0);
        bought = uint256(-out);
    }

    /// the first purchase goes in the token locker, in the name of the creator, and leaves on its dates only
    function _keep(address token, uint256 amount, Want calldata w) internal {
        if (amount == 0) revert BadDate();
        FortToken(token).approve(address(locker), amount);
        ILocker.Plan[] memory plans = new ILocker.Plan[](1);
        plans[0] = ILocker.Plan(msg.sender, uint128(amount), w.from == 0 ? w.until : w.from, w.until, w.parts, 0, false);
        locker.lock(token, plans, ILocker.Price(address(0), 0, address(0)));
    }

    /// the rules of the first minutes, written in the token for good
    function _rules(address token, address pool, Want calldata w) internal {
        uint256 opens = w.opens > block.timestamp ? w.opens : block.timestamp;
        if (opens > block.timestamp + 7 days) revert BadDate();
        if (w.calm > 1 days || (w.calm == 0 ? w.most != 0 : w.most < 10 || w.most > 500)) revert BadRule();
        FortToken(token).begin(pool, uint40(opens), uint40(opens + w.calm), w.most);
        emit Rules(token, w.size, uint40(opens), uint40(opens + w.calm), w.most, w.back);
    }

    /// the pool asks for the tokens that were promised to it. It is the second one of the two
    function uniswapV3MintCallback(uint256 owed0, uint256 owed1, bytes calldata data) external {
        if (msg.sender != waiting || owed0 != 0) revert NotAllowed();
        FortToken(abi.decode(data, (address))).transfer(msg.sender, owed1);
    }

    /// the pool asks for the coins of a purchase
    function uniswapV3SwapCallback(int256 delta0, int256, bytes calldata) external {
        if (msg.sender != waiting || delta0 <= 0) revert NotAllowed();
        if (!wrapped.transfer(msg.sender, uint256(delta0))) revert Failed();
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
        if (p.pool == address(0)) revert Unknown();
        (int24 high,) = _start(p.size);
        IPool(p.pool).burn(LOW, high, 0); // takes nothing out: the pool only counts what it owes
        (uint128 coins, uint128 tokens) = IPool(p.pool).collect(address(this), LOW, high, type(uint128).max, type(uint128).max);
        if (tokens != 0) FortToken(token).burn(tokens);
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
        if (out != 0) FortToken(token).burn(uint256(-out));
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
        if (token != address(0)) _collect(token);
        emit Passed(token, share, _at(token, share), msg.sender);
        if (token == address(0)) treasury = msg.sender;
        else people[token][share].to = msg.sender;
        delete offered[token][share];
    }

    /// @notice Whoever receives a share gives it up, for good: from now on, it buys the token back.
    function giveUp(address token, uint256 share) external alone {
        if (token == address(0) || msg.sender != _at(token, share)) revert NotAllowed();
        _collect(token);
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

    /// @notice Who shares what the creators of this token receive.
    function sharesOf(address token) external view returns (Share[] memory) {
        return people[token];
    }

    /// only the wrapped coin sends coins here, when it is unwrapped
    receive() external payable {
        if (msg.sender != address(wrapped)) revert NotAllowed();
    }
}
