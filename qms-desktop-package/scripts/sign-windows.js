//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

// Custom electron-builder Windows signer (win.signtoolOptions.sign).
// Signs with Azure Artifact Signing (formerly Trusted Signing) through jsign, so
// Windows binaries can be signed on the macOS/Linux CI runner.
//
// Signing runs only when AZURE_SIGNING=true; otherwise this is a no-op and local
// builds stay unsigned. Required when enabled:
//   AZURE_SIGNING_ENDPOINT  e.g. https://weu.codesigning.azure.net/
//   AZURE_SIGNING_ACCOUNT   Artifact Signing account name
//   AZURE_SIGNING_PROFILE   certificate profile name
// plus `jsign` and an Azure CLI session (`az login`) with the
// "Artifact Signing Certificate Profile Signer" role on the profile.

const { execFileSync } = require('node:child_process')

const TOKEN_TTL_MS = 30 * 60 * 1000
const SIGN_ATTEMPTS = 3
const SIGN_RETRY_DELAY_MS = Number(process.env.AZURE_SIGNING_RETRY_DELAY_MS ?? 10000)
let cachedToken = null
let cachedAt = 0

function requireEnv (name) {
  const value = process.env[name]
  if (value === undefined || value.trim() === '') {
    throw new Error(`Azure signing is enabled, but ${name} is not set`)
  }
  return value.trim()
}

function getAccessToken () {
  if (process.env.AZURE_SIGNING_TOKEN) return process.env.AZURE_SIGNING_TOKEN
  if (cachedToken !== null && Date.now() - cachedAt < TOKEN_TTL_MS) return cachedToken
  cachedToken = execFileSync('az', [
    'account', 'get-access-token',
    '--resource', 'https://codesigning.azure.net',
    '--query', 'accessToken',
    '--output', 'tsv'
  ], { encoding: 'utf8' }).trim()
  cachedAt = Date.now()
  if (cachedToken === '') throw new Error('Azure CLI returned an empty access token')
  return cachedToken
}

exports.default = async function sign (configuration) {
  if (process.env.AZURE_SIGNING !== 'true') return

  const endpoint = requireEnv('AZURE_SIGNING_ENDPOINT').replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const account = requireEnv('AZURE_SIGNING_ACCOUNT')
  const profile = requireEnv('AZURE_SIGNING_PROFILE')

  const args = [
    '--storetype', 'TRUSTEDSIGNING',
    '--keystore', endpoint,
    '--storepass', 'env:JSIGN_AZURE_TOKEN',
    '--alias', `${account}/${profile}`,
    '--alg', 'SHA-256',
    '--tsaurl', 'http://timestamp.acs.microsoft.com/',
    '--tsmode', 'RFC3161',
    '--replace'
  ]
  if (configuration.name) args.push('--name', configuration.name)
  if (configuration.site) args.push('--url', configuration.site)
  args.push(configuration.path)

  console.log(`  • signing with Azure Artifact Signing  file=${configuration.path}`)
  // Retry transient failures (signing service, timestamp server, network).
  // `--replace` makes a repeated run safe.
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('jsign', args, {
        stdio: 'inherit',
        env: { ...process.env, JSIGN_AZURE_TOKEN: getAccessToken() }
      })
      return
    } catch (error) {
      // A missing jsign binary is not transient
      if (attempt >= SIGN_ATTEMPTS || error.code === 'ENOENT') throw error
      const delay = SIGN_RETRY_DELAY_MS * attempt
      console.warn(`  • signing attempt ${attempt}/${SIGN_ATTEMPTS} failed, retrying in ${delay / 1000}s  file=${configuration.path}`)
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}
