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

import { Type } from 'typebox'
import { AttributeTypeSchema } from '../shared'

const ProcessInputBranchSchema = Type.Object(
  {
    decision: Type.Optional(Type.Enum(['approve', 'reject'], { description: 'Approval decision for this branch.' })),
    transitionId: Type.Optional(Type.String({ description: 'Transition ID reached after the action.' })),
    toStateId: Type.Optional(Type.String({ description: 'Target state ID of the branch.' })),
    toStateTitle: Type.Optional(Type.String({ description: 'Target state title of the branch.' }))
  },
  { description: 'Branch or decision for which a conditional input may be requested.' }
)

export const ProcessInputDescriptorSchema = Type.Object(
  {
    key: Type.String({ description: 'Input key accepted in the inputs map for this action.' }),
    name: Type.String({ description: 'Human-readable field name.' }),
    type: Type.With(AttributeTypeSchema, { description: 'Input value type descriptor.' }),
    required: Type.Boolean({ description: 'Whether the field requires a non-empty value.' }),
    multiple: Type.Optional(Type.Boolean({ description: 'Whether the field accepts an array of values.' })),
    selectionSpace: Type.Optional(
      Type.String({ description: 'Space restriction for reference values, when configured.' })
    ),
    classParent: Type.Optional(
      Type.String({
        description:
          'Parent card master tag class for class selection inputs. Choose a concrete subtype derived from it.'
      })
    ),
    value: Type.Optional(Type.Any({ description: 'Current prefilled value, when present.' })),
    prefilled: Type.Optional(
      Type.Boolean({
        description:
          'True when the value came from the card or execution context and is applied automatically when this key is omitted.'
      })
    ),
    branches: Type.Optional(
      Type.Array(ProcessInputBranchSchema, {
        description: 'Branches or decisions for which this conditional input is requested.'
      })
    )
  },
  { description: 'User input field required or accepted by a process action.' }
)

const ProcessActionSchema = Type.Object(
  {
    id: Type.String({ description: 'Stable document ID of the action object.' }),
    kind: Type.Enum(['task', 'approval', 'event', 'rollback'], { description: 'Action kind.' }),
    executionId: Type.String({ description: 'Stable execution ID this action belongs to.' }),
    title: Type.String({ description: 'Action title.' }),
    description: Type.Optional(Type.String({ description: 'Optional action description or markup.' })),
    actionType: Type.Optional(Type.Enum(['approve', 'review'], { description: 'Approval action label variant.' })),
    groupId: Type.Optional(Type.String({ description: 'Task or approval group ID shared by related actions.' })),
    completionMode: Type.Optional(
      Type.Enum(['any', 'all'], {
        description: 'Whether one group member (any) or all group members (all) must complete.'
      })
    ),
    eventType: Type.Optional(Type.String({ description: 'Event type emitted by an event button.' })),
    inputError: Type.Optional(
      Type.String({
        description: 'Why input descriptors for this action could not be planned; reread or inspect the process.'
      })
    ),
    inputs: Type.Array(ProcessInputDescriptorSchema, {
      description:
        'Inputs known for this action, including statically known transition inputs with branch metadata. Dynamic inputs may still be returned via input_required.'
    })
  },
  { description: 'Executable process action for the authenticated user.' }
)

const ProcessUnavailableActionSchema = Type.Object(
  {
    id: Type.String({ description: 'Stable document ID of the unavailable action object.' }),
    kind: Type.Enum(['event'], { description: 'Unavailable action kind.' }),
    executionId: Type.String({ description: 'Stable execution ID this action belongs to.' }),
    title: Type.String({ description: 'Action title.' }),
    reason: Type.Enum(['attachments_required', 'no_matching_transition'], {
      description: 'Why the action is unavailable through MCP.'
    })
  },
  { description: 'Process action visible in the card header but unavailable through MCP.' }
)

const ProcessDiagnosticDependencySchema = Type.Object(
  {
    id: Type.String({ description: 'Referenced dependency document ID.' }),
    class: Type.String({ description: 'Referenced dependency class ID.' }),
    matched: Type.Optional(Type.Boolean({ description: 'Whether the dependency matched the check.' })),
    kind: Type.Enum(['execution', 'task', 'approval', 'card', 'other'], {
      description: 'Dependency document kind.'
    }),
    title: Type.Optional(Type.String({ description: 'Accessible dependency title, when available.' })),
    state: Type.Optional(Type.String({ description: 'Current state title for an execution dependency.' })),
    status: Type.Optional(Type.String({ description: 'Accessible dependency status, when available.' }))
  },
  { description: 'Document referenced by a waiting diagnostic check.' }
)

const ProcessDiagnosticReasonSchema = Type.Object(
  {
    code: Type.String({ description: 'Machine-readable diagnostic reason code.' }),
    message: Type.String({ description: 'Human-readable diagnostic message.' }),
    mode: Type.Optional(Type.Enum(['all', 'any', 'none'])),
    total: Type.Optional(Type.Number()),
    matched: Type.Optional(Type.Number()),
    dependencies: Type.Optional(Type.Array(ProcessDiagnosticDependencySchema)),
    fields: Type.Optional(Type.Array(Type.String())),
    states: Type.Optional(Type.Array(Type.String())),
    until: Type.Optional(Type.Number())
  },
  { description: 'Depersonalized waiting diagnostic reason.' }
)

const ProcessExecutionDiagnosticsSchema = Type.Object(
  {
    stateId: Type.String({ description: 'State the diagnostics were evaluated in.' }),
    checkedAt: Type.Number({ description: 'Last check timestamp in milliseconds.' }),
    checks: Type.Array(
      Type.Object(
        {
          transitionId: Type.String({ description: 'Transition ID that was checked.' }),
          status: Type.Enum(['waiting', 'matched', 'event', 'not-evaluated', 'error'], {
            description: 'Latest observed check status.'
          }),
          checkedAt: Type.Optional(Type.Number()),
          reasons: Type.Array(ProcessDiagnosticReasonSchema)
        },
        { description: 'Diagnostics for one outgoing transition.' }
      )
    )
  },
  { description: 'Latest diagnostics for the active execution.' }
)

const ProcessExecutionSourceSchema = Type.Object(
  {
    card: Type.String({ description: 'Source card ID.' }),
    association: Type.Optional(Type.String({ description: 'Source association ID.' })),
    direction: Type.Optional(Type.Enum(['A', 'B'], { description: 'Association direction.' })),
    field: Type.Optional(Type.String({ description: 'Source field key.' }))
  },
  { description: 'Selector provenance captured when a child execution was launched.' }
)

const ProcessExecutionSummarySchema = Type.Object(
  {
    id: Type.String({ description: 'Stable execution ID.' }),
    parentId: Type.Optional(Type.String({ description: 'Parent execution ID for a subprocess execution.' })),
    isSubprocess: Type.Boolean({ description: 'Whether this execution was started as a subprocess.' }),
    source: Type.Optional(ProcessExecutionSourceSchema),
    process: Type.Object(
      {
        id: Type.String({ description: 'Process definition ID.' }),
        name: Type.String({ description: 'Process name.' })
      },
      { description: 'Process definition summary.' }
    ),
    state: Type.Union(
      [
        Type.Object(
          {
            id: Type.String({ description: 'State ID.' }),
            title: Type.String({ description: 'State title.' })
          },
          { description: 'Current state summary.' }
        ),
        Type.Null({ description: 'Execution has not entered a state yet.' })
      ],
      { description: 'Current state, or null before the start transition.' }
    ),
    status: Type.String({ description: 'Execution status.' }),
    errors: Type.Array(Type.String({ description: 'Human-readable execution error message.' }), {
      description: 'Errors recorded on the execution.'
    }),
    diagnostics: Type.Optional(ProcessExecutionDiagnosticsSchema)
  },
  { description: 'Passive summary of an active process execution.' }
)

const ProcessActionRelationSchema = Type.Object(
  {
    type: Type.Enum(['mutually_exclusive', 'all_required', 'shared_execution'], {
      description: 'How the related actions interact.'
    }),
    reason: Type.Enum(
      [
        'task_group_any',
        'task_group_all',
        'approval_group_any',
        'approval_group_all',
        'same_event_type',
        'same_execution'
      ],
      { description: 'Engine relationship that produced this action relation.' }
    ),
    executionId: Type.String({ description: 'Execution ID shared by the related actions.' }),
    groupId: Type.Optional(Type.String({ description: 'Task or approval group ID, when applicable.' })),
    eventType: Type.Optional(Type.String({ description: 'Shared event type, when applicable.' })),
    actionIds: Type.Array(Type.String({ description: 'Related action ID.' }))
  },
  { description: 'Relationship between actions visible in the snapshot.' }
)

export const ProcessCardSnapshotSchema = Type.Object(
  {
    cardId: Type.String({ description: 'Card ID the snapshot was read for.' }),
    executions: Type.Array(ProcessExecutionSummarySchema, {
      description: 'Active executions on the card.'
    }),
    actions: Type.Array(ProcessActionSchema, {
      description: 'Actions the authenticated user can execute from the card header.'
    }),
    unavailableActions: Type.Array(ProcessUnavailableActionSchema, {
      description: 'Card header actions unavailable through MCP.'
    }),
    relations: Type.Array(ProcessActionRelationSchema, {
      description: 'Conservative branching and grouping relationships between actions.'
    })
  },
  { description: 'Process state and header actions for a card.' }
)

export const ProcessActionRefSchema = Type.Object(
  {
    id: Type.String({ description: 'Stable ID of the object acted on.' }),
    kind: Type.Enum(['task', 'approval', 'event', 'rollback'], { description: 'Action kind.' }),
    executionId: Type.String({ description: 'Stable execution ID the action belonged to.' })
  },
  { description: 'Completed process action reference.' }
)

const ProcessToolErrorSchema = Type.Object(
  {
    code: Type.String({ description: 'Machine-readable error code.' }),
    message: Type.String({ description: 'Human-readable error message.' }),
    details: Type.Optional(Type.Unknown({ description: 'Structured error details.' })),
    retryable: Type.Optional(Type.Boolean({ description: 'Whether retrying the same call may succeed.' }))
  },
  { description: 'Process tool error returned without writing when accepted is false.' }
)

export const ProcessMutationOutputSchema = Type.Object(
  {
    accepted: Type.Boolean({
      description:
        'Whether the action write was accepted. False means validation failed and nothing was written. Accepted actions must not be repeated, including when settled is false.'
    }),
    settled: Type.Optional(
      Type.Boolean({
        description:
          'Whether the card process state settled within the wait window. False only means the wait ended before stabilization; it is not a failed or rolled-back action.'
      })
    ),
    action: Type.Optional(ProcessActionRefSchema),
    snapshot: Type.Optional(
      Type.With(ProcessCardSnapshotSchema, {
        description: 'Refreshed card process snapshot, omitted when snapshotUnavailable is true.'
      })
    ),
    snapshotUnavailable: Type.Optional(
      Type.Boolean({
        description: 'True when the action was accepted but the refreshed snapshot could not be read.'
      })
    ),
    warning: Type.Optional(
      Type.String({
        description: 'Action-safety instructions after an unobserved reaction or unavailable snapshot.'
      })
    ),
    error: Type.Optional(ProcessToolErrorSchema)
  },
  {
    description:
      'Process mutation result. accepted=false carries structured error details; accepted=true carries settle status and refreshed snapshot and must never be repeated based on settled=false.'
  }
)

export const ProcessInputsMapSchema = Type.Record(Type.String(), Type.Unknown(), {
  description: 'Input values keyed by the input keys returned by process_card_actions or input_required.'
})

export const ProcessWaitMsSchema = Type.Optional(
  Type.Integer({
    minimum: 0,
    maximum: 15000,
    default: 5000,
    description: 'Maximum wait in milliseconds for the card process state to stabilize. Defaults to 5000.'
  })
)

export const ProcessInputValueInstructions =
  'Build inputs as an object keyed by the exact keys returned by process_card_actions, input_required or input_invalid. ' +
  'Pass only keys you are adding or changing. Valid prefilled values are already shown with prefilled=true and are applied when omitted; missing or invalid inputs are applied only from your inputs object. ' +
  'Input descriptors may carry branches metadata for conditional transition inputs; pass branch keys only when that branch applies. ' +
  'Select values must match type.values exactly. References are object IDs; when type.referenceOf is present, resolve names with object_lookup using type.referenceOf.id and respect selectionSpace when present via a space filter. ' +
  'Date and Timestamp values are numbers in milliseconds since the Unix epoch. Arrays use JSON arrays. ' +
  'For classParent inputs choose a concrete subtype of that master tag; base master tags with active subtypes are rejected. ' +
  'Unknown keys are rejected before writing, hidden result values are ignored, and optional results may be omitted.'
