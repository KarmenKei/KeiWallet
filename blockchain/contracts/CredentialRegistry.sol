// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract CredentialRegistry {
    struct Issuer { address signer; bytes32 keyHash; bool active; }
    struct Entry { bytes32 issuer; bytes32 digest; bool revoked; }

    address public immutable operator;
    bytes32 public immutable deploymentId;
    mapping(bytes32 => Issuer) public issuers;
    mapping(address => bytes32) private issuerOfSigner;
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
}
