// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface ILockToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: tokens locked until a date, or let go little by little
/// @notice What is locked here leaves on the dates written on the first day, and goes to the person written there. Nobody can take it out before:
///   there is no owner, no pause, no upgrade and no emergency exit, not even for Fort Wallet. The dates of a lock can only be moved later.
/// @dev One contract for every lock, so that anyone can recognise it by its address. What each lock counts is what really arrived, so the locks of a
///   token never use one another's tokens. Anyone may call `claim`: it always pays the person of the lock.
///   Do not lock a token whose balances change by themselves (stETH, aTokens, Ampleforth): what it earns would stay here for good.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortLock {
    struct Lock {
        address token;
        uint64 from; // nothing leaves before this moment
        uint32 parts; // in how many equal parts the tokens leave between `from` and `until`. 0: second by second
        address to; // who receives
        uint64 until; // from this moment on, everything can leave
        bool fixedTo; // who receives can never change
        uint128 amount; // what was locked
        uint128 claimed; // what has left
        address by; // who locked it
        uint64 made; // when
        uint32 first; // what leaves at once on `from`, in billionths of the amount
    }

    /// what someone asks for one person. from == until: everything at once, on that day
    struct Plan {
        address to;
        uint128 amount;
        uint64 from;
        uint64 until;
        uint32 parts;
        uint32 first;
        bool fixedTo;
    }

    /// what the service that shows the lock asks for it. The person who locks signs all three. address(0): the coin of the network
    struct Price {
        address token;
        uint256 amount;
        address to;
    }

    uint256 public constant LONGEST = 36525 days; // a hundred years: a date in milliseconds instead of seconds would lock for ever
    uint256 internal constant WHOLE = 1e9;

    Lock[] internal all;
    mapping(address => uint256) public held; // token -> what the locks of this token still have to pay
    mapping(uint256 => address) public offered; // lock -> who may take the place of the person who receives
    uint256 internal busy = 1;

    event Locked(uint256 indexed id, address indexed token, address indexed to, address by, uint256 amount, uint64 from, uint64 until, uint32 parts, uint32 first, bool fixedTo);
    event Paid(uint256 indexed id, address indexed token, address indexed to, uint256 amount);
    event Claimed(uint256 indexed id, address indexed to, uint256 amount);
    event Extended(uint256 indexed id, uint64 from, uint64 until);
    event Offered(uint256 indexed id, address indexed to);
    event Moved(uint256 indexed id, address indexed from, address indexed to);

    error Reentered();
    error BadPlan();
    error BadDate();
    error BadAmount();
    error NotPaid(); // the price did not come
    error NotAllowed(); // this person cannot do this
    error NothingYet();
    error TransferFailed();

    modifier alone() {
        if (busy != 1) revert Reentered();
        busy = 2;
        _;
        busy = 1;
    }

    // ---------------------------------------------------------------- lock

    /// @notice Locks a token, for one person or for several, each with their own dates. All of it, or nothing.
    /// @param price what the service asks. The amount can be 0: the contract itself asks for nothing
    /// @return id the number of the first lock. The others follow, in the order of the list
    /// @dev This contract must be allowed to move the sum of the amounts, and the price when it is a token. Tokens only ever move out of the account
    ///   that calls: an approval given to this contract cannot be used by anybody else. A contract can call it too (the creation of a token, for example).
    function lock(address token, Plan[] calldata plans, Price calldata price) external payable alone returns (uint256 id) {
        uint256 n = plans.length;
        if (n == 0) revert BadPlan();
        uint256 sum;
        for (uint256 i; i < n; i++) sum += _checked(token, plans[i]);
        id = all.length;
        _charge(id, price);
        uint256 came = _pull(token, sum);
        held[token] += came;
        uint256 left = came;
        for (uint256 i; i < n; i++) {
            Plan calldata p = plans[i];
            uint256 part = i == n - 1 ? left : (came * p.amount) / sum; // a token that keeps a part of each transfer: everyone loses the same share
            if (part == 0) revert BadAmount();
            left -= part;
            bool once = p.from == p.until;
            Lock memory l = Lock(token, p.from, once ? 0 : p.parts, p.to, p.until, p.fixedTo, uint128(part), 0, msg.sender, uint64(block.timestamp), once ? 0 : p.first);
            all.push(l);
            emit Locked(id + i, token, p.to, msg.sender, part, p.from, p.until, l.parts, l.first, p.fixedTo);
        }
    }

    function _checked(address token, Plan calldata p) internal view returns (uint256) {
        if (p.to == address(0) || p.to == address(this) || p.to == token || p.first > WHOLE) revert BadPlan();
        if (p.amount == 0) revert BadAmount();
        _dates(p.from, p.until);
        return p.amount;
    }

    function _dates(uint64 from, uint64 until) internal view {
        if (from > until || until <= block.timestamp || until > block.timestamp + LONGEST) revert BadDate();
    }

    function _charge(uint256 id, Price calldata price) internal {
        if (msg.value != (price.token == address(0) ? price.amount : 0)) revert NotPaid();
        if (price.amount == 0) return;
        if (price.to == address(0)) revert NotPaid();
        emit Paid(id, price.token, price.to, price.amount);
        if (!(price.token == address(0) ? _sendCoin(price.to, price.amount) : _call(price.token, abi.encodeCall(ILockToken.transferFrom, (msg.sender, price.to, price.amount))))) revert NotPaid();
    }

    // ---------------------------------------------------------------- let go

    /// @notice What has been let go at a given moment since the first day, whether it was taken or not.
    function released(uint256 id, uint256 when) public view returns (uint256) {
        return _released(all[id], when);
    }

    /// @notice What the person of this lock can receive now.
    function due(uint256 id) public view returns (uint256) {
        return _due(all[id]);
    }

    function _released(Lock memory l, uint256 when) internal pure returns (uint256) {
        if (when < l.from) return 0;
        if (when >= l.until) return l.amount;
        uint256 start = (uint256(l.amount) * l.first) / WHOLE;
        uint256 rest = l.amount - start;
        uint256 past = when - l.from;
        uint256 whole = l.until - l.from;
        if (l.parts == 0) return start + (rest * past) / whole;
        return start + (rest * ((past * l.parts) / whole)) / l.parts;
    }

    function _due(Lock memory l) internal view returns (uint256) {
        uint256 r = _released(l, block.timestamp);
        return r > l.claimed ? r - l.claimed : 0; // less than what was already taken: the dates were moved later
    }

    /// @notice Sends what is due to the person of the lock. Anyone may ask for it.
    /// @param most type(uint256).max: all of it. Less, for the tokens that refuse large transfers: only the person of the lock can ask for that
    function claim(uint256 id, uint256 most) external alone returns (uint256 amount) {
        amount = _claim(id, most);
        if (amount == 0) revert NothingYet();
    }

    /// @notice The same for several locks. Those that have nothing due are passed over.
    function claimMany(uint256[] calldata ids) external alone {
        uint256 sum;
        for (uint256 i; i < ids.length; i++) sum += _claim(ids[i], type(uint256).max);
        if (sum == 0) revert NothingYet();
    }

    function _claim(uint256 id, uint256 most) internal returns (uint256 amount) {
        Lock storage s = all[id];
        Lock memory l = s;
        amount = _due(l);
        if (amount > most) {
            if (msg.sender != l.to) revert NotAllowed(); // else a stranger could cut someone's tokens into crumbs
            amount = most;
        }
        uint256 here = ILockToken(l.token).balanceOf(address(this));
        if (amount > here) amount = here; // a token whose balances shrink by themselves: what is there, the rest stays due
        if (amount == 0) return 0;
        s.claimed = l.claimed + uint128(amount);
        held[l.token] -= amount;
        emit Claimed(id, l.to, amount);
        if (!_call(l.token, abi.encodeCall(ILockToken.transfer, (l.to, amount)))) revert TransferFailed();
    }

    // ---------------------------------------------------------------- what the person who receives can change

    /// @notice Moves the dates later, never sooner. Only the person who receives can do it. It works after the end too, as long as something is left.
    function extend(uint256 id, uint64 from, uint64 until) external alone {
        Lock storage l = all[id];
        if (msg.sender != l.to) revert NotAllowed();
        if (from < l.from || until < l.until || (from == l.from && until == l.until)) revert BadDate();
        _dates(from, until);
        if (l.claimed == l.amount) revert NothingYet();
        l.from = from;
        l.until = until;
        emit Extended(id, from, until);
    }

    /// @notice Offers one's place to another address, which has to accept it: a wrong address changes nothing. address(0) takes the offer back.
    function offer(uint256 id, address to) external alone {
        Lock storage l = all[id];
        if (msg.sender != l.to || l.fixedTo) revert NotAllowed();
        if (to == address(this) || to == l.token) revert BadPlan();
        offered[id] = to;
        emit Offered(id, to);
    }

    /// @notice Takes the place that was offered: what is not claimed yet goes to the new person.
    function accept(uint256 id) external alone {
        if (msg.sender != offered[id] || msg.sender == address(0)) revert NotAllowed();
        delete offered[id];
        emit Moved(id, all[id].to, msg.sender);
        all[id].to = msg.sender;
    }

    // ---------------------------------------------------------------- read

    /// @notice How many locks were ever made here.
    function count() external view returns (uint256) {
        return all.length;
    }

    function get(uint256 id) external view returns (Lock memory) {
        return all[id];
    }

    /// @notice Up to `n` locks from the number `start`.
    function list(uint256 start, uint256 n) external view returns (Lock[] memory out) {
        uint256 end = start + n > all.length ? all.length : start + n;
        out = new Lock[](end > start ? end - start : 0);
        for (uint256 i; i < out.length; i++) out[i] = all[start + i];
    }

    // ---------------------------------------------------------------- tokens

    /// always from the account that calls. Some tokens keep a part of each transfer: only what arrived counts
    function _pull(address token, uint256 amount) internal returns (uint256 came) {
        uint256 before = ILockToken(token).balanceOf(address(this));
        if (!_call(token, abi.encodeCall(ILockToken.transferFrom, (msg.sender, address(this), amount)))) revert TransferFailed();
        came = ILockToken(token).balanceOf(address(this)) - before;
        if (came == 0 || came > type(uint128).max) revert BadAmount();
    }

    /// a token can answer true, or nothing at all when it is a contract. Anything else is a refusal
    function _call(address token, bytes memory data) internal returns (bool ok) {
        bytes memory answer;
        (ok, answer) = token.call(data);
        if (ok) ok = answer.length == 0 ? token.code.length != 0 : (answer.length >= 32 && abi.decode(answer, (uint256)) == 1);
    }

    function _sendCoin(address to, uint256 amount) internal returns (bool ok) {
        assembly {
            ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
        }
    }
}
