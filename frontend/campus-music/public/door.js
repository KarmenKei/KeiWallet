import { setupCamera } from '/qr-camera.js'
import { shows, formatShow, program } from './shows.js'

const date = document.querySelector('select')
const input = document.querySelector('input')
const status = document.querySelector('[role=status]')
const submit = document.querySelector('form button:not(#camera)')
const camera = document.querySelector('#camera')
const stopCamera = setupCamera(camera, code => {
  input.value = ''
  if (!/^[A-F0-9]{16,32}$/.test(code)) {
    status.textContent = 'Unrecognized ticket. Scan a KeiMusic concert ticket.'
    return
  }
  input.value = code
  status.className = 'notice'
  status.textContent = 'Ticket scanned. Check the concert date and press Admit once.'
}, text => {
  reset()
  input.value = ''
  status.className = 'notice'
  status.textContent = text
}, () => submit.disabled, 'Point the camera at the concert ticket.')
if (location.hash) {
  sessionStorage.setItem('doorKey', location.hash.slice(1))
  history.replaceState(null, '', '/door')
}
const key = sessionStorage.getItem('doorKey')
if (!key) {
  status.textContent = 'Open the staff entrance link from the demo terminal to admit guests.'
  camera.disabled = submit.disabled = true
}
for (const show of shows) date.add(new Option(formatShow(show) + ' · ' + program[show].title, show))
function reset() {
  status.classList.remove('accepted', 'notice')
  status.textContent = ''
}
date.onchange = () => { reset(); input.focus() }
input.oninput = reset
input.focus()
document.querySelector('form').onsubmit = async event => {
  event.preventDefault()
  if (submit.disabled) return
  stopCamera()
  reset()
  camera.disabled = submit.disabled = date.disabled = input.disabled = true
  try {
    const response = await fetch('/door/admit?show=' + date.value, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'X-Ticket-Reference': input.value.trim().toUpperCase() },
    })
    const result = await response.json()
    status.classList.toggle('accepted', response.ok)
    status.textContent = response.ok ? 'Admitted · ' + result.admission + ' · ' + formatShow(date.value) : result.error
  } catch { status.textContent = 'Admission unconfirmed. Check the connection and scan again.' }
  finally {
    camera.disabled = submit.disabled = date.disabled = input.disabled = false
    input.select()
  }
}
