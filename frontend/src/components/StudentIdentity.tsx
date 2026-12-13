import { useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import { request, type Account } from '../services/accountApi'
import { qrLink, verifyLink, type Credential } from '../services/credentialService'
import { registeredDevice, signWithDevice } from '../services/deviceKey'

type Profile = {
  fullName: string; studentNumber: string; enrollmentStatus: string
  identity: { department: string; photo?: string } | null
}

async function portrait(file: File) {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = 240
  canvas.height = 300
  const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height)
  const width = bitmap.width * scale
  const height = bitmap.height * scale
  canvas.getContext('2d')!.drawImage(bitmap, (240 - width) / 2, (300 - height) / 2, width, height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}

export function EditIdentity({ studentId, department }: { studentId: string; department?: string }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const file = fields.get('photo') as File
    setBusy(true)
    setMessage('')
    try {
      const photo = file.size ? await portrait(file) : fields.has('clear') ? null : undefined
      await request('admin/students/' + studentId + '/identity', { department: fields.get('department'), photo })
      setMessage('Student ID updated.')
    } catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }
  return <details className="id-edit"><summary>Edit student ID</summary>
    <form className="form-stack" onSubmit={save}>
      <label className="field">Department<input name="department" defaultValue={department} maxLength={120} required /></label>
      <label className="field">Replace portrait<input name="photo" type="file" accept="image/jpeg,image/png" /></label>
      <label><input name="clear" type="checkbox" /> Remove current portrait</label>
      <button className="action action-secondary" disabled={busy}>Save ID</button>
      <p role="status">{message}</p>
    </form>
  </details>
}

export default function StudentIdentity({ account }: { account: Account }) {
  const [profile, setProfile] = useState<Profile>()
  const [credential, setCredential] = useState<Credential>()
  const [code, setCode] = useState<{ qr: string; url: string; expires: number }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    request<Profile>('student/credentials/identity').then(setProfile).catch(error => setError(error.message))
  }, [])
  async function show() {
    setBusy(true)
    setError('')
    try {
      await registeredDevice(account.id)
      const result = await request<{ credential: Credential }>('student/credentials/prepare', {})
      setCredential(result.credential)
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!credential) return
    let current = true
    let timer: number
    async function rotate(id: string) {
      try {
        const device = await registeredDevice(account.id)
        const timestamp = Date.now()
        const proof = await signWithDevice(device, ['keiwallet:student-id:v1', id, String(timestamp)])
        const result = await request<{ token: string; expiresAt: string }>('student/credentials/' + id + '/share', { identity: true, proof, timestamp })
        const url = verifyLink(result.token)
        const qr = await QRCode.toDataURL(qrLink(url), { width: 240, margin: 4 })
        if (!current) return
        const expires = Date.parse(result.expiresAt)
        setCode({ qr, url, expires })
        timer = window.setTimeout(() => { setCode(undefined); void rotate(id) }, Math.max(1000, expires - Date.now()))
      } catch (error) {
        if (current) { setError((error as Error).message); setCredential(undefined); setCode(undefined) }
      }
    }
    void rotate(credential.id)
    return () => { current = false; window.clearTimeout(timer) }
  }, [credential, account.id])
  return <>
    <h2>Digital student ID</h2>
    {profile && <>
      <article className="student-id">
        <div className="partner-line"><strong>{account.institution}</strong><span>{profile.enrollmentStatus}</span></div>
        <div className="id-summary">
          {profile.identity?.photo ? <img src={profile.identity.photo} alt="University portrait" /> :
            <div className="monogram">{profile.fullName.split(' ').map(word => word[0]).slice(0, 2).join('')}</div>}
          <div><h3>{profile.fullName}</h3><p>{profile.studentNumber}</p><p>{profile.identity?.department ?? 'Department pending'}</p></div>
        </div>
        {credential && <p>Enrollment certificate expires {credential.expirationDate}</p>}
        {code && <div className="id-qr"><img src={code.qr} alt="Student ID verification QR" />
          <a href={code.url} target="_blank" rel="noreferrer">Check ID ↗</a>
          <p>Code expires {new Date(code.expires).toLocaleTimeString()}</p></div>}
      </article>
      {profile.enrollmentStatus === 'ENROLLED' && <>
        <p>Showing your ID sets up this browser and prepares enrollment proof if needed. Anyone scanning the code can see your certificate, student number, department and portrait for up to 30 seconds.</p>
        {credential ? <button className="action action-secondary" onClick={() => { setCredential(undefined); setCode(undefined) }}>Hide QR</button> :
          <button className="action action-primary" disabled={busy} onClick={show}>{busy ? 'Preparing ID…' : 'Show rotating QR'}</button>}
      </>}
    </>}
    {error && <p className="feedback feedback-error" role="alert">{error}</p>}
  </>
}
