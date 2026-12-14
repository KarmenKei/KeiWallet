# KeiWallet blockchain implementation plan

Design proposal for revision b652f27. All new contracts, fields and test cases below are proposed. Existing demo data and registry deployments must stay readable.

## Research question

Can a university reduce the number and gas cost of registry writes while preserving individual revocation and allowing an external verifier to check a student-held credential independently?

## First milestone · 10 credentials, one transaction, one revocation

### 1. Preserve a baseline

- Freeze the byte encoding and digest used by backend/src/credentialProof.js and backend/src/registry.js for v1, v2 and v3. Create synthetic fixtures and check them into tests. Never export real student records as fixtures.
- Measure the current anchor path on a fresh Hardhat deployment. Record revision, compiler, optimizer, network, batch size, trial, successful credential count, issuance transactions, receipt gas, elapsed time and failures.
- Run the same inputs through the new path. Use 1, 10 and 100 for initial comparisons. Test 1,000 in a separate benchmark harness. backend/src/jobs.js currently caps requests at 100 and the dashboard selects a page at a time. Do not silently change these controls.

### 2. Define the proof before extending the UI

- Keep the current CredentialRegistry deployment for legacy credentials. Add a versioned batch registry and explicitly route each credential by its recorded deployment and proof type. Never silently fall back from chain-required to signature-only verification.
- Use a fixed typed leaf schema with OpenZeppelin StandardMerkleTree. Proposed fields, in order, are a versioned domain tag, chain ID, registry address, deployment ID, issuer reference, issuer key version, batch ID, credential reference and the existing digest of signed bytes plus signature. Record exact ABI types and publish positive and negative test vectors. Use the same leaf hashing and pair ordering in Solidity and JavaScript.
- Use one issuer, key version and deployment per batch. Reject empty batches and duplicate references before signing. Never reuse a credential ID for a correction. A root alone cannot enforce uniqueness of every hidden leaf across batches. Key revocation by issuer and credential reference across batches so re-inclusion cannot clear it.
- Store only the root, issuer, key version and batch metadata on chain. Keep the signed document and sibling hashes with the student and in the application. Never distribute the whole tree to a verifier.
- Add anchorBatch, verifyInclusion and revokeCredential operations. Only the authorized issuer can publish. An individual revocation must validate membership against the original root and issuer. Prevent replacement of a published root. Treat revocation as permanent. Keep suspension separate.

### 3. Make the worker restartable

- Add an issuance batch table and optional credential fields for proof type, deployment reference, key version, batch reference, leaf index and sibling hashes. Treat legacy records explicitly. Preserve existing anchorTx and anchorBlock semantics by recording the shared receipt on each confirmed member.
- Split credential preparation from chain submission in backend/src/credentials.js. In backend/src/jobs.js validate targets, sign eligible records once, freeze the membership and save the root and proofs before broadcasting. Report skipped or failed students separately.
- Submit outside the database transaction. On retry query the chain by batch ID, issuer and deployment. Reconcile an identical root, stop on a conflict and never rebuild a submitted batch with different members. Keep unconfirmed records pending.
- Update backend/src/credentialLifecycle.js, registry.js and credentialProof.js. Check issuance authorization, historical key, current issuer policy, inclusion, revocation and expiry separately. Update the Explorer, Jobs, Issuance history and Analytics screens. Distinguish credential count from transaction count.
- Test the registry restore script. Preserve original deployment evidence. A new deployment has a different domain and requires new proofs. Never silently overwrite evidence held by previous recipients.

### 4. Prove that it works

- Issue ten eligible records. Expect ten signatures, ten valid proofs, one root and one issuance receipt. Change a field, signature, sibling, deployment, issuer and batch ID separately. Reject each altered package.
- Revoke one credential. Its original proof still demonstrates historical inclusion. Current status must be REVOKED. The other nine remain valid. Repeat the test against a legacy credential.
- Interrupt the worker after broadcast and before saving the receipt. Restart and confirm no extra issuance event. Check disconnected RPC, wrong network, unsigned data, expired and suspended cases.
- Re-run issuer and registry integration tests against isolated data. Exercise public sharing, live requests, student ID, both partners, disconnection and wallet recovery using batch-issued records.
- Use at least five measured trials per size after warm-up. Compare total gas, gas per successful credential, proof size, proof verification time and elapsed time. Report contract deployment and single revocation separately. Local gas units do not imply a monetary saving or a production throughput figure.

## Second milestone · Persistent consortium

- Keep Hardhat for fast tests. Add a separate Docker Compose profile for four Besu QBFT validators, separate identities and volumes, private RPC access, and a deployment manifest. Never redeploy on ordinary restart.
- Replace the hardcoded chain 31337 and unlocked RPC signer assumption in backend/src/registry.js. Validate actual chain ID, deployment ID, address and expected contract code against trusted configuration. Use a separate signer service per institution. Separate validator keys, transaction signers, governance keys and Ed25519 document keys.
- Restart the network and verify an old proof. Stop one validator and demonstrate continuing finality. Stop a second and observe loss of new finality. Recover quorum and check convergence. Do not report a one-machine simulation as independently operated universities.
- Ensure the verifier detects stale chain state. An accessible node can still return stale data while consensus is stalled.

## Third milestone · Governance

- Create a new deployment controlled from inception by a governance contract. The present registry has an immutable operator. A voting UI alone cannot transfer that authority.
- Start with four fictional institutions and three distinct approvals. Implement proposal IDs, target, exact action data, nonce, deadline, approval events and one-time execution. Reject repeated votes, expired votes, unauthorized proposals and replay.
- Cover admission, suspension, reinstatement and key rotation. Membership in the issuer registry is separate from validator membership. Define emergency revocation authority during suspension. Retain key history for old batches and distinguish scheduled retirement from compromise.
- Demonstrate that two votes cannot execute, the third can and a fourth cannot repeat execution. A retired signer cannot publish new batches. Old documents remain verifiable under the applicable historical key policy.

## Fourth milestone · Standalone verifier

- Export a versioned JSON package containing the signed credential, signature, issuer public key and version, deployment identifiers, batch metadata and inclusion proof. Do not export secrets or unrelated student data. Warn the student that downloaded copies cannot be recalled.
- Build a separately distributed verifier with a trusted network and registry configuration independent of the submitted file. Never accept an arbitrary RPC URL or trust anchor from the document. Check the issuer key against registry history and reconstruct the signed bytes and leaf independently.
- Stop the KeiWallet backend and disconnect the verifier from PostgreSQL. With a fresh trusted chain connection, verify a good package, a modified copy and a revoked copy. Disconnect the chain and report current status unknown. Offline integrity alone cannot establish current revocation, holder control or live enrollment.
- Partner eligibility still uses the latest roster and student consent. A verified export alone cannot authorize a new benefit.

## Technical references

- [OpenZeppelin standard Merkle tree and proof examples](https://github.com/OpenZeppelin/merkle-tree)
- [Solidity MerkleProof utilities](https://docs.openzeppelin.com/contracts/5.x/api/utils/cryptography#MerkleProof)
- [Besu QBFT consensus and failure tolerance](https://besu.hyperledger.org/private-networks/how-to/configure/consensus/qbft)
