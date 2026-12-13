import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'

type App = { id: string; name: string; since: string }

export default function ConnectedApps() {
  const [apps, setApps] = useState<App[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    request<{ apps: App[] }>('student/wallet/connections')
      .then(result => setApps(result.apps)).catch(err => setError(err.message))
  }, [])
  async function disconnect(app: App) {
    setBusy(true)
    setError('')
    try {
      await request('student/wallet/connections/' + app.id + '/disconnect', {})
      setApps(current => current?.filter(item => item.id !== app.id) ?? [])
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  return <section className="connected-apps">
    <h3>Connected apps</h3>
    {apps?.length === 0 && <p>No apps have permission to check your enrollment.</p>}
    {apps === null && !error && <p>Loading permissions…</p>}
    {apps?.map(app => <div key={app.id}>
      <strong>{app.name}</strong>
      <p>Can check your enrollment while connected. Last approved {new Date(app.since).toLocaleDateString()}.</p>
      <button className="action action-secondary" disabled={busy} onClick={() => void disconnect(app)}>Disconnect {app.name}</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
