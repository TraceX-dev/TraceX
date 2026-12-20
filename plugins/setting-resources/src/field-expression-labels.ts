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

const FORMULA_TOKEN =
  /("(?:[^"\\]|\\.)*")|(\[(?:[^\]\\]|\\.)*\])|(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([a-zA-Z_][a-zA-Z_0-9]*)/gi
const IDENTIFIER_TOKEN = /\\([\\[\]])|(\[(?:[^\]\\]|\\.)*\])|[[\]]/g

/** Assigns distinct editor labels without changing the stored field names. */
export function makeFieldLabels (
  titles: ReadonlyMap<string, string>,
  isReserved: (title: string) => boolean = () => false
): Map<string, string> {
  const counts = new Map<string, number>()
  for (const title of titles.values()) counts.set(title, (counts.get(title) ?? 0) + 1)
  const occupied = new Set(counts.keys())
  const labels = new Map<string, string>()
  const next = new Map<string, number>()
  for (const [name, title] of titles) {
    if (counts.get(title) === 1 && !isReserved(title)) {
      labels.set(name, title)
      continue
    }
    let n = next.get(title) ?? 1
    while (occupied.has(`${title} (${n})`)) n++
    const label = `${title} (${n})`
    next.set(title, n + 1)
    occupied.add(label)
    labels.set(name, label)
  }
  return labels
}

/** Quotes a display label as a field reference in the editor. */
export function fieldReference (label: string): string {
  return `[${label.replace(/[\\\]]/g, '\\$&')}]`
}

/** Shows current field labels when opening a saved expression. */
export function displayFieldFormula (source: string, labels: ReadonlyMap<string, string>): string {
  return source.replace(
    FORMULA_TOKEN,
    (token, _literal, _reference, _number, name: string | undefined, offset: number) => {
      if (
        name === undefined ||
        name === 'true' ||
        name === 'false' ||
        source
          .slice(offset + token.length)
          .trimStart()
          .startsWith('(')
      ) {
        return token
      }
      const label = labels.get(name)
      return label === undefined ? token : fieldReference(label)
    }
  )
}

/** Resolves display references before validating and saving the expression. */
export function resolveFieldFormula (source: string, labels: ReadonlyMap<string, string>): string {
  const names = new Map([...labels].map(([name, label]) => [label, name]))
  return source.replace(
    FORMULA_TOKEN,
    (token, _literal, reference: string | undefined, _number, _name, offset: number) => {
      if (reference === undefined) return token
      const name = resolveFieldName(readReference(reference), names)
      const before = /[\w\]]/.test(source.charAt(offset - 1)) ? ' ' : ''
      const next = source.charAt(offset + token.length)
      const after = next === '[' || /\w/.test(next) ? ' ' : ''
      return before + name + after
    }
  )
}

/** Identifies editor references reserved for the identifier counter. */
export function isCounterReference (label: string): boolean {
  return /^counter(?::\d+)?$/.test(label)
}

/** Shows an existing identifier template using the same references as the formula editor. */
export function displayIdentifierTemplate (source: string, labels: ReadonlyMap<string, string>): string {
  return source.replace(/\{([^{}]+)\}|[\\[\]]/g, (token, name: string | undefined) => {
    if (name === undefined) return `\\${token}`
    return fieldReference(isCounterReference(name) ? name : (labels.get(name) ?? name))
  })
}

/** Converts display references to the stored identifier template format. */
export function resolveIdentifierTemplate (source: string, labels: ReadonlyMap<string, string>): string {
  const names = new Map([...labels].map(([name, label]) => [label, name]))
  return source.replace(IDENTIFIER_TOKEN, (_token, literal: string | undefined, reference: string | undefined) => {
    if (literal !== undefined) return literal
    if (reference === undefined) throw new Error('Invalid identifier placeholder')
    const label = readReference(reference)
    return `{${isCounterReference(label) ? label : resolveFieldName(label, names)}}`
  })
}

function readReference (reference: string): string {
  return reference.slice(1, -1).replace(/\\([\\\]])/g, '$1')
}

function resolveFieldName (label: string, names: ReadonlyMap<string, string>): string {
  const name = names.get(label)
  if (name === undefined) throw new Error(`Unknown or ambiguous field: ${label}`)
  return name
}
