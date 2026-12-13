import { setupCamera } from '/qr-camera.js'
const camera = document.querySelector('#camera')
const input = document.querySelector('#code')
const form = document.querySelector('form')
const result = document.querySelector('#result')
if (location.hash) {
  sessionStorage.setItem('transit-driver', location.hash.slice(1))
  history.replaceState(null, '', '/driver')
}
const key = sessionStorage.getItem('transit-driver')
let reset
let busy = false

function message(text, state = '') {
  clearTimeout(reset)
  result.className = state
  result.textContent = text
}
const stopCamera = setupCamera(camera, verify, message, () => busy, 'Point the camera at the current pass.')
async function verify(code) {
  if (busy || !key) return
  busy = true
  stopCamera()
  camera.disabled = input.disabled = form.querySelector('button').disabled = true
  message('Checking enrollment and pass…')
  try {
    const response = await fetch('/scan', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'X-Boarding-Code': code },
    })
    const data = await response.json()
    if (response.ok && data.admitted === true) {
      message('Boarding approved · ' + new Date(data.checkedAt).toLocaleTimeString(), 'accepted')
      reset = setTimeout(() => message('Ready for the next rider.'), 8000)
    } else message(data.error || 'Boarding declined.', 'declined')
  } catch { message('Check unavailable. Scan again when connected.', 'declined') }
  finally {
    busy = false
    camera.disabled = input.disabled = form.querySelector('button').disabled = false
    input.value = ''
    input.focus()
  }
}
form.onsubmit = event => {
  event.preventDefault()
  verify(input.value.trim())
}
input.oninput = () => message('Ready to verify.')
if (!key) {
  camera.hidden = form.hidden = true
  message('Open the private driver link for this demo session.')
} else input.focus()
