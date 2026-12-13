const camera = document.querySelector('#camera')
const video = document.querySelector('video')
const input = document.querySelector('#code')
const form = document.querySelector('form')
const result = document.querySelector('#result')
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })
if (location.hash) {
  sessionStorage.setItem('transit-driver', location.hash.slice(1))
  history.replaceState(null, '', '/driver')
}
const key = sessionStorage.getItem('transit-driver')
let frame
let reset
let busy = false

function message(text, state = '') {
  clearTimeout(reset)
  result.className = state
  result.textContent = text
}
function stopCamera() {
  clearTimeout(frame)
  video.srcObject?.getTracks().forEach(track => track.stop())
  video.srcObject = null
  video.hidden = true
  camera.textContent = 'Start camera'
}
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
function scanFrame() {
  if (!video.srcObject) return
  if (video.readyState >= 2 && video.videoWidth) {
    canvas.width = Math.min(720, video.videoWidth)
    canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth)
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const image = context.getImageData(0, 0, canvas.width, canvas.height)
    const qr = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
    if (qr) return void verify(qr.data)
  }
  frame = setTimeout(scanFrame, 150)
}
camera.onclick = async () => {
  if (video.srcObject) return stopCamera()
  camera.disabled = true
  message('Point the camera at the current pass.')
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    if (document.hidden || busy) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    video.srcObject = stream
    video.hidden = false
    camera.textContent = 'Stop camera'
    await video.play()
    scanFrame()
  } catch {
    stopCamera()
    message('Camera unavailable. Use a USB scanner or enter the manual code.')
  } finally { camera.disabled = busy }
}
form.onsubmit = event => {
  event.preventDefault()
  verify(input.value.trim())
}
input.oninput = () => message('Ready to verify.')
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera() })
window.addEventListener('pagehide', stopCamera)
if (!key) {
  camera.hidden = form.hidden = true
  message('Open the private driver link for this demo session.')
} else input.focus()
