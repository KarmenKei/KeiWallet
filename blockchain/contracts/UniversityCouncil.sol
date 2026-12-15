// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./CredentialRegistry.sol";

contract GovernedRegistry is CredentialRegistry {
    event EmergencyRevoked(bytes32 indexed credential, bytes32 indexed issuer);
    event SignerChanged(bytes32 indexed issuer, address indexed previous, address indexed replacement, bool compromised);
    mapping(address => bool) public compromisedSigner;

    constructor(bytes32 id) CredentialRegistry(id) {}

    function rotate(bytes32 issuer, address replacement, bool compromised) external {
        if (msg.sender != operator) revert Unauthorized();
        Issuer storage entry = issuers[issuer];
        address previous = entry.signer;
        if (previous == address(0) || replacement == address(0) || issuerOfSigner[replacement] != 0) revert InvalidInput();
        // Never recycle retired addresses. Document keys and old Merkle domains stay unchanged.
        issuerOfSigner[replacement] = issuer;
        entry.signer = replacement;
        if (compromised) {
            compromisedSigner[previous] = true;
            entry.active = false;
        }
        emit SignerChanged(issuer, previous, replacement, compromised);
        emit IssuerApproval(issuer, replacement, entry.keyHash, entry.active);
    }

    function emergencyRevoke(bytes32 issuer, bytes32 credential) external {
        if (msg.sender != operator || issuers[issuer].active) revert Unauthorized();
        if (credential == 0 || issuers[issuer].signer == address(0) || batchRevoked[issuer][credential]) revert InvalidInput();
        // Block this reference in every batch, including future re-inclusions.
        batchRevoked[issuer][credential] = true;
        if (credentials[credential].issuer == issuer) {
            credentials[credential].revoked = true;
            emit CredentialRevoked(credential, issuer);
        }
        emit EmergencyRevoked(credential, issuer);
    }
}

contract UniversityCouncil {
    enum Action { Admit, Suspend, Reinstate, Rotate, Compromise, EmergencyRevoke }
    struct Proposal {
        bytes32 issuer;
        Action action;
        address signer;
        bytes32 value;
        uint256 revision;
        uint256 deadline;
        uint8 votes;
        bool executed;
    }
    GovernedRegistry public immutable registry;
    mapping(address => bool) public member;
    mapping(bytes32 => uint256) public revision;
    mapping(bytes32 => Proposal) public proposals;
    mapping(bytes32 => mapping(address => bool)) public voted;
    uint256 public nonce;
    event Proposed(bytes32 indexed proposal, bytes32 indexed issuer, uint256 nonce, address target);
    event Approved(bytes32 indexed proposal, address indexed voter, uint8 votes);
    event Executed(bytes32 indexed proposal);
    error Unauthorized();
    error InvalidProposal();

    constructor(bytes32 deploymentId, address[4] memory governors) {
        for (uint256 i; i < 4; ++i) {
            address governor = governors[i];
            if (governor == address(0) || member[governor]) revert Unauthorized();
            member[governor] = true;
        }
        registry = new GovernedRegistry(deploymentId);
    }

    function propose(Action action, bytes32 issuer, address signer, bytes32 value, uint256 deadline)
        external returns (bytes32 proposal)
    {
        if (!member[msg.sender]) revert Unauthorized();
        if (issuer == 0 || deadline <= block.timestamp || deadline > block.timestamp + 7 days) revert InvalidProposal();
        (address current,,bool active) = registry.issuers(issuer);
        if (action == Action.Admit) {
            if (current != address(0) || signer == address(0) || value == 0) revert InvalidProposal();
        } else {
            if (current == address(0)) revert InvalidProposal();
            if (action == Action.Rotate || action == Action.Compromise) {
                if (signer == address(0) || signer == current || value != 0) revert InvalidProposal();
            } else {
                if (signer != address(0) || active != (action == Action.Suspend) ||
                    (value != 0) != (action == Action.EmergencyRevoke)) revert InvalidProposal();
            }
        }
        if (member[signer]) revert InvalidProposal();
        uint256 serial = ++nonce;
        Proposal memory item = Proposal(issuer, action, signer, value, revision[issuer], deadline, 0, false);
        proposal = keccak256(abi.encode(block.chainid, address(this), registry, serial, item));
        proposals[proposal] = item;
        emit Proposed(proposal, issuer, serial, address(registry));
        approve(proposal);
    }

    function approve(bytes32 proposal) public {
        Proposal storage p = proposals[proposal];
        if (!member[msg.sender] || voted[proposal][msg.sender]) revert Unauthorized();
        if (p.executed || p.deadline <= block.timestamp || p.revision != revision[p.issuer]) revert InvalidProposal();
        voted[proposal][msg.sender] = true;
        emit Approved(proposal, msg.sender, ++p.votes);
        if (p.votes < 3) return;
        p.executed = true;
        ++revision[p.issuer];
        if (p.action == Action.Admit) registry.approveIssuer(p.issuer, p.signer, p.value);
        else if (p.action == Action.EmergencyRevoke) registry.emergencyRevoke(p.issuer, p.value);
        else if (p.action == Action.Rotate || p.action == Action.Compromise)
            registry.rotate(p.issuer, p.signer, p.action == Action.Compromise);
        else registry.setIssuerActive(p.issuer, p.action == Action.Reinstate);
        emit Executed(proposal);
    }
}
