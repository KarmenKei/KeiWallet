// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract CredentialRegistry {
    struct Issuer { address signer; bytes32 keyHash; bool active; }
    struct Entry { bytes32 issuer; bytes32 digest; bool revoked; }

    address public immutable operator;
    bytes32 public immutable deploymentId;
    mapping(bytes32 => Issuer) public issuers;
    mapping(address => bytes32) internal issuerOfSigner;
    mapping(bytes32 => Entry) public credentials;

    error Unauthorized();
    error InvalidInput();
    error AlreadyRegistered();

    event IssuerApproval(bytes32 indexed issuer, address indexed signer, bytes32 keyHash, bool active);
    event CredentialAnchored(bytes32 indexed credential, bytes32 indexed issuer, bytes32 digest);
    event CredentialRevoked(bytes32 indexed credential, bytes32 indexed issuer);

    constructor(bytes32 id) { operator = msg.sender; deploymentId = id; }

    function approveIssuer(bytes32 issuer, address signer, bytes32 keyHash) external {
        if (msg.sender != operator) revert Unauthorized();
        if (issuer == bytes32(0) || signer == address(0) || keyHash == bytes32(0)) revert InvalidInput();
        if (issuers[issuer].signer != address(0) || issuerOfSigner[signer] != bytes32(0)) revert AlreadyRegistered();
        issuers[issuer] = Issuer(signer, keyHash, true);
        issuerOfSigner[signer] = issuer;
        emit IssuerApproval(issuer, signer, keyHash, true);
    }

    function setIssuerActive(bytes32 issuer, bool active) external {
        if (msg.sender != operator) revert Unauthorized();
        Issuer storage entry = issuers[issuer];
        if (entry.signer == address(0)) revert InvalidInput();
        entry.active = active;
        emit IssuerApproval(issuer, entry.signer, entry.keyHash, active);
    }

    function anchor(bytes32 issuer, bytes32 credential, bytes32 digest) external {
        Issuer storage registration = issuers[issuer];
        if (!registration.active || registration.signer != msg.sender) revert Unauthorized();
        if (credential == bytes32(0) || digest == bytes32(0)) revert InvalidInput();
        if (credentials[credential].digest != bytes32(0)) revert AlreadyRegistered();
        credentials[credential] = Entry(issuer, digest, false);
        emit CredentialAnchored(credential, issuer, digest);
    }

    function revoke(bytes32 credential) external {
        Entry storage entry = credentials[credential];
        Issuer storage registration = issuers[entry.issuer];
        if (entry.digest == bytes32(0) || !registration.active || registration.signer != msg.sender) revert Unauthorized();
        if (!entry.revoked) {
            entry.revoked = true;
            emit CredentialRevoked(credential, entry.issuer);
        }
    }

    struct Batch { bytes32 root; uint32 size; }
    mapping(bytes32 => mapping(bytes32 => Batch)) public batches;
    // A second inclusion under the same issuer must not reinstate a revoked ID.
    mapping(bytes32 => mapping(bytes32 => bool)) public batchRevoked;
    bytes32 constant LEAF_DOMAIN = keccak256("keiwallet:batch:v1");

    event BatchAnchored(bytes32 indexed batch, bytes32 indexed issuer, bytes32 root, uint32 size);
    event BatchCredentialRevoked(bytes32 indexed credential, bytes32 indexed issuer, bytes32 indexed batch, bytes32 digest);

    function anchorBatch(bytes32 issuer, bytes32 batch, bytes32 root, uint32 size) external {
        Issuer storage registration = issuers[issuer];
        if (!registration.active || registration.signer != msg.sender) revert Unauthorized();
        if (batch == 0 || root == 0 || size == 0) revert InvalidInput();
        if (batches[issuer][batch].size != 0) revert AlreadyRegistered();
        batches[issuer][batch] = Batch(root, size);
        emit BatchAnchored(batch, issuer, root, size);
    }

    function batchDomain(bytes32 issuer, bytes32 batch) private view returns (bytes32) {
        return keccak256(abi.encode(LEAF_DOMAIN, block.chainid, address(this), deploymentId,
            issuer, issuers[issuer].keyHash, batch));
    }

    // Ordered pairs. An unpaired rightmost node advances unchanged.
    // Inclusion remains true after revocation, which is a separate status check.
    function verifyInclusion(bytes32 issuer, bytes32 batch, bytes32 credential, bytes32 digest,
        uint256 index, bytes32[] calldata proof) public view returns (bool)
    {
        Batch storage entry = batches[issuer][batch];
        uint256 width = entry.size;
        if (index >= width || credential == 0 || digest == 0) return false;
        bytes32 node = keccak256(abi.encode(batchDomain(issuer, batch), width, index, credential, digest));
        uint256 cursor;
        while (width > 1) {
            if ((index ^ 1) < width) {
                if (cursor >= proof.length) return false;
                bytes32 sibling = proof[cursor++];
                node = index % 2 == 0 ? keccak256(abi.encode(node, sibling)) : keccak256(abi.encode(sibling, node));
            }
            index /= 2;
            width = (width + 1) / 2;
        }
        return cursor == proof.length && node == entry.root;
    }

    function revokeMember(bytes32 issuer, bytes32 batch, bytes32 credential, bytes32 digest,
        uint256 index, bytes32[] calldata proof) external
    {
        Issuer storage registration = issuers[issuer];
        if (!registration.active || registration.signer != msg.sender) revert Unauthorized();
        if (!verifyInclusion(issuer, batch, credential, digest, index, proof)) revert InvalidInput();
        if (!batchRevoked[issuer][credential]) {
            batchRevoked[issuer][credential] = true;
            emit BatchCredentialRevoked(credential, issuer, batch, digest);
        }
    }
}
