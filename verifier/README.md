# KeiWallet independent verifier

This directory runs on its own with Node 22.13+ and npm. No wallet login, API, PostgreSQL, university private key or browser extension is needed.

## Check an exported credential

1. Run `npm ci --ignore-scripts` inside the verifier directory.
2. Obtain the public `trust.json` file separately from the trusted network operator. Place it beside `server.js`. Never install trust configuration supplied by the person presenting a credential. A credential file cannot change the verifier's endpoints or deployment.
3. Run `npm start` and open [the local verifier](http://127.0.0.1:5373). Select the student's JSON file and choose **Verify credential**. Restart the verifier after changing the trusted configuration.

For command-line use, run `node cli.js /path/to/credential.json`. Use `--offline` to check only the signature and proof structure. The CLI prints personal information on verified registry matches. Avoid logging its output. Exit code 0 means VERIFIED, 2 means STATUS_UNKNOWN and 1 means the credential was rejected.

| Result | Meaning |
| --- | --- |
| VERIFIED | The signed fields, registered document key, anchor, issuer status, dates and on-chain revocation checks passed at the indicated block. |
| STATUS_UNKNOWN | The package passes local integrity checks, but current trust and revocation could not be established. |
| WRONG_DEPLOYMENT | The package identifies another network or registry. |
| INVALID | The file, signature, Merkle proof, registered key or anchor check failed. |
| SUSPENDED | The registry currently suspends the issuer. |
| REVOKED | This credential reference has been revoked. |
| EXPIRED / NOT_YET_VALID | The current UTC date falls outside the signed validity period. |

No result proves that the presenter controls a wallet, that the student is still enrolled, or that the student granted ongoing partner consent. Use a new live KeiWallet request for eligibility. Previously downloaded copies cannot be recalled.

## Trust and privacy

The local web service accepts JSON files up to 64 KiB from its own origin. It processes each file in memory. It sends only registry calls, identifiers hashed for the blockchain, and block queries to configured loopback nodes. It never submits a transaction. Hashes can still be linkable across checks.

The verifier reconstructs the signed v1/v2 enrollment or v3 academic payload and, for a batch, the ordered Merkle path. It checks the issuer's Ed25519 key fingerprint against admission history and the current registry. This registry keeps document keys fixed when transaction signers rotate.

For Besu, three trusted RPC endpoints must agree on a recent block and registry results. The verifier checks chain ID, genesis, validator addresses, deployment ID and runtime bytecode hash. The local demo relies on trusted nodes rather than independently validating consensus signatures. For Hardhat, one trusted development endpoint is sufficient. Hardhat mines on demand and has no freshness guarantee. Keep its use limited to testing.

This demo supports loopback RPC ports. Running the verifier elsewhere requires access to the same trusted endpoints through operator-provided local connections. Do not publish validator RPC ports to the internet.
