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


function assertRegion (condition, message) {
  if (!condition) {
    throw new Error(`Invalid regions in the desktop config: ${message}`)
  }
}

function getOrigin (server) {
  try {
    return new URL(server).origin
  } catch {
    return undefined
  }
}

function validateRegions ({ server, regions, defaultRegion }) {
  assertRegion(Array.isArray(regions) && regions.length > 0, 'the list is empty')

  for (const { id, title, server: regionServer, partition } of regions) {
    assertRegion(typeof id === 'string' && id !== '' && id !== 'custom', `wrong id "${id}"`)
    assertRegion(typeof title === 'string' && title !== '', `no title in "${id}"`)
    assertRegion(getOrigin(regionServer)?.startsWith('https://') === true, `wrong server in "${id}"`)
    assertRegion(typeof partition === 'string' && partition.startsWith('persist:'), `wrong partition in "${id}"`)
  }

  for (const key of ['id', 'server', 'partition']) {
    assertRegion(new Set(regions.map((it) => it[key])).size === regions.length, `duplicated ${key}`)
  }

  const region = regions.find((it) => it.id === defaultRegion)
  assertRegion(region !== undefined, `unknown default region "${defaultRegion}"`)
  assertRegion(getOrigin(region.server) === getOrigin(server), 'the default region does not match the server')
  assertRegion(region.partition === 'persist:huly', 'the default region must keep the session of existing users')
}

module.exports = { validateRegions }
