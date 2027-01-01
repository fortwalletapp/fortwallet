// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact} from "./Pact.sol";

/// @title Fort Wallet: a savings circle
/// @notice A few people pay the same amount at each turn, and at each turn one of them, in the order written here, receives what the others paid.
///   Before it starts, each one leaves the same deposit. Someone does not pay: it is taken from their deposit. Their deposit is empty: what is
///   missing is their debt, and it is taken from their own turn if it has not come yet.
///   What it cannot do: make someone pay who already had their turn and whose deposit is empty. The circle then loses at most what they still
///   had to pay, less that deposit. A deposit of (people - 1) x amount makes that loss impossible.
///   If one person is missing at the start, there is no circle: everybody takes their deposit back.
contract FortCircle is Pact {
    uint256 public constant MOST = 12;

    address[] internal members; // in the order of the turns
    mapping(address => uint256) internal placeOf; // place + 1
    uint256 public each;
    uint256 public deposit;
    uint32 public period; // the length of a turn, in seconds
    uint64 public from; // the first turn starts
    uint256 public inside; // how many people left their deposit
    uint256 public next; // the turn to close
    uint256[] internal left; // the deposit of each one, as it is now
    mapping(uint256 => uint256) internal paid; // turn -> one bit for each place
    mapping(uint256 => mapping(uint256 => uint256)) internal debts; // place -> place -> what the first owes to the second
    mapping(address => uint256) public owed; // to take
    uint256 internal ins; // one bit for each place that is in

    event Joined(address indexed who);
    event Quit(address indexed who);
    event PaidIn(address indexed who, uint256 turn);
    event Closed(uint256 indexed turn, address indexed who, uint256 amount, uint256 missing);

    /// rules: the people in the order of the turns, the amount, the deposit, the length of a turn in seconds, the start
    function _start(uint256 amount, bytes calldata rules) internal override {
        (address[] memory list, uint256 each_, uint256 deposit_, uint32 period_, uint64 from_) = abi.decode(rules, (address[], uint256, uint256, uint32, uint64));
        uint256 n = list.length;
        if (amount != 0 || n < 2 || n > MOST || each_ == 0 || each_ > type(uint128).max || deposit_ > each_ * (n - 1)) revert BadRules();
        if (period_ < 1 days || period_ > 92 days || from_ < block.timestamp + 1 hours || from_ > block.timestamp + 92 days) revert BadDate();
        for (uint256 i; i < n; i++) {
            if (list[i] == address(0) || list[i] == address(this) || placeOf[list[i]] != 0) revert BadRules();
            placeOf[list[i]] = i + 1;
            left.push(0);
        }
        members = list;
        (each, deposit, period, from) = (each_, deposit_, period_, from_);
    }

    function _place() internal view returns (uint256) {
        uint256 p = placeOf[msg.sender];
        if (p == 0) revert NotAllowed();
        return p - 1;
    }

    /// @notice Everybody is in, and it started.
    function runs() public view returns (bool) {
        return block.timestamp >= from && inside == members.length;
    }

    /// money whose amount matters to the others comes whole, or not at all
    function _exact(uint256 amount) internal {
        if (_take(amount) != amount) revert WrongMoney();
    }

    /// @notice Agrees to the circle, and leaves the deposit.
    function join() external payable lock {
        uint256 p = _place();
        if (block.timestamp >= from) revert TooLate();
        if (ins & (1 << p) != 0) revert Over();
        ins |= 1 << p;
        inside += 1;
        left[p] = deposit;
        emit Joined(msg.sender);
        if (deposit != 0) _exact(deposit);
        else if (msg.value != 0) revert WrongMoney();
    }

    /// @notice Changes one's mind before the start, or takes the deposit back when somebody never came.
    function quit() external lock {
        uint256 p = _place();
        if (runs()) revert TooLate();
        if (ins & (1 << p) == 0) revert Over();
        ins &= ~(1 << p);
        if (block.timestamp < from) inside -= 1; // after the start, it stays a circle that never was
        else inside = 0;
        uint256 due = left[p];
        left[p] = 0;
        emit Quit(msg.sender);
        if (due != 0) _pay(token, msg.sender, due);
    }

    /// @notice Pays for one turn: the present one, or a later one. Nobody pays for their own turn.
    function pay(uint256 turn) external payable lock {
        uint256 p = _place();
        if (!runs()) revert TooEarly();
        if (turn >= members.length || turn < next || block.timestamp >= endOf(turn)) revert TooLate();
        if (turn == p || paid[turn] & (1 << p) != 0) revert Over();
        paid[turn] |= 1 << p;
        emit PaidIn(msg.sender, turn);
        _exact(each);
    }

    function endOf(uint256 turn) public view returns (uint256) {
        return uint256(from) + (turn + 1) * uint256(period);
    }

    /// @notice Can the turn that is waiting be closed now? Its time is over, or it has begun and everybody has paid.
    function canClose() public view returns (bool) {
        uint256 n = members.length;
        if (!runs() || next >= n) return false;
        if (block.timestamp >= endOf(next)) return true;
        return block.timestamp >= endOf(next) - period && paid[next] == ((1 << n) - 1) ^ (1 << next);
    }

    /// @notice Closes a turn: anybody can. What the others paid now waits for the person whose turn it is.
    function close() external lock {
        if (!canClose()) revert TooEarly();
        uint256 turn = next;
        uint256 n = members.length;
        next = turn + 1;
        uint256 pot;
        uint256 missing;
        for (uint256 i; i < n; i++) {
            if (i == turn) continue;
            if (paid[turn] & (1 << i) != 0) {
                pot += each;
                continue;
            }
            uint256 cover = left[i] < each ? left[i] : each;
            left[i] -= cover;
            pot += cover;
            if (cover < each) {
                missing += each - cover;
                if (i > turn) debts[i][turn] += each - cover; // their turn has not come: it will be taken from it
            }
        }
        for (uint256 k; k < turn && pot != 0; k++) {
            uint256 d = debts[turn][k];
            if (d == 0) continue;
            if (d > pot) d = pot;
            debts[turn][k] -= d;
            pot -= d;
            owed[members[k]] += d;
        }
        // their deposit is filled up again, as far as they still have to pay
        uint256 still = (n - 1 - turn) * each;
        uint256 want = deposit < still ? deposit : still;
        if (left[turn] < want && pot != 0) {
            uint256 add = want - left[turn];
            if (add > pot) add = pot;
            left[turn] += add;
            pot -= add;
        }
        owed[members[turn]] += pot;
        emit Closed(turn, members[turn], pot, missing);
    }

    /// @notice Takes what waits here: one's turn, debts paid back, and the deposit once the last turn is closed.
    function withdraw() external lock {
        uint256 p = _place();
        uint256 due = owed[msg.sender];
        owed[msg.sender] = 0;
        if (next == members.length) {
            due += left[p];
            left[p] = 0;
        }
        _pay(token, msg.sender, due);
    }

    struct Member {
        address who;
        bool isIn;
        uint256 left;
        uint256 owed;
        uint256 paid; // one bit for each turn
    }

    function terms() external view returns (Member[] memory list) {
        uint256 n = members.length;
        list = new Member[](n);
        for (uint256 i; i < n; i++) {
            uint256 bits;
            for (uint256 t; t < n; t++) if (paid[t] & (1 << i) != 0) bits |= 1 << t;
            list[i] = Member(members[i], ins & (1 << i) != 0, left[i], owed[members[i]], bits);
        }
    }
}
