// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IHuntToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: a treasure, made of parcels of one token
/// @notice Someone fills a treasure: so many parcels of this size, so many of that one. Fort City hides them in its chests, or gives them as the reward of the day.
///   Whoever finds a parcel gets a pass, signed for their wallet alone, and the parcel goes to that wallet. Each parcel leaves once.
///   Tokens leave in three ways, and no other:
///   1. the parcel, to the wallet named in the pass;
///   2. 0.5 % of it, to the address `till` written here on the day this contract was made;
///   3. what nobody found, back to the person who filled the treasure, from the date they chose that day.
///   Passes are signed by the "guide" of the treasure: a key that the person who filled it chose, and can change or stop at any time. A guide can only say who found
///   a parcel that is here. It cannot make a parcel larger, open it twice, or take more in a day than the treasure allows.
///   No administrator, no upgrade. Fort Wallet cannot take or block the tokens of a treasure that somebody else filled.
/// @dev One token per treasure, plain ones only: one that takes a fee when it moves is refused. Everything here is public. Reviewed by an AI, not by an independent company.
contract FortHunt {
    struct Size {
        uint32 count; // so many parcels
        uint128 amount; // of so much each, our part included
    }

    struct Treasure {
        address owner; // who filled it
        uint64 backFrom; // from then on, the owner can take back what is left. 0: at any time
        address token;
        uint32 count; // how many parcels in all
        uint32 opened; // how many have left
        address guide; // whose passes open it. address(0): nobody's, it is stopped
        uint64 day; // the day of `today`
        uint128 perDay; // at most so much leaves in one day (UTC). 0: no limit
        uint128 today; // what left on that day
        uint128 left; // what is still here
    }

    uint256 public constant PART = 50; // 0.5 %, in ten-thousandths
    uint256 public constant LONGEST = 5 * 366 days; // a date typed by mistake does not lock the tokens for ever
    uint256 public constant SIZES = 16;
    bytes32 internal constant PASS_TYPE = keccak256("Pass(uint256 treasure,uint256 parcel,address wallet,uint256 until)");

    address public immutable till;
    uint256 internal immutable CHAIN;
    bytes32 internal immutable DOMAIN;

    uint256 internal locked = 1;
    uint256 public treasures; // the first one is number 1
    mapping(uint256 => Treasure) internal _treasure;
    mapping(uint256 => Size[]) internal _sizes;
    mapping(uint256 => mapping(uint256 => uint256)) internal _gone; // one bit for each parcel

    event Filled(uint256 indexed treasure, address indexed owner, address indexed token, uint256 count, uint256 total);
    event Opened(uint256 indexed treasure, uint256 indexed parcel, address indexed wallet, uint256 amount, uint256 part);
    event TakenBack(uint256 indexed treasure, uint256 amount);
    event Guided(uint256 indexed treasure, address guide);

    error Reentered();
    error NotAllowed(); // only the person who filled this treasure can do this
    error NoTreasure();
    error BadSizes();
    error BadDate();
    error BadToken(); // not a token, or one that does not arrive whole
    error BadPass(); // not signed by the guide, for this parcel and this wallet
    error TooLate(); // the pass is over
    error Gone(); // this parcel has left already
    error DayIsFull(); // nothing more leaves today
    error TooEarly(); // the owner cannot take back yet
    error Empty();
    error TransferFailed();

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address till_) {
        if (till_ == address(0)) revert NotAllowed();
        till = till_;
        CHAIN = block.chainid;
        DOMAIN = _domain();
    }

    // ------------------------------------------------------------------ filling

    /// @notice Takes the whole of the parcels from the caller, who must have allowed exactly that before. Parcels are numbered from 0, in the order of the sizes.
    function fill(address token, Size[] calldata sizes, address guide, uint128 perDay, uint64 backFrom) external lock returns (uint256 id) {
        if (token.code.length == 0) revert BadToken();
        if (sizes.length == 0 || sizes.length > SIZES) revert BadSizes();
        if (backFrom > block.timestamp + LONGEST) revert BadDate();
        id = ++treasures;
        uint256 count;
        uint256 total;
        for (uint256 i; i < sizes.length; ++i) {
            if (sizes[i].count == 0 || sizes[i].amount == 0 || (perDay != 0 && sizes[i].amount > perDay)) revert BadSizes();
            count += sizes[i].count;
            total += uint256(sizes[i].count) * sizes[i].amount;
            _sizes[id].push(sizes[i]);
        }
        if (count > type(uint32).max || total > type(uint128).max) revert BadSizes();
        Treasure storage t = _treasure[id];
        t.owner = msg.sender;
        t.backFrom = backFrom;
        t.token = token;
        t.count = uint32(count);
        t.guide = guide;
        t.perDay = perDay;
        t.left = uint128(total);
        emit Filled(id, msg.sender, token, count, total);
        if (guide != address(0)) emit Guided(id, guide);
        uint256 had = IHuntToken(token).balanceOf(address(this));
        if (!_call(token, abi.encodeCall(IHuntToken.transferFrom, (msg.sender, address(this), total)), gasleft())) revert TransferFailed();
        if (IHuntToken(token).balanceOf(address(this)) != had + total) revert BadToken();
    }

    // ------------------------------------------------------------------ opening

    /// @notice Sends a parcel to the wallet that its pass names. Anyone may send this transaction: the tokens go to that wallet and nowhere else.
    function open(uint256 id, uint256 parcel, address wallet, uint256 until, bytes calldata pass) external lock {
        Treasure storage t = _treasure[id];
        address guide = t.guide;
        if (t.owner == address(0)) revert NoTreasure();
        if (block.timestamp > until) revert TooLate();
        if (guide == address(0) || wallet == address(0) || wallet == address(this) || _signer(keccak256(abi.encode(PASS_TYPE, id, parcel, wallet, until)), pass) != guide) revert BadPass();
        uint256 bit = 1 << (parcel & 255);
        if (_gone[id][parcel >> 8] & bit != 0) revert Gone();
        uint256 amount = sizeOf(id, parcel);
        if (amount > t.left) revert Empty(); // the owner took the rest back
        if (t.perDay != 0) {
            uint64 day = uint64(block.timestamp / 1 days);
            uint256 spent = (t.day == day ? t.today : 0) + amount;
            if (spent > t.perDay) revert DayIsFull();
            t.day = day;
            t.today = uint128(spent);
        }
        _gone[id][parcel >> 8] |= bit;
        t.opened += 1;
        t.left -= uint128(amount);
        uint256 part = (amount * PART) / 10_000;
        // our part never stops anybody: when it cannot be paid, the finder has it too
        if (part != 0 && !_call(t.token, abi.encodeCall(IHuntToken.transfer, (till, part)), 200_000)) part = 0;
        emit Opened(id, parcel, wallet, amount, part);
        if (!_call(t.token, abi.encodeCall(IHuntToken.transfer, (wallet, amount - part)), gasleft())) revert TransferFailed();
    }

    // ------------------------------------------------------------------ the person who filled it

    /// @notice Another guide from now on: the passes of the one before stop working. address(0) stops the treasure.
    function setGuide(uint256 id, address guide) external {
        if (msg.sender != _treasure[id].owner) revert NotAllowed();
        _treasure[id].guide = guide;
        emit Guided(id, guide);
    }

    /// @notice What nobody found goes back to the person who filled the treasure. It is over then: nothing more can be opened.
    function takeBack(uint256 id) external lock {
        Treasure storage t = _treasure[id];
        if (msg.sender != t.owner) revert NotAllowed();
        if (block.timestamp < t.backFrom) revert TooEarly();
        uint256 amount = t.left;
        if (amount == 0) revert Empty();
        t.left = 0;
        t.guide = address(0);
        emit TakenBack(id, amount);
        if (!_call(t.token, abi.encodeCall(IHuntToken.transfer, (msg.sender, amount)), gasleft())) revert TransferFailed();
    }

    // ------------------------------------------------------------------ reading

    /// @notice How much is in a parcel, our part included.
    function sizeOf(uint256 id, uint256 parcel) public view returns (uint256) {
        Size[] storage s = _sizes[id];
        for (uint256 i; i < s.length; ++i) {
            if (parcel < s[i].count) return s[i].amount;
            parcel -= s[i].count;
        }
        revert NoTreasure();
    }

    function treasure(uint256 id) external view returns (Treasure memory t, Size[] memory sizes) {
        t = _treasure[id];
        sizes = _sizes[id];
        if (t.day != block.timestamp / 1 days) t.today = 0;
    }

    /// @notice Which parcels have left: 256 parcels in each word.
    function gone(uint256 id, uint256 word) external view returns (uint256) {
        return _gone[id][word];
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain();
    }

    // ------------------------------------------------------------------ inside

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Fort Wallet treasure"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    /// @dev who signed. address(0) when the signature cannot be read, or is the second form of a valid one
    function _signer(bytes32 what, bytes calldata sig) internal view returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(keccak256(abi.encodePacked(hex"1901", domainSeparator(), what)), v, r, s);
    }

    /// @dev some old tokens answer nothing when they work, and an address without code answers nothing at all
    function _call(address token, bytes memory data, uint256 gas_) internal returns (bool) {
        if (token.code.length == 0) return false;
        (bool ok, bytes memory out) = token.call{gas: gas_}(data);
        return ok && (out.length == 0 || (out.length >= 32 && abi.decode(out, (uint256)) == 1));
    }
}
