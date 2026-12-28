// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title Fort Wallet vault (draft)
/// @notice A personal vault whose safety rules live on-chain, so they hold even if the app or
///         Fort Wallet's servers are down, and even if the owner's key is stolen:
///         - each user picks, per token, a threshold (`holdAbove`) and a daily limit, plus one waiting time (`delay`).
///           Limits are in each token's own units (no shared number across tokens with different decimals).
///           A token with no limit set always waits: unknown tokens never leave instantly;
///         - a send at or under the threshold and within the daily limit goes out instantly, to any address by
///           default, or only to trusted addresses if the user chose that stricter option (`trustedOnly`);
///         - everything else waits `delay` seconds and can be cancelled by the owner or any guardian, or
///           approved by one guardian to leave at once;
///         - the owner can freeze the vault until it asks to unfreeze (which waits `delay`); a guardian's freeze
///           lasts GUARDIAN_FREEZE and each guardian can do it once per GUARDIAN_FREEZE_COOLDOWN, so one bad
///           guardian cannot lock the funds forever. While frozen, no pending change can be confirmed;
///         - loosening a rule is itself delayed: higher limits or a shorter delay wait at least 3 days, a new
///           trusted address waits the delay; one guardian can approve any of these at once instead;
///         - the vault grants no standing token approvals: the only approvals are the exact, one-call ones
///           made inside a swap or a bridge, reset to zero at once (audit finding C-1);
///         - `threshold` guardians can hand the vault to a new owner after max(48 h, delay). The owner can stop
///           that, unless the emergency key has also backed it. While a recovery is under way the vault is frozen,
///           and when it completes every held transfer and swap is void;
///         - a guardian can be replaced or removed after max(48 h, delay); the owner, the emergency key or any
///           other guardian can stop it;
///         - moves to another chain only go to the owner's own twin vault, through an allowlisted bridge,
///           and follow the same hold rules as any send;
///         - buying tokens goes through allowlisted swap routers only, with an exact, one-time approval
///           and a minimum amount out; the bought tokens land back in the vault. Buys count against
///           the same threshold and daily limit as sends (a stolen key could otherwise swap at a terrible
///           price through a router that pays out elsewhere), and larger buys wait like any send;
///         - an emergency key, created and kept offline by the user (Fort Wallet only knows its address),
///           can empty the vault to any address after EXIT_DELAY, even if the app is gone or the vault
///           is frozen. The owner or a guardian can cancel it during that window, unless `threshold` guardians
///           backed it. Only the emergency key or the exit address can complete it.
/// @dev DRAFT. Not audited. Do not deploy with real funds.
///      In production the owner would be a passkey-based smart account (ERC-4337), not a plain key.
/// @notice Thin wrapper around one bridge (native bridge, LayerZero OFT, Chainlink CCIP...).
///         The vault approves exactly `amount` (or sends it as value for ETH), calls `bridge`,
///         then resets the approval to zero.
interface IBridgeAdapter {
    function bridge(address token, uint256 amount, uint64 dstChainId, bytes32 dstVault) external payable;
}

interface IERC20Like {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

contract FortWalletVault {
    // ------------------------------------------------------------------ types
    struct Transfer {
        address token; // address(0) = native ETH
        address to;
        uint256 amount;
        uint64 executeAfter;
        bool done; // executed or cancelled
        uint32 epoch; // a completed recovery voids everything held before it
    }

    struct Limits {
        uint256 dailyLimit; // instant sends allowed per day, in this token's own units
        uint256 holdAbove; // any single send above this is held, even to a trusted address
    }

    struct PendingLimits {
        Limits limits;
        uint64 eta;
    }

    struct Recovery {
        address newOwner;
        uint64 eta;
        uint8 approvals;
        bool backedByEmergencyKey; // then the owner can no longer cancel it
    }

    struct GuardianChange {
        address oldGuardian; // address(0): add a guardian
        address newGuardian; // address(0): remove oldGuardian
        uint8 newThreshold;
        uint64 eta;
    }

    // ---------------------------------------------------------------- storage
    address public owner;
    uint64 public delay; // seconds a held transfer waits, chosen by the user
    uint64 public pendingDelay;
    uint64 public pendingDelayEta;
    mapping(address => Limits) public limits; // token (address(0) = ETH) => limits
    mapping(address => PendingLimits) public pendingLimits;
    uint32 public epoch; // bumped by each completed recovery

    bool public ownerFrozen;
    uint64 public unfreezeEta; // owner-requested unfreeze becomes possible after this
    uint64 public guardianFreezeUntil;
    mapping(address => uint64) public lastGuardianFreeze;
    GuardianChange public guardianChange;

    mapping(address => bool) public trusted;
    /// @notice false (default): a send within the limits leaves at once, to any address. true: only to trusted
    ///         addresses (stricter: every new recipient waits). Turning it on is instant (owner or a guardian);
    ///         turning it off waits like any loosening (3 days) unless a guardian approves.
    bool public trustedOnly;
    uint64 public trustedOnlyOffEta;
    mapping(address => uint64) public trustedEta; // pending trusted addresses

    // Rolling 24-hour limit (audit L-1): the last SPEND_SLOTS instant spends per token, with their time.
    // A send is instant only if the spends of the past 24 h plus this one stay within the daily limit
    // AND a slot is free (older than 24 h). So no 24-hour window ever sees more than the limit.
    struct Spend {
        uint64 time;
        uint192 amount;
    }

    mapping(address => Spend[8]) internal spends; // 8 == SPEND_SLOTS

    Transfer[] public transfers;

    address[] public guardians;
    mapping(address => bool) public isGuardian;
    uint8 public threshold;
    uint64 internal constant RECOVERY_DELAY = 48 hours; // the minimum; the real wait is max(this, delay)
    uint64 internal constant MIN_DELAY = 1 hours; // absolute floor; see `minDelay`
    /// @notice The shortest waiting time on this chain: 24 h on every chain except Ethereum (1), Polygon PoS (137),
    ///         Sepolia and local test chains (1 h). A rollup sequencer can hold a transaction back for up to about
    ///         24 h, so a guardian needs at least that long to be sure to get a cancel through (M-6, F8).
    uint64 public immutable minDelay;
    /// @notice A held transfer or swap can run only during this window after its wait, then it expires
    ///         (audit finding M-3: no "time bomb" that fires months later when a deposit arrives).
    uint64 internal constant EXECUTION_WINDOW = 14 days; // audit I-5: longer than one guardian freeze
    /// @notice How many instant sends per token are remembered for the rolling 24-hour limit (audit L-1).
    uint256 internal constant SPEND_SLOTS = 8;
    uint64 internal constant MAX_DELAY = 30 days;
    uint64 internal constant GUARDIAN_FREEZE = 7 days;
    /// @notice Minimum wait for loosening the amounts or shortening the delay (unless a guardian approves).
    uint64 internal constant SETTINGS_DELAY = 3 days;
    uint64 internal constant GUARDIAN_FREEZE_COOLDOWN = 30 days;
    uint8 internal constant MAX_GUARDIANS = 10;
    /// @notice Hard cap on the swap fee, whatever the fee registry says (1 %).
    uint16 internal constant MAX_SWAP_FEE_BPS = 100;

    /// @notice Where the swap fee and referral status come from (address(0): no fee).
    ///         Fixed at deployment: nobody can point a vault at another registry later.
    address public immutable feeRegistry;
    uint64 internal constant EXIT_DELAY = 7 days;

    // Emergency exit: works with no app, no server, and even while frozen.
    address public emergencyKey;
    address public pendingEmergencyKey;
    uint64 public emergencyKeyEta;
    address public exitTo;
    uint64 public exitEta;
    uint256 public exitNonce;
    uint8 public exitApprovals;
    mapping(uint256 => mapping(address => bool)) public exitVoted;

    Recovery public recovery;
    uint256 public recoveryNonce;
    mapping(uint256 => mapping(address => bool)) public recoveryVoted;

    // Cross-chain: the only destination is the owner's own vault on the other chain.
    // bytes32 so it can hold an EVM address, a Solana program account, or a hash for Bitcoin.
    struct Move {
        address adapter;
        uint64 dstChainId;
        bytes32 dst; // F10: the twin vault at the time of the request
    }

    mapping(uint64 => bytes32) public twinVault; // chain id => our own vault there
    mapping(uint64 => bytes32) public pendingTwinVault;
    mapping(uint64 => uint64) public twinVaultEta;
    mapping(address => bool) public bridgeAllowed;
    mapping(address => uint64) public bridgeEta;
    mapping(uint256 => Move) public moves; // transfer id => bridge details (adapter == 0 for plain sends)

    // Swaps ("Buy"): only through routers the owner approved (with the usual delay).
    mapping(address => bool) public routerAllowed;
    mapping(address => uint64) public routerEta;

    struct PendingSwap {
        address router;
        address tokenIn;
        uint256 amountIn;
        address tokenOut;
        uint256 minOut;
        bytes32 dataHash;
        uint64 executeAfter;
        bool done;
        uint32 epoch;
    }

    PendingSwap[] public pendingSwaps;

    uint256 private locked = 1;

    /// F1: pending changes kept in mappings remember the epoch they were made in (+1); a recovery voids them.
    mapping(bytes32 => uint32) internal proposedIn;
    /// F2: an owner/guardian cancel of a recovery or an exit takes effect only after CANCEL_GRACE, so the
    ///     paper key (recovery) or the guardians (exit) can still back it in time.
    uint64 internal constant CANCEL_GRACE = 24 hours;
    uint64 public recoveryCancelAt;
    uint64 public exitCancelAt;
    /// F12: a delay raised less than SETTINGS_DELAY ago does not stretch recoveries and guardian changes.
    uint64 public delayRaisedAt;
    uint64 public delayBeforeRaise;

    // ----------------------------------------------------------------- events
    event Sent(uint256 indexed id, address indexed token, address indexed to, uint256 amount);
    event Held(uint256 indexed id, address indexed token, address indexed to, uint256 amount, uint64 executeAfter);
    event Cancelled(uint256 indexed id, address by);
    event Frozen(address by);
    event FrozenUntil(address by, uint64 until);
    event UnfreezeRequested(uint64 eta);
    event Unfrozen(address by);
    event LimitsProposed(address indexed token, uint256 dailyLimit, uint256 holdAbove, uint64 eta);
    event LimitsApplied(address indexed token, uint256 dailyLimit, uint256 holdAbove);
    event LimitsChangeCancelled(address indexed token, address by);
    event DelayProposed(uint64 delay, uint64 eta);
    event DelayApplied(uint64 delay);
    event DelayChangeCancelled(address by);
    event TrustedProposed(address indexed who, uint64 eta);
    event TrustedSet(address indexed who, bool isTrusted);
    event TrustedApprovedByGuardian(address indexed who, address indexed guardian);
    event TransferApprovedByGuardian(uint256 indexed id, address indexed guardian);
    event SettingsApprovedByGuardian(address indexed guardian);
    event TrustedOnlySet(bool on);
    event TrustedOnlyOffProposed(uint64 eta);
    event ApprovalRevoked(address indexed token, address indexed spender);
    event RecoveryVoted(address indexed guardian, address indexed newOwner, uint8 approvals);
    event RecoveryBacked(address indexed newOwner);
    event RecoveryCancelled(address by);
    event GuardianChangeProposed(address indexed oldGuardian, address indexed newGuardian, uint8 newThreshold, uint64 eta);
    event GuardianChangeCancelled(address by);
    event GuardianChanged(address indexed oldGuardian, address indexed newGuardian, uint8 newThreshold);
    event OwnerChanged(address indexed oldOwner, address indexed newOwner);
    event BridgeProposed(address indexed adapter, uint64 eta);
    event BridgeSet(address indexed adapter, bool allowed);
    event TwinVaultProposed(uint64 indexed chainId, bytes32 vault, uint64 eta);
    event TwinVaultSet(uint64 indexed chainId, bytes32 vault);
    event MoveHeld(uint256 indexed id, address indexed token, uint256 amount, uint64 dstChainId, uint64 executeAfter);
    event Moved(uint256 indexed id, address indexed token, uint256 amount, uint64 dstChainId, address adapter);
    event EmergencyKeyProposed(address indexed key, uint64 eta);
    event EmergencyKeyChangeCancelled(address by);
    event EmergencyKeySet(address indexed key);
    event EmergencyExitStarted(address indexed to, uint64 eta);
    event EmergencyExitBacked(address indexed guardian, uint8 approvals);
    event EmergencyExitCancelled(address by);
    event EmergencyExitCancelRequested(address by, uint64 effectiveAt);
    event RecoveryCancelRequested(uint64 effectiveAt);
    event EmergencyExitDone(address indexed to);
    event EmergencyExitEthKept(address indexed to, uint256 amount);
    event RouterProposed(address indexed router, uint64 eta);
    event RouterSet(address indexed router, bool allowed);
    event SwapHeld(uint256 indexed id, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint64 executeAfter);
    event SwapCancelled(uint256 indexed id, address by);
    event SwapFeePaid(address indexed token, address indexed to, uint256 fee);
    event Swapped(address indexed router, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint256 amountOut);

    // ----------------------------------------------------------------- errors
    error NotOwner();
    error NotGuardian();
    error NotOwnerOrGuardian();
    error IsFrozen();
    error TooEarly();
    error AlreadyDone();
    error BadConfig();
    error ExitBacked();
    error RecoveryBackedByEmergencyKey();
    error FreezeCooldown();
    error Expired();
    error NotProposed();
    error CallFailed();
    error NoRecovery();
    error Reentrancy();
    error BridgeNotAllowed();
    error NoTwinVault();
    error NotEmergencyKey();
    error RouterNotAllowed();
    error SlippageExceeded();
    error NoExit();

    // -------------------------------------------------------------- modifiers
    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// F7: the emergency key can also stop things (cancel, pull, stricter mode), never move funds.
    modifier onlyOwnerOrGuardian() {
        if (msg.sender != owner && !isGuardian[msg.sender] && msg.sender != emergencyKey) revert NotOwnerOrGuardian();
        _;
    }

    modifier notFrozen() {
        if (frozen()) revert IsFrozen();
        _;
    }

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    // ------------------------------------------------------------ constructor
    constructor(
        address _owner,
        address[] memory _guardians,
        uint8 _threshold,
        address[] memory _tokens,
        uint256[] memory _dailyLimits,
        uint256[] memory _holdAbove,
        uint64 _delay,
        address _emergencyKey,
        address _feeRegistry
    ) {
        // F8: every rollup sequencer can hold a cancel back (Arbitrum/Orbit 24 h, OP Stack 12 h): 24 h unless
        // the chain is known to have no single sequencer (Ethereum, Polygon PoS) or is a local test chain.
        uint256 c = block.chainid;
        minDelay = (c == 1 || c == 137 || c == 11155111 || c == 31337) ? MIN_DELAY : 24 hours;
        if (_owner == address(0) || _delay < minDelay || _delay > MAX_DELAY) revert BadConfig();
        if (_emergencyKey == address(0) || _emergencyKey == _owner) revert BadConfig();
        // No guardian at all is allowed (threshold 0), but then nothing can be "backed by guardians".
        if (_threshold > _guardians.length || _guardians.length > MAX_GUARDIANS) revert BadConfig();
        if ((_threshold == 0) != (_guardians.length == 0)) revert BadConfig();
        if (_tokens.length != _dailyLimits.length || _tokens.length != _holdAbove.length) revert BadConfig();
        owner = _owner;
        for (uint256 i; i < _guardians.length; i++) {
            address g = _guardians[i];
            if (g == address(0) || g == _owner || g == _emergencyKey || g == address(this) || isGuardian[g]) revert BadConfig(); // F11, I-7
            isGuardian[g] = true;
            guardians.push(g);
        }
        threshold = _threshold;
        delay = _delay;
        for (uint256 i; i < _tokens.length; i++) {
            limits[_tokens[i]] = Limits(_dailyLimits[i], _holdAbove[i]);
        }
        emergencyKey = _emergencyKey;
        feeRegistry = _feeRegistry;
    }

    receive() external payable {}

    // ------------------------------------------------------------- sending
    /// @notice Send tokens or ETH. Goes out now if the recipient is trusted, the amount is at or
    ///         under `holdAbove`, and the daily limit allows; otherwise it is held for `delay`
    ///         and can be cancelled.
    /// @return id the transfer id
    /// @return instant true if it went out immediately
    function send(address token, address to, uint256 amount)
        external
        onlyOwner
        notFrozen
        nonReentrant
        returns (uint256 id, bool instant)
    {
        if (to == address(0) || amount == 0) revert BadConfig();
        instant = (trusted[to] || !trustedOnly) && _spendInstantly(token, amount);

        id = transfers.length;
        if (instant) {
            transfers.push(Transfer(token, to, amount, uint64(block.timestamp), true, epoch));
            _pay(token, to, amount);
            emit Sent(id, token, to, amount);
        } else {
            uint64 eta = uint64(block.timestamp) + delay;
            transfers.push(Transfer(token, to, amount, eta, false, epoch));
            emit Held(id, token, to, amount, eta);
        }
    }

    /// @notice Release a held transfer once its delay is over. Anyone may call it (e.g. a keeper).
    function execute(uint256 id) external notFrozen nonReentrant {
        Transfer storage t = transfers[id];
        if (t.done || t.epoch != epoch) revert AlreadyDone();
        if (block.timestamp < t.executeAfter) revert TooEarly();
        if (block.timestamp > t.executeAfter + EXECUTION_WINDOW) revert Expired();
        _release(id, t);
    }

    /// @notice A guardian approves a held transfer, so it leaves at once instead of after the delay.
    ///         The owner started it; another person checks it (amount, recipient) and approves. A thief holding
    ///         only the owner key cannot skip the wait without a guardian's agreement, and a guardian cannot
    ///         fast-track a payment to itself.
    function approveTransfer(uint256 id) external notFrozen nonReentrant {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        Transfer storage t = transfers[id];
        if (t.done || t.epoch != epoch) revert AlreadyDone();
        if (block.timestamp > t.executeAfter + EXECUTION_WINDOW) revert Expired();
        if (t.to == msg.sender) revert BadConfig();
        emit TransferApprovedByGuardian(id, msg.sender);
        _release(id, t);
    }

    function _release(uint256 id, Transfer storage t) internal {
        t.done = true;
        Move memory m = moves[id];
        if (m.adapter != address(0)) {
            // Re-check at release time: a guardian may have pulled the bridge or the twin vault meanwhile.
            if (!bridgeAllowed[m.adapter]) revert BridgeNotAllowed();
            if (twinVault[m.dstChainId] != m.dst) revert NoTwinVault(); // F10: same destination as requested
            _bridge(t.token, t.amount, m);
            emit Moved(id, t.token, t.amount, m.dstChainId, m.adapter);
        } else {
            _pay(t.token, t.to, t.amount);
            emit Sent(id, t.token, t.to, t.amount);
        }
    }

    // ---------------------------------------------------------- cross-chain
    /// @notice Move funds to the owner's own vault on another chain. There is no destination
    ///         parameter on purpose: a scammer cannot talk the owner into bridging to them.
    ///         Same rules as `send`: instant only at or under `holdAbove` and within the daily limit.
    function moveToChain(address token, uint256 amount, uint64 dstChainId, address adapter)
        external
        onlyOwner
        notFrozen
        nonReentrant
        returns (uint256 id, bool instant)
    {
        if (amount == 0) revert BadConfig();
        if (!bridgeAllowed[adapter]) revert BridgeNotAllowed();
        if (twinVault[dstChainId] == bytes32(0)) revert NoTwinVault();
        instant = _spendInstantly(token, amount);

        id = transfers.length;
        Move memory m = Move(adapter, dstChainId, twinVault[dstChainId]);
        moves[id] = m;
        if (instant) {
            transfers.push(Transfer(token, adapter, amount, uint64(block.timestamp), true, epoch));
            _bridge(token, amount, m);
            emit Moved(id, token, amount, dstChainId, adapter);
        } else {
            uint64 eta = uint64(block.timestamp) + delay;
            transfers.push(Transfer(token, adapter, amount, eta, false, epoch));
            emit MoveHeld(id, token, amount, dstChainId, eta);
        }
    }

    /// @notice Allowing a new bridge is a loosening: it waits for the current delay.
    function proposeBridge(address adapter) external onlyOwner {
        if (adapter == address(0)) revert BadConfig();
        uint64 eta = uint64(block.timestamp) + delay;
        bridgeEta[adapter] = eta;
        _stamp(4, bytes32(uint256(uint160(adapter))));
        emit BridgeProposed(adapter, eta);
    }

    function confirmBridge(address adapter) external notFrozen {
        _ready(bridgeEta[adapter]);
        _fresh(4, bytes32(uint256(uint160(adapter))));
        delete bridgeEta[adapter];
        bridgeAllowed[adapter] = true;
        emit BridgeSet(adapter, true);
    }

    /// @notice Pulling a bridge (e.g. after news of a hack) is instant. Owner or any guardian.
    function removeBridge(address adapter) external onlyOwnerOrGuardian {
        bridgeAllowed[adapter] = false;
        delete bridgeEta[adapter];
        emit BridgeSet(adapter, false);
    }

    /// @notice Registering (or changing) our own vault on another chain also waits for the delay,
    ///         so a stolen key cannot point a "twin" at the thief's address.
    function proposeTwinVault(uint64 chainId, bytes32 vault) external onlyOwner {
        if (vault == bytes32(0)) revert BadConfig();
        uint64 eta = uint64(block.timestamp) + delay;
        pendingTwinVault[chainId] = vault;
        twinVaultEta[chainId] = eta;
        _stamp(5, bytes32(uint256(chainId)));
        emit TwinVaultProposed(chainId, vault, eta);
    }

    function confirmTwinVault(uint64 chainId) external notFrozen {
        _ready(twinVaultEta[chainId]);
        _fresh(5, bytes32(uint256(chainId)));
        twinVault[chainId] = pendingTwinVault[chainId];
        delete pendingTwinVault[chainId];
        delete twinVaultEta[chainId];
        emit TwinVaultSet(chainId, twinVault[chainId]);
    }

    /// @notice Dropping a twin vault (or a pending one) is instant. Owner or any guardian.
    function removeTwinVault(uint64 chainId) external onlyOwnerOrGuardian {
        delete twinVault[chainId];
        delete pendingTwinVault[chainId];
        delete twinVaultEta[chainId];
        emit TwinVaultSet(chainId, bytes32(0));
    }

    /// @notice "That wasn't me." The owner or any guardian can stop a held transfer.
    function cancel(uint256 id) external onlyOwnerOrGuardian {
        Transfer storage t = transfers[id];
        if (t.done) revert AlreadyDone();
        t.done = true;
        emit Cancelled(id, msg.sender);
    }

    // ------------------------------------------------------------- freezing
    /// @notice True while the owner's freeze, a guardian's freeze or a recovery in progress stops the vault.
    function frozen() public view returns (bool) {
        return ownerFrozen || block.timestamp < guardianFreezeUntil || recovery.eta != 0;
    }

    /// @notice Stop everything at once. Owner or any single guardian.
    ///         The owner's freeze lasts until the owner unfreezes (which waits `delay`).
    ///         A guardian's freeze lasts GUARDIAN_FREEZE, and each guardian can freeze again only
    ///         GUARDIAN_FREEZE_COOLDOWN after its last freeze: a single bad guardian cannot lock the funds
    ///         forever (audit finding H-2). Several guardians, or a recovery, keep it stopped longer.
    function freeze() external onlyOwnerOrGuardian {
        if (msg.sender == owner) {
            ownerFrozen = true;
            unfreezeEta = 0;
            emit Frozen(msg.sender);
            return;
        }
        uint64 last = lastGuardianFreeze[msg.sender];
        if (last != 0 && block.timestamp < last + GUARDIAN_FREEZE_COOLDOWN) revert FreezeCooldown();
        lastGuardianFreeze[msg.sender] = uint64(block.timestamp);
        uint64 until = uint64(block.timestamp) + GUARDIAN_FREEZE;
        if (until > guardianFreezeUntil) guardianFreezeUntil = until;
        emit FrozenUntil(msg.sender, guardianFreezeUntil);
    }

    /// @notice The owner asks to lift its own freeze; it takes effect only after `delay`.
    ///         It does not shorten a guardian's freeze.
    function requestUnfreeze() external onlyOwner {
        unfreezeEta = uint64(block.timestamp) + delay;
        emit UnfreezeRequested(unfreezeEta);
    }

    function unfreeze() external onlyOwner {
        if (unfreezeEta == 0 || block.timestamp < unfreezeEta) revert TooEarly();
        ownerFrozen = false;
        unfreezeEta = 0;
        emit Unfrozen(msg.sender);
    }

    // -------------------------------------------------------- configuration
    /// @notice The user sets, per token, the daily limit for instant sends and the amount above which a
    ///         single send is held. Units are the token's own (6 decimals for USDC, 8 for WBTC, 18 for ETH).
    ///         Tightening (both values lower or equal) applies at once; loosening waits for the current delay,
    ///         so a stolen key cannot switch the holds off. Limits (0, 0) mean "always wait".
    function proposeLimits(address token, uint256 dailyLimit, uint256 holdAbove) external onlyOwner {
        Limits memory cur = limits[token];
        if (dailyLimit <= cur.dailyLimit && holdAbove <= cur.holdAbove) {
            limits[token] = Limits(dailyLimit, holdAbove);
            delete pendingLimits[token];
            emit LimitsApplied(token, dailyLimit, holdAbove);
        } else {
            uint64 eta = uint64(block.timestamp) + _settingsWait();
            pendingLimits[token] = PendingLimits(Limits(dailyLimit, holdAbove), eta);
            _stamp(2, bytes32(uint256(uint160(token))));
            emit LimitsProposed(token, dailyLimit, holdAbove, eta);
        }
    }

    /// @dev Loosening the amounts or shortening the wait takes at least SETTINGS_DELAY (3 days), or the user's own
    ///      delay if longer, unless a guardian approves it (approveLimits / approveDelay).
    function _settingsWait() internal view returns (uint64) {
        return delay > SETTINGS_DELAY ? delay : SETTINGS_DELAY;
    }

    /// @notice A guardian approves the owner's waiting change of limits: it applies at once.
    /// F6: the guardian states the values it checked; a request swapped meanwhile is refused.
    function approveLimits(address token, uint256 dailyLimit, uint256 holdAbove) external notFrozen {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        PendingLimits memory p = pendingLimits[token];
        if (p.eta == 0) revert NotProposed();
        _fresh(2, bytes32(uint256(uint160(token))));
        if (block.timestamp > p.eta + CONFIRM_WINDOW) revert Expired();
        if (p.limits.dailyLimit != dailyLimit || p.limits.holdAbove != holdAbove) revert BadConfig();
        limits[token] = p.limits;
        delete pendingLimits[token];
        emit SettingsApprovedByGuardian(msg.sender);
        emit LimitsApplied(token, p.limits.dailyLimit, p.limits.holdAbove);
    }

    /// @notice A guardian approves the owner's waiting shorter delay: it applies at once.
    /// F6: the guardian states the delay it checked.
    function approveDelay(uint64 newDelay) external notFrozen {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        if (pendingDelayEta == 0) revert NotProposed();
        if (block.timestamp > pendingDelayEta + CONFIRM_WINDOW) revert Expired();
        if (pendingDelay != newDelay) revert BadConfig();
        delay = pendingDelay;
        delete pendingDelay;
        delete pendingDelayEta;
        emit SettingsApprovedByGuardian(msg.sender);
        emit DelayApplied(delay);
    }

    function applyLimits(address token) external notFrozen {
        PendingLimits memory p = pendingLimits[token];
        _ready(p.eta);
        _fresh(2, bytes32(uint256(uint160(token))));
        limits[token] = p.limits;
        delete pendingLimits[token];
        emit LimitsApplied(token, p.limits.dailyLimit, p.limits.holdAbove);
    }

    /// @notice Drop a waiting loosening. Owner or any guardian (e.g. when the key is stolen).
    function cancelPendingLimits(address token) external onlyOwnerOrGuardian {
        delete pendingLimits[token];
        emit LimitsChangeCancelled(token, msg.sender);
    }

    /// @notice The waiting time for held transfers. Longer applies at once; shorter waits for the current delay.
    function proposeDelay(uint64 newDelay) external onlyOwner {
        if (newDelay < minDelay || newDelay > MAX_DELAY) revert BadConfig();
        if (newDelay >= delay) {
            // F12: remember the delay before a raise; for SETTINGS_DELAY it still sets the recovery wait
            if (newDelay > delay && block.timestamp >= delayRaisedAt + SETTINGS_DELAY) {
                delayBeforeRaise = delay;
                delayRaisedAt = uint64(block.timestamp);
            }
            delay = newDelay;
            delete pendingDelay;
            delete pendingDelayEta;
            emit DelayApplied(newDelay);
        } else {
            pendingDelay = newDelay;
            pendingDelayEta = uint64(block.timestamp) + _settingsWait();
            emit DelayProposed(newDelay, pendingDelayEta);
        }
    }

    function applyDelay() external notFrozen {
        _ready(pendingDelayEta);
        delay = pendingDelay;
        delete pendingDelay;
        delete pendingDelayEta;
        emit DelayApplied(delay);
    }

    function cancelPendingDelay() external onlyOwnerOrGuardian {
        delete pendingDelay;
        delete pendingDelayEta;
        emit DelayChangeCancelled(msg.sender);
    }

    /// @notice Adding a trusted address is delayed (a thief could add their own);
    ///         removing one is instant.
    function proposeTrusted(address who) external onlyOwner {
        uint64 eta = uint64(block.timestamp) + delay;
        trustedEta[who] = eta;
        _stamp(1, bytes32(uint256(uint160(who))));
        emit TrustedProposed(who, eta);
    }

    function confirmTrusted(address who) external notFrozen {
        _ready(trustedEta[who]);
        _fresh(1, bytes32(uint256(uint160(who))));
        delete trustedEta[who];
        trusted[who] = true;
        emit TrustedSet(who, true);
    }

    /// @notice A guardian approves a trusted address the owner proposed, so it is trusted at once instead of
    ///         after the delay. The owner proposes, a guardian (another person) checks and approves: a thief
    ///         holding only the owner key still cannot trust their own address without a guardian's agreement.
    function approveTrusted(address who) external notFrozen {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        if (trustedEta[who] == 0) revert NotProposed();
        _fresh(1, bytes32(uint256(uint160(who))));
        if (block.timestamp > trustedEta[who] + CONFIRM_WINDOW) revert Expired();
        if (who == msg.sender) revert BadConfig(); // a guardian cannot fast-track its own address
        delete trustedEta[who];
        trusted[who] = true;
        emit TrustedApprovedByGuardian(who, msg.sender);
        emit TrustedSet(who, true);
    }

    /// @notice Stricter: instant sends only to trusted addresses. Owner or any guardian (e.g. when the key is stolen).
    ///         Also cancels a waiting request to turn it off.
    function requireTrustedForInstant() external onlyOwnerOrGuardian {
        trustedOnly = true;
        trustedOnlyOffEta = 0;
        emit TrustedOnlySet(true);
    }

    /// @notice Looser: instant sends within the limits to any address again. Waits like any loosening.
    function proposeAnyAddressInstant() external onlyOwner {
        if (!trustedOnly) return;
        trustedOnlyOffEta = uint64(block.timestamp) + _settingsWait();
        emit TrustedOnlyOffProposed(trustedOnlyOffEta);
    }

    function applyAnyAddressInstant() external notFrozen {
        _ready(trustedOnlyOffEta);
        trustedOnly = false;
        trustedOnlyOffEta = 0;
        emit TrustedOnlySet(false);
    }

    /// @notice A guardian approves the owner's request at once.
    function approveAnyAddressInstant() external notFrozen {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        if (trustedOnlyOffEta == 0) revert NotProposed();
        if (block.timestamp > trustedOnlyOffEta + CONFIRM_WINDOW) revert Expired();
        trustedOnly = false;
        trustedOnlyOffEta = 0;
        emit SettingsApprovedByGuardian(msg.sender);
        emit TrustedOnlySet(false);
    }

    function removeTrusted(address who) external onlyOwnerOrGuardian {
        trusted[who] = false;
        delete trustedEta[who];
        emit TrustedSet(who, false);
    }

    // ------------------------------------------------------------ approvals
    // Audit finding C-1: the vault used to let the owner approve any spender, at once and outside every
    // hold, so a stolen key could approve itself and pull every token. Standing approvals are gone: the only
    // approvals the vault makes are the exact, one-call ones inside a swap or a bridge, reset to zero in the
    // same transaction. Connecting the vault to dApps will need its own held, capped design.

    /// @notice Set leftover allowances to zero (e.g. a token that refused the reset). Owner or any guardian.
    function revokeMany(address[] calldata tokens, address[] calldata spenders) external onlyOwnerOrGuardian {
        if (tokens.length != spenders.length) revert BadConfig();
        for (uint256 i; i < tokens.length; i++) {
            // F4: only an ERC-20 allowance that really exists. On an ERC-721, approve(x, 0) GIVES x the NFT #0.
            (bool ok, bytes memory r) =
                tokens[i].staticcall(abi.encodeWithSignature("allowance(address,address)", address(this), spenders[i]));
            if (!ok || r.length < 32 || abi.decode(r, (uint256)) == 0) continue;
            _call(tokens[i], abi.encodeCall(IERC20Like.approve, (spenders[i], 0)));
            emit ApprovalRevoked(tokens[i], spenders[i]);
        }
    }

    // ------------------------------------------------------------------ swaps
    /// @notice Buy `tokenOut` with `amountIn` of `tokenIn` through an approved router.
    ///         `data` is the router call built by the app (Uniswap, an aggregator...).
    ///         At or under the threshold and within the daily limit it runs now; otherwise it is
    ///         queued for `delay` and can be cancelled, exactly like a send.
    /// @return id      pending swap id (type(uint256).max when it ran at once)
    /// @return amountOut tokens received (0 when queued)
    function swap(address router, address tokenIn, uint256 amountIn, address tokenOut, uint256 minOut, bytes calldata data)
        external
        onlyOwner
        notFrozen
        nonReentrant
        returns (uint256 id, uint256 amountOut)
    {
        if (!routerAllowed[router]) revert RouterNotAllowed();
        if (amountIn == 0 || tokenIn == tokenOut || tokenIn == address(0) || tokenOut == address(0)) revert BadConfig();
        // F3: in trusted-only mode a swap never runs at once (the router can pay the output to anyone)
        if (!trustedOnly && _spendInstantly(tokenIn, amountIn)) {
            amountOut = _swap(router, tokenIn, amountIn, tokenOut, minOut, data);
            return (type(uint256).max, amountOut);
        }
        id = pendingSwaps.length;
        uint64 eta = uint64(block.timestamp) + delay;
        pendingSwaps.push(PendingSwap(router, tokenIn, amountIn, tokenOut, minOut, keccak256(data), eta, false, epoch));
        emit SwapHeld(id, tokenIn, amountIn, tokenOut, eta);
    }

    /// @notice Run a queued buy after its delay, with the original router data. Only the owner can pick the
    ///         moment (audit L-4: nobody else can fire it when the price is worst), and only within
    ///         EXECUTION_WINDOW after the wait (audit M-3).
    function executeSwap(uint256 id, bytes calldata data) external onlyOwner notFrozen nonReentrant returns (uint256 amountOut) {
        PendingSwap storage p = pendingSwaps[id];
        if (p.done || p.epoch != epoch) revert AlreadyDone();
        if (block.timestamp < p.executeAfter) revert TooEarly();
        if (block.timestamp > p.executeAfter + EXECUTION_WINDOW) revert Expired();
        if (keccak256(data) != p.dataHash) revert BadConfig();
        if (!routerAllowed[p.router]) revert RouterNotAllowed();
        p.done = true;
        amountOut = _swap(p.router, p.tokenIn, p.amountIn, p.tokenOut, p.minOut, data);
    }

    function cancelSwap(uint256 id) external onlyOwnerOrGuardian {
        PendingSwap storage p = pendingSwaps[id];
        if (p.done) revert AlreadyDone();
        p.done = true;
        emit SwapCancelled(id, msg.sender);
    }

    function _swap(address router, address tokenIn, uint256 amountIn, address tokenOut, uint256 minOut, bytes calldata data)
        internal
        returns (uint256 amountOut)
    {
        // Swap fee: 0.8 % today, 0 once the owner has referred 5 people. Taken from the amount
        // being spent, so the user pays exactly `amountIn` in total. Capped by MAX_SWAP_FEE_BPS.
        // Audit M-5: the router gets arbitrary data, so a "router" that is really a token contract (or this
        // vault) could be told to move funds. Refuse those targets, refuse token-moving function selectors,
        // and check that no ETH left the vault during the call.
        if (router == tokenIn || router == tokenOut || router == address(this) || router == feeRegistry) revert RouterNotAllowed();
        if (data.length < 4 || _isTokenMover(bytes4(data[:4]))) revert RouterNotAllowed();
        // F5: a "router" that holds balances (a token, a pool, a vault) can move what the vault holds THERE.
        (bool isToken, bytes memory b) = router.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        if (isToken && b.length >= 32) revert RouterNotAllowed();
        (uint256 fee, address feeTo) = swapFeeFor(amountIn);
        if (fee > 0) {
            // Audit L-3: a fee that cannot be paid (e.g. a blacklisted treasury) never blocks the user's swap.
            (bool feeOk, bytes memory r) = tokenIn.call(abi.encodeCall(IERC20Like.transfer, (feeTo, fee)));
            if (feeOk && (r.length == 0 || abi.decode(r, (bool)))) {
                emit SwapFeePaid(tokenIn, feeTo, fee);
                amountIn -= fee;
            }
        }
        uint256 inBefore = _balanceOf(tokenIn);
        uint256 outBefore = _balanceOf(tokenOut);
        uint256 ethBefore = address(this).balance;
        _call(tokenIn, abi.encodeCall(IERC20Like.approve, (router, amountIn)));
        (bool ok,) = router.call(data);
        if (!ok) revert CallFailed();
        _call(tokenIn, abi.encodeCall(IERC20Like.approve, (router, 0)));
        if (address(this).balance < ethBefore) revert SlippageExceeded();
        if (inBefore - _balanceOf(tokenIn) > amountIn) revert SlippageExceeded();
        amountOut = _balanceOf(tokenOut) - outBefore;
        if (amountOut < minOut) revert SlippageExceeded();
        emit Swapped(router, tokenIn, amountIn, tokenOut, amountOut);
    }

    /// @dev ERC-20 / ERC-721 / ERC-1155 functions that move or allow moving tokens. A real swap router
    ///      never needs to be called with one of these.
    function _isTokenMover(bytes4 sel) internal pure returns (bool) {
        return sel == 0xa9059cbb // transfer(address,uint256)
            || sel == 0x23b872dd // transferFrom(address,address,uint256)
            || sel == 0x095ea7b3 // approve(address,uint256)
            || sel == 0x39509351 // increaseAllowance(address,uint256)
            || sel == 0xd505accf // permit(...) EIP-2612
            || sel == 0xa22cb465 // setApprovalForAll(address,bool)
            || sel == 0x42842e0e // safeTransferFrom(address,address,uint256)
            || sel == 0xb88d4fde // safeTransferFrom(address,address,uint256,bytes)
            || sel == 0xf242432a // safeTransferFrom ERC-1155
            || sel == 0x2eb2c2d6 // safeBatchTransferFrom ERC-1155
            || sel == 0x87517c45 // Permit2 approve(address,address,uint160,uint48)
            || sel == 0x36c78516; // Permit2 transferFrom(address,address,uint160,address)
    }

    /// @notice The fee this vault would pay on a swap of `amountIn` right now.
    ///         If the registry is missing or broken, swaps still work and pay no fee.
    function swapFeeFor(uint256 amountIn) public view returns (uint256 fee, address to) {
        if (feeRegistry == address(0)) return (0, address(0));
        (bool ok, bytes memory ret) = feeRegistry.staticcall(abi.encodeWithSignature("swapFee(address)", address(this)));
        if (!ok || ret.length < 64) return (0, address(0));
        (uint256 bps, address t) = abi.decode(ret, (uint256, address));
        if (bps == 0 || t == address(0)) return (0, address(0));
        if (bps > MAX_SWAP_FEE_BPS) bps = MAX_SWAP_FEE_BPS;
        return (amountIn * bps / 10_000, t);
    }

    /// @notice Approving a new router is a loosening: it waits for the current delay.
    function proposeRouter(address router) external onlyOwner {
        if (router == address(0)) revert BadConfig();
        routerEta[router] = uint64(block.timestamp) + delay;
        _stamp(3, bytes32(uint256(uint160(router))));
        emit RouterProposed(router, routerEta[router]);
    }

    function confirmRouter(address router) external notFrozen {
        _ready(routerEta[router]);
        _fresh(3, bytes32(uint256(uint160(router))));
        delete routerEta[router];
        routerAllowed[router] = true;
        emit RouterSet(router, true);
    }

    /// @notice Pulling a router (e.g. after news of an exploit) is instant. Owner or any guardian.
    function removeRouter(address router) external onlyOwnerOrGuardian {
        routerAllowed[router] = false;
        delete routerEta[router];
        emit RouterSet(router, false);
    }

    function _balanceOf(address token) internal view returns (uint256) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        if (!ok || ret.length < 32) revert CallFailed();
        return abi.decode(ret, (uint256));
    }

    // ------------------------------------------------------------- emergency exit
    /// @notice Called with the offline emergency key, from any wallet or block explorer.
    ///         Starts a 7-day countdown; after it, everything can go to `to`.
    ///         Not blocked by a freeze: the point is to work when nothing else does.
    function startEmergencyExit(address to) external {
        if (msg.sender != emergencyKey) revert NotEmergencyKey();
        if (to == address(0)) revert BadConfig();
        exitTo = to;
        exitEta = uint64(block.timestamp) + EXIT_DELAY;
        exitNonce++;
        exitApprovals = 0;
        exitCancelAt = 0;
        emit EmergencyExitStarted(to, exitEta);
    }

    /// @notice A guardian confirms the exit is genuine. Once `threshold` guardians back it, neither the
    ///         owner (whose key may be stolen) nor a single guardian can cancel it (audit finding H-2).
    /// F6: the guardian states the exit address it checked.
    function backEmergencyExit(address to) external {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        if (exitEta == 0) revert NoExit();
        if (to != exitTo) revert BadConfig();
        if (exitVoted[exitNonce][msg.sender]) return;
        exitVoted[exitNonce][msg.sender] = true;
        exitApprovals++;
        if (exitApprovals >= threshold) exitCancelAt = 0; // F2: backed in time, a pending cancel dies
        emit EmergencyExitBacked(msg.sender, exitApprovals);
    }

    /// @notice The owner or any guardian stops an exit they did not ask for (stolen emergency key),
    ///         unless `threshold` guardians backed it. The emergency key can always stop its own exit.
    function cancelEmergencyExit() external {
        if (exitEta == 0) revert NoExit();
        if (msg.sender != emergencyKey) {
            if (msg.sender != owner && !isGuardian[msg.sender]) revert NotOwnerOrGuardian();
            if (threshold != 0) { // with no guardian, nothing is backed and the cancel is immediate
                if (exitApprovals >= threshold) revert ExitBacked();
                // F2: give the guardians CANCEL_GRACE to back it; meanwhile the exit cannot complete
                if (exitCancelAt == 0) {
                    exitCancelAt = uint64(block.timestamp) + CANCEL_GRACE;
                    emit EmergencyExitCancelRequested(msg.sender, exitCancelAt);
                    return;
                }
                if (block.timestamp < exitCancelAt) revert TooEarly();
            }
        }
        delete exitTo;
        delete exitEta;
        exitApprovals = 0;
        exitCancelAt = 0;
        exitNonce++;
        emit EmergencyExitCancelled(msg.sender);
    }

    /// @notice After the countdown the emergency key or the exit address finishes the exit: every listed
    ///         token and all ETH go to `exitTo`. Strangers cannot burn the exit with an empty list (M-1).
    function completeEmergencyExit(address[] calldata tokens) external nonReentrant {
        if (exitEta == 0) revert NoExit();
        if (msg.sender != emergencyKey && msg.sender != exitTo) revert NotEmergencyKey();
        if (block.timestamp < exitEta || exitCancelAt != 0) revert TooEarly(); // F2: a cancel is pending
        address to = exitTo;
        delete exitTo;
        delete exitEta;
        exitApprovals = 0;
        exitNonce++;
        for (uint256 i; i < tokens.length; i++) {
            (bool ok, bytes memory ret) = tokens[i].staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
            if (ok && ret.length >= 32) {
                uint256 bal = abi.decode(ret, (uint256));
                if (bal != 0) _call(tokens[i], abi.encodeCall(IERC20Like.transfer, (to, bal)));
            }
        }
        if (address(this).balance != 0) {
            // F13: ETH refused by `to` stays in the vault; the tokens still leave (anyone can send 1 wei here)
            uint256 bal = address(this).balance;
            (bool sent,) = to.call{value: bal}("");
            if (!sent) emit EmergencyExitEthKept(to, bal);
        }
        emit EmergencyExitDone(to);
    }

    /// @notice Replace the emergency key (e.g. the paper copy was lost). Waits EXIT_DELAY,
    ///         and the owner or a guardian can cancel, so a thief cannot swap it for their own.
    function proposeEmergencyKey(address key) external onlyOwner {
        if (key == address(0) || key == owner || isGuardian[key] || key == address(this)) revert BadConfig(); // F11
        pendingEmergencyKey = key;
        emergencyKeyEta = uint64(block.timestamp) + EXIT_DELAY;
        emit EmergencyKeyProposed(key, emergencyKeyEta);
    }

    function cancelEmergencyKeyChange() external onlyOwnerOrGuardian {
        if (msg.sender == emergencyKey) revert NotOwnerOrGuardian(); // F7: the old key cannot block its own rotation
        delete pendingEmergencyKey;
        delete emergencyKeyEta;
        emit EmergencyKeyChangeCancelled(msg.sender);
    }

    function confirmEmergencyKey() external notFrozen {
        _ready(emergencyKeyEta);
        if (pendingEmergencyKey == owner || isGuardian[pendingEmergencyKey]) revert BadConfig(); // F11
        emergencyKey = pendingEmergencyKey;
        delete pendingEmergencyKey;
        delete emergencyKeyEta;
        // audit I-3: an exit started by the old (lost or stolen) key does not survive its replacement
        if (exitEta != 0) {
            delete exitTo;
            delete exitEta;
            exitApprovals = 0;
            exitCancelAt = 0;
            exitNonce++;
            emit EmergencyExitCancelled(address(this));
        }
        emit EmergencyKeySet(emergencyKey);
    }

    // ------------------------------------------------------------- recovery
    /// @notice A guardian backs handing the vault to `newOwner` (e.g. the owner's new phone).
    ///         A vote for a different address starts a new round. Once `threshold` guardians agree,
    ///         the vault is frozen until the recovery completes or is cancelled.
    function voteRecovery(address newOwner) external {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        if (newOwner == address(0) || newOwner == emergencyKey || newOwner == address(this)) revert BadConfig();
        if (recovery.newOwner != newOwner) {
            if (recovery.backedByEmergencyKey) revert RecoveryBackedByEmergencyKey();
            recoveryNonce++;
            recovery = Recovery(newOwner, 0, 0, false);
            recoveryCancelAt = 0;
        }
        if (!recoveryVoted[recoveryNonce][msg.sender]) {
            recoveryVoted[recoveryNonce][msg.sender] = true;
            recovery.approvals++;
        }
        if (recovery.eta == 0 && recovery.approvals >= threshold) {
            recovery.eta = uint64(block.timestamp) + _recoveryWait();
        }
        emit RecoveryVoted(msg.sender, newOwner, recovery.approvals);
    }

    /// @notice The paper emergency key confirms the recovery. With it, the owner can no longer cancel:
    ///         a thief holding only the owner key cannot block the real user forever (audit finding H-2).
    function backRecovery(address newOwner) external {
        if (msg.sender != emergencyKey) revert NotEmergencyKey();
        if (recovery.newOwner == address(0) || recovery.newOwner != newOwner) revert NoRecovery();
        recovery.backedByEmergencyKey = true;
        recoveryCancelAt = 0; // F2: backed in time, a pending owner cancel dies
        emit RecoveryBacked(newOwner);
    }

    /// @notice The real owner stops a fake recovery during the waiting window, unless the emergency key
    ///         backed it. The emergency key can always stop a recovery.
    function cancelRecovery() external {
        if (recovery.newOwner == address(0)) revert NoRecovery();
        if (msg.sender != emergencyKey) {
            if (msg.sender != owner) revert NotOwner();
            if (recovery.backedByEmergencyKey) revert RecoveryBackedByEmergencyKey();
            // F2: the paper key gets CANCEL_GRACE to back it; meanwhile the recovery cannot complete
            if (recoveryCancelAt == 0) {
                recoveryCancelAt = uint64(block.timestamp) + CANCEL_GRACE;
                emit RecoveryCancelRequested(recoveryCancelAt);
                return;
            }
            if (block.timestamp < recoveryCancelAt) revert TooEarly();
        }
        delete recovery;
        recoveryCancelAt = 0;
        recoveryNonce++;
        emit RecoveryCancelled(msg.sender);
    }

    /// @notice Hands the vault over. Everything the old key left waiting (transfers, swaps) becomes void,
    ///         and the old owner's freeze is lifted for the new owner.
    function completeRecovery() external {
        Recovery memory r = recovery;
        if (r.eta == 0) revert NoRecovery();
        if (block.timestamp < r.eta || recoveryCancelAt != 0) revert TooEarly(); // F2: an owner cancel is pending
        emit OwnerChanged(owner, r.newOwner);
        owner = r.newOwner;
        delete recovery;
        recoveryNonce++;
        epoch++;
        ownerFrozen = false;
        unfreezeEta = 0;
        // F1: everything the old key left waiting is void (keyed changes through the epoch, these here)
        delete pendingDelay;
        delete pendingDelayEta;
        trustedOnlyOffEta = 0;
        delete pendingEmergencyKey;
        delete emergencyKeyEta;
        delete guardianChange;
        if (isGuardian[r.newOwner]) _dropGuardian(r.newOwner);
    }

    // ------------------------------------------------------------- guardians
    /// @notice Replace (old, new), add (0, new) or remove (old, 0) a guardian, and set the threshold.
    ///         Waits max(48 h, delay). The owner, the emergency key, or any guardian other than the one
    ///         being removed can stop it: a thief cannot swap honest guardians for their own, and a bad
    ///         guardian can be removed (audit finding H-2).
    function proposeGuardianChange(address oldGuardian, address newGuardian, uint8 newThreshold) external onlyOwner {
        if (oldGuardian == address(0) && newGuardian == address(0)) revert BadConfig();
        if (oldGuardian != address(0) && !isGuardian[oldGuardian]) revert BadConfig();
        if (newGuardian != address(0) && (isGuardian[newGuardian] || newGuardian == owner || newGuardian == emergencyKey || newGuardian == address(this))) {
            revert BadConfig();
        }
        uint256 count = guardians.length;
        if (oldGuardian == address(0)) count++;
        if (newGuardian == address(0)) count--;
        if (newThreshold > count || count > MAX_GUARDIANS || ((newThreshold == 0) != (count == 0))) revert BadConfig();
        uint64 eta = uint64(block.timestamp) + _recoveryWait();
        guardianChange = GuardianChange(oldGuardian, newGuardian, newThreshold, eta);
        emit GuardianChangeProposed(oldGuardian, newGuardian, newThreshold, eta);
    }

    function cancelGuardianChange() external {
        GuardianChange memory c = guardianChange;
        if (c.eta == 0) revert NoRecovery();
        bool allowed = msg.sender == owner || msg.sender == emergencyKey
            || (isGuardian[msg.sender] && msg.sender != c.oldGuardian);
        if (!allowed) revert NotOwnerOrGuardian();
        delete guardianChange;
        emit GuardianChangeCancelled(msg.sender);
    }

    function confirmGuardianChange() external notFrozen {
        GuardianChange memory c = guardianChange;
        _ready(c.eta);
        delete guardianChange;
        if (c.oldGuardian != address(0)) {
            if (!isGuardian[c.oldGuardian]) revert BadConfig();
            _dropGuardian(c.oldGuardian);
        }
        if (c.newGuardian != address(0)) {
            if (isGuardian[c.newGuardian] || c.newGuardian == owner || c.newGuardian == emergencyKey) revert BadConfig(); // F11
            isGuardian[c.newGuardian] = true;
            guardians.push(c.newGuardian);
        }
        if (c.newThreshold > guardians.length || ((c.newThreshold == 0) != (guardians.length == 0))) revert BadConfig();
        threshold = c.newThreshold;
        // The removed guardian's votes no longer count; the others stay (F2: a backed exit or a recovery backed
        // by the paper key cannot be wiped by confirming some matured guardian change).
        if (c.oldGuardian != address(0)) {
            // I-15: clear the flag too, so a re-added guardian can vote again and is never subtracted twice
            if (exitVoted[exitNonce][c.oldGuardian]) {
                exitVoted[exitNonce][c.oldGuardian] = false;
                exitApprovals--;
            }
            if (recoveryVoted[recoveryNonce][c.oldGuardian]) {
                recoveryVoted[recoveryNonce][c.oldGuardian] = false;
                recovery.approvals--;
            }
        }
        if (!recovery.backedByEmergencyKey) {
            delete recovery;
            recoveryCancelAt = 0;
            recoveryNonce++;
        }
        emit GuardianChanged(c.oldGuardian, c.newGuardian, c.newThreshold);
    }

    function _dropGuardian(address g) internal {
        isGuardian[g] = false;
        uint256 n = guardians.length;
        for (uint256 i; i < n; i++) {
            if (guardians[i] == g) {
                guardians[i] = guardians[n - 1];
                guardians.pop();
                break;
            }
        }
        if (threshold > guardians.length) threshold = uint8(guardians.length);
    }

    function _recoveryWait() internal view returns (uint64) {
        uint64 d = delay;
        if (block.timestamp < delayRaisedAt + SETTINGS_DELAY && delayBeforeRaise < d) d = delayBeforeRaise; // F12
        return d > RECOVERY_DELAY ? d : RECOVERY_DELAY;
    }

    // ---------------------------------------------------------------- views
    function transferCount() external view returns (uint256) {
        return transfers.length;
    }

    function guardianList() external view returns (address[] memory) {
        return guardians;
    }

    /// @notice Instant spending of `token` over the past 24 hours (rolling window).
    function spentToday(address token) public view returns (uint256 total) {
        Spend[8] storage list = spends[token];
        for (uint256 i; i < SPEND_SLOTS; i++) {
            if (list[i].time != 0 && list[i].time + 1 days > block.timestamp) total += list[i].amount;
        }
    }

    // ------------------------------------------------------------- internal
    /// @dev True (and the spending recorded) if `amount` of `token` may leave right now under that token's
    ///      own limits. A token with no limits set (0, 0) never leaves instantly.
    function _spendInstantly(address token, uint256 amount) internal returns (bool) {
        Limits memory l = limits[token];
        if (amount > l.holdAbove || amount > type(uint192).max) return false;
        Spend[8] storage list = spends[token];
        uint256 spent;
        uint256 free = SPEND_SLOTS; // index of a slot older than 24 h
        for (uint256 i; i < SPEND_SLOTS; i++) {
            if (list[i].time != 0 && list[i].time + 1 days > block.timestamp) spent += list[i].amount;
            else if (free == SPEND_SLOTS) free = i;
        }
        if (free == SPEND_SLOTS || spent + amount > l.dailyLimit) return false;
        list[free] = Spend(uint64(block.timestamp), uint192(amount));
        return true;
    }

    /// F9: a change can be confirmed only during CONFIRM_WINDOW after its wait, like a held transfer. Longer than
    ///     GUARDIAN_FREEZE, so one guardian's freeze cannot make a change (e.g. its own removal) expire.
    uint64 internal constant CONFIRM_WINDOW = 14 days;

    function _ready(uint64 eta) internal view {
        if (eta == 0 || block.timestamp < eta) revert TooEarly();
        if (block.timestamp > eta + CONFIRM_WINDOW) revert Expired();
    }

    function _key(uint8 kind, bytes32 what) internal pure returns (bytes32) {
        return keccak256(abi.encode(kind, what));
    }

    /// F1: remember the epoch a keyed change was made in; a completed recovery bumps the epoch and voids it.
    function _stamp(uint8 kind, bytes32 what) internal {
        proposedIn[_key(kind, what)] = epoch + 1;
    }

    function _fresh(uint8 kind, bytes32 what) internal view {
        if (proposedIn[_key(kind, what)] != epoch + 1) revert NotProposed();
    }

    function _bridge(address token, uint256 amount, Move memory m) internal {
        bytes32 dst = m.dst;
        if (token == address(0)) {
            IBridgeAdapter(m.adapter).bridge{value: amount}(token, amount, m.dstChainId, dst);
        } else {
            _call(token, abi.encodeCall(IERC20Like.approve, (m.adapter, amount)));
            IBridgeAdapter(m.adapter).bridge(token, amount, m.dstChainId, dst);
            _call(token, abi.encodeCall(IERC20Like.approve, (m.adapter, 0))); // never leave an allowance behind
        }
    }

    function _pay(address token, address to, uint256 amount) internal {
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert CallFailed();
        } else {
            _call(token, abi.encodeCall(IERC20Like.transfer, (to, amount)));
        }
    }

    /// @dev Works with tokens that return nothing (USDT-style) as well as bool.
    function _call(address token, bytes memory data) internal {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool))) || token.code.length == 0) revert CallFailed();
    }
}
