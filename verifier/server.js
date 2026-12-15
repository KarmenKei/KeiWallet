import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { verifyDocument } from './verify.js'

let trust
try { trust = JSON.parse(readFileSync(new URL('trust.json', import.meta.url))) }
catch { console.warn('No trust.json available. Only file integrity can be checked.') }
const assets = new Map([['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]])
const origin = 'http://127.0.0.1:5373'
createServer(async (req,res) => {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'")
  res.setHeader('X-Content-Type-Options','nosniff')
  if (req.headers.host !== '127.0.0.1:5373') return res.writeHead(403).end()
  if (req.method === 'GET' && assets.has(req.url)) {
    const [name, type] = assets.get(req.url)
    return res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(readFileSync(new URL(name, import.meta.url)))
  }
  if (req.method !== 'POST' || req.url !== '/check' || req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json') return res.writeHead(403).end()
  res.setHeader('Content-Type','application/json')
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 65536) return res.writeHead(413).end('{"result":"INVALID"}')
      chunks.push(chunk)
    }
    const document = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    res.end(JSON.stringify(await verifyDocument(document, trust)))
  } catch { res.end('{"result":"INVALID","integrity":false}') }
}).listen(5373, '127.0.0.1', () => console.log('Standalone verifier', origin))
