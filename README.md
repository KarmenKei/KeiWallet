# KeiWallet

[English](README.md) · [Монгол](README.mn.md)

KeiWallet is a diploma project for issuing, holding, and verifying university enrollment certificates. The portal uses React, Express, Prisma, and PostgreSQL.

## Run locally

Use Node.js 22.13 or later and a running local PostgreSQL server. Create a PostgreSQL database once, for example with `createdb keiwallet`. Start the account and credential server from the project directory.

```sh
cd backend
npm ci
cp -n .env.example .env
```

Set the PostgreSQL connection URL and an administrator password of at least 15 characters in `backend/.env`. The default administrator email is `admin@university.edu`. Bootstrap creates the institution’s private Ed25519 key in `issuer-keys/` and registers its public key in PostgreSQL. When upgrading an existing setup, keep the original `KEIWALLET_SIGNING_KEY_FILE` setting and file so older certificates can use the same key. Keep each private key for the lifetime of its credentials.

```sh
npm run db:generate
npm run db:migrate
npm run db:bootstrap
npm start
```

In a second terminal, from the project directory, start the frontend.

```sh
cd frontend
npm ci
npm run dev
```

Open the Vite URL, typically `http://127.0.0.1:5173/`. The API defaults to port 4000. For a different port, launch Vite with `KEIWALLET_API_URL` pointing to the API. For another frontend origin, set `KEIWALLET_APP_ORIGIN` in `backend/.env`. To share a link with someone on another device, serve the frontend at an address their device can reach.

## Try the international issuer network

From `backend`, run `npm run db:bootstrap:network` after applying database migrations. This local-only command creates three fictional institutions and prints their registrar email addresses. Initial passwords are stored in `backend/.network-accounts.json`. Keep that file and the issuer keys private. Re-running bootstrap keeps existing accounts and signing keys.

| Fictional institution | Country | Registrar login |
| --- | --- | --- |
| Pinehaven University | United States | `registrar@pinehaven-university.example.test` |
| Harusora Institute of Technology | Japan | `registrar@harusora-institute.example.test` |
| Yunhe International Academy | China | `registrar@yunhe-academy.example.test` |

Open the same [Account page](http://127.0.0.1:5173/#account) for each registrar. In two institutions, add a fictional student with the same student number and a different university email, issue a certificate, then create a share link from each student's wallet. Verify both links through the same public verifier. Each registrar can see and manage their institution’s records. Password recovery stays with the account and university that issued it.

## Import, activate, and issue

1. Sign in as the administrator. Open **Students → Import student roster** and download the CSV template.
2. Upload an export with `student_number,full_name,university_email,enrollment_status`. Use `ENROLLED` or `INACTIVE` for enrollment status. Preview the file, fix any rejected rows, then click **Apply import**. A file can contain up to 500 students and must be at most 256 KB.
3. Re-import updated records to match the existing student numbers. A missing row leaves the existing student record in place. Use `INACTIVE` for enrollment that has ended. Existing roster entries start as enrolled when upgrading. An import can update a student's name, enrollment, and pending university email. An activated student's email is tied to sign-in and stays fixed.
4. Use **Awaiting activation** to find eligible students. Click **Preview activation email** locally and open the one-time link in a private window. Set a password and sign in with the student's university email. Each new invitation replaces the previous one and expires in 24 hours.
5. Under **Issue certificate**, find an enrolled student and select the issue and expiration dates. Under **Issued certificates**, find the record by student name, number, ID, or status. Expand **Issuance history** to see who performed each action and when. Older records show their recorded timestamps and indicate when the staff member is unavailable.
6. Open the student's wallet and create a verification link. Open the link while signed out to see **VERIFIED**. Revoke the certificate as the administrator, then reopen the same link to see **REVOKED**. Changing enrollment status controls future issuance. Existing certificates follow their expiration and revocation records.

A lost student password can be reset with a one-time code from the administrator. The administrator confirms the student's identity before sharing the code. Reset codes expire in 30 minutes. Resetting a password ends existing sessions and preserves access to certificates.

### Activation email delivery

Without SMTP configuration, the issuer workspace shows the complete email and link in a local preview. To deliver email, set `KEIWALLET_SMTP_URL`, `KEIWALLET_SMTP_FROM`, and `KEIWALLET_PUBLIC_URL` in `backend/.env`, then restart the server. Use a public frontend address reachable by the students. The link sent to each student uses the email on their roster record.

## Local blockchain registry

In a separate terminal, run this from the project directory:

```sh
cd blockchain
npm ci
npm run compile
npm run node
```

KeiWallet uses a loopback Hardhat node on port 8545. In `backend`, apply the migrations and provision accounts as above, then run:

```sh
npm run chain:deploy
npm run chain:approve -- demo-university 1
npm run chain:approve -- pinehaven-university 2
npm run chain:approve -- harusora-institute 3
npm run chain:approve -- yunhe-academy 4
npm start
```

Each number selects a Hardhat test signer. The registry operator can also use `chain:suspend -- <slug>` and `chain:resume -- <slug>`. The contracts use local test funds. Credential IDs and institution IDs are hashed, and the ledger contains credential digests, issuer key fingerprints, signer addresses, and status. Student attributes, the complete signed credential, presentation requests, and account details stay off-chain.

New credentials are anchored when the backend starts with a registry deployment. Existing signed certificates still verify with their original issuer key, and the result shows which blockchain and wallet checks were skipped. If a transaction cannot be confirmed, the issuer sees a pending record and can retry it from **Issued certificates**. Hardhat is in-memory. After a node restart, redeploy the registry, approve the institutions again, restart the API, and **Sync registry** for existing blockchain records. Synchronization also restores already recorded revocations.

## Live QR demo and recovery

1. Activate a fictional student and sign in on the browser profile you will use as the student's wallet. In **Student wallet**, choose **Register wallet key**. This browser stores a non-exportable private key and KeiWallet registers the public key.
2. Using a separate browser profile as the registrar, issue an enrollment certificate to that student. The student picker indicates when a wallet key is ready.
3. Open **[Live student verification](http://127.0.0.1:5173/#request)** as the verifier and create a QR request. In the student's browser profile, open the displayed link or scan it on a device that can reach the same KeiWallet origin. Use the link on the same computer for the loopback demo. Cross-device wallet cryptography requires a reachable secure origin.
4. The student reviews the listed claims and selects **Approve and share**. The verifier sees the five checks, registry address, block number, and issuance transaction hash. Each request can be used once and expires in five minutes.
5. For key loss, the registrar verifies the student's identity and chooses **Recover wallet key** on the roster. KeiWallet revokes credentials bound to the old key. After revocation, the student registers a new key and the registrar issues a replacement. Password resets remain a separate account action.

The verifier uses the university's registered public key and checks the configured local registry at verification time. Live approval proves control of the key named in the issuer's credential. Operation on a public blockchain and portable verification outside the KeiWallet app are later steps.

## Re-run the issuer integration test

Use a dedicated PostgreSQL test database. The test seeds fictional student and staff records there.

```sh
cd backend
createdb keiwallet_issuer_test
export DATABASE_URL="postgresql://your_user@127.0.0.1:5432/keiwallet_issuer_test?schema=public"
npm run db:migrate
KEIWALLET_TEST_DATABASE_URL="$DATABASE_URL" npm run test:issuer
```

With the local Hardhat node running and the registry compiled, run `KEIWALLET_TEST_DATABASE_URL="$DATABASE_URL" npm run test:registry` from `backend` to test the contract and live wallet flow together. The test deploys an isolated contract.
