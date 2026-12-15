import { defineConfig } from 'hardhat/config'
import { fileURLToPath } from 'node:url'

const qbft = process.env.KEIWALLET_CHAIN_MODE === 'qbft'
export default defineConfig({
  ...(qbft && { paths: { artifacts: './.consortium/artifacts', cache: './.consortium/cache' } }),
  solidity: { ...(qbft && { settings: { evmVersion: 'shanghai' } }), version: '0.8.28', path: fileURLToPath(new URL('./node_modules/solc/soljson.js', import.meta.url)) },
})
