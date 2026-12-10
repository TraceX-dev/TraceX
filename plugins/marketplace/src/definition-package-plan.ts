// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { authoringDataEqual, compileProcessYaml } from '@hcengineering/process'
import {
  compareDefinitionPackageVersions,
  createDefinitionPackageRelease,
  DefinitionPackageError,
  parseDefinitionPackageSource
} from './definition-package'
import { compareDefinitionPackageDefinitions } from './definition-package-model'
import type { DefinitionPackageRelease, DefinitionPackageUpgradePlan } from './definition-package-types'

/** Validates the update identity and version after both snapshots have been verified. */
export function validateDefinitionPackageUpgrade (
  base: DefinitionPackageRelease,
  next: DefinitionPackageRelease,
  newerDraftRevision = false
): number {
  if (base.package.id !== next.package.id) {
    throw new DefinitionPackageError('package.id', 'Cannot upgrade a different package')
  }
  if (base.package.author !== next.package.author) {
    throw new DefinitionPackageError('package.author', 'A package update must retain its original author')
  }
  if (base.definition.kind !== next.definition.kind) {
    throw new DefinitionPackageError('source.kind', 'Cannot change the installed definition kind')
  }
  const precedence = compareDefinitionPackageVersions(next.package.version, base.package.version)
  if (precedence < 0) throw new DefinitionPackageError('package.version', 'Downgrades require a separate rollback plan')
  if (precedence === 0 && base.contentHash !== next.contentHash && !newerDraftRevision) {
    throw new DefinitionPackageError('package.version', 'Cannot replace release content at the same SemVer precedence')
  }
  return precedence
}

/** Performs read-only B/L/N comparison using logical package identities, not arbitrary workspace storage ids. */
export async function planDefinitionPackageUpgrade (
  installed: DefinitionPackageRelease,
  incoming: DefinitionPackageRelease,
  localSource?: string
): Promise<DefinitionPackageUpgradePlan> {
  // Recompile and verify digests instead of trusting caller-supplied derived documents.
  const [base, next] = await Promise.all(
    [installed, incoming].map(
      async (release) =>
        await createDefinitionPackageRelease({
          package: release.package,
          source: release.source,
          contentHash: release.contentHash
        })
    )
  )
  validateDefinitionPackageUpgrade(base, next)
  const local =
    localSource === undefined ? base.definition : compileProcessYaml(parseDefinitionPackageSource(localSource).source)
  if (local.kind !== base.definition.kind) {
    throw new DefinitionPackageError('local.kind', 'Local definition kind differs from the installed package')
  }
  const changes = compareDefinitionPackageDefinitions(base.definition, local, next.definition)
  const reasons = new Set<string>()
  if (!authoringDataEqual(base.dependencies ?? {}, next.dependencies ?? {})) reasons.add('package-dependencies-changed')
  if (base.package.version.split('.')[0] !== next.package.version.split('.')[0]) reasons.add('major-release')
  if ([base.package.version, next.package.version].some((version) => version.split('+')[0].includes('-'))) {
    reasons.add('prerelease')
  }
  if (
    changes.some(
      (change) =>
        change.resolution === 'local' ||
        change.resolution === 'conflict' ||
        change.resolution === 'converged' ||
        change.resolution === 'merged'
    )
  ) {
    reasons.add('local-customization')
  }
  for (const change of changes) {
    if (change.resolution === 'conflict') reasons.add('conflict')
    if (['behavioral', 'destructive', 'unknown'].includes(change.impact)) reasons.add(`${change.impact}-change`)
  }
  const status = reasons.has('conflict')
    ? 'conflict'
    : reasons.size > 0
      ? 'review-required'
      : changes.length === 0
        ? 'unchanged'
        : 'compatible-candidate'
  return {
    packageId: base.package.id,
    fromVersion: base.package.version,
    toVersion: next.package.version,
    status,
    changes,
    reviewReasons: [...reasons, 'workspace-analysis-required', 'manual-apply-required'],
    canAutoApply: false
  }
}
