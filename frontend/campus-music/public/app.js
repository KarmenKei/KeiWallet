import { shows, formatShow, program } from './shows.js'
const get = id => document.getElementById(id)
const selector = get('show')
let selected = shows.includes(location.hash.slice(1)) ? location.hash.slice(1) : shows[0]
const dateButtons = new Map()
let bookedDates = []
for (const [index, date] of shows.entries()) {
  const button = document.createElement('button')
  button.id = 'week-' + (index + 1)
  button.setAttribute('role', 'tab')
  button.setAttribute('aria-controls', 'program')
  const label = document.createElement('strong')
  label.textContent = 'Week ' + (index + 1)
  const day = document.createElement('span')
  day.textContent = formatShow(date).split(', ')[1]
  button.append(label, day)
  button.onclick = () => {
    if (selected === date) return
    selected = date
    history.replaceState(null, '', '#' + date)
    renderDates(bookedDates)
    get('options').hidden = true
    get('status').textContent = 'Checking your reservation…'
    update()
  }
  button.onkeydown = event => {
    const targets = {
      ArrowRight: (index + 1) % shows.length,
      ArrowLeft: (index + shows.length - 1) % shows.length,
      Home: 0,
      End: shows.length - 1,
    }
    if (!Object.hasOwn(targets, event.key)) return
    event.preventDefault()
    const target = dateButtons.get(shows[targets[event.key]])
    target.focus()
    target.click()
  }
  get('dates-list').append(button)
  dateButtons.set(date, button)
}
function renderDates(booked) {
  bookedDates = booked
  for (const [date, button] of dateButtons) {
    button.setAttribute('aria-selected', String(date === selected))
    button.tabIndex = date === selected ? 0 : -1
    button.classList.toggle('reserved', booked.includes(date))
    button.setAttribute('aria-label', button.firstElementChild.textContent + ', ' + formatShow(date) +
      (booked.includes(date) ? ', reserved' : ''))
  }
  get('program').setAttribute('aria-labelledby', dateButtons.get(selected).id)
  get('theme').textContent = program[selected].title
  get('description').textContent = program[selected].description
  get('program-date').textContent = formatShow(selected).replace('Sat, ', '')
}
renderDates([])
get('print').onclick = () => window.print()
let timer
let eligible = false
async function post(path) {
  const response = await fetch(path, { method: 'POST' })
  const data = await response.json()
  if (data.remaining && path !== '/overview') renderOverview(data)
  if (!response.ok) throw new Error(data.error || 'Please try again.')
  return data
}
let inventory
function renderOverview(data) {
  inventory = data
  const seats = data.remaining[selected]
  get('availability').textContent = seats ? seats + ' of ' + data.capacity + ' seats left' : 'Sold out'
  renderDates(data.tickets.map(ticket => ticket.show))
  if (!get('collection').open) return
  const list = get('passes')
  list.replaceChildren()
  if (!data.tickets.length) list.textContent = 'Your reservations in this browser will appear here.'
  for (const ticket of data.tickets) {
    const row = document.createElement('button')
    const title = document.createElement('strong')
    title.textContent = program[ticket.show].title
    const details = document.createElement('span')
    details.textContent = formatShow(ticket.show) + ' · ' + ticket.admission
    const action = document.createElement('b')
    action.textContent = ticket.usedAt ? 'Admitted ✓' : 'View ticket →'
    row.append(title, details, action)
    row.onclick = () => {
      get('collection').close()
      if (selected === ticket.show) update()
      else dateButtons.get(ticket.show).click()
      get('booking').scrollIntoView({ block: 'start' })
    }
    list.append(row)
  }
}
get('mine').onclick = async () => {
  get('collection').showModal()
  get('passes').textContent = 'Loading tickets…'
  try {
    const data = await post('/overview')
    renderOverview(data)
    const current = data.tickets.find(ticket => ticket.show === selected)
    if (current?.usedAt && !get('door-code').hidden) update()
  }
  catch { get('passes').textContent = 'Could not load tickets. Close and try again.' }
}
function soldOut() {
  clearTimeout(timer)
  get('heading').textContent = 'Sold out'
  get('options').hidden = true
  get('status').textContent = 'Choose another Saturday from the weekly lineup.'
}
function showTicket(ticket) {
  get('heading').textContent = ticket.usedAt ? 'Already admitted' : 'Ticket reserved'
  get('print').hidden = false
  get('ticket').hidden = false
  get('options').hidden = true
  get('fare').textContent = ticket.admission + ' admission · ₮' + ticket.price.toLocaleString('en-US')
  get('ticket-theme').textContent = program[ticket.show].title
  get('ticket-date').textContent = formatShow(ticket.show)
  get('door-code').hidden = Boolean(ticket.usedAt)
  if (ticket.qr) get('door-code').src = ticket.qr
  get('entry').textContent = ticket.usedAt ? 'Used · ' + new Date(ticket.usedAt).toLocaleString() : 'Show at the door'
  get('reference').textContent = ticket.reference
  get('status').textContent = ticket.usedAt ? 'This pass has been used for admission.' : 'Your seat at Campus Acoustic Night is confirmed.'
}
async function update(path = '/plan') {
  clearTimeout(timer)
  const focusedTab = selector.contains(document.activeElement)
  selector.disabled = true
  get('mine').disabled = true
  get('selected-date').textContent = formatShow(selected)
  get('print').hidden = true
  get('ticket').hidden = true
  get('heading').textContent = 'Reserve a ticket'
  get('student').disabled = get('general').disabled = true
  get('retry').hidden = true
  try {
    if (path === '/plan' || path.startsWith('/reserve/')) {
      const { ticket, remaining } = await post((path === '/plan' ? '/ticket' : path) + '?show=' + selected)
      if (ticket) { showTicket(ticket); return }
      if (!remaining[selected]) return soldOut()
    }
    get('options').hidden = false
    const status = await post(path)
    const waiting = status.state === 'WAITING'
    eligible = status.state === 'STUDENT'
    get('student').hidden = waiting
    get('approval').hidden = !waiting
    get('student').textContent = eligible ? 'Reserve student ticket · ₮10,000' : 'Verify with KeiWallet'
    get('status').textContent = waiting ? 'Waiting for approval. Return here to reserve your seat.' :
      eligible ? 'Enrollment confirmed ' + new Date(status.lastConfirmedAt).toLocaleString() + '. Student pricing is checked again when you reserve.' :
      status.reason || ''
    if (waiting) {
      get('open').href = walletLink(status.link)
      get('qr').src = status.qr
      timer = setTimeout(() => update(), 2500)
    }
  } catch (error) {
    if (error.message === 'Sold out') return soldOut()
    eligible = false
    get('approval').hidden = true
    get('student').hidden = false
    get('student').textContent = 'Verify with KeiWallet'
    get('status').textContent = error.message
    get('retry').hidden = false
  } finally {
    selector.disabled = false
    get('mine').disabled = false
    if (focusedTab && document.activeElement === document.body) dateButtons.get(selected).focus({ preventScroll: true })
    get('student').disabled = get('general').disabled = false
  }
}
get('student').onclick = () => update(eligible ? '/reserve/student' : '/verify')
get('general').onclick = () => update('/reserve/general')
get('retry').onclick = () => update()
update()

async function refreshSeats() {
  if (document.hidden || selector.disabled || get('collection').open || !inventory) return
  const previous = inventory.tickets.find(ticket => ticket.show === selected)
  const wasFull = inventory.remaining[selected] === 0
  try {
    const data = await post('/overview')
    if (selector.disabled || get('collection').open) return
    renderOverview(data)
    const current = data.tickets.find(ticket => ticket.show === selected)
    if (Boolean(previous) !== Boolean(current) || previous?.usedAt !== current?.usedAt ||
        wasFull !== (data.remaining[selected] === 0)) {
      if (!selector.disabled) update()
    }
  } catch { get('availability').textContent = 'Seat count unavailable' }
}
setInterval(refreshSeats, 15000)
document.addEventListener('visibilitychange', refreshSeats)

function walletLink(link) {
  if (location.protocol !== 'https:') return link
  return 'https://' + location.hostname + ':8443/' + new URL(link).hash
}

if (location.protocol === 'https:') document.getElementById('wallet-home').href = 'https://' + location.hostname + ':8443/'
