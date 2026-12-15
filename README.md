# KeiWallet

[English](README.md) · [Монгол](README.mn.md)

KeiWallet is a diploma project for issuing, holding, and verifying university enrollment certificates and academic awards. The portal uses React, Express, Prisma, and PostgreSQL.

## Start the whole demo

With Node 22.13+, local PostgreSQL running, and `backend/.env` configured as described below, run **`npm run demo`** from the project root. Stop older individually launched demo processes once before using the new launcher. It installs missing dependencies, migrates the database, provisions the demo university, starts the registry and restores its demo records, syncs the roster, then checks the API, wallet and partner service. Leave the terminal open.

Open [KeiMusic](http://127.0.0.1:4200) or [your wallet](http://localhost:5173/#account). After activation, sign-in shows your confirmed name and email. In **Student wallet → Connected apps**, disconnect KeiMusic to withdraw all of its existing approvals for that student. Future student-price reservations require fresh approval. Linking again requires a new request and wallet approval.

KeiMusic checks enrollment when offering student pricing and checks again when the student reserves. A confirmed ticket keeps its booked price.

## Persistent blockchain

The [four-validator Besu walkthrough](docs/consortium.md) covers persistent issuance, university signers, network health and the quorum test. This optional wallet profile runs on port 5273. The regular demo still uses Hardhat.

### University governance

The [council demo](docs/governance.md) adds three-of-four university voting for admission, suspension, reinstatement, transaction-key rotation and emergency revocation. Run `npm run test:governance` to exercise the contracts without changing either saved network.

### Independent verification

Students can download a signed JSON credential from the wallet. The [Phase 4 walkthrough](docs/portable-credentials.md) shows how to verify it after stopping the wallet API. The [standalone verifier](verifier/README.md) checks signatures, Merkle proofs and registry status. Live partner eligibility still requires enrollment and consent checks.

## Staff workspace and blockchain explorer

For bulk enrollment issuance, see the [Merkle batch walkthrough, proof format and gas benchmarks](docs/merkle-batches.md). Run `npm run benchmark:merkle` from the project root to reproduce the measurements on an isolated Hardhat chain.

Run `npm run demo` to apply migrations and launch the local registry. Sign into [Staff workspace](http://localhost:5173/#account) with the university administrator account.

* **Staff** creates registrar, support and auditor accounts. Set a dedicated demo password of 15–128 characters. Changing roles or disabling an account invalidates its sessions. See [permissions and sequence diagrams](docs/diploma.md).
* **Students** and **Issued certificates** search the university database 25 records at a time. Select records on one page under **Bulk enrollment issuance** or **Bulk revocation**. The API accepts up to 100 unique targets per request. Bulk issuance skips unexpired enrollment records. Review skipped records in Jobs. Revocation is permanent.
* **Jobs** shows the latest 50 jobs, including automatic syncs and manually committed imports. The single API worker handles credential batches. Retry failed targets after correcting their records. For a pending chain write use **Issued certificates → Retry registry update**. For CSV preview errors download the row report, correct the file and preview again. A sync retry asks the configured roster worker to reread its current export. Leave that worker running.
* **Explorer** shows 20 blocks at a time from the current local deployment. Use **Latest blocks** to refresh or paste a transaction hash from **Issued certificates → Issuance history**. The fingerprint and current chain status come from the registry. An anchored credential can still be expired or ineligible for a benefit.

System administration is optional. To create a dedicated platform account, supply `KEIWALLET_OPERATOR_EMAIL` and `KEIWALLET_OPERATOR_PASSWORD` privately to `npm --prefix backend run operator:create`. This command creates a separate account associated with the demo institution. Sign in to **Universities** to provision a university and its initial administrator. Approving its registry signer remains a separate operator action under Local blockchain registry. Use fictional accounts in this local setup.

To exercise large rosters, set `KEIWALLET_SCALE_TEST=yes` when running the issuer integration test against a disposable database. It inserts 100,000 fictional records and times one filtered last-page request at 10,000 and 100,000 rows. These measurements cover a single query path without concurrent users or delivery of invitation emails.

## Health dashboard and phone testing

Open [System health](http://127.0.0.1:4400) on the Mac. It checks the wallet, account API, PostgreSQL, the local credential registry and both partner connections every 15 seconds. Transit shows as unconfigured until you run `npm run transit:setup` and restart the demo.

1. Stop the regular demo with Ctrl+C. On a trusted private Wi-Fi network, run `npm run demo:mobile` from the project root. This requires OpenSSL and builds the mobile wallet. Restart after changing the wallet source or switching networks. To choose an interface, prefix the command with `KEIWALLET_LAN_IP=<Mac Wi-Fi IPv4 address>`.
2. Connect the phone to the same network. Transfer only `.mobile-demo/KeiWallet-test.crt` directly from the Mac. Check the dashboard fingerprint against the certificate, then install and trust that temporary test CA on your test device. Keep the server key private. If the browser displays a certificate warning, check the fingerprint and IP before continuing.
3. On the Mac dashboard select **Driver scanner → Show private QR**. Use the phone camera to open the link in your browser. Choose **Start camera** and allow camera access. Scan the rotating code from an active [Campus Transit](http://127.0.0.1:4300) pass on the Mac. Expect boarding approval. A reused code should fail and a fresh code should work.
4. For a concert, select **Concert door** on the dashboard and scan the new pairing QR. Choose the correct week, scan a ticket from **KeiMusic → My Tickets**, then press **Admit once**. Only use a demo ticket you intend to consume. A second admission should fail.
5. Stop the demo with Ctrl+C and remove the temporary certificate from the phone after testing. The pairing QR hides after a minute but remains valid until restart. Keep staff codes private. Pair again after restarting and replace the certificate if the fingerprint changes.

The HTTPS ports are 8443 for KeiWallet, 8444 for KeiMusic and 8445 for Transit. The dashboard stays on the Mac. The phone has separate browser storage. Keep signing with your existing wallet on the Mac when testing staff scanners. To test a student on the phone, pair first and use a separate demo account with its wallet key set up in that browser.

With Transit configured and mobile mode running, run `npm run test:mobile` in a second terminal. It checks the six services, decodes the five pairing QRs, validates HTTPS and tests rejection of invalid pairing and admission requests. Camera permission and real scanning still need a device.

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
6. Open the student's wallet and create a verification link. Open the link while signed out to see **VERIFIED**. Revoke the certificate as the administrator, then reopen the same link to see **REVOKED**. Changing enrollment status controls enrollment issuance, student IDs and partner eligibility. Existing certificates follow their expiration and revocation records.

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

## Campus Acoustic Night concert pass

KeiMusic is a separate local partner app with a demo listener account per browser. The partner server stores one reservation per concert date per demo account in its own SQLite database. A student approves an ongoing eligibility check from their registered KeiWallet browser. KeiMusic receives the eligibility result and proof expiry date. It does not receive student names, email addresses, or credential IDs.

1. Create a random key with `openssl rand -hex 32` and set `CAMPUS_MUSIC_PARTNER_KEY` to that value in `backend/.env`. Both demo servers read this setting.
2. From `backend`, run `npm run db:generate` and `npm run db:migrate`. Start the local registry, API, and frontend as described above. Approve the university in the local registry. Use the roster worker below to enroll and invite students.
3. From `frontend`, run `npm run music`. Open [Campus Acoustic Night](http://127.0.0.1:4200), choose **Verify with KeiWallet**, then **Open KeiWallet**. Sign in and approve in the wallet and return to the music tab. For a QR demo, use the reachable secure wallet address where the key was registered (`KEIWALLET_PUBLIC_URL`).
4. Choose **Reserve student ticket · ₮10,000** to receive a printable QR ticket. Open **My Tickets** in the same browser to see reserved and used passes. Each show defaults to 100 seats. Set `CAMPUS_MUSIC_CAPACITY` in `backend/.env` to change that limit.

For admission, use the private **KeiMusic staff entrance** link printed on startup. The default demo also saves it in `backend/.demo-outbox/keimusic-door.txt`. It rotates whenever KeiMusic restarts. Choose the show and scan with a keyboard-style QR reader or paste the ticket reference and click **Admit once**. A successful scan permanently marks the pass as used. Duplicate scans and mismatched dates are rejected.
 General admission costs ₮20,000. To demonstrate a failed check, revoke the only valid certificate after approval but before reserving, then try the student ticket.

Each student reservation consults the latest imported roster and the local registry. Renewed valid credentials for the same student and wallet key can maintain eligibility. A replaced wallet key requires fresh consent. The five-minute deadline applies to initial approval. The partner has no background revocation feed in this demo.

### Automatic enrollment for the local demo

Use **http://localhost:5173** for activation and wallet approval. Set `KEIWALLET_PUBLIC_URL=http://localhost:5173` in `backend/.env` if you previously configured another address. Existing wallet keys belong to the origin where you registered them.

From `backend`, after bootstrap and migrations, start the worker:

```sh
KEIWALLET_DEMO_OUTBOX=./.demo-outbox npm run roster:sync -- examples/enrollment.csv --watch
```

For this fictional export the worker creates Ariun's roster record and writes a private invitation text file under `backend/.demo-outbox/`. Open its link, set a password, then sign in with `ariun.demo@example.test`. With SMTP configured the worker sends invitations directly to university addresses. Use the private outbox only for fictional local students.

On KeiMusic select **Verify with KeiWallet → Open KeiWallet → Approve and share**. Approval registers the browser key on first use, reuses eligible proof or issues a certificate with a one-year validity period, and signs the request. Enrollment on file is rechecked independently of certificate expiry. A withdrawn certificate requires registrar review before automatic replacement on the same key.

For a university export, supply its path via `KEIWALLET_ROSTER_FILE` and the existing institution slug via `KEIWALLET_ROSTER_INSTITUTION`. Run one worker per feed. It processes the file immediately, then every 15 minutes (`KEIWALLET_SYNC_MINUTES`). Publish complete files by atomic rename. The worker commits 250 rows per batch. A malformed later batch leaves earlier commits intact; correct the export and rerun. Existing current activation codes are preserved on retry. Mark ended enrollment explicitly as `INACTIVE`; omission leaves a record in place.

Registrars can still register a student, correct a roster by CSV, issue or revoke proof, reset passwords, and recover wallet keys. Roster updates record the actor, reason and changed fields in `RosterAudit`. Correct permanent discrepancies in the university source too, because the next export reapplies its values.

## Partner enrollment API

Register an organization at [Developers](http://localhost:5173/#developers), submit an app for a university, and have that university's administrator review it under **Account → Partners**. Open **My applications → Generate API key** for the approved app. Save the one-time value in the partner server's secret store. KeiWallet keeps a hash and the last six characters. Each approved application has one active key.

Use the local API at `http://127.0.0.1:4000/api/partners`. The following Node.js example runs on the partner server. Set `KEIWALLET_PARTNER_KEY` there and configure `KEIWALLET_PUBLIC_URL` on KeiWallet to the wallet address students can open.

```js
async function partner(path, body) {
  const response = await fetch('http://127.0.0.1:4000/api/partners/' + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.KEIWALLET_PARTNER_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('Verification unavailable: ' + response.status)
  return response.json()
}

const { approvalUrl, viewerToken, expiresAt } = await partner('requests', {})
// Save viewerToken against the signed-in user's server-side account.
// Send approvalUrl and expiresAt to that user's browser.
// On return from the wallet, use the saved token to check eligibility.
const result = await partner('status', { viewerToken })
```

The request returns HTTP 201 with a five-minute approval link, its raw challenge token, a private viewer token and the expiry time. The registered app and university come from the bearer key. The student sees the organization, website and approved purpose. The server accepts up to 20 new requests per application per minute.

- `WAITING` means the student can still approve the link.
- `STUDENT` confirms current eligibility and includes `validUntil` (certificate expiration date). Recheck at the point of granting the benefit.
- `STANDARD` means eligibility is unconfirmed. An expired request or disconnected account requires fresh approval.

Use `GET /api/partners/ready` with the same authorization header to check connectivity. HTTP 401 requires a valid key, 429 requires backing off, and 503 indicates temporary unavailability. Grant a benefit only after a successful STUDENT response. Keep the key and viewer tokens private. Rotation replaces the key immediately and preserves existing connections. Revocation cancels pending requests and disconnects existing grants. Students can withdraw consent per app in **Connected apps**.

## Campus Transit student bus pass

Start the local services with `npm run demo`. On a fresh demo, run `npm run transit:setup` once in a second terminal while the API is running, then restart the demo. This explicit setup signs in with the configured demo administrator, registers a fictional developer, submits Campus Transit to the administrator's university, approves that application and generates its key through the same endpoints as the portal.

The demo stores developer sign-in details in `partners/campus-transit/.env.developer` and the server key in `partners/campus-transit/.env`. Both are ignored by Git. For manual setup, use an approved application's **Generate API key** control and save `KEIWALLET_PARTNER_KEY` in the latter file. After rotating a key, update the file and restart the demo. Startup never regenerates a revoked key.

1. Open [Campus Transit](http://127.0.0.1:4300), choose **Verify with KeiWallet** and open the wallet.
2. Sign in as an enrolled student of the approving university, review the purpose and approve. Return to Transit and activate the 30-day pass for ₮15,000. The standard fare is ₮30,000. This demo collects no payment.
3. Choose **Refresh pass for boarding** to recheck enrollment. The same browser keeps the pass across reloads. Disconnect Campus Transit under **Student wallet → Connected apps** to pause it on the next check. Reapproval restores the remaining term. The original expiration date stays fixed.

The partner stores a server-side verification reference and pass details in its own SQLite database. The active pass displays a QR that rotates every 30 seconds. The driver checks current eligibility and expiry online. Each successful boarding consumes only that code. The rider can refresh immediately for another ride without extending the 30-day term.

### Driver scanner

Open the private link in `partners/campus-transit/.env.driver-link` on the demo computer. The link changes whenever the server restarts. Select **Start camera** and point it at the rider’s QR, or use a USB scanner. For a single-computer demo, open **Manual code** on the pass and paste it into the driver page before the countdown ends. Click **Verify ride**. Scan the same code again to demonstrate replay rejection, then refresh the pass for another boarding.

For standalone registry tests, install the transit dependencies with `npm ci --prefix partners/campus-transit`. The demo launcher installs them automatically for configured Transit instances.

## Academic wallet and diploma documentation

Open **Student wallet → Student ID** to present a rotating ID, or **History** to review verification and consent activity. In the university workspace, **Students → Edit student ID** manages portraits and departments, **Issue certificate** selects a credential type, and **Analytics** reports university activity.

See [the domain model, sequence diagrams, admission states and evaluation checklist](docs/diploma.md).
