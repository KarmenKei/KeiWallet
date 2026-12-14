import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'
import { credentialNames, type CredentialKind } from '../services/credentialService'

const metrics = {
  registered: 'Roster students', enrolled: 'Currently enrolled', wallets: 'Registered wallets',
  issued: 'Credentials issued', revoked: 'Revoked', anchors: 'Anchored on chain', issuanceTransactions: 'Issuance transactions', pending: 'Pending registry updates',
  approvals: 'Approvals given', checks: 'Verification checks', verified: 'Successful checks', failed: 'Unsuccessful checks',
  connected: 'Connected apps', partners: 'Partner reviews pending', recovery: 'Recovery requests', recovering: 'Recoveries pending',
}
type Stats = Record<keyof typeof metrics, number> & { registry: string; types: { kind: CredentialKind; _count: number }[] }

export default function Analytics() {
  const [data, setData] = useState<Stats>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  async function load() {
    setBusy(true)
    setError('')
    try { setData(await request<Stats>('admin/analytics')) }
    catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  return <>
    <div className="partner-line"><h2>University analytics</h2>
      <button className="action action-secondary" disabled={busy} onClick={load}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Checking university records…</p>}
    {data && !error && <>
      <p>Blockchain registry · {data.registry}</p>
      <dl className="metrics">{Object.entries(metrics).map(([key, label]) =>
        <div key={key}><dt>{label}</dt><dd>{data[key as keyof typeof metrics]?.toLocaleString() ?? '—'}</dd></div>)}</dl>
      <p>Checks include repeated partner requests and link views since activity tracking began. Unsuccessful checks include unavailable results.</p>
      <h3>Issued by type</h3>
      {data.types.length === 0 && <p>No credentials issued.</p>}
      {data.types.map(item => <div className="metric-bar" key={item.kind}>
        <span>{credentialNames[item.kind]}</span><meter min={0} max={data.issued} value={item._count} /> <strong>{item._count}</strong>
      </div>)}
    </>}
  </>
}
