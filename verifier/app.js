const form = document.querySelector('form')
const file = document.querySelector('input')
const panel = document.querySelector('section')
const button = document.querySelector('button')
const messages = {
  VERIFIED: ['Credential verified', 'The signature and registry anchor match. The issuer is active and the credential was valid at the block shown.'],
  REVOKED: ['Credential revoked', 'The registry records a revocation. Do not accept this credential.'],
  SUSPENDED: ['Issuer suspended', 'The university is currently suspended.'],
  EXPIRED: ['Credential expired', 'The signed expiration date has passed.'],
  NOT_YET_VALID: ['Not yet valid', 'The issue date is in the future.'],
  INVALID: ['Invalid credential', 'The file, signature, proof or registry entry failed verification.'],
  WRONG_DEPLOYMENT: ['Different registry', 'This file references a different network or deployment. Check your trusted configuration with the university.'],
  STATUS_UNKNOWN: ['Current status unknown', 'The signature matches the included key. The trusted registry could not confirm issuer authority or revocation status.'],
  ERROR: ['Check interrupted', 'Check that the local verifier is running and retry.'],
}
file.onchange = () => { panel.hidden = true }
form.onsubmit = async event => {
  event.preventDefault()
  panel.hidden = true
  const selected = file.files[0]
  button.disabled = file.disabled = true
  button.textContent = 'Checking…'
  let data
  try {
    data = selected.size > 65536 ? { result: 'INVALID' } : await (await fetch('/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: selected,
    })).json()
  } catch { data = { result: 'ERROR' } }
  button.disabled = file.disabled = false
  button.textContent = 'Verify credential'
  const [title, reason] = messages[data.result] || messages.ERROR
  panel.dataset.result = data.result
  panel.querySelector('h2').textContent = title
  panel.querySelector('p').textContent = reason
  const list = panel.querySelector('dl')
  list.replaceChildren()
  function row(label, value) {
    const dt = document.createElement('dt')
    const dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = value
    list.append(dt, dd)
  }
  const c = data.credential
  if (c) {
    row('Student', c.studentName)
    row('University', c.issuerName)
    row('Credential', c.kind)
    if (c.detail) row('Details', c.detail)
    row('Dates', c.issueDate + ' – ' + c.expirationDate)
  }
  if (data.block) row('Registry', 'Chain ' + data.chainId + ' · Block #' + data.block)
  panel.hidden = false
}
