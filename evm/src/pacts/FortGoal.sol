// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {WithPart} from "./WithPart.sol";

/// @title Fort Wallet: a pot with a goal
/// @notice People put money in until a date. The goal is reached before it: the person named receives the pot. It is not: everybody takes their
///   money back. Nobody else can touch it, and the goal, the date and the person cannot be changed.
///   Of the pot that the person named receives, 0.5 % goes to Fort Wallet. Of what goes back to those who gave, nothing.
contract FortGoal is WithPart {
    uint256 public constant FORGOTTEN = 180 days;

    address public to;
    uint256 public goal;
    uint64 public until;
    bool public reached;
    bool public cancelled;
    bool public collected;
    bool public returning; // forgotten by the person named: everybody takes their money back
    uint256 public total; // everything that was given
    uint256 public givers;
    mapping(address => uint256) public gave;

    event Given(address indexed who, uint256 amount, uint256 total);
    event Reached(uint256 total);
    event Cancelled(address by);

    constructor(address till_) WithPart(till_) {}

    /// rules: who receives it, the goal, the date
    function _start(uint256 amount, bytes calldata rules) internal override {
        (address to_, uint256 goal_, uint64 until_) = abi.decode(rules, (address, uint256, uint64));
        if (to_ == address(0) || to_ == address(this) || goal_ == 0) revert BadRules();
        if (until_ < block.timestamp + 1 hours || until_ > block.timestamp + 366 days) revert BadDate();
        (to, goal, until) = (to_, goal_, until_);
        if (amount != 0) _count(owner, amount);
    }

    function _count(address who, uint256 amount) internal {
        if (gave[who] == 0) givers += 1;
        gave[who] += amount;
        total += amount;
        emit Given(who, amount, total);
        if (!reached && total >= goal) {
            reached = true;
            emit Reached(total);
        }
    }

    /// @notice Puts money in the pot.
    function give(uint256 amount) external payable lock {
        if (cancelled) revert Over();
        if (block.timestamp >= until) revert TooLate();
        _count(msg.sender, _take(amount));
    }

    /// @notice The goal is reached: the pot goes to the person named, whoever asks for it. What comes later, until the date, too.
    function collect() external lock {
        if (!reached) revert TooEarly();
        if (returning) revert Over();
        collected = true;
        _pay(token, to, _part(held()));
    }

    /// @notice Can everybody take their money back now?
    function isBack() public view returns (bool) {
        return cancelled || returning || (!reached && block.timestamp >= until) || (reached && !collected && block.timestamp > uint256(until) + FORGOTTEN);
    }

    /// @notice The goal was not reached in time, or the pot was cancelled: this person gets their money back, whoever asks for it.
    function refund(address who) external lock {
        if (!isBack()) revert TooEarly();
        if (reached && !returning) returning = true;
        uint256 due = gave[who];
        gave[who] = 0;
        _pay(token, who, due);
    }

    /// @notice Stops everything while the goal is not reached: the person who opened it, or the one who would receive it.
    function cancel() external lock {
        if (msg.sender != owner && msg.sender != to) revert NotAllowed();
        if (reached || cancelled || block.timestamp >= until) revert TooLate();
        cancelled = true;
        emit Cancelled(msg.sender);
    }
}
