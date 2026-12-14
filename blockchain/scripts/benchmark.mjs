import { network } from 'hardhat'
import { benchmark } from '../../backend/benchmarks/merkle.js'

// Never use the demo RPC, database, real issuer keys or an existing deployment.
const connection = await network.create()
try {
  await benchmark(connection.provider)
} finally {
  await connection.close()
}
