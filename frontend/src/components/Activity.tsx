import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'

type Entry = { id: string; source: string; action: string; outcome: string; createdAt: string }
export default function Activity() {
  const [events, setEvents] = useState<Entry[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  async function load(before?: string) {
    setBusy(true)
    setError('')
    try {
      const path = 'student/credentials/activity' + (before ? '?before=' + encodeURIComponent(before) : '')
      const result = await request<{ events: Entry[]; more: boolean }>(path)
      setEvents(previous => before ? [...previous, ...result.events] : result.events)
      setMore(result.more)
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  return <>
    <div className="partner-line"><h2>Verification and consent</h2>
      <button className="action action-secondary" disabled={busy} onClick={() => load()}>Refresh</button>
    </div>
    <p>Shared links are anonymous. Live request names are supplied by the verifier.</p>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Loading history…</p>}
    {!busy && !error && !events.length && <p>No activity recorded yet.</p>}
    <ol className="activity-list">{events.map(event => <li key={event.id}>
      <div><strong>{event.source}</strong><p>{event.action} · {event.outcome.replaceAll('_', ' ')}</p></div>
      <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
    </li>)}</ol>
    {more && <button disabled={busy} className="action action-secondary" onClick={() => load(events.at(-1)?.id)}>Load older activity</button>}
  </>
}
