// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Only for tests: a dollar token that accepts signed orders (EIP-3009) the way Circle's USDC v2.2 does, borrowed code included (ERC-1271).
interface IAnswers { function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4); }

contract MockUSD3009 {
    string public constant name = "USD Coin";
    string public constant symbol = "USDC";
    string public constant version = "2";
    uint8 public constant decimals = 6;
    bytes32 private constant TYPEHASH = keccak256("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => mapping(bytes32 => bool)) public authorizationState;
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccak256(bytes(name)), keccak256(bytes(version)), block.chainid, address(this)));
    }
    function mint(address to, uint256 v) external { balanceOf[to] += v; emit Transfer(address(0), to, v); }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; emit Approval(msg.sender, s, v); return true; }
    function transfer(address to, uint256 v) external returns (bool) { _move(msg.sender, to, v); return true; }
    function transferFrom(address f, address to, uint256 v) external returns (bool) { allowance[f][msg.sender] -= v; _move(f, to, v); return true; }
    function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes calldata signature) external {
        require(block.timestamp > validAfter, "authorization is not yet valid");
        require(block.timestamp < validBefore, "authorization is expired");
        require(!authorizationState[from][nonce], "authorization is used or canceled");
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), keccak256(abi.encode(TYPEHASH, from, to, value, validAfter, validBefore, nonce))));
        if (from.code.length > 0) {
            require(IAnswers(from).isValidSignature(digest, signature) == IAnswers.isValidSignature.selector, "invalid signature");
        } else {
            require(signature.length == 65 && ecrecover(digest, uint8(signature[64]), bytes32(signature[:32]), bytes32(signature[32:64])) == from, "invalid signature");
        }
        authorizationState[from][nonce] = true;
        _move(from, to, value);
    }
    function _move(address f, address to, uint256 v) private { require(balanceOf[f] >= v, "balance"); balanceOf[f] -= v; balanceOf[to] += v; emit Transfer(f, to, v); }
}

/// Only for tests: code that says yes to every signature and burns a lot of gas on the way (someone else would pay for it).
contract GasBurner {
    function isValidSignature(bytes32, bytes calldata) external view returns (bytes4) { uint256 g = gasleft(); uint256 x; while (g - gasleft() < 400_000) { x += block.number; } return IAnswers.isValidSignature.selector; }
}
