// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title LetterOfCredit - quản lý vòng đời thư tín dụng bằng token thử nghiệm
contract LetterOfCredit is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------- Roles (YC01) ----------
    bytes32 public constant IMPORTER_ROLE = keccak256("IMPORTER_ROLE");
    bytes32 public constant EXPORTER_ROLE = keccak256("EXPORTER_ROLE");
    bytes32 public constant ISSUING_BANK_ROLE = keccak256("ISSUING_BANK_ROLE");
    bytes32 public constant ADVISING_BANK_ROLE = keccak256("ADVISING_BANK_ROLE");

    // ---------- Types ----------
    enum Status {
        None,          // 0
        Requested,     // 1
        Rejected,      // 2
        Approved,      // 3
        Funded,        // 4
        DocsSubmitted, // 5
        DocsVerified,  // 6
        Settled,       // 7
        Cancelled,     // 8
        Refunded       // 9
    }
    enum DocStatus { Pending, Accepted, Rejected }

    struct LC {
        uint256 id;
        address importer;
        address exporter;
        address issuingBank;
        address advisingBank;
        uint256 amount;
        uint64 createdAt;
        uint64 expiry;
        Status status;
        string terms;
    }

    struct Document {
        bytes32 fileHash;   // keccak256 của file (file nằm ngoài chuỗi)
        string uri;         // ipfs://CID hoặc URL backend
        uint64 submittedAt;
        DocStatus status;
        address reviewer;
        string note;
    }

    struct StatusChange {
        Status status;
        address actor;
        uint64 timestamp;
        string note;
    }

    // ---------- State ----------
    IERC20 public immutable token;
    uint64 public immutable reviewGracePeriod; // thời gian ngân hàng được xét chứng từ sau hạn L/C
    uint256 public lcCount;

    mapping(uint256 => LC) private _lcs;
    mapping(uint256 => Document[]) private _docs;
    mapping(uint256 => StatusChange[]) private _history;

    // ---------- Events ----------
    event StatusChanged(uint256 indexed id, Status from, Status to, address indexed actor, string note);
    event LCRequested(uint256 indexed id, address indexed importer, address indexed exporter, uint256 amount, uint64 expiry);
    event LCApproved(uint256 indexed id, address indexed issuingBank, address indexed advisingBank);
    event LCFunded(uint256 indexed id, address indexed importer, uint256 amount);
    event DocumentSubmitted(uint256 indexed id, uint256 index, bytes32 fileHash, string uri);
    event DocumentReviewed(uint256 indexed id, uint256 index, bool accepted, address indexed reviewer, string note);
    event PaymentReleased(uint256 indexed id, address indexed exporter, uint256 amount);
    event LCRefunded(uint256 indexed id, address indexed importer, uint256 amount);
    event LCCancelled(uint256 indexed id, address indexed by, bool refunded);

    modifier exists(uint256 id) {
        require(_lcs[id].status != Status.None, "LC: not found");
        _;
    }

    constructor(IERC20 token_, uint64 reviewGracePeriod_) {
        require(address(token_) != address(0), "LC: zero token");
        token = token_;
        reviewGracePeriod = reviewGracePeriod_;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ---------- YC02: Importer tạo yêu cầu ----------
    function requestLC(
        address exporter,
        uint256 amount,
        uint64 expiry,
        string calldata terms
    ) external onlyRole(IMPORTER_ROLE) returns (uint256 id) {
        require(hasRole(EXPORTER_ROLE, exporter), "LC: beneficiary not exporter");
        require(amount > 0, "LC: amount is zero");
        require(expiry > block.timestamp, "LC: expiry in the past");

        id = ++lcCount;
        LC storage lc = _lcs[id];
        lc.id = id;
        lc.importer = msg.sender;
        lc.exporter = exporter;
        lc.amount = amount;
        lc.createdAt = uint64(block.timestamp);
        lc.expiry = expiry;
        lc.terms = terms;

        _setStatus(id, Status.Requested, "L/C requested");
        emit LCRequested(id, msg.sender, exporter, amount, expiry);
    }

    // ---------- YC03: Issuing Bank phê duyệt / từ chối ----------
    function approveLC(uint256 id, address advisingBank)
        external
        onlyRole(ISSUING_BANK_ROLE)
        exists(id)
    {
        LC storage lc = _lcs[id];
        require(lc.status == Status.Requested, "LC: wrong status");
        require(block.timestamp < lc.expiry, "LC: expired");
        require(hasRole(ADVISING_BANK_ROLE, advisingBank), "LC: invalid advising bank");

        lc.issuingBank = msg.sender;
        lc.advisingBank = advisingBank;
        _setStatus(id, Status.Approved, "Issuing bank approved");
        emit LCApproved(id, msg.sender, advisingBank);
    }

    function rejectLC(uint256 id, string calldata reason)
        external
        onlyRole(ISSUING_BANK_ROLE)
        exists(id)
    {
        LC storage lc = _lcs[id];
        require(lc.status == Status.Requested, "LC: wrong status");
        lc.issuingBank = msg.sender;
        _setStatus(id, Status.Rejected, reason);
    }

    // ---------- YC04: Ký quỹ (Importer phải approve token trước) ----------
    function fundLC(uint256 id) external nonReentrant exists(id) {
        LC storage lc = _lcs[id];
        require(msg.sender == lc.importer, "LC: not importer");
        require(lc.status == Status.Approved, "LC: wrong status");
        require(block.timestamp < lc.expiry, "LC: expired");

        _setStatus(id, Status.Funded, "Collateral locked");            // Effects
        token.safeTransferFrom(msg.sender, address(this), lc.amount);  // Interactions
        emit LCFunded(id, msg.sender, lc.amount);
    }

    // ---------- YC05: Exporter nộp chứng từ (hash trên chuỗi, file ngoài chuỗi) ----------
    function submitDocuments(uint256 id, bytes32 fileHash, string calldata uri)
        external
        exists(id)
    {
        LC storage lc = _lcs[id];
        require(msg.sender == lc.exporter, "LC: not beneficiary");
        require(lc.status == Status.Funded, "LC: wrong status");
        require(block.timestamp <= lc.expiry, "LC: expired");
        require(fileHash != bytes32(0), "LC: empty hash");

        _docs[id].push(Document(fileHash, uri, uint64(block.timestamp), DocStatus.Pending, address(0), ""));
        _setStatus(id, Status.DocsSubmitted, "Documents submitted");
        emit DocumentSubmitted(id, _docs[id].length - 1, fileHash, uri);
    }

    // ---------- YC06: Ngân hàng xác nhận / từ chối chứng từ ----------
    function reviewDocuments(uint256 id, bool accepted, string calldata note)
        external
        exists(id)
    {
        LC storage lc = _lcs[id];
        require(msg.sender == lc.advisingBank || msg.sender == lc.issuingBank, "LC: not reviewer");
        require(lc.status == Status.DocsSubmitted, "LC: wrong status");

        uint256 idx = _docs[id].length - 1;
        Document storage d = _docs[id][idx];
        d.reviewer = msg.sender;
        d.note = note;

        if (accepted) {
            d.status = DocStatus.Accepted;
            _setStatus(id, Status.DocsVerified, note);
        } else {
            d.status = DocStatus.Rejected;
            string memory n = note;
            _setStatus(id, Status.Funded, string.concat("Documents rejected: ", n)); // cho nộp lại
        }
        emit DocumentReviewed(id, idx, accepted, msg.sender, note);
    }

    // ---------- YC07: Giải ngân (chống giải ngân 2 lần bằng status) ----------
    function releasePayment(uint256 id) external nonReentrant exists(id) {
        LC storage lc = _lcs[id];
        require(msg.sender == lc.exporter || msg.sender == lc.issuingBank, "LC: not authorized");
        require(lc.status == Status.DocsVerified, "LC: wrong status");

        uint256 amount = lc.amount;
        _setStatus(id, Status.Settled, "Payment released");   // Effects trước
        token.safeTransfer(lc.exporter, amount);              // Interactions sau
        emit PaymentReleased(id, lc.exporter, amount);
    }

    // ---------- YC08: Quá hạn / hoàn tiền / hủy ----------
    function refundExpired(uint256 id) external nonReentrant exists(id) {
        LC storage lc = _lcs[id];
        require(msg.sender == lc.importer || msg.sender == lc.issuingBank, "LC: not authorized");
        require(lc.status == Status.Funded || lc.status == Status.DocsSubmitted, "LC: wrong status");

        bool ok = (lc.status == Status.Funded && block.timestamp > lc.expiry) ||
            (lc.status == Status.DocsSubmitted && block.timestamp > lc.expiry + reviewGracePeriod);
        require(ok, "LC: not refundable yet");

        _setStatus(id, Status.Refunded, "Expired - refunded to importer");
        token.safeTransfer(lc.importer, lc.amount);
        emit LCRefunded(id, lc.importer, lc.amount);
    }

    /// Requested: Importer hủy | Approved: Importer hoặc Issuing Bank hủy
    /// Funded: chỉ Exporter (người thụ hưởng) đồng ý hủy -> hoàn ký quỹ
    function cancelLC(uint256 id) external nonReentrant exists(id) {
        LC storage lc = _lcs[id];
        Status s = lc.status;

        if (s == Status.Requested) {
            require(msg.sender == lc.importer, "LC: not authorized");
        } else if (s == Status.Approved) {
            require(msg.sender == lc.importer || msg.sender == lc.issuingBank, "LC: not authorized");
        } else if (s == Status.Funded) {
            require(msg.sender == lc.exporter, "LC: not authorized");
        } else {
            revert("LC: wrong status");
        }

        _setStatus(id, Status.Cancelled, "Cancelled");
        bool refund = (s == Status.Funded);
        if (refund) token.safeTransfer(lc.importer, lc.amount);
        emit LCCancelled(id, msg.sender, refund);
    }

    // ---------- Views ----------
    function getLC(uint256 id) external view exists(id) returns (LC memory) {
        return _lcs[id];
    }

    function getDocuments(uint256 id) external view returns (Document[] memory) {
        return _docs[id];
    }

    function getHistory(uint256 id) external view returns (StatusChange[] memory) {
        return _history[id];
    }

    // ---------- Internal ----------
    function _setStatus(uint256 id, Status to, string memory note) internal {
        Status from = _lcs[id].status;
        _lcs[id].status = to;
        _history[id].push(StatusChange(to, msg.sender, uint64(block.timestamp), note));
        emit StatusChanged(id, from, to, msg.sender, note);
    }
}