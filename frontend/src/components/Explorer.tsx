import Council from './Council'
import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'

type BlockEvent = { block: number; timestamp: number; hash: string; operation: string; fingerprint: string; status: string }
type Network = { governance?: boolean; qbft: boolean; ready: boolean; reports: { n: number; state: string; height?: number }[] }
type Result = { head: number; chainId: number; address: string; issuer: string; events: BlockEvent[]; start: number; end: number; next: number | null }

export default function Explorer() {
  const [network, setNetwork] = useState<Network>()
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const result = await request<Network>('admin/explorer/network')
        if (!active || !result.qbft) return
        setNetwork(result)
      } catch {
        if (!active) return
        setNetwork(previous => previous && { ...previous, ready: false, reports: [] })
      }
      timer = setTimeout(refresh, 5000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  const [term, setTerm] = useState('')
  const [query, setQuery] = useState({ path: '' })
  const [data, setData] = useState<Result>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let active = true
    request<Result>('admin/explorer' + query.path)
      .then(result => { if (active) setData(result) })
      .catch(err => { if (active) setError(err.message) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [query])
  function load(path = '') {
    setError('')
    setBusy(true)
    setData(undefined)
    if (!path) setTerm('')
    setQuery({ path })
  }
  return <>
    <div className="ops-row"><h2>Blockchain explorer</h2>
      <button className="action action-secondary" onClick={() => load()}>Latest blocks</button></div>
    <p>Registry status reflects the latest block. Enrollment and certificate expiry are checked separately.</p>
    {network && <section className="ops-card">
      <div className="ops-row"><strong>Besu · QBFT</strong>
        <span role="status">{network.ready ? 'Quorum available' : 'Verification paused · no fresh quorum'}</span></div>
      <p>Local simulation · Three validators must agree on a recent block.</p>
      <div className="ops-row">{network.reports.map(node =>
        <div key={node.n}><strong>Validator {node.n}</strong><br />
          {node.state}{node.height !== undefined && ' · #' + node.height.toLocaleString()}</div>)}</div>
    </section>}
    {network?.governance && network.ready && <Council />}
    <form className="ops-row" onSubmit={e => { e.preventDefault(); load(term.trim() ? '?tx=' + encodeURIComponent(term.trim()) : '') }}>
      <label className="field">Transaction hash<input type="search" placeholder="0x…" value={term} onChange={e => setTerm(e.target.value)} /></label>
      <button className="action action-primary" disabled={busy}>Find transaction</button>
    </form>
    {busy && <p role="status">Reading the registry…</p>}
    {error && <p role="alert">{error}</p>}
    {data && (!network || network.ready) && <>
      <div className="ops-card chain-head">
        <div className="ops-row"><strong>{data.chainId === 31337 ? 'Local Hardhat' : 'Besu QBFT'} · {data.chainId}</strong><strong>Block #{data.head.toLocaleString()}</strong></div>
        <p>{data.issuer}</p>
        <details><summary>Registry contract</summary><code>{data.address}</code></details>
      </div>
      {!query.path.includes('tx=') && <p>Blocks {data.start}–{data.end} · {data.events.length} events</p>}
      {!data.events.length && <p>No matching events for this university.</p>}
      {data.events.map(event => <article key={event.hash} className="ops-card event-row">
        <div className="ops-row"><strong>{event.operation}</strong><span className="ops-state" data-state={event.status.toLowerCase()}>{event.status}</span></div>
        <small>Block #{event.block} · {new Date(event.timestamp).toLocaleString()}</small>
        <details><summary>Transaction {event.hash.slice(0, 12)}…{event.hash.slice(-6)}</summary>
          <code>{event.hash}</code>
          <small>{event.operation.startsWith('Issuer') ? 'Issuer key hash' : event.operation.startsWith('Merkle batch') ? 'Merkle root' : 'Credential fingerprint'}</small>
          <code>{event.fingerprint}</code>
        </details>
      </article>)}
      {data.next !== null && <button className="action action-secondary" onClick={() => load('?before=' + data.next)}>Older blocks</button>}
    </>}
  </>
}
