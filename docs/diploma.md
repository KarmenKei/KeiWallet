# KeiWallet | Academic credentials and student benefits

## Project scope

KeiWallet lets a university issue signed academic records, lets students present them, and lets an independent service verify current enrollment with consent. A roster import supplies enrollment status. Academic decisions such as awarding a degree remain with the university. Campus Transit and KeiMusic implement their own pricing and admission rules.

The prototype tests whether a university can reuse one enrollment credential for several independently operated benefits while giving the student control over future eligibility checks. The evaluation covers integrity, enrollment changes, university isolation, consent withdrawal, and replay of tickets and boarding codes.

## Actors and use cases

| Actor | Actions | Trust boundary |
| --- | --- | --- |
| System administrator | Register universities and their initial administrators | Operator created from the local CLI. Registry signer control stays with the network operator |
| University administrator | Manage staff, approve partners and perform all university staff actions | Own university |
| Registrar | Import roster, maintain IDs, send invitations, issue and revoke credentials, retry jobs, inspect registry | Own university |
| Support officer | Find students, issue password reset codes and recover wallets | Own university |
| Auditor | View analytics, job reports and registry events | Read-only, own university |
| Student | Activate account, bind browser key, display ID, share records, approve or disconnect partners, inspect history | Student session and browser signing key for live proof |
| Public verifier | Open a shared record, scan an ID or request live presentation | Time-limited capability link |
| Developer | Register an application and manage its API key after approval | Separate developer session |
| Partner service | Recheck eligibility and issue a ticket or pass | Server-side bearer key and private viewer token |
| Driver or door staff | Validate boarding or admission | Private service-specific staff access |

## Domain class diagram

The diagram shows the principal persisted classes. The partner identifier on a verification request is a logical association. The original KeiMusic integration uses a reserved identifier. Partner databases are independent of the university database.

```mermaid
classDiagram
  class Institution {
    id
    name
    issuerPublicKey
  }
  class Account {
    id
    role
    passwordVersion
    disabled
  }
  class StaffJob {
    institutionId
    actorId
    kind
    state
    processed
    total
    pending
    failures
  }
  Institution "1" ..> "*" StaffJob : scopes
  Account "0..1" ..> "*" StaffJob : initiates
  class StudentProfile {
    studentNumber
    enrollmentStatus
    walletPublicKey
    walletRecoveryAt
  }
  class StudentIdentity {
    department
    photo
  }
  class Credential {
    kind
    detail
    issueDate
    expirationDate
    signature
    holderPublicKey
    anchorTx
    revokedAt
  }
  class CredentialShare {
    tokenHash
    identity
    expiresAt
  }
  class VerificationRequest {
    tokenHash
    viewerHash
    partnerId
    approvedAt
    disconnectedAt
  }
  class WalletActivity {
    action
    source
    outcome
    createdAt
  }
  class PartnerApplication {
    purpose
    status
    reviewedAt
  }
  class PartnerKey {
    digest
    suffix
  }
  Institution "1" --> "*" Account
  Institution "1" --> "*" StudentProfile
  Account "0..1" --> "0..1" StudentProfile : activation
  StudentProfile "1" --> "0..1" StudentIdentity
  StudentProfile "1" --> "*" Credential
  StudentProfile "1" --> "*" WalletActivity
  Institution "1" --> "*" Credential
  Account "0..1" --> "*" Credential : issues
  Credential "1" --> "*" CredentialShare
  Credential "0..1" --> "*" VerificationRequest
  Developer "1" --> "*" PartnerApplication
  Institution "1" --> "*" PartnerApplication
  Account "0..1" --> "*" PartnerApplication : reviews
  PartnerApplication "1" --> "0..1" PartnerKey
  PartnerApplication ..> VerificationRequest : partnerId
```

## Bulk processing and registry inspection

```mermaid
sequenceDiagram
  actor Registrar
  participant API
  participant DB as PostgreSQL
  participant Worker as API job worker
  participant Chain as Hardhat
  Registrar->>API: Confirm selected records
  API->>DB: Check university scope and queue job
  API-->>Registrar: Accepted with job ID
  loop Each record
    Worker->>DB: Recheck staff permission and load record
    Worker->>DB: Save signed credential or request revocation
    Worker->>Chain: Anchor or revoke when configured
    Worker->>DB: Update progress, failures and pending count
  end
  Registrar->>API: View jobs or retry failed records
  Registrar->>API: Look up transaction
  API->>Chain: Read issuer-scoped logs and current registry state
  API-->>Registrar: Block, hash, fingerprint and status
```

Roster imports use a separate worker. A corrected export can be replayed after a failed synchronization. The worker commits groups of 250 rows, so an error in a later group can leave earlier groups committed. Review the processed count and failure report before retrying.

## Issuance and revocation

```mermaid
sequenceDiagram
  actor Admin as Registrar
  participant API as KeiWallet
  participant DB as PostgreSQL
  participant Chain as Credential registry
  Admin->>API: Select student, type, qualification and dates
  API->>DB: Check university scope and roster
  API->>API: Sign canonical fields with university Ed25519 key
  API->>DB: Persist signed record
  opt Registry enabled
    API->>Chain: Anchor digest and issuer reference
    Chain-->>API: Transaction receipt
    API->>DB: Store transaction and block
  end
  API-->>Admin: Issued or pending synchronization
  Admin->>API: Revoke credential
  API->>DB: Record revocation request and actor
  opt Registry enabled
    API->>Chain: Revoke credential reference
    Chain-->>API: Transaction receipt
  end
  API->>DB: Complete revocation after confirmation
```

Enrollment uses the original v1 or holder-bound v2 signed representation. The v3 academic representation includes both the type and qualification. The university issues diplomas, achievements, scholarships, internship completions and language certificates. Each carries an explicit validity end date in this prototype. An academic award never satisfies the partner enrollment requirement. A failed registry write leaves a pending record for staff to retry.

## Digital student ID

```mermaid
sequenceDiagram
  actor Student
  participant Browser as Registered wallet
  participant API as KeiWallet
  participant DB as University database
  actor Verifier
  Student->>Browser: Show rotating QR
  Browser->>API: Prepare current enrollment proof
  API->>DB: Check roster, wallet and eligible credential
  API-->>Browser: Enrollment credential
  loop While ID is displayed
    Browser->>Browser: Sign credential ID and timestamp
    Browser->>API: Request short-lived ID link
    API->>DB: Save hashed token with 30-second expiry
    API-->>Browser: Return token and expiry
    Browser-->>Verifier: Display QR
    Verifier->>API: Open verification link
    API->>API: Check expiry, roster, signature and registry
    API->>DB: Record verification outcome
    API-->>Verifier: Verified ID details or failure
  end
```

The portrait, student number and department come from the current university roster. The signed certificate supplies the enrollment proof. The student ID link permits repeat views during its short lifetime. A regular seven-day credential link excludes ID profile details. Hiding a QR stops renewal and the last code expires on its original schedule.

## Partner approval and enrollment checks

```mermaid
sequenceDiagram
  actor Developer
  actor Admin as Registrar
  participant Service as Partner server
  participant API as KeiWallet
  actor Student
  participant Chain as Registry
  Developer->>API: Submit app, university and purpose
  Admin->>API: Approve registration
  Developer->>API: Generate key and configure partner server
  Service->>API: Request challenge with bearer key
  API-->>Service: Approval URL and private viewer token
  Service-->>Student: Open approval URL
  Student->>API: Approve with wallet signature
  API->>Chain: Check enrollment certificate
  API->>API: Record consent and activity
  Service->>API: Recheck viewer token
  API->>API: Check app, consent, roster and wallet binding
  API->>Chain: Check issuer, digest and revocation
  API-->>Service: Eligibility and validity date
  Student->>API: Disconnect partner
  Service->>API: Recheck eligibility
  API-->>Service: STANDARD
```

The initial challenge lasts five minutes. Approval permits later checks against a valid enrollment credential bound to the same wallet key. Key rotation preserves grants. Revoking the partner key ends grants. Device recovery retires the old key and revokes credentials bound to it. The student registers a replacement key and approves again. Password recovery uses a separate university account reset code.

## Admission state diagrams

### KeiMusic

```mermaid
stateDiagram-v2
  [*] --> Available
  Available --> Reserved : Seat available and fare validated
  Available --> SoldOut : Capacity reached
  Reserved --> Admitted : Staff scan for matching show
  Admitted --> Admitted : Duplicate scan declined
```

### Campus Transit

```mermaid
stateDiagram-v2
  [*] --> Standard
  Standard --> Waiting : Request consent
  Waiting --> Standard : Approval expires
  Waiting --> Eligible : Enrollment verified
  Eligible --> Active : Activate for 30 days
  Active --> Active : Consume one QR and refresh
  Active --> Paused : Eligibility lost
  Paused --> Active : Eligibility restored before expiry
  Active --> Expired : Term ends
  Paused --> Expired : Term ends
  Expired --> Eligible : Fresh eligibility check succeeds
```

The driver scanner rechecks availability online. A code can be consumed once within 30 seconds. Simultaneous scans compete for the same database row. Each successful ride preserves the pass expiration.

## Evaluation and demonstration

Run `npm run demo` at the repository root. Use separate browser profiles for staff and student sessions. Use disposable student records for revocation and recovery tests.

| Test | Procedure | Expected observation |
| --- | --- | --- |
| Identity | Staff open Students → Edit student ID and save department and portrait. Student opens Student ID → Show rotating QR. | The ID shows the saved details. The verifier sees them only on a valid ID link. |
| Expiry | Copy an ID link and open it after 30 seconds. | The expired link fails. A fresh code works. |
| Academic claims | Issue each academic type with an official qualification, share, then verify. | Wallet and verifier display the selected type and detail. |
| Integrity | Alter a signed field in an isolated test fixture. | Signature or registry mismatch prevents verification. |
| Eligibility | Revoke the only enrollment certificate while a diploma remains valid. | Partner access fails on recheck. The diploma remains independently verifiable. |
| Consent | Approve Campus Transit, recheck, disconnect, then refresh the pass. | History shows approval, checks and withdrawal. The pass pauses. |
| Admission | Use the same concert ticket twice and scan one boarding QR concurrently. | Each code admits once. A new bus code permits a later ride. |
| Isolation | Compare Analytics with a different university and request it using a student session. | Counts are institution-specific. Students receive HTTP 403. |
| Recovery | Initiate registrar recovery, register a new key, then present an old record. | Old holder-bound proof fails and a new approval is required. |

Analytics counts credential records, connected applications, approvals, recorded checks, recovery actions and registry updates. Repeated views and partner checks count separately. Earlier approvals and withdrawals are imported where source records still exist. Historical checks cannot be reconstructed from missing logs. Anonymous share access does not identify the recipient.

The local Hardhat network and fictional institutions demonstrate the workflow. Automated checks use disposable databases. Physical camera performance, production throughput and operational identity checks require separate evaluation. Record device, build, observed outcome and date for each manual trial before reporting results.
