// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Pact, IPactToken} from "./Pact.sol";

/// @title Fort Wallet: where pacts are made
/// @notice Makes one contract for each pact, from one of the models named here for good. It never holds money, and nobody owns it.
/// @dev Tokens only ever move out of the account that calls, straight to the pact it opens or to the address it names as `price.to`:
///   an approval given to this contract cannot be used by anybody else.
contract FortPacts {
    /// what the service that shows the pact asks for opening it. The person who opens it signs all three
    struct Price {
        address token;
        uint256 amount;
        address to;
    }

    address[] internal models;
    /// a pact made here: its kind + 1. It runs the code of that model, and nothing else
    mapping(address => uint256) public made;

    event Opened(address indexed pact, uint256 indexed kind, address indexed owner, address token, uint256 amount, bytes rules);
    event Paid(address indexed pact, address indexed token, address indexed to, uint256 amount);

    error BadKind();
    error NotPaid(); // the price, or the money of the pact, did not come
    error NotMade();

    constructor(address[] memory list) {
        for (uint256 i; i < list.length; i++) if (list[i].code.length == 0) revert BadKind();
        models = list;
    }

    function modelsList() external view returns (address[] memory) {
        return models;
    }

    /// @notice Opens a pact, all at once: the price is paid, the pact is made, its money is put in it and its rules are written, or nothing happens.
    /// @param token the money of the pact; address(0): the coin of the network, which comes with the call
    /// @param amount what goes into it now
    /// @param rules see the model
    /// @param salt any number: with the same one, a person cannot open two pacts by mistake
    /// @param price paid in a token, never in coin. This contract must be allowed to move `price.amount`, and `amount` when it is a token
    function open(uint256 kind, address token, uint256 amount, bytes calldata rules, bytes32 salt, Price calldata price) external payable returns (address pact) {
        if (kind >= models.length) revert BadKind();
        if (msg.value != (token == address(0) ? amount : 0)) revert NotPaid();
        pact = _copy(models[kind], keccak256(abi.encode(msg.sender, salt)));
        made[pact] = kind + 1;
        emit Opened(pact, kind, msg.sender, token, amount, rules);
        if (price.amount != 0) {
            emit Paid(pact, price.token, price.to, price.amount);
            _pull(price.token, price.to, price.amount);
        }
        if (token != address(0) && amount != 0) _pull(token, pact, amount);
        Pact(pact).start{value: msg.value}(msg.sender, token, amount, rules);
    }

    /// the smallest contract there is (EIP-1167): it hands everything over to its model, which can never change
    function _copy(address model, bytes32 salt) internal returns (address made_) {
        assembly {
            mstore(0x00, or(shr(0xe8, shl(0x60, model)), 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000))
            mstore(0x20, or(shl(0x78, model), 0x5af43d82803e903d91602b57fd5bf3))
            made_ := create2(0, 0x09, 0x37, salt)
        }
        if (made_ == address(0)) revert NotMade();
    }

    /// always from the account that calls
    function _pull(address what, address to, uint256 amount) internal {
        (bool ok, bytes memory answer) = what.call(abi.encodeCall(IPactToken.transferFrom, (msg.sender, to, amount)));
        if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        if (!ok) revert NotPaid();
    }
}
