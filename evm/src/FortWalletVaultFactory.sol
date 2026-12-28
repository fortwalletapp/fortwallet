// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title Fort Wallet vault factory (draft)
/// @notice Creates one vault per owner, with the owner's own settings. The caller is always the owner:
///         nobody can create a vault in someone else's name. The factory keeps no rights over the vaults
///         it creates (no admin, no upgrade, no pause): it only remembers which vault belongs to whom,
///         so the app can find it again from the owner's address.
/// @dev The vault's creation code is too big to sit inside the factory (24,576-byte limit), so it is stored in
///      "code chunks": small contracts whose code is the data (SSTORE2 layout: a leading 0x00, then the bytes).
///      They are fixed at deployment and can never change. `vaultCodeHash` is the keccak256 of the assembled
///      creation code: anyone can compare it with keccak256(type(FortWalletVault).creationCode) of the published
///      source, built with this repository's settings (evm/foundry.toml).
///      DRAFT. Not audited. Testnet only until a professional audit.
contract FortWalletVaultFactory {
    /// @notice Fee registry given to every vault this factory creates (address(0): no swap fee).
    address public immutable feeRegistry;
    /// @notice keccak256 of the vault creation code this factory deploys.
    bytes32 public immutable vaultCodeHash;
    address[] internal chunks;

    mapping(address => address) public vaultOf; // owner => vault
    /// @notice True for every vault this factory created (audit W9/W10: lets the app tell a real vault from a look-alike).
    mapping(address => bool) public isVault;
    address[] public allVaults;

    event VaultCreated(address indexed owner, address indexed vault);

    error AlreadyHasVault();
    error BadCode();

    constructor(address _feeRegistry, address[] memory _chunks) {
        if (_chunks.length == 0 || _chunks.length > 4) revert BadCode();
        feeRegistry = _feeRegistry;
        chunks = _chunks;
        vaultCodeHash = keccak256(_code());
    }

    function _code() internal view returns (bytes memory code) {
        for (uint256 i; i < chunks.length; i++) {
            address p = chunks[i];
            uint256 size = p.code.length;
            if (size < 2) revert BadCode();
            bytes memory part = new bytes(size - 1);
            assembly {
                extcodecopy(p, add(part, 32), 1, sub(size, 1))
            }
            code = bytes.concat(code, part);
        }
    }

    /// @notice Create the caller's vault (CREATE2 salted with the owner). Only one vault per owner.
    function createVault(
        address[] calldata guardians,
        uint8 threshold,
        address[] calldata tokens,
        uint256[] calldata dailyLimits,
        uint256[] calldata holdAbove,
        uint64 delay,
        address emergencyKey
    ) external returns (address vault) {
        if (vaultOf[msg.sender] != address(0)) revert AlreadyHasVault();
        bytes memory code = _code();
        if (keccak256(code) != vaultCodeHash) revert BadCode();
        bytes memory init = bytes.concat(
            code, abi.encode(msg.sender, guardians, threshold, tokens, dailyLimits, holdAbove, delay, emergencyKey, feeRegistry)
        );
        bytes32 salt = bytes32(uint256(uint160(msg.sender)));
        assembly {
            vault := create2(0, add(init, 32), mload(init), salt)
        }
        if (vault == address(0)) {
            // the vault constructor refused the settings: pass its error on (e.g. BadConfig)
            assembly {
                returndatacopy(0, 0, returndatasize())
                revert(0, returndatasize())
            }
        }
        vaultOf[msg.sender] = vault;
        isVault[vault] = true;
        allVaults.push(vault);
        emit VaultCreated(msg.sender, vault);
    }

    function vaultCount() external view returns (uint256) {
        return allVaults.length;
    }

    function chunkList() external view returns (address[] memory) {
        return chunks;
    }
}

/// @notice Writes bytes as the code of a new contract (SSTORE2 layout), to be read back with EXTCODECOPY.
library CodeChunks {
    function write(bytes memory data) internal returns (address p) {
        bytes memory runtime = bytes.concat(hex"00", data); // leading STOP: the chunk can never be called
        bytes memory creation = bytes.concat(hex"63", bytes4(uint32(runtime.length)), hex"80600e6000396000f3", runtime);
        assembly {
            p := create(0, add(creation, 32), mload(creation))
        }
        require(p != address(0), "chunk");
    }

    /// @notice Splits the vault creation code into two chunks and stores them.
    function store(bytes memory code) internal returns (address[] memory list) {
        uint256 half = code.length / 2;
        bytes memory a = new bytes(half);
        bytes memory b = new bytes(code.length - half);
        for (uint256 i; i < half; i++) a[i] = code[i];
        for (uint256 i; i < b.length; i++) b[i] = code[half + i];
        list = new address[](2);
        list[0] = write(a);
        list[1] = write(b);
    }
}
