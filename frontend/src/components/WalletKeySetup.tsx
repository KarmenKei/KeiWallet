import { useEffect, useState } from 'react'
import { registeredDevice, findDeviceKey } from '../services/deviceKey'
import { walletApi, type WalletKeyStatus } from '../services/walletApi'

export default function WalletKeySetup({ accountId }: { accountId: string }) {
  const [status, setStatus] = useState<WalletKeyStatus | null>(null)
  const [devicePublicKey, setDevicePublicKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    walletApi.key()
      .then(async (status) => {
        const local = await findDeviceKey(accountId)
        if (current) {
          setStatus(status)
          setDevicePublicKey(local?.publicKey ?? null)
        }
      })
      .catch((error: Error) => { if (current) setError(error.message) })
    return () => { current = false }
  }, [accountId])

  async function register() {
    setBusy(true)
    setError('')
    try {
      const device = await registeredDevice(accountId)
      setDevicePublicKey(device.publicKey)
      setStatus(await walletApi.key())
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }

  return (
    <section className="wallet-setup" aria-label="Wallet key for live verification">
      <h3>Wallet key for live verification</h3>
      {!status && !error && <p role="status">Checking the wallet key…</p>}
      {status?.recoveryPending && <p>Your registrar is revoking credentials tied to your old key. Check back after recovery is complete.</p>}
      {status && !status.recoveryPending && (status.publicKey ? (
        <p>{status.publicKey === devicePublicKey
          ? 'This browser can approve live requests for credentials issued to its key.'
          : 'The key is registered on another browser profile. Use that profile or ask your registrar for wallet recovery.'}</p>
      ) : (
        <>
          <p>Register this browser before your university issues a credential for live verification.</p>
          <div className="actions"><button className="action action-secondary" type="button" onClick={() => void register()} disabled={busy}>Register wallet key</button></div>
        </>
      ))}
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}
    </section>
  )
}
