import { createServer } from 'node:http'
import { network } from 'hardhat'

const { provider } = await network.create()
const port = Number(process.env.KEIWALLET_CHAIN_PORT ?? 8545)
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method !== 'POST') {
    response.writeHead(405).end(JSON.stringify({ error: 'Use POST for JSON-RPC.' }))
    return
  }
  let input = ''
  let id = null
  try {
    for await (const chunk of request) {
      input += chunk
      if (input.length > 1024 * 1024) throw new Error('RPC request exceeds the size limit.')
    }
    const rpc = JSON.parse(input)
    id = rpc.id
    const result = await provider.request({ method: rpc.method, params: rpc.params ?? [] })
    response.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  } catch (error) {
    response.end(JSON.stringify({
      jsonrpc: '2.0', id, error: { code: typeof error.code === 'number' ? error.code : -32000, message: error.message, data: error.data },
    }))
  }
})
server.listen(port, '127.0.0.1', () => console.log('Local Hardhat RPC listening on http://127.0.0.1:' + port))
