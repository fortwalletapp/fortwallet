// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title FeeRegistry: swap fee and referrals, shared by every vault on one chain.
/// @notice - Each swap ("Buy") pays `feeBps` of the amount (80 = 0.8 %) to the treasury.
///         - A vault that has referred `freeAfter` people (5) pays no swap fee at all, for good.
///           Network fees are always paid, as on any blockchain.
///         - A referral counts once the referred person has really started using the app
///           (the backend checks this off-chain to stop fake accounts) and is recorded here by the
///           `attester`. Each referred vault counts once, for one referrer only.
///         Safety for users: vaults cap the fee at their own MAX_SWAP_FEE_BPS (1 %), so whoever
///         controls this registry can never take more than that. Fee changes are announced and
///         only apply after FEE_CHANGE_DELAY, so users always see them coming. A compromised
///         attester can only make people fee-free; it can never touch anyone's funds.
contract FeeRegistry {
    uint16 public constant MAX_FEE_BPS = 100; // 1 %
    uint64 public constant FEE_CHANGE_DELAY = 7 days;

    address public admin; // should be a multisig
    address public attester; // the backend key that confirms qualified referrals
    address public treasury;
    uint16 public feeBps;
    uint32 public freeAfter;

    struct FeeChange {
        uint16 feeBps;
        uint32 freeAfter;
        address treasury;
        uint64 eta;
    }

    FeeChange public pendingChange;

    mapping(address => address) public referrerOf; // referred vault => referrer vault
    mapping(address => uint32) public referralCount; // referrer vault => qualified referrals

    event ReferralRecorded(address indexed referrer, address indexed referred, uint32 count);
    event FeeChangeProposed(uint16 feeBps, uint32 freeAfter, address treasury, uint64 eta);
    event FeeChangeApplied(uint16 feeBps, uint32 freeAfter, address treasury);
    event AttesterSet(address attester);
    event AdminSet(address admin);

    error NotAdmin();
    error NotAttester();
    error BadReferral();
    error AlreadyReferred();
    error BadFee();
    error TooEarly();

    constructor(address _admin, address _attester, address _treasury, uint16 _feeBps, uint32 _freeAfter) {
        if (_admin == address(0) || _treasury == address(0) || _feeBps > MAX_FEE_BPS || _freeAfter == 0) revert BadFee();
        admin = _admin;
        attester = _attester;
        treasury = _treasury;
        feeBps = _feeBps;
        freeAfter = _freeAfter;
    }

    // ------------------------------------------------------------------ reads used by vaults
    /// @notice Fee for one vault's swaps, in basis points, and where it goes.
    function swapFee(address vault) external view returns (uint16 bps, address to) {
        if (referralCount[vault] >= freeAfter) return (0, treasury);
        return (feeBps, treasury);
    }

    function isFeeFree(address vault) external view returns (bool) {
        return referralCount[vault] >= freeAfter;
    }

    // ------------------------------------------------------------------ referrals
    /// @notice Record that `referred` joined through `referrer` and now qualifies.
    function recordReferral(address referrer, address referred) external {
        if (msg.sender != attester) revert NotAttester();
        if (referrer == address(0) || referred == address(0) || referrer == referred) revert BadReferral();
        if (referrerOf[referrer] == referred) revert BadReferral(); // no swapping referrals between two accounts
        if (referrerOf[referred] != address(0)) revert AlreadyReferred();
        referrerOf[referred] = referrer;
        uint32 n = ++referralCount[referrer];
        emit ReferralRecorded(referrer, referred, n);
    }

    // ------------------------------------------------------------------ admin
    function proposeFeeChange(uint16 _feeBps, uint32 _freeAfter, address _treasury) external {
        if (msg.sender != admin) revert NotAdmin();
        if (_feeBps > MAX_FEE_BPS || _freeAfter == 0 || _treasury == address(0)) revert BadFee();
        if (_freeAfter > freeAfter) revert BadFee(); // people who earned free swaps keep them
        uint64 eta = uint64(block.timestamp) + FEE_CHANGE_DELAY;
        pendingChange = FeeChange(_feeBps, _freeAfter, _treasury, eta);
        emit FeeChangeProposed(_feeBps, _freeAfter, _treasury, eta);
    }

    function applyFeeChange() external {
        FeeChange memory c = pendingChange;
        if (c.eta == 0 || block.timestamp < c.eta) revert TooEarly();
        (feeBps, freeAfter, treasury) = (c.feeBps, c.freeAfter, c.treasury);
        delete pendingChange;
        emit FeeChangeApplied(c.feeBps, c.freeAfter, c.treasury);
    }

    function setAttester(address _attester) external {
        if (msg.sender != admin) revert NotAdmin();
        attester = _attester;
        emit AttesterSet(_attester);
    }

    function setAdmin(address _admin) external {
        if (msg.sender != admin) revert NotAdmin();
        if (_admin == address(0)) revert BadFee();
        admin = _admin;
        emit AdminSet(_admin);
    }
}
