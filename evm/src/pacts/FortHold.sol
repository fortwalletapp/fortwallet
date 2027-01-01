// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact} from "./Pact.sol";

/// @title Fort Wallet: hold together
/// @notice People put the same token here before a date and leave it until another one. Two uses, one contract:
///   - a reward: someone adds a prize, shared at the end between those who stayed, in proportion of their tokens;
///   - a challenge: whoever leaves before the end pays a penalty, shared between those who stay.
///   Everybody can leave at any moment, with their tokens less that penalty. Nobody else can touch them.
contract FortHold is Pact {
    uint256 internal constant ONE = 1e27;
    uint256 public constant MOST_PENALTY = 5_000; // out of 10,000

    address public kept; // the token that people leave here. `token` is the money of the prize
    uint64 public from; // one enters before
    uint64 public until; // one stays until
    uint16 public penalty; // out of 10,000
    uint256 public least; // the least one can enter with
    uint256 public prize;
    uint256 public total; // the tokens of those who are in
    uint256 public people;
    uint256 internal perToken; // the penalties, for each token that stays
    mapping(address => uint256) public stake;

    event Entered(address indexed who, uint256 amount);
    event Left(address indexed who, uint256 amount, uint256 penalty);
    event Finished(address indexed who, uint256 amount, uint256 prize);
    event PrizeAdded(address indexed who, uint256 amount);

    /// rules: the token, the two dates, the penalty, the least
    function _start(uint256 amount, bytes calldata rules) internal override {
        (address kept_, uint64 from_, uint64 until_, uint16 penalty_, uint256 least_) = abi.decode(rules, (address, uint64, uint64, uint16, uint256));
        if (kept_.code.length == 0 || penalty_ > MOST_PENALTY) revert BadRules();
        if (from_ < block.timestamp + 1 hours || from_ > block.timestamp + 92 days || until_ < uint256(from_) + 1 days || until_ > uint256(from_) + 2 * 366 days) revert BadDate();
        (kept, from, until, penalty, least, prize) = (kept_, from_, until_, penalty_, least_, amount);
    }

    /// @notice Adds to the prize, until the end.
    function addPrize(uint256 amount) external payable lock {
        if (block.timestamp >= until) revert TooLate();
        uint256 came = _take(amount);
        prize += came;
        emit PrizeAdded(msg.sender, came);
    }

    /// @notice Leaves tokens here. Before the first date only.
    function enter(uint256 amount) external lock {
        if (block.timestamp >= from) revert TooLate();
        uint256 came = _pull(kept, amount);
        if (stake[msg.sender] == 0) people += 1;
        stake[msg.sender] += came;
        if (stake[msg.sender] < least) revert BadAmount();
        total += came;
        emit Entered(msg.sender, came);
    }

    /// @notice What the penalties of those who left brought to this person so far.
    function gained(address who) public view returns (uint256) {
        return stake[who] * perToken / ONE;
    }

    /// @notice Takes everything out before the end. Free before the first date; after it, less the penalty.
    function quit() external lock {
        if (block.timestamp >= until) revert TooLate();
        uint256 mine = stake[msg.sender];
        if (mine == 0) revert NotAllowed();
        uint256 lost;
        uint256 out = mine;
        uint256 rest = total - mine;
        if (rest == 0) {
            out += gained(msg.sender); // the last one: there is nobody left to share with
        } else if (block.timestamp >= from) {
            lost = mine * penalty / 10_000;
            out -= lost;
            perToken += (lost + gained(msg.sender)) * ONE / rest; // with what they had gained from the others
        }
        stake[msg.sender] = 0;
        total = rest;
        people -= 1;
        emit Left(msg.sender, out, lost);
        _pay(kept, msg.sender, out);
    }

    /// @notice The end has come: tokens, penalties of the others and prize, for those who stayed. There is no deadline.
    function finish() external lock {
        if (block.timestamp < until) revert TooEarly();
        uint256 mine = stake[msg.sender];
        if (mine == 0) revert NotAllowed();
        uint256 all = mine + gained(msg.sender);
        uint256 won = prize * mine / total; // `total` does not move any more
        stake[msg.sender] = 0;
        emit Finished(msg.sender, all, won);
        _pay(kept, msg.sender, all);
        if (won != 0) _pay(token, msg.sender, won);
    }

    /// @notice Nobody stayed: the prize goes back to the person who opened it.
    function takeBack() external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (block.timestamp < until) revert TooEarly();
        if (total != 0) revert Over();
        uint256 due = prize;
        prize = 0;
        _pay(token, owner, due);
    }

    function _uses(address other) internal view override returns (bool) {
        return other == kept;
    }
}
