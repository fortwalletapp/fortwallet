// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: payments by post (X)
/// @notice Does two things, and nothing else.
///   1. Money for an X account that has no wallet yet. Anyone can lock money for an X account, known by its number (a
///      handle can change hands, the number cannot). Its owner links the account to a wallet in Fort Wallet, then claims
///      the money. The sender can take it back during the first hour, and again after 30 days.
///   2. Payments ordered by a post, only for people who switched this on themselves. For each token they set the most that
///      one payment and one day can take, and an end date. Tokens stay in their own wallet (an ordinary ERC-20
///      permission); only the network's coin has to be put in a pocket here, and comes back at any time.
/// @dev Who can do what:
///   - `attester` is a key of Fort Wallet's server. It states "this X account belongs to this wallet" and "this post orders
///     this payment". This is the part people have to trust. A stolen attester key could misdirect money, so its reach is
///     bounded by each person's own limits, by a cap per payment, by a daily budget for everything it can release at once
///     (per token), and by a wait of 24 hours for larger claims, during which the sender can take the money back.
///   - `owner` can pause, choose the tokens and their caps, and replace the attester after 48 hours. It can never move money.
///     While the contract is paused, or while the attester is being replaced, every sender can take their money back.
///   - `guard` can only pause.
///   - Nothing here can be upgraded. Taking money back, stopping and withdrawing always work, even when paused.
///   Only plain tokens may be switched on: no fee on transfer, no rebasing.
///   NOT AUDITED YET.
contract FortXPay {
    uint256 public constant REGRET = 1 hours; // the sender can change their mind
    uint256 public constant HOLD = 30 days; // then the sender can take back what nobody claimed
    uint256 public constant CLAIM_WAIT = 24 hours; // larger claims wait
    uint256 public constant ATTESTER_WAIT = 48 hours; // before a new attester counts
    uint256 public constant SIGNATURE_LIFE = 1 hours; // the longest life of a statement of the attester
    uint256 public constant AUTO_LIFE = 366 days; // the longest life of a person's permission

    uint8 internal constant WAITING = 1;
    uint8 internal constant CLAIMED = 2; // claimed, in its 24 hours
    uint8 internal constant PAID = 3;
    uint8 internal constant BACK = 4;

    /// least, each: the least and the most that one deposit can be (`each` also bounds a payment ordered by a post).
    /// instant: a claim up to this amount is paid at once. daily: the most the attester's statements can release at once in
    /// 24 hours, all people together.
    struct Cap {
        bool on;
        uint128 least;
        uint128 each;
        uint128 instant;
        uint128 daily;
    }

    struct Budget {
        uint128 used;
        uint64 since;
    }

    struct Deposit {
        address sender;
        uint64 xId;
        uint8 state;
        address token; // address(0): the network's coin
        uint64 since;
        uint128 amount;
        uint64 readyAt; // of a claim in its 24 hours
        uint32 round; // the attester's round that accepted this claim
        address claimTo;
        uint64 signedUntil; // a newer statement can replace a claim in its 24 hours, an older one cannot
    }

    struct Auto {
        uint128 each;
        uint128 daily;
        uint128 used; // in the 24 hours that began at `since`
        uint64 since;
        uint64 until;
        uint64 xId; // only posts of this X account count
    }

    struct Order {
        address from;
        uint64 fromX;
        address to; // address(0): the X account `toX` has no wallet yet, the money waits here
        uint64 toX;
        address token;
        uint256 amount;
        uint64 post;
        uint256 deadline;
    }

    bytes32 internal constant CLAIM_TYPE = keccak256("Claim(uint64 xId,address to,uint256 deadline)");
    bytes32 internal constant PAY_TYPE =
        keccak256("Pay(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)");
    bytes32 internal immutable DOMAIN;
    uint256 internal immutable CHAIN;

    address public owner;
    address public nextOwner;
    address public attester;
    address public nextAttester;
    uint64 public nextAttesterAt;
    uint32 public round; // grows each time the attester changes: claims accepted by the previous one no longer count
    address public guard;
    bool public paused;
    uint256 internal locked = 1;

    uint256 public count; // deposits are numbered 1, 2, 3...
    mapping(uint256 => Deposit) internal deposits;
    mapping(address => Cap) public caps;
    mapping(address => Budget) internal budgets;
    mapping(address => mapping(address => Auto)) public autos; // person => token
    mapping(address => uint256) public pocket; // person => coin kept here for automatic payments
    mapping(uint64 => bool) public postDone; // one automatic payment per post, for ever

    event Deposited(uint256 indexed id, address indexed sender, uint64 indexed xId, address token, uint256 amount, uint64 post);
    event ClaimStarted(uint256 indexed id, uint64 indexed xId, address indexed to, uint256 readyAt);
    event Claimed(uint256 indexed id, uint64 indexed xId, address indexed to, address token, uint256 amount);
    event TakenBack(uint256 indexed id, address indexed sender, address token, uint256 amount);
    event Paid(address indexed from, address indexed to, uint64 indexed post, uint64 fromX, uint64 toX, address token, uint256 amount);
    event AutoSet(address indexed person, address indexed token, uint64 xId, uint256 each, uint256 daily, uint256 until);
    event AutoStopped(address indexed person, address indexed token);
    event PocketIs(address indexed person, uint256 amount);
    event CapSet(address indexed token, bool on, uint256 least, uint256 each, uint256 instant, uint256 daily);
    event PausedIs(bool on);
    event AttesterProposed(address attester, uint256 readyAt);
    event AttesterIs(address attester, uint256 round);
    event GuardIs(address guard);
    event OwnerProposed(address owner);
    event OwnerIs(address owner);

    error Closed(); // paused, or no attester
    error Reentered();
    error NotAllowed();
    error TokenOff();
    error BadAmount();
    error BadAccount();
    error BadSignature();
    error BadToken();
    error NotWaiting();
    error TooEarly();
    error PostDone();
    error AutoOff();
    error OverLimit();
    error Busy(); // the attester's daily budget is used up: confirm the payment yourself
    error TransferFailed();

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    modifier open() {
        if (paused || attester == address(0)) revert Closed();
        _;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAllowed();
        _;
    }

    constructor(address owner_, address attester_, address guard_) {
        if (owner_ == address(0) || attester_ == address(0)) revert BadAccount();
        owner = owner_;
        attester = attester_;
        guard = guard_;
        CHAIN = block.chainid;
        DOMAIN = _domain();
        emit OwnerIs(owner_);
        emit AttesterIs(attester_, 0);
        emit GuardIs(guard_);
    }

    // ------------------------------------------------------------------ money for an X account

    /// @notice Lock money for an X account. `post` is the number of the post that asked for it (information only).
    function deposit(uint64 xId, address token, uint256 amount, uint64 post) external payable open lock returns (uint256 id) {
        _checkDeposit(xId, token, amount);
        if (token == address(0)) {
            if (msg.value != amount) revert BadAmount();
        } else {
            if (msg.value != 0) revert BadAmount();
            _pull(token, msg.sender, amount);
        }
        id = _hold(msg.sender, xId, token, amount, post);
    }

    /// @notice The wallet `to`, which the attester says belongs to the X account `xId`, receives the money that waits for it.
    ///         Small amounts arrive at once; larger ones, or past the day's budget, after 24 hours with finish().
    ///         Anyone may send this transaction: the money can only go to `to`.
    function claim(uint256[] calldata ids, uint64 xId, address to, uint256 deadline, bytes calldata signature) external open lock {
        _checkSignature(keccak256(abi.encode(CLAIM_TYPE, xId, to, deadline)), deadline, signature);
        if (to == address(0) || to == address(this)) revert BadAccount();
        uint256 done;
        for (uint256 i; i < ids.length; i++) {
            Deposit storage d = deposits[ids[i]];
            uint8 s = _state(d);
            // Skipped, not refused: a sender who takes one deposit back cannot block the others.
            // A claim in its 24 hours can be replaced when the X account was linked to another wallet meanwhile (for
            // example its owner took it back from a thief): the newer statement wins and the 24 hours start again.
            // Once they are over, nobody can change it.
            bool newer = s == CLAIMED && block.timestamp < d.readyAt && to != d.claimTo && deadline > d.signedUntil;
            if (d.xId != xId || !(s == WAITING || newer)) continue;
            done += 1;
            Cap storage c = caps[d.token];
            if (s == WAITING && d.amount <= c.instant && _release(d.token, d.amount, c.daily)) {
                d.state = PAID;
                emit Claimed(ids[i], xId, to, d.token, d.amount);
                _pay(d.token, to, d.amount);
            } else {
                d.state = CLAIMED;
                d.claimTo = to;
                d.readyAt = uint64(block.timestamp + CLAIM_WAIT);
                d.round = round;
                d.signedUntil = uint64(deadline);
                emit ClaimStarted(ids[i], xId, to, block.timestamp + CLAIM_WAIT);
            }
        }
        if (done == 0) revert NotWaiting();
    }

    /// @notice Pays a larger claim once its 24 hours are over. Anyone may send it.
    function finish(uint256 id) external open lock {
        Deposit storage d = deposits[id];
        if (_state(d) != CLAIMED) revert NotWaiting();
        if (block.timestamp < d.readyAt) revert TooEarly();
        d.state = PAID;
        emit Claimed(id, d.xId, d.claimTo, d.token, d.amount);
        _pay(d.token, d.claimTo, d.amount);
    }

    /// @notice The sender takes the money back: during the first hour, after 30 days if nobody claimed it, during the 24
    ///         hours of a larger claim, and at any time while the contract is paused or the attester is being replaced.
    function takeBack(uint256 id) external lock {
        Deposit storage d = deposits[id];
        if (msg.sender != d.sender) revert NotAllowed();
        uint8 s = _state(d);
        bool trouble = paused || attester == address(0) || nextAttester != address(0);
        if (s == WAITING) {
            if (!trouble && block.timestamp > d.since + REGRET && block.timestamp < d.since + HOLD) revert TooEarly();
        } else if (s == CLAIMED) {
            if (!trouble && block.timestamp >= d.readyAt) revert NotWaiting(); // it belongs to the recipient now
        } else {
            revert NotWaiting();
        }
        d.state = BACK;
        emit TakenBack(id, d.sender, d.token, d.amount);
        _pay(d.token, d.sender, d.amount);
    }

    // ------------------------------------------------------------------ payments ordered by a post

    /// @notice Let posts of your X account `xId` pay by themselves: at most `each` per payment and `daily` per 24 hours, until
    ///         `until`. For a token, also give this contract an ERC-20 permission: its amount is the most that can ever
    ///         leave. For the coin, the money sent with this call goes to your pocket here, and is the most that can leave.
    function setAuto(address token, uint64 xId, uint128 each, uint128 daily, uint64 until) external payable open lock {
        Cap storage c = caps[token];
        if (!c.on) revert TokenOff();
        if (each == 0 || each > daily || each > c.each) revert BadAmount();
        if (xId == 0 || until <= block.timestamp || until > block.timestamp + AUTO_LIFE) revert BadAccount();
        if (token == address(0)) {
            _fill(msg.value);
        } else if (msg.value != 0) {
            revert BadAmount();
        }
        autos[msg.sender][token] = Auto({each: each, daily: daily, used: 0, since: uint64(block.timestamp), until: until, xId: xId});
        emit AutoSet(msg.sender, token, xId, each, daily, until);
    }

    /// @notice Put more coin in your pocket.
    function fill() external payable open lock {
        _fill(msg.value);
    }

    /// @notice Take coin out of your pocket.
    function takeOut(uint256 amount) external lock {
        _takeOut(amount);
    }

    /// @notice Stop at once for these tokens. For the coin, the whole pocket comes back.
    function stopAuto(address[] calldata tokens) external lock {
        for (uint256 i; i < tokens.length; i++) {
            delete autos[msg.sender][tokens[i]];
            emit AutoStopped(msg.sender, tokens[i]);
            if (tokens[i] == address(0) && pocket[msg.sender] > 0) _takeOut(pocket[msg.sender]);
        }
    }

    /// @notice A payment ordered by a post, within the limits its author signed. Anyone may send it.
    function pay(Order calldata o, bytes calldata signature) external open lock returns (uint256 id) {
        bytes32 h = keccak256(abi.encode(PAY_TYPE, o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline));
        _checkSignature(h, o.deadline, signature);
        if (o.post == 0 || postDone[o.post]) revert PostDone();
        postDone[o.post] = true;

        Auto storage a = autos[o.from][o.token];
        if (block.timestamp > a.until || a.xId != o.fromX || o.fromX == 0) revert AutoOff();
        if (block.timestamp >= a.since + 1 days) {
            a.since = uint64(block.timestamp);
            a.used = 0;
        }
        if (o.amount > a.each || a.used + o.amount > a.daily) revert OverLimit();
        a.used += uint128(o.amount);
        _checkDeposit(o.toX, o.token, o.amount);
        if (!_release(o.token, o.amount, caps[o.token].daily)) revert Busy();
        if (o.token == address(0)) {
            if (pocket[o.from] < o.amount) revert OverLimit();
            pocket[o.from] -= o.amount;
            emit PocketIs(o.from, pocket[o.from]);
        }

        if (o.to == address(0)) {
            if (o.token != address(0)) _pull(o.token, o.from, o.amount);
            id = _hold(o.from, o.toX, o.token, o.amount, o.post);
        } else {
            if (o.to == address(this) || o.to == o.token) revert BadAccount();
            if (o.token == address(0)) _pay(o.token, o.to, o.amount);
            else _call(o.token, abi.encodeCall(IToken.transferFrom, (o.from, o.to, o.amount))); // straight from wallet to wallet
        }
        emit Paid(o.from, o.to, o.post, o.fromX, o.toX, o.token, o.amount);
    }

    // ------------------------------------------------------------------ reading

    function depositOf(uint256 id) external view returns (Deposit memory d) {
        d = deposits[id];
        d.state = _state(deposits[id]);
    }

    function depositsOf(uint256[] calldata ids) external view returns (Deposit[] memory list) {
        list = new Deposit[](ids.length);
        for (uint256 i; i < ids.length; i++) {
            list[i] = deposits[ids[i]];
            list[i].state = _state(deposits[ids[i]]);
        }
    }

    /// @notice What the attester's statements can still release at once now, for this token.
    function budgetLeft(address token) external view returns (uint256) {
        uint256 daily = caps[token].daily;
        uint256 used = _used(token, daily);
        return used >= daily ? 0 : daily - used;
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain();
    }

    // ------------------------------------------------------------------ owner

    function setCaps(address[] calldata tokens, Cap[] calldata list) external onlyOwner {
        if (tokens.length != list.length) revert BadAmount();
        for (uint256 i; i < tokens.length; i++) {
            Cap calldata c = list[i];
            if (tokens[i] != address(0) && tokens[i].code.length == 0) revert BadToken();
            if (c.least > c.each || c.instant > c.each || c.each > c.daily) revert BadAmount();
            caps[tokens[i]] = c;
            emit CapSet(tokens[i], c.on, c.least, c.each, c.instant, c.daily);
        }
    }

    function pause() external {
        if (msg.sender != owner && msg.sender != guard) revert NotAllowed();
        paused = true;
        emit PausedIs(true);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit PausedIs(false);
    }

    function setGuard(address guard_) external onlyOwner {
        guard = guard_;
        emit GuardIs(guard_);
    }

    /// @notice Stop trusting the current attester now. Claims it accepted and that are still in their 24 hours no longer count.
    function dropAttester() external onlyOwner {
        attester = address(0);
        round += 1;
        emit AttesterIs(address(0), round);
    }

    /// @notice A new attester counts after 48 hours; meanwhile every sender can take their money back.
    function proposeAttester(address next) external onlyOwner {
        nextAttester = next; // address(0): change of mind
        nextAttesterAt = uint64(block.timestamp + ATTESTER_WAIT);
        emit AttesterProposed(next, nextAttesterAt);
    }

    function acceptAttester() external onlyOwner {
        if (nextAttester == address(0)) revert BadAccount();
        if (block.timestamp < nextAttesterAt) revert TooEarly();
        attester = nextAttester;
        nextAttester = address(0);
        round += 1;
        emit AttesterIs(attester, round);
    }

    function proposeOwner(address next) external onlyOwner {
        nextOwner = next;
        emit OwnerProposed(next);
    }

    function acceptOwner() external {
        if (msg.sender != nextOwner) revert NotAllowed();
        owner = nextOwner;
        nextOwner = address(0);
        emit OwnerIs(owner);
    }

    // ------------------------------------------------------------------ inside

    function _state(Deposit storage d) internal view returns (uint8) {
        return d.state == CLAIMED && d.round != round ? WAITING : d.state;
    }

    function _checkDeposit(uint64 xId, address token, uint256 amount) internal view {
        Cap storage c = caps[token];
        if (!c.on) revert TokenOff();
        if (amount == 0 || amount > c.each) revert BadAmount();
        if (xId == 0) revert BadAccount();
    }

    function _hold(address sender, uint64 xId, address token, uint256 amount, uint64 post) internal returns (uint256 id) {
        if (amount < caps[token].least) revert BadAmount(); // no dust in the list of what waits for someone
        id = ++count;
        Deposit storage d = deposits[id];
        d.sender = sender;
        d.xId = xId;
        d.state = WAITING;
        d.token = token;
        d.since = uint64(block.timestamp);
        d.amount = uint128(amount); // at most Cap.each, a uint128
        emit Deposited(id, sender, xId, token, amount, post);
    }

    /// What was released in the last 24 hours, falling back to zero little by little.
    function _used(address token, uint256 daily) internal view returns (uint256) {
        Budget storage b = budgets[token];
        uint256 back = (daily * (block.timestamp - b.since)) / 1 days;
        return b.used > back ? b.used - back : 0;
    }

    function _release(address token, uint256 amount, uint256 daily) internal returns (bool) {
        uint256 used = _used(token, daily) + amount;
        if (used > daily) return false;
        budgets[token] = Budget(uint128(used), uint64(block.timestamp));
        return true;
    }

    function _fill(uint256 amount) internal {
        if (!caps[address(0)].on) revert TokenOff();
        if (amount == 0) return;
        pocket[msg.sender] += amount;
        emit PocketIs(msg.sender, pocket[msg.sender]);
    }

    function _takeOut(uint256 amount) internal {
        if (amount == 0 || amount > pocket[msg.sender]) revert BadAmount();
        pocket[msg.sender] -= amount;
        emit PocketIs(msg.sender, pocket[msg.sender]);
        _pay(address(0), msg.sender, amount);
    }

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FortXPay"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function _checkSignature(bytes32 what, uint256 deadline, bytes calldata signature) internal view {
        if (block.timestamp > deadline || deadline > block.timestamp + SIGNATURE_LIFE || signature.length != 65) revert BadSignature();
        bytes32 r = bytes32(signature[:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        // only the low half of s: one statement, one signature
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) revert BadSignature();
        address signer = ecrecover(keccak256(abi.encodePacked("\x19\x01", domainSeparator(), what)), v, r, s);
        if (signer == address(0) || signer != attester) revert BadSignature();
    }

    function _pull(address token, address from, uint256 amount) internal {
        uint256 before = IToken(token).balanceOf(address(this));
        _call(token, abi.encodeCall(IToken.transferFrom, (from, address(this), amount)));
        if (IToken(token).balanceOf(address(this)) != before + amount) revert BadToken(); // fee on transfer, or worse
    }

    function _pay(address token, address to, uint256 amount) internal {
        if (token != address(0)) return _call(token, abi.encodeCall(IToken.transfer, (to, amount)));
        bool ok;
        assembly {
            ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
        }
        if (!ok) revert TransferFailed();
    }

    /// Tokens that answer nothing (USDT on Ethereum) are accepted; "false", an error, or no contract at all are not.
    function _call(address token, bytes memory data) internal {
        (bool ok, bytes memory answer) = token.call(data);
        if (!ok || (answer.length == 0 ? token.code.length == 0 : !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
