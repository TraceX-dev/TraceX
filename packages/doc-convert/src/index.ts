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

export { docxToMarkup, type DocxToMarkupOptions, type DocxToMarkupResult } from './import'
export {
  markupToDocx,
  collectImageRefs,
  imageRef,
  computeColumnWidths,
  resolveDocxFill,
  type MarkupToDocxOptions
} from './export'
export { normalizeMarkup, conformToSchema } from './normalize'
export {
  preprocessDocx,
  type DocxImportWarning,
  type DocxImportWarningCode,
  type PreprocessDocxOptions,
  type PreprocessedDocx
} from './preprocess'
export { markupToMd, mdToMarkup } from './markdown'
