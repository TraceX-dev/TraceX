//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the PolyForm Shield License 1.0.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://polyformproject.org/licenses/shield/1.0.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import {
  attr,
  child,
  type Edit,
  intAttr,
  isParagraphMarkRemoved,
  isRowDeleted,
  marker,
  parseXml,
  type Styles,
  styleProperty,
  textRun,
  toggle,
  type XmlElement
} from './ooxml'

// Word stores no paragraph numbers: "1.1.1.", "b)" or "Article 3" are computed from the
// numbering definitions when the document is displayed. mammoth only tells apart bullet and
// numbered lists, so the numbers a reader of the original sees are lost. This module
// computes them the way Word does and carries them through mammoth:
//
// - A list TraceX can number the same way stays a list. Each of its paragraphs gets a
//   marker with its number and format; after the conversion the marker of the first item
//   sets `start` / `type` on the list (see `applyMarkers` in `markers.ts`).
// - A list TraceX cannot number the same way - composite numbers ("1.1."), legal numbering,
//   literal text around the number ("§1", "Article 1") - gets its numbers written as text
//   and stops being a list. Reading "1.1." is what matters there, more than the list.
// - Heading numbers are written as text, except plain decimal outlines ("1.", "1.1.") at the
//   levels the target document numbers by itself (`numberedHeadingLevels`): those are left
//   to it and only counted.

/** Marker of a natively numbered list paragraph; its value is `<number>:<list type>`. */
export const NUMBER_MARKER = 'NUM'

/** Label is the level's own number followed by "." or ")", or nothing. */
const OWN_NUMBER_RE = /^%(\d)[.)]?$/
/** Decimal outline: "%1.", "%1.%2", "%1.%2.%3." */
const DECIMAL_OUTLINE_RE = /^(?:%\d\.)*%\d\.?$/
const PLACEHOLDER_RE = /%(\d)/g
const MAX_HEADING_LEVEL = 5

/** List `type` attribute values by Word number format. */
const LIST_TYPES: Record<string, string> = {
  decimal: '1',
  lowerLetter: 'a',
  upperLetter: 'A',
  lowerRoman: 'i',
  upperRoman: 'I'
}

interface LevelDef {
  start: number
  format: string
  /** Raw (XML-escaped) label template, e.g. `%1.%2.` */
  text: string
  legal: boolean
  restart?: number
  styleId?: string
}

interface AbstractNum {
  id: string
  levels: Map<number, LevelDef>
  styleLink?: string
}

interface NumInstance {
  abstractId: string
  overrides: Map<number, { start?: number, level?: LevelDef }>
}

export interface NumberingDefinitions {
  abstracts: Map<string, AbstractNum>
  nums: Map<string, NumInstance>
}

export interface NumberingOutcome {
  edits: Edit[]
  /** Headings whose plain decimal number was left to the document's own heading numbering. */
  headingNumbers: number
}

function readLevel (el: XmlElement): LevelDef {
  return {
    start: intAttr(child(el, 'w:start')) ?? 0,
    format: attr(child(el, 'w:numFmt'), 'w:val') ?? 'decimal',
    text: attr(child(el, 'w:lvlText'), 'w:val') ?? '',
    legal: toggle(child(el, 'w:isLgl')) ?? false,
    restart: intAttr(child(el, 'w:lvlRestart')),
    styleId: attr(child(el, 'w:pStyle'), 'w:val')
  }
}

export function readNumbering (xml: string | undefined): NumberingDefinitions {
  const definitions: NumberingDefinitions = { abstracts: new Map(), nums: new Map() }
  if (xml === undefined) {
    return definitions
  }
  const numbering = child(parseXml(xml), 'w:numbering')
  for (const el of numbering?.children ?? []) {
    if (el.name === 'w:abstractNum') {
      const id = attr(el, 'w:abstractNumId')
      if (id === undefined) {
        continue
      }
      const levels = new Map<number, LevelDef>()
      for (const lvl of el.children) {
        const index = lvl.name === 'w:lvl' ? intAttr(lvl, 'w:ilvl') : undefined
        if (index !== undefined) {
          levels.set(index, readLevel(lvl))
        }
      }
      definitions.abstracts.set(id, { id, levels, styleLink: attr(child(el, 'w:numStyleLink'), 'w:val') })
    } else if (el.name === 'w:num') {
      const id = attr(el, 'w:numId')
      const abstractId = attr(child(el, 'w:abstractNumId'), 'w:val')
      if (id === undefined || abstractId === undefined) {
        continue
      }
      const overrides: NumInstance['overrides'] = new Map()
      for (const override of el.children) {
        const index = override.name === 'w:lvlOverride' ? intAttr(override, 'w:ilvl') : undefined
        if (index !== undefined) {
          const level = child(override, 'w:lvl')
          overrides.set(index, {
            start: intAttr(child(override, 'w:startOverride')),
            level: level !== undefined ? readLevel(level) : undefined
          })
        }
      }
      definitions.nums.set(id, { abstractId, overrides })
    }
  }
  return definitions
}

/** Word repeats the letter past "z": 27 is "aa", 28 is "bb". */
function letters (value: number): string {
  return String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.floor((value - 1) / 26) + 1)
}

const ROMAN: Array<[number, string]> = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i']
]

function roman (value: number): string {
  let out = ''
  for (const [amount, digits] of ROMAN) {
    while (value >= amount) {
      out += digits
      value -= amount
    }
  }
  return out
}

/** Number in a Word format, or undefined for a format this does not render (ordinals, words, ...). */
function formatNumber (value: number, format: string): string | undefined {
  switch (format) {
    case 'decimal':
      return String(value)
    case 'decimalZero':
      return String(value).padStart(2, '0')
    case 'none':
      return ''
  }
  if (value < 1 || value >= 4000) {
    return undefined
  }
  switch (format) {
    case 'lowerLetter':
      return letters(value)
    case 'upperLetter':
      return letters(value).toUpperCase()
    case 'lowerRoman':
      return roman(value)
    case 'upperRoman':
      return roman(value).toUpperCase()
  }
  return undefined
}

interface Numbered {
  paragraph: XmlElement
  abstract: AbstractNum
  level: number
  def: LevelDef
  /** Outline level when the paragraph is a heading. */
  heading?: number
  /** Whether the numbering comes from the paragraph style rather than the paragraph itself. */
  fromStyle: boolean
  value: number
  /** Full label ("1.1.", "b)", "Article 3"); undefined when it cannot be computed. */
  label?: string
}

function resolveAbstract (definitions: NumberingDefinitions, styles: Styles, num: NumInstance): AbstractNum | undefined {
  const abstract = definitions.abstracts.get(num.abstractId)
  if (abstract === undefined || abstract.levels.size > 0 || abstract.styleLink === undefined) {
    return abstract
  }
  // The definition lives in a numbering style: follow it once.
  const linked = definitions.nums.get(styles.get(abstract.styleLink)?.numId ?? '')
  return linked !== undefined ? definitions.abstracts.get(linked.abstractId) : abstract
}

/**
 * Compute the number of every numbered paragraph and return the edits that carry it through
 * the conversion (see the note at the top of this file).
 */
export function numberParagraphs (
  root: XmlElement,
  styles: Styles,
  definitions: NumberingDefinitions,
  numberedHeadingLevels: number
): NumberingOutcome {
  const numbered: Numbered[] = []
  // Word counts per abstract definition: two `w:num` of the same definition continue each
  // other unless the second one overrides the start value.
  const counters = new Map<string, Array<number | undefined>>()
  const started = new Set<string>()

  const visit = (el: XmlElement): void => {
    // Not counted: the fallback of a text box, which repeats the paragraphs of its main
    // rendition, and a table row deleted with tracked changes, absent from the final document.
    if (el.name === 'mc:Fallback' || (el.name === 'w:tr' && isRowDeleted(el))) {
      return
    }
    // A paragraph whose mark is removed with tracked changes is not numbered: it joins the next one.
    if (el.name === 'w:p' && !isParagraphMarkRemoved(el)) {
      const pPr = child(el, 'w:pPr')
      const numPr = child(pPr, 'w:numPr')
      const styleId = attr(child(pPr, 'w:pStyle'), 'w:val')
      let numId = attr(child(numPr, 'w:numId'), 'w:val')
      let level = intAttr(child(numPr, 'w:ilvl'))
      const fromStyle = numId === undefined
      if (numId === undefined) {
        numId = styleProperty(styles, styleId, 'numId')
        level ??= styleProperty(styles, styleId, 'numLevel')
      }
      const num = numId !== undefined && numId !== '0' ? definitions.nums.get(numId) : undefined
      const abstract = num !== undefined ? resolveAbstract(definitions, styles, num) : undefined
      if (num !== undefined && abstract !== undefined && numId !== undefined) {
        // A style-numbered paragraph without an explicit level takes the level bound to its style.
        level ??= [...abstract.levels].find(([, def]) => def.styleId !== undefined && def.styleId === styleId)?.[0] ?? 0
        const override = num.overrides.get(level)
        const def = override?.level ?? abstract.levels.get(level)
        if (def !== undefined && def.format !== 'bullet') {
          const state = counters.get(abstract.id) ?? []
          counters.set(abstract.id, state)
          const defOf = (index: number): LevelDef | undefined =>
            num.overrides.get(index)?.level ?? abstract.levels.get(index)
          // A level used before its parents shows the parents at their start value.
          for (let i = 0; i < level; i++) {
            state[i] ??= defOf(i)?.start ?? 1
          }
          const startKey = `${numId}:${level}`
          const current = state[level]
          if (override?.start !== undefined && !started.has(startKey)) {
            state[level] = override.start
          } else {
            state[level] = current === undefined ? def.start : current + 1
          }
          started.add(startKey)
          // Deeper levels restart, unless `w:lvlRestart` says otherwise (0: never, n: only
          // after a level n or higher).
          for (let i = level + 1; i < 9; i++) {
            const restart = defOf(i)?.restart
            if (restart === undefined ? true : restart !== 0 && level < restart) {
              state[i] = undefined
            }
          }

          let computable = true
          const label = def.text.replace(PLACEHOLDER_RE, (_, digit: string) => {
            const index = parseInt(digit, 10) - 1
            const value = state[index]
            const format = def.legal ? 'decimal' : (defOf(index)?.format ?? 'decimal')
            const text = value !== undefined ? formatNumber(value, format) : undefined
            computable = computable && text !== undefined
            return text ?? ''
          })
          const outline = styleProperty(styles, styleId, 'outlineLevel') ?? intAttr(child(pPr, 'w:outlineLvl'))
          numbered.push({
            paragraph: el,
            abstract,
            level,
            def,
            heading: outline !== undefined && outline <= MAX_HEADING_LEVEL ? outline : undefined,
            fromStyle,
            value: state[level] ?? def.start,
            label: computable ? label : undefined
          })
        }
      }
    }
    el.children.forEach(visit)
  }
  visit(root)

  // A list is written out as text as soon as one of its levels cannot be numbered natively
  // (and every label of it could be computed): mixing both would split the list.
  const literal = new Set<string>()
  const incomputable = new Set<string>()
  for (const item of numbered) {
    if (item.label === undefined) {
      incomputable.add(item.abstract.id)
    } else if (item.heading === undefined && !isOwnNumber(item)) {
      literal.add(item.abstract.id)
    }
  }

  const edits: Edit[] = []
  let headingNumbers = 0
  for (const item of numbered) {
    if (item.label === undefined || item.label === '') {
      continue
    }
    if (item.heading !== undefined) {
      if (item.heading < numberedHeadingLevels && DECIMAL_OUTLINE_RE.test(item.def.text)) {
        headingNumbers++
      } else {
        edits.push(...writeLabel(item))
      }
    } else if (literal.has(item.abstract.id) && !incomputable.has(item.abstract.id)) {
      edits.push(...writeLabel(item))
    } else if (LIST_TYPES[item.def.format] !== undefined) {
      edits.push(
        insertAtStart(item.paragraph, textRun(marker(NUMBER_MARKER, `${item.value}:${LIST_TYPES[item.def.format]}`)))
      )
    }
  }
  return { edits, headingNumbers }
}

function isOwnNumber (item: Numbered): boolean {
  const m = OWN_NUMBER_RE.exec(item.def.text)
  return m !== null && parseInt(m[1], 10) === item.level + 1 && !item.def.legal
}

function insertAtStart (paragraph: XmlElement, xml: string): Edit {
  const position = child(paragraph, 'w:pPr')?.end ?? paragraph.openEnd
  return { start: position, end: position, text: xml }
}

const NO_NUMBERING = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>'

/** Write the label as text and take the paragraph out of its list. */
function writeLabel (item: Numbered): Edit[] {
  const edits = [insertAtStart(item.paragraph, textRun(`${item.label ?? ''} `))]
  const pPr = child(item.paragraph, 'w:pPr')
  const numPr = child(pPr, 'w:numPr')
  if (numPr !== undefined) {
    edits.push({ start: numPr.start, end: numPr.end, text: NO_NUMBERING })
  } else if (pPr !== undefined && item.fromStyle) {
    // Numbered through its style: an explicit "no numbering" overrides the style.
    const position = child(pPr, 'w:pStyle')?.end ?? pPr.openEnd
    edits.push({ start: position, end: position, text: NO_NUMBERING })
  }
  return edits
}
