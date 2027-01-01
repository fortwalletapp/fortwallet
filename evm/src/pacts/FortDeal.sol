// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {WithPart} from "./WithPart.sol";

/// @title Fort Wallet: paid when it is done
/// @notice The buyer puts the money here when the pact is opened. It leaves in these ways only:
///   - the buyer pays the seller, or the seller gives it back, whenever they want;
///   - the seller says "it is done": without an objection of the buyer in the time agreed, the seller takes the money;
///   - the seller has not said so before the date: the buyer takes it back;
///   - they disagree: both write the same split, or the person they named to decide does it. If nothing is decided in 90 days: half each.
///   Of what the seller receives, 0.5 % goes to Fort Wallet. Of what goes back to the buyer, nothing.
contract FortDeal is WithPart {
    uint256 public constant STALE = 90 days;

    enum State {
        Waiting,
        Done,
        Disputed,
        Closed
    }

    address public seller;
    address public judge; // address(0): nobody
    uint64 public by; // the seller says "it is done" before this date
    uint32 public review; // the time the buyer has to object, in seconds
    uint64 public since; // when it entered this state
    State public state;
    uint256 public amount;
    mapping(address => uint256) public offer; // what each of the two would leave to the seller, plus one
    mapping(address => uint256) public owed; // a payment that could not be delivered waits here

    event IsDone();
    event Objection();
    event Offered(address indexed who, uint256 toSeller);
    event Settled(uint256 toSeller, uint256 toBuyer, address by);

    constructor(address till_) WithPart(till_) {}

    /// rules: the seller, the person who decides (or 0), the date, the time to object in seconds
    function _start(uint256 amount_, bytes calldata rules) internal override {
        (address seller_, address judge_, uint64 by_, uint32 review_) = abi.decode(rules, (address, address, uint64, uint32));
        if (amount_ == 0) revert BadAmount();
        if (seller_ == address(0) || seller_ == owner || seller_ == address(this) || judge_ == owner || judge_ == seller_ || judge_ == address(this)) revert BadRules();
        if (by_ < block.timestamp + 1 hours || by_ > block.timestamp + 366 days || review_ < 1 days || review_ > 60 days) revert BadDate();
        (seller, judge, by, review, amount, since) = (seller_, judge_, by_, review_, amount_, uint64(block.timestamp));
    }

    modifier running() {
        if (state == State.Closed) revert Over();
        _;
    }

    /// @notice The buyer is happy: the seller is paid.
    function pay() external lock running {
        if (msg.sender != owner) revert NotAllowed();
        _settle(amount);
    }

    /// @notice The seller gives everything back.
    function giveBack() external lock running {
        if (msg.sender != seller) revert NotAllowed();
        _settle(0);
    }

    /// @notice The seller says that it is done. The buyer's time to object starts.
    function done() external lock running {
        if (msg.sender != seller) revert NotAllowed();
        if (state != State.Waiting || block.timestamp > by) revert TooLate();
        _enter(State.Done);
        emit IsDone();
    }

    /// @notice The buyer does not agree that it is done.
    function object() external lock running {
        if (msg.sender != owner) revert NotAllowed();
        if (state != State.Done) revert TooEarly();
        if (block.timestamp > uint256(since) + review) revert TooLate();
        _enter(State.Disputed);
        emit Objection();
    }

    /// @notice The time to object has passed without an objection: the seller takes the money.
    function collect() external lock running {
        if (msg.sender != seller) revert NotAllowed();
        if (state != State.Done || block.timestamp <= uint256(since) + review) revert TooEarly();
        _settle(amount);
    }

    /// @notice The date has passed and the seller never said it was done: the buyer takes the money back.
    function takeBack() external lock running {
        if (msg.sender != owner) revert NotAllowed();
        if (state != State.Waiting) revert TooLate();
        if (block.timestamp <= by) revert TooEarly();
        _settle(0);
    }

    /// @notice One of the two says how much the seller should have. When both say the same, it is done.
    function propose(uint256 toSeller) external lock running {
        if (msg.sender != owner && msg.sender != seller) revert NotAllowed();
        if (toSeller > amount) revert BadAmount();
        offer[msg.sender] = toSeller + 1;
        emit Offered(msg.sender, toSeller);
        if (offer[owner] == offer[seller]) _settle(toSeller);
    }

    /// @notice The person they named decides, once there is an objection.
    function decide(uint256 toSeller) external lock running {
        if (msg.sender != judge) revert NotAllowed();
        if (state != State.Disputed) revert TooEarly();
        if (toSeller > amount) revert BadAmount();
        _settle(toSeller);
    }

    /// @notice Nobody decided anything in 90 days: half each.
    function half() external lock running {
        if (msg.sender != owner && msg.sender != seller) revert NotAllowed();
        if (state != State.Disputed || block.timestamp <= uint256(since) + STALE) revert TooEarly();
        _settle(amount / 2);
    }

    /// @notice A payment that this address refused at first.
    function withdraw() external lock {
        uint256 due = owed[msg.sender];
        owed[msg.sender] = 0;
        _pay(token, msg.sender, due);
    }

    function _enter(State s) internal {
        state = s;
        since = uint64(block.timestamp);
    }

    function _settle(uint256 toSeller) internal {
        uint256 toBuyer = amount - toSeller;
        _enter(State.Closed);
        emit Settled(toSeller, toBuyer, msg.sender);
        _give(seller, _part(toSeller));
        _give(owner, toBuyer);
    }

    /// one of them cannot block the payment of the other
    function _give(address to, uint256 due) internal {
        if (due == 0) return;
        if (_send(token, to, due)) emit PaidOut(to, token, due);
        else owed[to] += due;
    }
}
