export function setupCamera(camera, onRead, message, isBusy, prompt) {
  const video = document.querySelector('video')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let frame
  function stopCamera() {
    clearTimeout(frame)
    video.srcObject?.getTracks().forEach(track => track.stop())
    video.srcObject = null
    video.hidden = true
    camera.textContent = 'Start camera'
  }
  function stopCameraAndRead(code) {
    stopCamera()
    onRead(code)
  }
  function scanFrame() {
    if (!video.srcObject) return
    if (video.readyState >= 2 && video.videoWidth) {
      canvas.width = Math.min(720, video.videoWidth)
      canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth)
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const image = context.getImageData(0, 0, canvas.width, canvas.height)
      const qr = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
      if (qr) return stopCameraAndRead(qr.data)
    }
    frame = setTimeout(scanFrame, 150)
  }
  camera.onclick = async () => {
    if (video.srcObject) return stopCamera()
    camera.disabled = true
    message(prompt)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      if (document.hidden || isBusy()) {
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
    } finally { camera.disabled = isBusy() }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera() })
  window.addEventListener('pagehide', stopCamera)
  return stopCamera
}
