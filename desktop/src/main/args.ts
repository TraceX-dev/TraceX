//
// Copyright © 2024 Hardcore Engineering Inc.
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

import { OptionValues, program } from 'commander'

program
  .name('Huly')
  .allowUnknownOption()
  .allowExcessArguments(true)
  .option('-s, --server <url>', 'Remote server URL (front). E.g. https://app.tracex.co')

let opts: OptionValues | null = null

export function getOptions (): OptionValues {
  if (opts === null) {
    program.parse(process.argv.slice(1), { from: 'user' })

    opts = program.opts()
  }

  return opts
}

/** Removes the server option, so a restarted app uses the saved region instead of the server from the command line. */
export function removeServerOption (args: string[]): string[] {
  const result: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--server' || arg === '-s') {
      i++
    } else if (!arg.startsWith('--server=') && !/^-shttps?:/i.test(arg)) {
      result.push(arg)
    }
  }
  return result
}
