import { shows, formatShow, program } from './shows.js'

const date = document.querySelector('select')
const input = document.querySelector('input')
const status = document.querySelector('[role=status]')
const submit = document.querySelector('button')
if (location.hash) {
  sessionStorage.setItem('doorKey', location.hash.slice(1))
  history.replaceState(null, '', '/door')
}
const key = sessionStorage.getItem('doorKey')
if (!key) {
  status.textContent = 'Open the staff entrance link from the demo terminal to admit guests.'
  submit.disabled = true
}
for (const show of shows) date.add(new Option(formatShow(show) + ' · ' + program[show].title, show))
function reset() {
  status.classList.remove('accepted')
  status.textContent = ''
}
date.onchange = () => { reset(); input.focus() }
input.oninput = reset
input.focus()
document.querySelector('form').onsubmit = async event => {
  event.preventDefault()
  if (submit.disabled) return
  reset()
  submit.disabled = date.disabled = input.disabled = true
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
    submit.disabled = date.disabled = input.disabled = false
    input.select()
  }
}
