# Persistent KeiWallet network

Four local Besu validators run QBFT on chain 64177 with separate node keys and databases. The target block period is two seconds. This is a single-machine simulation. All four campuses share one operating-system account and one backend. Independent custody and remote administration remain future work. The [council demo](governance.md) adds multi-signature governance on a separate network.

## First setup on macOS or Linux

Use the normal project Node and PostgreSQL prerequisites and configure the local database and administrator in `backend/.env`. Install dependencies in backend, frontend and blockchain with `npm ci` in each directory and run `npm --prefix backend run db:generate`. The Mac used for development has [Besu 25.10.0](https://github.com/besu-eth/besu/releases/tag/25.10.0) extracted under `blockchain/.consortium/runtime/besu-25.10.0`. On a fresh checkout, install Besu with Java 21 or later and put its executable on PATH or set BESU_BIN to the executable's absolute path.

In the first terminal, at the repository root, run

```sh
npm run consortium:start
```

Wait for “Four validators online”. Leave this terminal open. In a second terminal run

```sh
npm run consortium:setup
npm run demo:consortium
```

Setup compiles the registry for Shanghai, migrates only the local `keiwallet_qbft` schema, provisions the four campuses and imports the example roster. The first deployment records the address, deployment ID, genesis hash, bytecode hash and deployment block. Setup checks existing deployments and preserves suspensions. It refuses to deploy again if the manifest is missing and the operator has already sent a transaction.

Open [KeiWallet](http://localhost:5273/#account) and use the administrator credentials configured in `backend/.env`. Open **Blockchain explorer** for the four validator heights and health. Use **Latest blocks** to refresh the event list. Other campus registrar passwords are in `blockchain/.consortium/network/accounts.json`. The email format is `registrar@pinehaven-university.example.test` with the corresponding campus slug. Activation previews are in the network's outbox. The API listens on 127.0.0.1 port 4100. This launcher covers the wallet and staff API. The full partner demo remains available with `npm run demo` on Hardhat and a separate schema.

## Restart and verification

Stop the web process and then the node launcher with Ctrl+C. For subsequent runs use only `npm run consortium:start` and `npm run demo:consortium` in separate terminals. Restart does not replay credentials or redeploy the contract. Run `npm run consortium:status` to inspect the RPC reports.

For a hands-on test, issue a batch, note its transaction hash, restart both terminals, and search for the original hash. Revoke one member and verify its sibling. For the automated test stop the four nodes first, then run

```sh
npm run test:consortium
```

The test creates disposable data, signs batches for all four issuers, stops one validator, revokes one credential, then stops a second validator and verifies that the chain stalls. It checks recovery and the original proofs after a full restart. Failed runs retain diagnostic logs under the printed test path.

## What is trusted

- The local manifest, network configuration and loopback RPC endpoints are trusted. KeiWallet requires three recent responses agreeing on a common block hash, the expected chain and genesis, and the configured validator set. A head older than 15 seconds is stale. The backend also checks contract code, deployment ID and address. During an outage, chain-dependent verification returns REGISTRY_UNAVAILABLE. The health probe relies on the configured nodes for consensus.
- Each issuer uses a distinct transaction key through a local signer subprocess. The signer restricts requests to this chain, registry and credential methods. Document keys use Ed25519. A separate operator key manages approvals. Only validator keys are mounted into Besu nodes.
- Keep the entire ignored `blockchain/.consortium/network` directory private. Back it up with its matching PostgreSQL schema while stopped. Do not remove keys, reset the chain or share logs containing sensitive data. RPC ports 18545–18548 and peer ports 30311–30314 are for local use only.
- Keep the regular Hardhat credentials in their own network. Merkle proofs bind the chain and deployment, so they cannot transfer between networks.

## Docker Compose alternative

On a fresh network, run `npm run consortium:init` and use `docker compose -f blockchain/.consortium/network/compose.json up` in place of the native launcher. Each service has a separate bind mount and host-loopback RPC port. Use the same setup and app commands. Stop with `docker compose -f blockchain/.consortium/network/compose.json down`. Choose one runtime per network. The automated fault test uses native Besu.

See the [Besu QBFT documentation](https://besu.hyperledger.org/private-networks/how-to/configure/consensus/qbft) and [private network tutorial](https://besu.hyperledger.org/private-networks/tutorials/qbft).
