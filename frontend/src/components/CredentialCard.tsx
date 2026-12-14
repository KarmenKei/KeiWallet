import type { ReactNode } from 'react'
import { credentialNames, type Credential } from '../services/credentialService'

const regions = new Intl.DisplayNames(['en'], { type: 'region' })

const statusLabel = { ACTIVE: 'Active', EXPIRED: 'Expired', REVOKED: 'Revoked', PENDING: 'Registry update pending' }

export default function CredentialCard({ credential, children }: { credential: Credential; children?: ReactNode }) {
  return (
    <article className="wallet-record">
      <div className="record-heading">
        <h3>{credentialNames[credential.kind]}</h3>
        <span className={'status-pill status-' + (credential.status === 'REVOKED' ? 'invalid' : credential.status === 'PENDING' ? 'expired' : credential.status.toLowerCase())}>
          {statusLabel[credential.status]}
        </span>
      </div>
      {credential.detail && <p className="qualification">{credential.detail}</p>}
      <p className="record-issuer">
        {credential.issuerName}
        {credential.issuerCountryCode && <> · {regions.of(credential.issuerCountryCode)}</>}
      </p>
      {credential.batch && <details className="batch-proof">
        <summary>Merkle batch · Credential {credential.batch.index + 1} of {credential.batch.size}</summary>
        <small>Shared root</small><code>{credential.batch.root}</code>
      </details>}
      <dl className="record-details">
        <div className="record-id"><dt>Issued to</dt><dd>{credential.studentName}</dd></div>
        <div><dt>Issued on</dt><dd><time dateTime={credential.issueDate}>{credential.issueDate}</time></dd></div>
        <div><dt>Expires on</dt><dd><time dateTime={credential.expirationDate}>{credential.expirationDate}</time></dd></div>
        <div className="record-id"><dt>Credential ID</dt><dd>{credential.id}</dd></div>
      </dl>
      {children}
    </article>
  )
}
