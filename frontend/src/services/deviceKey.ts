import { walletApi } from './walletApi'

type DeviceKey = { publicKey: string; privateKey: CryptoKey }

async function keyStore() {
  if (!crypto.subtle || !window.indexedDB) throw new Error('This browser cannot store a wallet key. Use a secure KeiWallet address.')
  return new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('keiwallet-device-keys', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('accounts')
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(new Error('The browser could not open its wallet key storage.'))
  })
}

function encode(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function findDeviceKey(accountId: string) {
  const db = await keyStore()
  try {
    return await new Promise<DeviceKey | undefined>((resolve, reject) => {
      const reading = db.transaction('accounts').objectStore('accounts').get(accountId)
      reading.onsuccess = () => resolve(reading.result)
      reading.onerror = () => reject(new Error('The browser could not read your wallet key.'))
    })
  } finally { db.close() }
}

export async function createDeviceKey(accountId: string) {
  const db = await keyStore()
  try {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    const key = { publicKey: encode(await crypto.subtle.exportKey('spki', pair.publicKey)), privateKey: pair.privateKey }
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('accounts', 'readwrite')
      transaction.objectStore('accounts').put(key, accountId)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new Error('The browser could not save your wallet key.'))
      transaction.onabort = () => reject(new Error('The browser could not save your wallet key.'))
    })
    return key
  } finally { db.close() }
}

export async function signWithDevice(key: DeviceKey, fields: string[]) {
  const data = new TextEncoder().encode(JSON.stringify(fields))
  return encode(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, data))
}

export async function registeredDevice(accountId: string) {
  return navigator.locks.request('keiwallet-key:' + accountId, async () => {
    const status = await walletApi.key()
    const existing = await findDeviceKey(accountId)
    if (status.recoveryPending) throw new Error('Your registrar is completing wallet recovery.')
    if (status.publicKey) {
      if (existing?.publicKey !== status.publicKey) throw new Error('Use your registered browser profile or contact the registrar for wallet recovery.')
      return existing
    }
    const device = await createDeviceKey(accountId)
    const proof = await signWithDevice(device, ['keiwallet:wallet-registration:v1', accountId, device.publicKey])
    await walletApi.register(device.publicKey, proof)
    return device
  })
}
