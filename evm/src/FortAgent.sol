// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IAgentToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// @title Fort Wallet: the pocket of an agent
/// @notice Somebody lets an agent, a program, pay in their name. The agent never holds the key of their wallet: it holds a key of its own, which opens this contract and
///   nothing else, and only so far. The person who opened it, its owner, writes here, for each money, the most that one payment takes and the most that all of
///   them take in any 24 hours. They can also write that it pays only the people of a list, and until when.
///   Money leaves in four ways, and no other:
///   1. a payment signed by the agent, within all this;
///   2. an order of the owner, a payment that they decided in advance: this person, this amount, so many times, no more often than this. The agent only says when;
///   3. the network fee of 1 and 2. A contract cannot send a transaction by itself: anybody can bring to the network what the agent signed, and the pocket pays them
///      back in the same transaction. This fee is signed too, and below the most that the owner wrote;
///   4. to whoever the owner wants, at any moment.
///   The owner can stop it, give it another key, change its limits and its list, and take everything back, in one transaction each. Nobody else can: there is no
///   administrator, no upgrade, and Fort Wallet has no power here. At worst, somebody who steals the key of the agent takes what the agent could pay.
/// @dev Each pocket is a small copy (ERC-1167) of one contract that holds the code. Plain tokens only: with a fee on transfer, people receive a little less.
///   Everything here is public, as always on a blockchain: the limits, the list, who was paid.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortAgent {
    /// what the agent can pay in one money. address(0): the coin of the network
    struct Limit {
        address token;
        uint128 each; // the most that one payment takes. 0: the agent pays nothing in this money
        uint128 day; // the most that all of them take in any 24 hours, their network fees included
        uint128 fee; // the most that one payment gives to whoever brings it to the network
    }

    /// what the owner writes
    struct Rules {
        address agent; // the key of the agent. address(0): none
        uint40 until; // its last second. 0: no end
        bool listed; // it pays only the people of the list, and the owner
        Limit[] limits; // one line for each money that changes. The others stay as they are
        address[] add; // to the list
        address[] remove; // from the list
    }

    /// a payment that the owner decided in advance
    struct Order {
        address token;
        address to;
        uint128 amount;
        uint128 fee; // the most that each time gives to whoever brings it to the network
        uint40 from; // not before this moment
        uint40 every; // not sooner than this after the time before
        uint40 until; // not after this moment. 0: no end
        uint16 times; // so many times in all
    }

    /// what became of it
    struct Kept {
        Order order;
        uint16 done; // how many times it was paid
        uint40 last; // when, the last time
    }

    uint256 public constant STEP = 4 hours; // the 24 hours are counted in steps: the one that runs, and the six before it
    uint256 public constant LEAST_EVERY = 1 hours; // between two times of the same order
    uint256 public constant MOST = 50; // lines in one change, or orders in one call
    bytes32 internal constant PAY = keccak256("Pay(address token,address to,uint256 amount,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");
    bytes32 internal constant NOW = keccak256("Now(uint256 order,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");

    address public owner;
    address public agent;
    uint40 public until;
    bool public listed;
    bool public stopped;
    uint256 internal busy;
    mapping(address => Limit) public limits;
    mapping(address => bool) public list;
    mapping(address => mapping(uint256 => uint256)) internal paidAt; // money -> step -> what left
    mapping(bytes32 => bool) public used; // the number of a payment: each one works once
    Kept[] internal orders;

    event Changed(address indexed agent, uint40 until, bool listed);
    event Limited(address indexed token, uint128 each, uint128 day, uint128 fee);
    event Listed(address indexed who, bool yes);
    event Stopped(bool yes);
    event Paid(bytes32 indexed ref, address indexed token, address indexed to, uint256 amount, uint256 fee, address feeTo);
    event Ordered(uint256 indexed id, Order order);
    event Ran(uint256 indexed id, bytes32 indexed ref, uint16 done);
    event Cancelled(uint256 indexed id);
    event Taken(address indexed token, address indexed to, uint256 amount);

    error NotAllowed(); // only the owner can do this
    error IsStopped();
    error TooLate(); // this request is too old, or the time of the agent is over
    error TooEarly();
    error WasUsed();
    error BadSignature(); // it is not the key of the agent
    error BadAmount();
    error BadPerson();
    error BadOrder();
    error TooMany();
    error OverEach(); // more than one payment can take
    error OverDay(); // more than what is left for these 24 hours
    error FeeTooHigh();
    error NotListed();
    error TransferFailed();

    modifier alone() {
        if (busy == 2) revert NotAllowed();
        busy = 2;
        _;
        busy = 1;
    }

    modifier mine() {
        if (msg.sender != owner) revert NotAllowed();
        _;
    }

    /// the one that holds the code serves as a model, and is nobody's pocket
    constructor() {
        owner = address(1);
    }

    /// @notice Called once, by the contract that makes the pocket, in the same transaction.
    function begin(address owner_, Rules calldata rules, Order[] calldata first) external {
        if (owner != address(0) || owner_ == address(0)) revert NotAllowed();
        owner = owner_;
        _change(rules);
        if (first.length != 0) _order(first);
    }

    // ---------------------------------------------------------------- the agent

    /// @notice A payment that the agent signed. Anybody can bring it, and receives `fee`, in the same money. The agent can also bring it itself, without signature.
    /// @param ref any number that was never used here: it makes this payment work once
    function pay(address token, address to, uint256 amount, uint256 fee, address feeTo, bytes32 ref, uint256 deadline, bytes calldata signature) external alone {
        _signed(keccak256(abi.encode(PAY, token, to, amount, fee, feeTo, ref, deadline)), ref, deadline, signature);
        Limit storage l = limits[token];
        if (amount == 0) revert BadAmount();
        if (amount > l.each) revert OverEach();
        if (fee > l.fee) revert FeeTooHigh();
        if (listed && !list[to] && to != owner) revert NotListed();
        uint256 all = amount + fee;
        if (all + spent(token) > l.day) revert OverDay();
        paidAt[token][block.timestamp / STEP] += all;
        _pay(ref, token, to, amount, fee, feeTo);
    }

    /// @notice The agent says that the moment of an order has come. The person and the amount are those that the owner wrote, and so are the dates.
    function run(uint256 id, uint256 fee, address feeTo, bytes32 ref, uint256 deadline, bytes calldata signature) external alone {
        _signed(keccak256(abi.encode(NOW, id, fee, feeTo, ref, deadline)), ref, deadline, signature);
        if (id >= orders.length) revert BadOrder();
        Kept storage k = orders[id];
        Order storage o = k.order;
        if (k.done >= o.times) revert BadOrder(); // all its times are over, or it was cancelled
        if (block.timestamp < o.from || (k.done != 0 && block.timestamp < uint256(k.last) + o.every)) revert TooEarly();
        if (o.until != 0 && block.timestamp > o.until) revert TooLate();
        if (fee > o.fee) revert FeeTooHigh();
        (k.done, k.last) = (k.done + 1, uint40(block.timestamp));
        emit Ran(id, ref, k.done);
        _pay(ref, o.token, o.to, o.amount, fee, feeTo);
    }

    function _signed(bytes32 what, bytes32 ref, uint256 deadline, bytes calldata signature) internal {
        if (stopped) revert IsStopped();
        if (block.timestamp > deadline || (until != 0 && block.timestamp > until)) revert TooLate();
        if (used[ref]) revert WasUsed();
        if (agent == address(0) || (signature.length == 0 ? msg.sender : _signer(what, signature)) != agent) revert BadSignature();
        used[ref] = true;
    }

    function _pay(bytes32 ref, address token, address to, uint256 amount, uint256 fee, address feeTo) internal {
        if (to == address(0) || to == address(this) || to == token) revert BadPerson();
        emit Paid(ref, token, to, amount, fee, feeTo);
        _send(token, to, amount);
        if (fee != 0) _send(token, feeTo, fee);
    }

    // ---------------------------------------------------------------- the owner

    /// @notice The key, the last day, the limits, the list: all that changes, at once.
    function change(Rules calldata rules) external mine {
        _change(rules);
    }

    /// @notice Stops everything, payments and orders, until the owner says otherwise.
    function stop(bool yes) external mine {
        stopped = yes;
        emit Stopped(yes);
    }

    /// @notice Payments decided in advance.
    function order(Order[] calldata more) external mine {
        _order(more);
    }

    /// @notice These ones are not paid any more.
    function cancel(uint256[] calldata ids) external mine {
        for (uint256 i; i < ids.length; i++) {
            if (ids[i] >= orders.length) revert BadOrder();
            orders[ids[i]].order.times = 0;
            emit Cancelled(ids[i]);
        }
    }

    /// @notice Takes money back, or sends it to somebody: all of it when `amount` is more than what is here.
    /// @param to address(0): the owner
    function take(address token, uint256 amount, address to) external mine alone {
        if (to == address(0)) to = owner;
        if (to == address(this) || to == token) revert BadPerson();
        uint256 here = held(token);
        if (amount > here) amount = here;
        if (amount == 0) revert BadAmount();
        emit Taken(token, to, amount);
        _send(token, to, amount);
    }

    function _change(Rules calldata r) internal {
        if (r.limits.length > MOST || r.add.length > 4 * MOST || r.remove.length > 4 * MOST) revert TooMany();
        if (r.agent == address(this) || (r.until != 0 && r.until <= block.timestamp)) revert NotAllowed();
        (agent, until, listed) = (r.agent, r.until, r.listed);
        emit Changed(r.agent, r.until, r.listed);
        for (uint256 i; i < r.limits.length; i++) {
            Limit calldata l = r.limits[i];
            if (l.token != address(0) && l.token.code.length == 0) revert BadOrder();
            limits[l.token] = l;
            emit Limited(l.token, l.each, l.day, l.fee);
        }
        for (uint256 i; i < r.add.length; i++) _list(r.add[i], true);
        for (uint256 i; i < r.remove.length; i++) _list(r.remove[i], false);
    }

    function _list(address who, bool yes) internal {
        if (who == address(0)) revert BadPerson();
        list[who] = yes;
        emit Listed(who, yes);
    }

    function _order(Order[] calldata more) internal {
        if (more.length == 0 || more.length > MOST) revert TooMany();
        for (uint256 i; i < more.length; i++) {
            Order calldata o = more[i];
            if (o.to == address(0) || o.to == address(this) || o.to == o.token) revert BadPerson();
            if (o.token != address(0) && o.token.code.length == 0) revert BadOrder();
            if (o.amount == 0) revert BadAmount();
            if (o.times == 0 || (o.times > 1 && o.every < LEAST_EVERY) || (o.until != 0 && (o.until <= block.timestamp || o.until < o.from))) revert BadOrder();
            emit Ordered(orders.length, o);
            orders.push(Kept(o, 0, 0));
        }
    }

    /// @notice Coin for the pocket, from anybody. Tokens come by an ordinary transfer.
    receive() external payable {}

    // ---------------------------------------------------------------- reading

    function held(address token) public view returns (uint256) {
        return token == address(0) ? address(this).balance : IAgentToken(token).balanceOf(address(this));
    }

    /// @notice What the agent paid in this money in the last 24 hours, fees included. Counted by steps of four hours, so never less than the truth: what left
    ///   stops to count between 24 and 28 hours later.
    function spent(address token) public view returns (uint256 sum) {
        uint256 step = block.timestamp / STEP;
        for (uint256 i; i < 7; i++) sum += paidAt[token][step - i];
    }

    /// @notice All that a page needs, in one question: for each money, its limit, what left in 24 hours, what is here.
    function look(address[] calldata tokens) external view returns (address owner_, address agent_, uint40 until_, bool listed_, bool stopped_, uint256 orders_, uint256[5][] memory sums) {
        (owner_, agent_, until_, listed_, stopped_, orders_) = (owner, agent, until, listed, stopped, orders.length);
        sums = new uint256[5][](tokens.length);
        for (uint256 i; i < tokens.length; i++) {
            Limit storage l = limits[tokens[i]];
            sums[i] = [uint256(l.each), l.day, l.fee, spent(tokens[i]), held(tokens[i])];
        }
    }

    /// @notice The orders, from this number on, `most` at a time.
    function ordersFrom(uint256 from, uint256 most) external view returns (Kept[] memory out) {
        uint256 end = orders.length;
        if (from < end && end - from > most) end = from + most;
        if (from >= end) return out;
        out = new Kept[](end - from);
        for (uint256 i = from; i < end; i++) out[i - from] = orders[i];
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Fort Wallet agent"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    // ---------------------------------------------------------------- inside

    /// address(0) when it is not a signature
    function _signer(bytes32 what, bytes calldata signature) internal view returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r = bytes32(signature[:32]);
        bytes32 s = bytes32(signature[32:64]);
        // only the low half of s: one payment, one signature
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(keccak256(abi.encodePacked("\x19\x01", domainSeparator(), what)), uint8(signature[64]), r, s);
    }

    function _send(address what, address to, uint256 amount) internal {
        bool ok;
        if (what == address(0)) {
            assembly {
                ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
            }
        } else {
            bytes memory answer;
            (ok, answer) = what.call(abi.encodeCall(IAgentToken.transfer, (to, amount)));
            // tokens that answer nothing are accepted; "false", an error, or no contract at all are not
            if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        }
        if (!ok) revert TransferFailed();
    }
}

/// @title Fort Wallet: where the pockets of the agents are made
/// @notice Makes one contract for each agent, which belongs to whoever asked for it. It holds no money, has no owner and no setting. The address of a pocket depends on
///   its owner and on a number only: the same one on each network, known before it is made.
contract FortAgents {
    address public immutable model;

    /// a pocket made here runs the code above, and nothing else
    mapping(address => bool) public made;

    event Opened(address indexed pocket, address indexed owner, uint256 number);

    error NotMade();

    constructor() {
        model = address(new FortAgent());
    }

    /// @notice Makes the pocket of an agent, with its rules. Coin sent with this call goes into it. Tokens are sent to it by an ordinary transfer, before or after.
    /// @param number any one that this owner did not use yet
    function open(uint256 number, FortAgent.Rules calldata rules, FortAgent.Order[] calldata orders) external payable returns (address pocket) {
        bytes memory code = _code();
        bytes32 salt = keccak256(abi.encode(msg.sender, number));
        assembly {
            pocket := create2(0, add(code, 32), mload(code), salt)
        }
        if (pocket == address(0)) revert NotMade(); // this number was used
        made[pocket] = true;
        emit Opened(pocket, msg.sender, number);
        FortAgent(payable(pocket)).begin(msg.sender, rules, orders);
        if (msg.value != 0) {
            (bool ok,) = pocket.call{value: msg.value}("");
            if (!ok) revert NotMade();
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
