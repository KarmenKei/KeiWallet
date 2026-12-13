const get = id => document.getElementById(id)
const refresh = get('refresh')
const qr = get('qr')
const pick = get('pick')
let codes = []
let previousRows
let timer
function hide() {
  clearTimeout(timer)
  qr.hidden = true
  qr.removeAttribute('src')
  get('reveal').textContent = 'Show private QR'
}
pick.onchange = () => {
  hide()
  get('hint').textContent = /driver|door/i.test(pick.value)
    ? 'Staff access. Only scan this code on the device that will check admissions.'
    : 'Use your phone camera to open this app. A new browser has its own wallet key.'
}
get('reveal').onclick = () => {
  if (!qr.hidden) return hide()
  qr.src = codes[pick.selectedIndex].qr
  qr.hidden = false
  get('reveal').textContent = 'Hide private QR'
  timer = setTimeout(hide, 60000)
}
async function check() {
  if (refresh.disabled) return
  refresh.disabled = true
  try {
    const response = await fetch('/health')
    const { rows, mobile } = await response.json()
    const online = rows.filter(row => row[1]).length
    const total = rows.filter(row => row[1] !== null).length
    get('summary').textContent = online + ' of ' + total + ' configured services ready'
    const snapshot = JSON.stringify(rows)
    if (snapshot !== previousRows) {
      previousRows = snapshot
      renderServices(rows)
    }
    get('updated').textContent = 'Checked at ' + new Date().toLocaleTimeString() + ' · Updates every 15 seconds'
    get('mobile').hidden = !mobile
    get('help').textContent = mobile ? 'Local HTTPS is running.' : 'Restart the demo with npm run demo:mobile for private Wi-Fi access.'
    if (mobile) {
      const data = await (await fetch('/pairing')).json()
      if (data.codes[0].qr !== codes[0]?.qr) {
        codes = data.codes
        get('fingerprint').textContent = data.fingerprint
        pick.replaceChildren(...codes.map(code => new Option(code.name)))
        pick.onchange()
      }
    } else hide()
  } catch {
    previousRows = undefined
    get('summary').textContent = 'Dashboard disconnected. Restart the local demo and check again.'
    get('services').replaceChildren()
    get('updated').textContent = ''
    get('mobile').hidden = true
    hide()
  } finally { refresh.disabled = false }
}
function renderServices(rows) {
  get('services').replaceChildren()
  for (const [name, ok, description, url] of rows) {
    const row = document.createElement('article')
    const label = document.createElement(url ? 'a' : 'strong')
    if (url) label.href = url
    label.textContent = name + (url ? ' ↗' : '')
    const detail = document.createElement('small')
    detail.textContent = description
    const state = document.createElement('span')
    state.className = ok === null ? 'off' : ok ? 'ready' : 'down'
    state.textContent = ok === null ? 'Unconfigured' : ok ? 'Ready' : 'Unavailable'
    row.append(label, detail, state)
    get('services').append(row)
  }
}
refresh.onclick = check
setInterval(check, 15000)
check()
