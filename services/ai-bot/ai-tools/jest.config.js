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
// See the License for the specific language governing permissions and
// limitations under the License.
//

module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  roots: ['./src'],
  moduleNameMapper: {
    '^@hcengineering/ai-core$': '<rootDir>/../ai-core/src/tools/index.ts',
    '^@hcengineering/training-common$': '<rootDir>/../../../plugins/training-common/src/index.ts'
  },
  transform: {
    '^.+\\.mjs$': '<rootDir>/jest.esm-transform.cjs',
    '^.+\\.tsx?$': [require.resolve('ts-jest'), { diagnostics: false }]
  },
  transformIgnorePatterns: ['/node_modules/(?!.*typebox)'],
  coverageReporters: ['text-summary', 'html']
}
