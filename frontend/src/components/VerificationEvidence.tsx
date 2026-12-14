import CredentialCard from './CredentialCard'
import type { Verification } from '../services/credentialService'

const results = {
  VERIFIED: 'The credential passed the applicable checks.',
  INVALID: 'The signature or blockchain record did not match the credential.',
  UNTRUSTED: 'The issuer’s key or registry approval could not be confirmed.',
  EXPIRED: 'The credential has passed its expiration date.',
  REVOKED: 'The university has revoked this credential.',
  PENDING: 'A blockchain update is awaiting confirmation.',
  REGISTRY_UNAVAILABLE: 'KeiWallet could not reach the configured blockchain registry.',
}

const labels = {
  issuerApproved: 'Issuer approved',
  signatureValid: 'Signature valid',
  registryMatched: 'Blockchain record matched',
  credentialActive: 'Credential active',
  walletControl: 'Wallet control confirmed',
} as const

export default function VerificationEvidence({ verification }: { verification: Verification }) {
  const { result, checks, evidence, credential } = verification
  return (
    <>
      <div className="status-result" role="status">
        <strong className={'status-pill status-' + (result === 'VERIFIED' ? 'active' : result === 'EXPIRED' || result === 'PENDING' ? 'expired' : 'invalid')}>
          {result.replaceAll('_', ' ')}
        </strong>
        <p>{results[result]}</p>
      </div>
      {verification.identity && <div className="id-summary">
        {verification.identity.photo && <img src={verification.identity.photo} alt="University portrait" />}
        <div><strong>{credential?.studentName}</strong><p>{verification.identity.studentNumber} · {verification.identity.department}</p>
          <p>Current university roster · Enrolled</p></div>
      </div>}
      <dl className="proof-checks">
        {(Object.keys(labels) as Array<keyof typeof labels>).map((key) => (
          <div key={key}><dt>{labels[key]}</dt>
            <dd className={checks[key] === true ? 'proof-passed' : checks[key] === false ? 'proof-failed' : ''}>
              {checks[key] === true ? (key === 'issuerApproved' && credential?.chainRequired === false ? 'App trust list' : 'Passed')
                : checks[key] === false ? 'Failed' : 'Not checked'}
            </dd>
          </div>
        ))}
      </dl>
      {credential && <CredentialCard credential={credential} />}
      {evidence && (
        <details className="credential-history" open>
          <summary>Blockchain evidence</summary>
          {evidence.merkle && <details className="batch-proof">
            <summary>Merkle inclusion verified · {evidence.merkle.siblings.length} sibling hashes</summary>
            <p>This credential belongs to the registered batch. Its current status is checked separately.</p>
            <small>Leaf hash</small><code>{evidence.merkle.leaf}</code>
            <small>Merkle root</small><code>{evidence.merkle.root}</code>
            <a download="keiwallet-inclusion-proof.json" href={'data:application/json,' +
              encodeURIComponent(JSON.stringify(evidence.merkle, null, 2))}>Download inclusion proof</a>
          </details>}
          <dl className="record-details">
            <div className="record-id"><dt>Registry · Chain {evidence.chainId}</dt><dd><code>{evidence.address}</code></dd></div>
            {evidence.anchor && <div className="record-id"><dt>Issuance transaction · Block {evidence.anchor.block}</dt><dd><code>{evidence.anchor.hash}</code></dd></div>}
            {evidence.revocation && <div className="record-id"><dt>Revocation transaction · Block {evidence.revocation.block}</dt><dd><code>{evidence.revocation.hash}</code></dd></div>}
          </dl>
        </details>
      )}
    </>
  )
}
