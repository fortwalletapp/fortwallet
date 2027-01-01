// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact} from "./Pact.sol";

/// @title Fort Wallet: our part of what a pact pays
/// @notice When somebody is paid by the pact (the seller of a deal, the person who receives a pot), 0.5 % of it goes to one address, written here on the day the
///   model was made. Nothing is taken from money that goes back to the people who put it in. It cannot be raised, and it never stops a payment.
/// @dev The address lives in the code of the model, which every pact copied from it runs: no pact can have another one.
abstract contract WithPart is Pact {
    uint256 public constant PART = 50; // 0.5 %, in ten-thousandths
    address public immutable till;

    constructor(address till_) {
        if (till_ == address(0)) revert BadRules();
        till = till_;
    }

    /// pays our part of `due`, and says what is left for the person. When it cannot be paid, that person has it too
    function _part(uint256 due) internal returns (uint256) {
        uint256 part = (due * PART) / 10_000;
        if (part == 0 || !_send(token, till, part)) return due;
        emit PaidOut(till, token, part);
        return due - part;
    }
}
