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

import { getDefaultSchema } from '@hcengineering/text'
import { jsonToYDoc } from '@hcengineering/text-ydoc'
import { createYdocDocument } from './decorations'

describe('createYdocDocument', () => {
  it('keeps content saved with attribute values the schema now rejects', () => {
    const cell = (textAlign: string, text: string): any => ({
      type: 'tableCell',
      attrs: { colspan: 1, rowspan: 1, textAlign },
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
    })
    const ydoc = jsonToYDoc(
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
          {
            type: 'table',
            content: [{ type: 'tableRow', content: [cell('start', 'Legacy'), cell('justify', 'Kept')] }]
          }
        ]
      } as any,
      'content'
    )

    // Previously the whole compared side became an empty document, so the diff showed everything as changed.
    const node = createYdocDocument(getDefaultSchema(), ydoc, 'content')

    expect(node.textContent).toBe('IntroLegacyKept')
    const aligns: unknown[] = []
    node.descendants((child) => {
      if (child.type.name === 'tableCell') aligns.push(child.attrs.textAlign)
    })
    expect(aligns).toEqual([null, 'justify'])
  })
})
