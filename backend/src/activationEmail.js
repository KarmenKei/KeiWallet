import nodemailer from 'nodemailer'
import { RequestError } from './security.js'

const smtpUrl = process.env.KEIWALLET_SMTP_URL
const sender = process.env.KEIWALLET_SMTP_FROM
const publicUrl = new URL(process.env.KEIWALLET_PUBLIC_URL ?? 'http://127.0.0.1:5173/')
if (!['http:', 'https:'].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password) {
  throw new Error('KEIWALLET_PUBLIC_URL must be a frontend web address.')
}
if (Boolean(smtpUrl) !== Boolean(sender)) {
  throw new Error('Set both KEIWALLET_SMTP_URL and KEIWALLET_SMTP_FROM for email delivery.')
}

const smtp = smtpUrl && new URL(smtpUrl)
if (smtp && !['smtp:', 'smtps:'].includes(smtp.protocol)) {
  throw new Error('Use an smtp or smtps URL for KEIWALLET_SMTP_URL.')
}
const transport = smtp ? nodemailer.createTransport({
  host: smtp.hostname,
  port: Number(smtp.port) || (smtp.protocol === 'smtps:' ? 465 : 587),
  secure: smtp.protocol === 'smtps:',
  requireTLS: smtp.protocol === 'smtp:' && !['localhost', '127.0.0.1'].includes(smtp.hostname),
  ...(smtp.username && { auth: { user: decodeURIComponent(smtp.username), pass: decodeURIComponent(smtp.password) } }),
  connectionTimeout: 8000,
  greetingTimeout: 8000,
  socketTimeout: 15000,
}) : null

export const invitationDelivery = transport ? 'email' : 'preview'

export async function activationMessage(student, institution, code, expiresAt) {
  const link = new URL(publicUrl)
  link.hash = 'activate/' + code
  const subject = 'Activate your KeiWallet account'
  const text = [
    `Hello ${student.fullName},`,
    `${institution} has invited you to activate your KeiWallet account.`,
    `Open this one-time link and choose a password: ${link.href}`,
    `This link expires on ${expiresAt.toISOString()}.`,
  ].join('\n\n')

  if (!transport) return { mode: 'preview', to: student.email, subject, text, link: link.href, expiresAt }
  try {
    const receipt = await transport.sendMail({ from: sender, to: [{ address: student.email }], subject, text })
    if (!receipt.accepted.length) throw new Error('Email not accepted')
  } catch {
    throw new RequestError(502, 'The email server did not confirm delivery. Try sending a new activation link.')
  }
  return { mode: 'email', to: student.email, expiresAt }
}
