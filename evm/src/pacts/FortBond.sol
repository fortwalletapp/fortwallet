// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact, IPactToken} from "./Pact.sol";

/// @title Fort Wallet: a bond against rugs
/// @notice The maker of a token locks money here and promises, until a date, that the wallets named below keep at least a certain amount of it
///   (and, if they want, of other tokens: the shares of its pool, for example).
///   - The promise holds until the date: the money goes back to its owner.
///   - It is broken: anybody can say so with declareBroken(), and the contract checks by itself. The money then belongs to those who hold the token.
///     Whoever gives tokens up here receives their share: money x tokens given / all the tokens there are. These tokens never leave this contract.
///   What it cannot do: see wallets that nobody named, or stop a token whose own code cheats (one that can be made at will, for example).
///   The maker counts among the holders for what they still have: someone who kept 5 % can get 5 % of the money back, never more.
contract FortBond is Pact {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant MOST_WALLETS = 10;
    uint256 public constant MOST_KEPT = 3;

    struct Kept {
        address token;
        uint256 least; // all the named wallets together
    }

    address public project; // the token that this bond is about
    uint64 public until;
    uint64 public brokenAt; // 0: the promise holds
    uint256 public pot; // the money to share, once broken
    uint256 public shares; // the tokens it is shared between
    uint256 public given; // the tokens given up so far
    address[] internal wallets;
    Kept[] internal keeps;

    event Broken(address indexed by, uint256 pot, uint256 shares);
    event Redeemed(address indexed who, uint256 tokens, uint256 amount);
    event Extended(uint64 until);

    error PromiseHolds();
    error IsBroken();
    error NotKeptNow(); // these wallets do not hold what is promised

    /// rules: the token, the wallets besides the owner's, what they keep ([0] is about the token itself), the date
    function _start(uint256 amount, bytes calldata rules) internal override {
        (address project_, address[] memory list, Kept[] memory keep, uint64 until_) = abi.decode(rules, (address, address[], Kept[], uint64));
        if (amount == 0) revert BadAmount();
        if (until_ < block.timestamp + 1 days || until_ > block.timestamp + 3 * 366 days) revert BadDate();
        if (project_ == token || project_.code.length == 0) revert BadRules();
        if (list.length >= MOST_WALLETS || keep.length == 0 || keep.length > MOST_KEPT || keep[0].token != project_) revert BadRules();
        project = project_;
        until = until_;
        wallets.push(owner);
        for (uint256 i; i < list.length; i++) {
            if (list[i] == address(0) || list[i] == DEAD || list[i] == address(this)) revert BadRules();
            for (uint256 j; j < wallets.length; j++) if (wallets[j] == list[i]) revert BadRules(); // counted twice
            wallets.push(list[i]);
        }
        for (uint256 i; i < keep.length; i++) {
            if (keep[i].token.code.length == 0 || keep[i].least == 0) revert BadRules();
            for (uint256 j; j < i; j++) if (keep[j].token == keep[i].token) revert BadRules();
            keeps.push(keep[i]);
        }
        if (!isKept()) revert NotKeptNow();
    }

    /// @notice Do the named wallets hold what was promised, now?
    function isKept() public view returns (bool) {
        for (uint256 i; i < keeps.length; i++) {
            uint256 sum;
            for (uint256 j; j < wallets.length; j++) sum += _balance(keeps[i].token, wallets[j]);
            if (sum < keeps[i].least) return false;
        }
        return true;
    }

    /// @notice The promise is broken: anybody can have it written here, for good. It fails when it is not true.
    function declareBroken() external lock {
        if (brokenAt != 0) revert IsBroken();
        if (block.timestamp >= until) revert TooLate();
        if (isKept()) revert PromiseHolds();
        brokenAt = uint64(block.timestamp);
        pot = held();
        shares = IPactToken(project).totalSupply() - _balance(project, address(0)) - _balance(project, DEAD);
        if (shares == 0) revert BadAmount();
        emit Broken(msg.sender, pot, shares);
    }

    /// @notice Gives tokens up for a share of the money. For those who hold the token, once the promise is broken. There is no deadline.
    function redeem(uint256 amount) external lock {
        if (brokenAt == 0) revert PromiseHolds();
        uint256 came = _pull(project, amount);
        given += came;
        if (given > shares) revert BadAmount(); // more tokens than there were: made since then
        uint256 due = pot * came / shares;
        emit Redeemed(msg.sender, came, due);
        _pay(token, msg.sender, due);
    }

    /// @notice The date has passed and the promise held: the money goes back to its owner.
    function takeBack() external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (brokenAt != 0) revert IsBroken();
        if (block.timestamp < until) revert TooEarly();
        _pay(token, owner, held());
    }

    /// @notice Promises for longer. Never for less.
    function extend(uint64 until_) external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (brokenAt != 0) revert IsBroken();
        if (block.timestamp >= until) revert TooLate();
        if (until_ <= until || until_ > block.timestamp + 3 * 366 days) revert BadDate();
        until = until_;
        emit Extended(until_);
    }

    function terms() external view returns (address[] memory, Kept[] memory) {
        return (wallets, keeps);
    }

    function _uses(address other) internal view override returns (bool) {
        return other == project;
    }
}
