import { useEffect, useState, type FormEvent } from 'react'
import { request } from '../services/accountApi'

const roles = { REGISTRAR: 'Registrar', SUPPORT: 'Support officer', AUDITOR: 'Auditor' }
type Member = { id: string; fullName: string; email: string; disabled: boolean; role: keyof typeof roles }
type University = { slug: string; name: string; countryCode: string }
const options = Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)

export default function Staff({ system }: { system: boolean }) {
  const path = system ? 'admin/staff/universities' : 'admin/staff'
  const [members, setMembers] = useState<Member[]>([])
  const [universities, setUniversities] = useState<University[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [reload, refresh] = useState(0)
  useEffect(() => {
    let active = true
    request<{ members?: Member[]; universities?: University[] }>(path).then(data => {
      if (active) { setMembers(data.members ?? []); setUniversities(data.universities ?? []) }
    }).catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [path, reload])
  async function save(e: FormEvent<HTMLFormElement>, member?: Member) {
    e.preventDefault()
    const form = e.currentTarget
    const fields = new FormData(form)
    if (member && !window.confirm('Update access for ' + member.fullName + ' and end existing sessions?')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request(member ? path + '/' + member.id : path, member
        ? { role: fields.get('role'), disabled: fields.has('disabled') }
        : Object.fromEntries(['email', 'password', 'fullName', 'role', 'slug', 'name', 'countryCode'].map(key => [key, fields.get(key)])))
      if (!member) form.reset()
      setNotice(system ? 'University created. Approve the issuer on the registry before issuing.' : 'Staff access saved.')
      refresh(n => n + 1)
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  return <>
    <h2>{system ? 'Universities' : 'Staff access'}</h2>
    {!system && <p>Registrars manage records and certificates. Support officers handle recovery. Auditors can read analytics, job reports and registry events.</p>}
    <details className="roster-import"><summary>{system ? 'Register university' : 'Create staff account'}</summary>
      <form className="form-stack" onSubmit={e => save(e)}>
        {system ? <>
          <label className="field">University name<input name="name" required maxLength={120} /></label>
          <label className="field">University slug<input name="slug" placeholder="example-university" required /></label>
          <label className="field">Country code<input name="countryCode" placeholder="MN" required pattern="[A-Z]{2}" /></label>
        </> : <label className="field">Role<select name="role">{options}</select></label>}
        <label className="field">{system ? 'Administrator' : 'Staff member'} name<input name="fullName" required maxLength={100} /></label>
        <label className="field">University email<input name="email" type="email" autoComplete="off" required /></label>
        <label className="field">Password · minimum 15 characters<input name="password" type="password" minLength={15} maxLength={128} autoComplete="new-password" required /></label>
        <button className="action action-primary" disabled={busy}>Create account</button>
      </form>
    </details>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {universities.map(u => <p key={u.slug}>{u.name} · {u.countryCode} · {u.slug}</p>)}
    {members.map(m => <form key={m.id + m.role + m.disabled} className="ops-card" onSubmit={e => save(e, m)}>
      <strong>{m.fullName}</strong> · {m.email}
      <div className="ops-row">
        <label className="field">Role<select name="role" defaultValue={m.role}>{options}</select></label>
        <label><input type="checkbox" name="disabled" defaultChecked={m.disabled} /> Disabled</label>
        <button className="action action-secondary" disabled={busy}>Save access</button>
      </div>
    </form>)}
  </>
}
