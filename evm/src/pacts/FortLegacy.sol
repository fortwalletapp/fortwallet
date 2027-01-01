// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact} from "./Pact.sol";

/// @title Fort Wallet: an inheritance
/// @notice The money put here stays its owner's: they take it back, add to it or change everything whenever they want.
///   If they give no sign of life for as long as they chose, the people they named can each take their part, and nothing else.
///   A sign of life is any action of the owner here, or simply here(). Once the first heir has taken something, it is an inheritance for good.
///   Any token sent to this address is part of it, and so is the coin of the network.
contract FortLegacy is Pact {
    uint256 public constant MOST_HEIRS = 10;
    uint256 public constant WHOLE = 10_000;

    address[] internal heirs;
    mapping(address => uint256) public partOf; // out of 10,000
    uint32 public silence; // how long without a sign, in seconds
    uint64 public seen; // the last sign
    bool public opened; // an heir has come
    mapping(address => uint256) public takenOf; // token -> what the heirs took in all
    mapping(address => mapping(address => uint256)) public took; // token -> heir -> what they took

    event Seen(uint64 since);
    event Changed(address[] heirs, uint256[] parts, uint32 silence);
    event OpenedBy(address indexed heir);

    /// rules: the heirs, the part of each one out of 10,000, the silence in seconds
    function _start(uint256, bytes calldata rules) internal override {
        (address[] memory list, uint256[] memory parts, uint32 silence_) = abi.decode(rules, (address[], uint256[], uint32));
        _write(list, parts, silence_);
        seen = uint64(block.timestamp);
    }

    function _write(address[] memory list, uint256[] memory parts, uint32 silence_) internal {
        if (list.length == 0 || list.length > MOST_HEIRS || list.length != parts.length) revert BadRules();
        if (silence_ < 30 days || silence_ > 5 * 366 days) revert BadDate();
        for (uint256 i; i < heirs.length; i++) partOf[heirs[i]] = 0;
        uint256 sum;
        for (uint256 i; i < list.length; i++) {
            if (list[i] == address(0) || list[i] == owner || list[i] == address(this) || parts[i] == 0 || partOf[list[i]] != 0) revert BadRules();
            partOf[list[i]] = parts[i];
            sum += parts[i];
        }
        if (sum != WHOLE) revert BadRules();
        heirs = list;
        silence = silence_;
        emit Changed(list, parts, silence_);
    }

    modifier alive() {
        if (msg.sender != owner) revert NotAllowed();
        if (opened) revert Over();
        seen = uint64(block.timestamp);
        emit Seen(seen);
        _;
    }

    /// @notice "I am here." The count starts again.
    function here() external lock alive {}

    /// @notice The owner takes money back: the coin with address(0), or any token. All of it when `amount` is more than what is here.
    function takeBack(address what, uint256 amount) external lock alive {
        uint256 is_ = what == address(0) ? address(this).balance : _balance(what, address(this));
        _pay(what, owner, amount > is_ ? is_ : amount);
    }

    /// @notice Other people, other parts, another delay.
    function change(address[] calldata list, uint256[] calldata parts, uint32 silence_) external lock alive {
        _write(list, parts, silence_);
    }

    /// @notice When the heirs can come, if nothing happens until then.
    function opensAt() public view returns (uint256) {
        return uint256(seen) + silence;
    }

    /// @notice An heir takes their part: of the coin with address(0), or of a token. What arrives later is shared in the same way.
    function inherit(address what) external lock {
        uint256 part = partOf[msg.sender];
        if (part == 0) revert NotAllowed();
        if (!opened) {
            if (block.timestamp <= opensAt()) revert TooEarly();
            opened = true;
            emit OpenedBy(msg.sender);
        }
        uint256 due = _due(what, msg.sender, part);
        took[what][msg.sender] += due;
        takenOf[what] += due;
        _pay(what, msg.sender, due);
    }

    /// @notice What this heir could take now, if it were open.
    function dueTo(address what, address heir) external view returns (uint256) {
        return _due(what, heir, partOf[heir]);
    }

    function _due(address what, address heir, uint256 part) internal view returns (uint256) {
        uint256 is_ = what == address(0) ? address(this).balance : _balance(what, address(this));
        uint256 whole = (is_ + takenOf[what]) * part / WHOLE;
        uint256 had = took[what][heir];
        return whole > had ? whole - had : 0;
    }

    function terms() external view returns (address[] memory list, uint256[] memory parts) {
        list = heirs;
        parts = new uint256[](list.length);
        for (uint256 i; i < list.length; i++) parts[i] = partOf[list[i]];
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    function _uses(address) internal pure override returns (bool) {
        return true; // everything here belongs to the inheritance: takeBack() is the way
    }
}
