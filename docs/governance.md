# University council demo

This local profile runs a second Besu network, chain 64178. The council creates the registry and is its immutable operator. The deployer has no administrative override. Four fictional universities each have one dedicated Ethereum voting key. Issuer approvals and validator membership are separate.

## Start the demo

Use the [native Besu prerequisites](consortium.md) and a local PostgreSQL database. Stop the Phase 2 nodes and app before starting this profile because they share ports.

1. Run `npm run governance:start` and wait for four validators.
2. On a fresh installation, run `npm run governance:setup` in another terminal. It creates the `keiwallet_governance` schema, provisions administrators and deploys the council. It casts no votes.
3. Run `npm run demo:governance` in that second terminal. Open [the wallet](http://localhost:5273/#account) and go to **Staff workspace → Blockchain explorer → University council**.

After a restart repeat steps 1 and 3. The original [Phase 2 demo](consortium.md) has its own schema, keys and deployment. Proofs remain bound to their original registry.

## Demonstrate a vote

Use separate browser profiles or sign out between voters. Ordinary tabs on localhost share session cookies.

| Council member | Administrator login |
| --- | --- |
| KeiWallet University | Configured in backend/.env |
| Pinehaven University | registrar@pinehaven-university.example.test |
| Harusora Institute of Technology | registrar@harusora-institute.example.test |
| Yunhe International Academy | registrar@yunhe-academy.example.test |

The three generated registrar passwords are in `blockchain/.consortium/council/accounts.json`. Keep that file private.

1. Select **New proposal**, choose a pending university and select **Admit**. The proposer casts vote one.
2. Sign in as another member, refresh the votes, review the target, transaction signer and document key hash, then approve. Confirm that the university remains pending at two votes.
3. Approve with a third university. The same transaction executes the change. A fourth member cannot execute it again.
4. Try **Rotate** on an active issuer and inspect its signer history. **Suspend** pauses trust and issuance. **Reinstate** restores them. **Compromise** changes the signer and suspends the issuer until a separate reinstatement proposal passes.
5. While an issuer is suspended, use **Emergency revoke** with an anchored credential ID from that university. The council permanently revokes the hashed reference. The API mirrors the result to issuance history and retries missed updates during startup. No student name or raw credential ID is sent to the contract.

If a transaction times out, check **Refresh votes** before resubmitting. A transaction can finalize while the browser is waiting.

Every proposal binds its chain, council, target registry, serial number, issuer, action, parameters, issuer revision and deadline. The UI uses a 24-hour deadline. Each successful action supersedes outstanding proposals for the same issuer. Votes are distinct on-chain transactions. The explorer shows the latest 30 proposals and refreshes on request.

## Scope and checks

Transaction-key retirement preserves existing document signatures and batch inclusion proofs. A compromised signer cannot issue again. Review credentials issued before suspension and revoke any fraudulent records before reinstatement. This demo has eight pre-funded replacement transaction keys per campus. Ed25519 document keys, council keys and validator keys stay fixed. All keys and administrative sessions are controlled by one local installation. Production deployment would require independent key custody and review by each campus.

Run `npm run test:governance` for an isolated Hardhat test of the threshold, authorization, replay protection, expiry, stale proposals, rotation, historical inclusion, compromise, suspension, emergency revocation and reinstatement. This test leaves the saved Besu networks untouched.
