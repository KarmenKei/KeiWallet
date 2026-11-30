import { defineConfig } from 'hardhat/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  solidity: { version: '0.8.28', path: fileURLToPath(new URL('./node_modules/solc/soljson.js', import.meta.url)) },
})
