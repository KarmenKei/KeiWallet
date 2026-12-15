# Demonstrate independent verification

## Local walkthrough

Use the [governance demo](governance.md) and leave `npm run governance:start` running. On a fresh checkout, install verifier dependencies with `npm --prefix verifier ci --ignore-scripts`. Run these commands from the repository root.

1. Launch `npm run demo:governance` and open [KeiWallet](http://localhost:5273/#account). Use an admitted university to issue a new certificate to a student who can sign in.
2. Sign in as that student. In **Student wallet → Credentials**, choose **Download credential (JSON)** and read the disclosure. Only the owning student can download a currently verified credential.
3. Run `npm run verifier:trust -- governance` to pin the operator's local deployment. Run `npm run verifier` and open [the independent verifier](http://127.0.0.1:5373).
4. Stop the wallet API and frontend with Ctrl+C in their terminal. Leave the blockchain and verifier running. Verify the file. Change the student name in a separate copy and verify again. Expect VERIFIED and INVALID respectively.
5. Restart the wallet, revoke the test certificate in the university workspace, and wait for confirmation. Stop the wallet again. Recheck the original downloaded file. Expect REVOKED.
6. Stop the validators and check again. Expect STATUS_UNKNOWN. A signed document cannot tell you whether it has since been revoked.

For the Phase 2 network use `npm run verifier:trust -- consortium`. For a running Hardhat demo use `npm run verifier:trust -- hardhat` after each reset. Restart the standalone verifier after changing profiles. Trust is selected by the operator. It never switches automatically based on the uploaded file.

## Distribution and tests

Run `npm run verifier:pack` to produce `dist/KeiWallet-verifier.zip`. It contains the independent source, locked dependencies list and [operating instructions](../verifier/README.md). Supply the operator-approved public configuration separately. The ZIP excludes student records, private keys, node data and local trust settings.

Stop other Besu networks before running `npm run test:portable`. It creates a disposable four-validator chain and checks individual and batch credentials using separate verifier processes with no API or database. To exercise actual student downloads in the existing disposable PostgreSQL and Hardhat integration suite, set `KEIWALLET_TEST_EXPORT=yes` and run the registry tests with both values of `KEIWALLET_TEST_BATCH`.

## File contents

The `keiwallet.credential.v1` JSON envelope contains the signed credential fields, Ed25519 signature, public key and SHA-256 key version, chain ID, registry address, deployment ID and optional batch reference, root, index, size and ordered siblings. The credential includes the student name, internal student and institution identifiers, award or enrollment details, dates and any bound wallet public key needed to reproduce the signature. Export deliberately omits email addresses, campus student numbers, photographs, other records, session tokens and private keys.
