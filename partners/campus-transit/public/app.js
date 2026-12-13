const get = id => document.getElementById(id)
const action = get('action')
const open = get('open')
let timer
let ticker
function hideCode() {
  clearInterval(ticker)
  get('boarding').hidden = true
  get('manual').textContent = ''
  get('qr').removeAttribute('src')
}
function showCode(boarding, remaining) {
  const end = performance.now() + remaining
  get('qr').src = boarding.qr
  get('manual').textContent = boarding.code
  get('boarding').hidden = false
  function tick() {
    const seconds = Math.ceil((end - performance.now()) / 1000)
    if (seconds <= 0) {
      hideCode()
      timer = setTimeout(() => refresh(), 100)
      return
    }
    get('countdown').textContent = 'New code in ' + seconds + 's'
  }
  ticker = setInterval(tick, 250)
  tick()
}
let busy = false
let next = '/pass'

function render(data, elapsed) {
  const active = data.state === 'ACTIVE'
  const waiting = data.state === 'WAITING'
  const labels = { ACTIVE: 'Active', ELIGIBLE: 'Verified', STANDARD: 'Preview', PAUSED: 'Paused', WAITING: 'Pending', ERROR: 'Unavailable' }
  get('state').textContent = labels[data.state]
  get('term').textContent = active ? 'Valid until' : 'Duration'
  get('expiry').textContent = active ? new Date(data.expiresAt).toLocaleString() : '30 days'
  get('ref').textContent = active ? 'Pass · ' + data.pass : 'Campus Transit · Student edition'
  open.hidden = !waiting
  if (waiting) open.href = walletLink(data.approvalUrl)
  else open.removeAttribute('href')
  action.hidden = waiting
  next = '/verify'
  action.textContent = 'Verify with KeiWallet'
  let message = data.reason || 'Approve an enrollment check in your student wallet.'
  if (waiting) {
    message = 'Approve in KeiWallet, then return here. This page updates automatically.'
    timer = setTimeout(() => refresh(), 3000)
  } else if (active) {
    next = '/pass'
    action.textContent = 'Refresh pass for boarding'
    message = 'Enrollment confirmed at ' + new Date(data.checkedAt).toLocaleTimeString() + '. Show the QR to your driver. After a scan, refresh for your next ride.'
    showCode(data.boarding, data.boarding.deadline - Date.parse(data.checkedAt) - elapsed)
  } else if (data.state === 'ELIGIBLE') {
    next = '/activate'
    action.textContent = 'Activate pass · ₮15,000'
    message = 'Enrollment verified. Your 30 days start when you activate.'
  } else if (data.state === 'PAUSED') {
    message = 'Your pass is paused. Verify enrollment to resume the remaining days.'
  } else if (data.state === 'ERROR') {
    next = '/pass'
    message = data.error
    action.textContent = 'Try again'
  }
  get('status').textContent = message
}
async function refresh(path = '/pass') {
  if (busy) return
  busy = true
  clearTimeout(timer)
  hideCode()
  const start = performance.now()
  action.disabled = true
  get('state').textContent = 'Checking'
  try {
    const response = await fetch(path, { method: 'POST' })
    const data = await response.json()
    if (!response.ok && response.status !== 409) throw new Error()
    render(data, performance.now() - start)
  } catch {
    render({ state: 'ERROR', error: 'Pass unavailable. Check your connection and try again.' })
  } finally {
    busy = false
    action.disabled = false
  }
}
action.onclick = () => refresh(next)
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
refresh()

function walletLink(link) {
  if (location.protocol !== 'https:') return link
  return 'https://' + location.hostname + ':8443/' + new URL(link).hash
}

if (location.protocol === 'https:') document.getElementById('wallet-home').href = 'https://' + location.hostname + ':8443/'
