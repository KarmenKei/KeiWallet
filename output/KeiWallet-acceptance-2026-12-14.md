# KeiWallet · Acceptance test results

14 December 2026 · revision `b652f27` · [Original 44 checks](KeiWallet-test-guide.html)

**40 passed · 2 affected by one development-mode issue · 2 awaiting iPhone testing.** A pass covers the workflow described in the evidence column. No iPhone, physical camera, external email, real payments or internet deployment were tested.

## Method

Local Chromium automation with Playwright, independent sessions, a persistent student profile and fictional records. A temporary copy used separate ports, PostgreSQL, Hardhat, partner stores and test certificates. Dependencies and compiled contract artifacts were reused. The mobile HTTPS listener was restricted to loopback for this run. Tests used emitted approval URLs, decoded QR images, clipboard and manual scanner fields. The iPhone tests remain open. Initial selector errors in the automation were corrected and rerun.

## Results

| # | Check | Result | Observation |
|---:|---|---|---|
| 1 | Health | Pass | Six of six services reported ready. |
| 2 | Independent sessions | Pass | Staff, student, developer and public verification ran in separate browser contexts. |
| 3 | Home navigation | Pass | Account, Verify and Developers opened their expected routes. |
| 4 | Administrator | Pass | Local administrator opened the staff workspace. |
| 5 | Roster | Pass | Search found Ariun. The expanded row showed enrollment and key state. Added fictional students. |
| 6 | Activation | Pass | Pending filter worked. Invitation opened in the student profile. Confirmation named the student and the form prefilled the matching email. |
| 7 | Student ID editor | Pass | Saved department persisted after reload and appeared on the ID verification page. Optional portrait upload was not tested. |
| 8 | Wallet key | Pass | Registration succeeded and staff saw the registered key. |
| 9 | Issuance | Pass | The picker showed Wallet key ready. An enrollment certificate was issued with the selected dates. |
| 10 | Certificate history | Pass | Search and history exposed the issuance transaction hash. |
| 11 | Explorer | Pass | The transaction lookup showed an anchored record on local chain 31337 at block 4. The student saw the matching certificate. |
| 12 | Academic credential | Pass | Demo award appeared as an academic achievement. Transit later paused when enrollment was revoked despite the active achievement. |
| 13 | Share link | Pass | Clipboard matched the generated link. The public verifier returned VERIFIED and rejected malformed input. See the logging issue below. |
| 14 | Live request | Pass | Wallet control passed. Reopening the request showed it was already used. |
| 15 | Student ID | Pass | The old ID URL expired. A new QR link verified and included the saved department. |
| 16 | Student History | Issue | Approval and verification records appeared. One shared-link visit generated two verification entries under Vite development mode. |
| 17 | Developer registration | Pass | Registered a new fictional organization and opened its portal. |
| 18 | App submission | Pass | Demo Library was pending with no key available. |
| 19 | Review | Pass | Rejection feedback appeared. A revised purpose was submitted. The earlier rejected submission remained visible. |
| 20 | Approval | Pass | Admin approved the revised app. The developer generated its one-time key. |
| 21 | Partner API | Pass | Readiness returned 200, creation 201, and status moved from WAITING to STUDENT on approval. |
| 22 | Key lifecycle | Pass | Replaced key returned 401. Replacement accessed the prior grant. Revocation returned 401 on subsequent readiness. Developer signed out and back in. |
| 23 | Four concert weeks | Pass | Four distinct programs and dates displayed. Each fresh show began with 100 of 100 seats. |
| 24 | Music consent | Pass | Approval unlocked the ₮10,000 student option alongside ₮20,000 general admission. |
| 25 | Reservation | Pass | First Light booking survived reload. QR decoded to the displayed ticket reference. My Tickets listed the reservation. |
| 26 | Bus pass | Pass | Approved enrollment and activated a 30-day ₮15,000 demo pass. |
| 27 | QR rotation | Pass | Decoded code matched the manual value, changed after 30 seconds and kept the original pass expiry. |
| 28 | Connected apps | Pass | KeiMusic and Campus Transit both appeared. History displayed wallet events. |
| 29 | Phone network and trust | Device pending | Local HTTPS and certificate validation passed on loopback. Confirm Wi-Fi reachability and trust on the iPhone. |
| 30 | Camera pairing | Device pending | Dashboard displayed both private scanner codes. Open them on the iPhone, grant camera access and scan a ticket and pass. |
| 31 | Mac staff pages | Pass | Both current private URLs loaded and accepted manual input. |
| 32 | Bus admission | Pass | Expired code rejected, current code accepted, immediate replay rejected, refreshed code accepted. |
| 33 | Concert admission | Pass | Wrong Saturday rejected. Correct admission succeeded once. Replay failed. My Tickets showed Admitted. |
| 34 | Automated mobile checks | Pass | The project's test-mobile script passed HTTPS and pairing for wallet, music, concert door, transit and driver. |
| 35 | CSV import | Pass | Downloaded template, observed one invalid row, applied corrected import and saw one unchanged row on repeat preview. |
| 36 | Bulk jobs | Pass | Selected one new record. Issuance job reported 1 of 1 complete. Its credential appeared in staff search. |
| 37 | Analytics | Issue | Counts loaded, including five issued, five anchored, two revoked and zero pending at one snapshot. Verification counts include duplicate activity rows from check 16. |
| 38 | Staff access | Pass | Created and signed in as registrar, support and auditor. Visible sections matched their roles. This was a UI check, not a full authorization audit. |
| 39 | Platform operator | Pass | Dedicated SYSTEM account opened Universities. |
| 40 | Transit disconnect | Pass | Pass paused while KeiMusic retained the student price. Fresh approval restored the original pass deadline. |
| 41 | Music disconnect | Pass | The existing ticket remained listed. A different week required new verification. |
| 42 | Reset password | Pass | Reset ended the previous session. The new password restored access in the original profile with the key and credentials intact. |
| 43 | Revoke enrollment | Pass | The same link changed from VERIFIED to REVOKED. Transit paused on refresh. |
| 44 | Wallet recovery | Pass | Recovery revoked the remaining key-bound award. A new browser registered a replacement key. A reissued enrollment credential passed live verification at block 9. |

## Reproducing the development-mode issue

1. Create a shared link. Record the number of rows in student History.
2. In a fresh verifier session, open the link once. Count successful requests to the verification endpoint. Refresh History.
3. Repeat with a preview of the compiled frontend against the same API.

| Frontend | Visits | Successful verification requests | Added History rows |
|---|---:|---:|---:|
| Vite development | 1 | 2 | 2 |
| Compiled preview | 1 | 1 | 1 |

Both showed VERIFIED. The likely cause is the development effect replay under React StrictMode in `frontend/src/main.tsx`. The effect in `frontend/src/pages/VerifyCredential.tsx` ignores stale results but still sends the request. The API logs each check in `backend/src/credentials.js`, and `backend/src/analytics.js` counts those records. For an immediate demo use the compiled frontend. For a durable fix, deduplicate per intentional visit and retain separate records for deliberate later visits. Retest one open and one deliberate reload in both modes.
