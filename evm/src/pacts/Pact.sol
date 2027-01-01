// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IPactToken {
    function balanceOf(address) external view returns (uint256);
    function totalSupply() external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: what all the pacts have in common
/// @notice A pact holds money and lets it go only under the conditions written in it on the day it was opened. Each one is a contract of its own:
///   the money of one never touches the money of another. No administrator, no pause, no upgrade. Fort Wallet has no power here, and cannot take
///   or block this money.
/// @dev Whoever has something to receive comes and takes it: nobody's payment can block somebody else's. Opened by FortPacts, in one transaction.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
abstract contract Pact {
    address public owner; // the person who opened it
    address public token; // the money of this pact. address(0): the network's coin
    uint256 internal locked; // 0: not opened, 1: open, 2: busy

    error Reentered();
    error AlreadyOpen();
    error NotAllowed(); // this person cannot do this
    error BadRules();
    error BadDate();
    error BadAmount();
    error TooEarly();
    error TooLate();
    error WrongMoney();
    error TransferFailed();
    error Over(); // it is finished

    event Received(address indexed from, uint256 amount);
    event PaidOut(address indexed to, address indexed token, uint256 amount);

    /// the model that the pacts copy is never a pact itself
    constructor() {
        owner = address(1);
    }

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    /// @notice Called once, by the factory, in the very transaction that makes the pact.
    function start(address owner_, address token_, uint256 amount, bytes calldata rules) external payable {
        if (owner != address(0)) revert AlreadyOpen();
        if (owner_ == address(0)) revert BadRules();
        owner = owner_;
        token = token_;
        if (token_ == address(0)) {
            if (msg.value != amount) revert WrongMoney();
        } else {
            if (msg.value != 0 || token_.code.length == 0 || _balance(token_, address(this)) < amount) revert WrongMoney();
        }
        _start(amount, rules);
        if (amount != 0) emit Received(owner_, amount);
        locked = 1;
    }

    function _start(uint256 amount, bytes calldata rules) internal virtual;

    /// @notice What is here now, in the money of this pact.
    function held() public view returns (uint256) {
        return token == address(0) ? address(this).balance : _balance(token, address(this));
    }

    function _balance(address what, address who) internal view returns (uint256) {
        return IPactToken(what).balanceOf(who);
    }

    /// takes `amount` of the pact's money from the person who calls. Returns what really came
    function _take(uint256 amount) internal returns (uint256 came) {
        if (amount == 0) revert BadAmount();
        if (token == address(0)) {
            if (msg.value != amount) revert WrongMoney();
            came = amount;
        } else {
            if (msg.value != 0) revert WrongMoney();
            came = _pull(token, amount);
        }
        emit Received(msg.sender, came);
    }

    /// some tokens keep a part of each transfer: only what arrived counts
    function _pull(address what, uint256 amount) internal returns (uint256) {
        uint256 before = _balance(what, address(this));
        (bool ok, bytes memory answer) = what.call(abi.encodeCall(IPactToken.transferFrom, (msg.sender, address(this), amount)));
        if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        if (!ok) revert TransferFailed();
        uint256 came = _balance(what, address(this)) - before;
        if (came == 0 || came > type(uint128).max) revert BadAmount();
        return came;
    }

    function _send(address what, address to, uint256 amount) internal returns (bool ok) {
        if (what == address(0)) {
            assembly {
                ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
            }
        } else {
            bytes memory answer;
            (ok, answer) = what.call(abi.encodeCall(IPactToken.transfer, (to, amount)));
            if (ok) ok = answer.length == 0 ? what.code.length != 0 : (answer.length >= 32 && abi.decode(answer, (uint256)) == 1);
        }
    }

    function _pay(address what, address to, uint256 amount) internal {
        if (amount == 0) revert BadAmount();
        emit PaidOut(to, what, amount);
        if (!_send(what, to, amount)) revert TransferFailed();
    }

    /// @notice Something that this pact does not use arrived here by mistake: the person who opened it can take it out.
    function takeOther(address other) external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (other == token || _uses(other)) revert WrongMoney();
        _pay(other, owner, other == address(0) ? address(this).balance : _balance(other, address(this)));
    }

    function _uses(address) internal view virtual returns (bool) {
        return false;
    }
}
