# Phase 1 · Merkle enrollment batches

## Demo walkthrough

1. Stop the previous demo and its local Hardhat process before starting `npm run demo` in the project root. This compiles the contract, generates Prisma Client, applies the migration and restores the demo institution. A running legacy contract keeps its existing one-transaction-per-record behavior. The deploy command warns if it detects that ABI.
2. Sign in as a university administrator or registrar. Under **Students → Bulk enrollment issuance**, select ten enrolled students without current enrollment certificates on the same page. Choose a future expiration and confirm. The dashboard lists 25 students per page. The API accepts up to 100 targets per job. CSV import only creates or updates student records.
3. Open **Jobs** and expand the Merkle batch. Copy the transaction hash to **Explorer → Find transaction**. The transaction contains one shared root. Check **Analytics** for the difference between anchored credentials and issuance transactions.
4. In a student's **Credentials**, create a verification link. Open it in a separate browser and expand **Blockchain evidence → Merkle inclusion verified**. Download the JSON proof. A student who needs live verification must register their wallet key before issuance.
5. To independently recompute the proof, run the command below with the root from the trusted registry's batch event. Replace both example arguments. A root taken from the same untrusted file establishes no independent trust.

```sh
node backend/src/checkInclusion.js ~/Downloads/keiwallet-inclusion-proof.json 0xYOUR_ROOT
```

6. With disposable test data only, revoke one record in **Issued certificates**. Reload its link. The registered inclusion still holds, but status becomes REVOKED. The other nine links remain valid provided their other checks pass.

The downloaded file contains hashes, public identifiers, position, count and siblings. It proves membership of a digest. It cannot by itself authenticate a separate document, prove current enrollment, check live revocation or demonstrate holder control. For those checks use the appropriate verification flow. Treat proofs as linkable metadata.

## Registry protocol

The original single-credential contract methods and Ed25519 document formats remain available. Bulk issuance on the updated contract prepares each record separately and saves membership and paths in one serializable PostgreSQL transaction. Ineligible targets are recorded in the job's failure report. A retry of rejected students creates a separate job. A retry of a pending root reuses the frozen members and reads any previously confirmed event before broadcasting.

Each StaffJob is a batch identifier. The credential records reference it through batchJobId. The issuer key fingerprint is the key version for this phase. The registry stores root and count per issuer and batch. On-chain revocation stores one flag per issuer and credential reference. The initial batch transaction does not post a list of student names or individual digests. A later member revocation publishes its digest, reference and siblings in transaction calldata.

Version 1 uses Keccak-256 for the ordered tree and the existing SHA-256 fingerprint of the signed credential. All ABI fields below occupy a full 32-byte word. Addresses are left-padded, numeric fields are uint256. H means Keccak-256. Text inputs use UTF-8.

```text
issuer    = H("keiwallet:issuer:" + institutionId)
batch     = H("keiwallet:batch:" + jobId)
reference = H("keiwallet:credential:" + credentialId)
keyHash   = SHA256(issuer public key DER)
digest    = SHA256(signedBytes || rawSignature)
domain    = H(abi.encode(H("keiwallet:batch:v1"), chainId, address, deploymentId,
                         issuer, keyHash, batch))
leaf      = H(abi.encode(domain, size, zeroBasedIndex, reference, digest))
parent    = H(left || right)
```

Positions follow the order of successfully prepared targets. An odd final node advances unchanged. Siblings are consumed from leaf to root only when present. Pair orientation follows the current index, which is halved with rounding down after each layer. Width is halved with rounding up. A one-member proof has no siblings. The shape is specific to KeiWallet and does not use OpenZeppelin's sorted-pair convention.

The verifier derives the issuer, credential reference, digest, batch and domain from the signed record and configured registry, recomputes the path, compares the on-chain root and count, and reads revocation separately. The contract repeats membership verification before permitting issuer-only revocation. Issuer suspension and credential expiry remain separate checks.

### Failures and restarts

- A pending batch does not grant eligibility. Under **Issued certificates**, retry the registry update on any pending member. A conflicting root cannot be overwritten.
- A fresh local deployment changes the proof domain. The demo restore step validates existing paths, archives previous paths and receipts in StaffJob.batchHistory, rebuilds the tree and restores recorded revocations. Previously downloaded proofs remain tied to their original roots. Download a new proof to compare against the new registry.
- Automatic restoration covers demo-university. After approving a different fictional issuer on a replacement local registry, run `node --env-file-if-exists=.env src/restoreDemoRegistry.js YOUR_SLUG` from backend for that institution. Rebuilding from PostgreSQL after a local reset is a simulation, not persistent chain history.
- A root commitment alone cannot prevent an issuer from including the same reference in another root. The application generates unique IDs and checks existing enrollment credentials. A revoked member remains revoked across batches for its issuer.

## Reproduce the benchmark

Run `npm run benchmark:merkle` from the project root with the backend and blockchain dependencies installed. The script compiles Solidity, opens an isolated Hardhat EDR chain, uses synthetic reference/digest pairs, and replaces [the JSON measurements](../blockchain/merkle-benchmark.json). It never submits transactions to the running demo.

The 14 December 2026 run used Node 26.5.0, solc 0.8.28, Hardhat automining and chain 31337. One warm-up at ten records preceded five trials per size. The two alternatives alternate order and start at the same post-approval snapshot. Values are medians. Gas is summed over successful transaction receipts for each trial. The reduction is relative to individual registration. Deployment (1,477,641 gas) and issuer approval (115,012 gas) are excluded.

| Records | Issuance transactions | Individual gas | Batch gas | Reduction | Individual / batch time (ms) | Largest sibling list (bytes) |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 → 1 | 76,683 | 75,383 | 1.70% | 0.451 / 0.565 | 0 |
| 10 | 10 → 1 | 766,806 | 75,383 | 90.17% | 4.546 / 1.228 | 128 |
| 100 | 100 → 1 | 7,668,000 | 75,383 | 99.02% | 42.581 / 7.172 | 224 |
| 1,000 | 1,000 → 1 | 76,680,072 | 75,395 | 99.90% | 460.694 / 67.216 | 320 |

The batch time includes tree and proof construction and the root write. Both paths exclude account setup, database access, signing, public network delays and proof verification. The reported bytes cover sibling hashes only. The 1,000-member example is a synthetic benchmark outside the API limit.

| Records | Tree construction (ms) | Local verification of all paths (ms) | Single-anchor revocation gas | Batch member revocation gas |
|---:|---:|---:|---:|---:|
| 1 | 0.067 | 0.063 | 54,776 | 62,846 |
| 10 | 0.760 | 1.264 | 54,776 | 70,563 |
| 100 | 6.694 | 18.255 | 54,776 | 76,352 |
| 1,000 | 66.176 | 236.247 | 54,776 | 82,116 |

The first member is revoked in each trial. Its path is among the longest in the tree. The measured increase in revocation gas is the cost of presenting and checking membership. Local gas and wall-clock figures do not predict public-network fees, sustained throughput or production finality.

## Regression tests

Run `npm --prefix backend run test:merkle` for pure proof tests. For integration tests follow the [disposable database and Hardhat instructions](../README.md#re-run-the-issuer-integration-test), using the current compiled contract and migrated schema. With DATABASE_URL pointing to that disposable database, run `KEIWALLET_TEST_DATABASE_URL="$DATABASE_URL" npm run test:registry` from backend, then `KEIWALLET_TEST_DATABASE_URL="$DATABASE_URL" KEIWALLET_TEST_BATCH=yes npm run test:registry` to exercise the same wallet and partner suite with a batch-issued student credential.
