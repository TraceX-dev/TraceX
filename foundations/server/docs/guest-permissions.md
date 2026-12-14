<!--
Copyright © 2026 TraceX SAS.

Licensed under the Eclipse Public License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may
obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

See the License for the specific language governing permissions and
limitations under the License.
-->

# Guest permissions

## Purpose

`GuestPermissionsMiddleware` is the server-side authority for transactions made by guest accounts. Client checks may hide unavailable actions, but they must not be treated as access control.

The middleware combines three sources of access:

1. account role rules;
2. `TxAccessLevel` class mixins and the generic own-document rule;
3. guest policies resolved from `ModulePermissionGroup` and `ClassPermission` documents.

## Role behavior

| Role | Behavior |
| --- | --- |
| `User` and higher | Transactions pass through this middleware. Changes to permission documents invalidate the guest policy cache. |
| `DocGuest` and `ReadOnlyGuest` | All transactions are rejected. |
| `Guest` | Every CUD transaction is checked against the rules below. |

Space transactions have separate restrictions. Guests cannot remove spaces or update membership, ownership, privacy, archive, or auto-join fields. Space creation and other updates still depend on `TxAccessLevel`.

## Policy activation

A module guest policy is active for a role when all of the following are true:

1. an enabled `ModulePermissionGroup` grants an effective permission whose `guestCreate` field is `true`;
2. the group has a `spaceClass`;
3. the policy is a `ClassPermission` whose `application` matches the group application;
4. the target document belongs to a space derived from the group's `spaceClass`.

Permissions listed in `disabledPermissions` are not effective. Legacy groups may provide a `roles` array instead of `role`; if neither contains a role, `Guest` is used.

Class permissions listed directly in a permission group remain supported. They apply to their target class in any space and do not require the module activation flow.

## Class permission fields

| Field | Meaning |
| --- | --- |
| `targetClass` | Class covered by the policy, including derived classes. |
| `application` | Module that owns the policy. |
| `guestUpdateAttributes` | Attributes a guest may update on its own target document. When absent, the generic own-document rule remains available. |
| `guestUpdateMixinAttributes` | Map of mixin IDs to attributes a guest may update on its own target document. |
| `guestCreateMixinAttributes` | Map of mixin IDs to attributes allowed while the target is created in the same apply scope. Defining this field also makes later mixin updates policy-controlled. |
| `relatedCreateClasses` | Classes that may be created with a target, or attached later to a qualifying document created by the same account. |
| `sequenceNamespaces` | `CustomSequence` namespaces required by the module's creation workflow. |
| `guestAssignee` | Update access for target documents assigned to the guest, see [Assigned documents](#assigned-documents). |

An attribute whitelist accepts direct assignments and the supported update operators `$push`, `$pull`, `$inc`, `$unset`, and `$update`. Unknown operators are rejected by the policy check.

## Transaction rules

### Target creation

A guest may create a policy target when its class and space match an active policy. A policy match is authoritative and does not require a `TxAccessLevel` create permission.

If no policy covers the class, the existing `TxAccessLevel` behavior applies.

### Updates and removals

For a target with `guestUpdateAttributes`, a guest may update its own document when every changed attribute is whitelisted. A failed policy update may still be accepted by an explicit `TxAccessLevel` rule; it does not fall back to the generic own-document rule.

The generic own-document rule continues to apply to uncovered classes and to removals.

### Assigned documents

A policy with `guestAssignee` lets a guest update a target document assigned to it, such as a process task or an approval request. The rule is checked before the other update rules and allows the update when all of the following are true:

- the attribute named by `field` references the guest's `Person`;
- every changed attribute is listed in `attributes`. The list is exact and does not depend on model declarations, because some updated fields, such as `ToDo.doneOn`, are not declared attributes;
- the attribute named by `openField`, when set, is empty, so a completed task can not be changed or reopened;
- with `requireAttachedToAccess`, the guest can read the document the target is attached to.

Read access mirrors the guest read security of the storage: the shared and system spaces, non-archived spaces the guest is a member of, and collaborator security of the class. The middleware runs after the find security, so it performs this check itself.

The rule never allows removals. When it does not match, the generic update rules still apply.

A rule of a more specific class replaces the rules of its ancestors for the documents of that class, also while its permission is disabled. Process tasks are todos, but they follow `process.permission.GuestParticipate` only, not the rule of plain todos.

Plain todos use the rule through `time.ids.GuestCompleteToDosPermission` in the guest permission group of the Planner module: a guest completes (`doneOn`) an open todo another user assigned to it when it can read the object of the todo.

Processes use it through `process.permission.GuestParticipate`, listed directly in the guest permission group of the Processes module. The group has no `spaceClass`: process tasks are stored in the shared todo space, and access is checked through the card. A process step that assigns a guest without access to the card fails with `process.error.GuestWithoutCardAccess` instead of granting access.

#### Task input

Guests can not write the execution context. When a task asks for results, or the transition triggered by the completion asks for user input, the client of a guest submits the values with the completion itself in `ProcessToDo.input`, and the process service merges them into the context before it handles the completion.

`input` is transient. The completion trigger passes the input of the completing transaction to the process service with the event (`todoInput`) and removes it from the task, so the values are neither applied again when the task is reopened and completed once more, nor kept readable in the shared todo space.

`input` is checked twice against the same list (`getToDoInputTransitions` and `getToDoInputTypes` in `@hcengineering/process`). It mirrors what the client asks for when a task is completed:

- the results of the task;
- the user requests of the task transitions of the current state that are bound to this task or its group by the `_id` trigger parameter. The parameter usually references the context value of the step that created the tasks, so it is resolved against the execution context. Requests of transitions bound to other tasks of the same state are not accepted;
- the user requests of the start transitions of the sub-processes those transitions start, since the client collects the input of a sub-process before it is started;
- the user requests of every automatic transition reachable from those transitions. The client follows the automatic transitions of the next states and asks for their input in the same dialog flow; the server can not tell which of them will be taken, so all are accepted.

- The guest validator of the Processes module (`ValidateGuestTx` in `server-process-resources`) rejects the transaction when `input` is not set as a whole together with `doneOn`, carries other keys, or a value does not match the primitive type of the result. It only restricts; assignment, the open state and card access stay with the assigned-document rule. Each rejection is logged as `Guest task input rejected` with the reason and the offending keys, without values.
- The process service checks every value by itself when it handles the completion, whoever wrote the input: the requested values are merged into the context, the other keys are ignored and logged. The execution may have left the state between the two checks, so a key that is not requested any more does not discard the results of the task.

While it collects the input of a sub-process, the client also fills the context of the step that starts the sub-process and the initial context of the sub-process (`getToDoInputPlaceholders`). These keys carry no user input: they are accepted in `input`, so a task whose completion starts a sub-process can be completed, and the process service does not apply them, the step sets them itself. Event buttons, starting, cancelling and rolling back processes stay unavailable to guests.

### Module validators

A module can register a `serverCore.class.GuestTxValidator` model document with a validator function, the module `application` and the validated `classes` (derived classes included). The middleware calls the validator for guest CUD transactions of these classes before the other rules, while the guest has an active policy of the application, i.e. the module guest permission is enabled.

The validator returns:

- `allow`: the transaction is accepted;
- `deny`: the transaction is rejected, even if the generic rules would accept it;
- `undefined`: the generic rules decide.

The validator gets the guest `Person`, the model, a read check that mirrors the guest storage security and the transactions of the enclosing apply. The latter lets it require that related changes are applied together.

Validators are for rules that depend on the document state or role, which the declarative fields can not express. Controlled documents use one (`ValidateGuestTx` in `server-controlled-documents-resources`) for the document lifecycle:

| Who | What |
| --- | --- |
| Owner | team (`coAuthors`, `reviewers`, `approvers`) in the states of the team editor, withdrawing approvals of removed request members; content fields, `reviewInterval` and the next minor or major version of a clean draft; the `DocumentTraining` mixin |
| Owner | sending for review or approval: the state change and the request in one apply; the request applies exactly the expected state change of the document, has no approvals and requests the selected team. External approvers can not be changed by a guest, since adding one grants document access |
| Owner | editing after review, approval or rejection: a snapshot of the current content and the reset of `controlledState` in one apply |
| Owner, co-author | `title`, `abstract` and the change control of a clean draft |
| Owner, co-author, reviewer | `commentSequence` increments (comments in a draft or in review, as on the client) and resolving comments |

Changes of `controlledState`, `state`, `owner`, `author`, `effectiveDate` and `plannedEffectiveDate` that match no rule are always rejected. The owner is the `owner` attribute of the document, so a guest that is made owner by a user gets the owner rules too.

### Mixins

A creation mixin must:

- target a policy target created in the same effective apply scope;
- use the same space;
- contain only attributes listed for that mixin in `guestCreateMixinAttributes`.

Later mixin updates use `guestUpdateMixinAttributes` and require a document created by the current account. Mixins remain unrestricted for classes without a restricting policy, preserving the previous guest behavior.

### Related documents

A related class may be created in either of these cases:

- the same effective apply scope creates a permitted target in the same space;
- the new document is attached to an existing target or related document created by the same account, covered by the same policy, and stored in the same space.

Listing a related class grants creation access. Callers must therefore keep `relatedCreateClasses` minimal.

## `TxApplyIf` scope boundaries

Policy-derived creation access follows the transaction tree:

- an apply inspects only its immediate create transactions;
- its scope is inherited by nested applies;
- a nested apply extends its own scope without granting that access back to its parent or siblings;
- related classes and creation mixins must use the same space as the target that granted access.

These boundaries are security-sensitive. Recursively collecting creates from nested applies would grant access even when a nested apply's conditions do not match.

## Custom sequences

`CustomSequence` does not use the generic own-document rule. A policy must explicitly list its namespace.

Sequence creation is accepted only when:

- it occurs in `core.space.Workspace`;
- the initial value is `0`;
- the enclosing apply has an exact `notMatch` guard for `namespace`, `scope`, and `prefix`;
- no additional sequence attributes are supplied.

Sequence updates may only increment `sequence` by a positive safe integer within the hard increment limit. Resetting, decrementing, or changing other fields is rejected.

## Cache behavior

Resolved policies are cached by account role. Transactions from `User` or higher invalidate the cache when they change a `ModulePermissionGroup` or any class derived from `Permission`.

Space classes loaded during one middleware call are cached only in that call's scope.

If policy loading fails, the error is logged and the policy cache is left empty. Existing non-policy guest rules still apply.

## Client checks

Client code may mirror module activation to prevent opening workflows that the server will reject. It must use the shared effective-permission helpers and treat the result as presentation state only.

For controlled documents, the reactive check is implemented by `canGuestCreateDocumentsStore`. Server validation remains mandatory even when the UI action is hidden.

For processes, `canParticipateInProcessesStore` shows the task buttons of the assignee. Guests do not get buttons for events, starting, cancelling or rolling back processes. Tasks that ask for input are available to them: `ProcessMiddleware` puts the collected values into `ProcessToDo.input` of the completion instead of updating the execution.

## Adding a module policy

1. Reuse a module-level permission with `guestCreate: true`, or define one if the module has no suitable switch.
2. Define each policy as a `ClassPermission` with `targetClass` and `application`.
3. Add only the update attributes, mixins, related classes, and sequence namespaces required by the workflow.
4. Keep policy IDs in the owning model plugin; do not redeclare them in a resources plugin merged into that model plugin.
5. Add the activation permission to an enabled guest `ModulePermissionGroup` with the correct `spaceClass`.
6. Add server tests for permitted operations, wrong spaces, foreign documents, disabled permissions, and nested apply boundaries.
7. Add client gating only after server enforcement is covered.

## Implementation references

- `foundations/server/packages/middleware/src/guestPermissions.ts`
- `foundations/server/packages/middleware/src/guest-permission-policies.ts`
- `foundations/core/packages/core/src/modulePermissions.ts`
- `foundations/server/packages/middleware/src/tests/guestCreatePolicies.test.ts`
- `models/controlled-documents/src/guestPolicies.ts`
- `models/process/src/permission.ts`
- `foundations/server/packages/middleware/src/tests/guestAssigneePolicies.test.ts`
- `foundations/server/packages/middleware/src/tests/guestTxValidators.test.ts`
- `server-plugins/controlled-documents-resources/src/guestValidator.ts`
- `server-plugins/process-resources/src/guestValidator.ts`
- `plugins/process/src/todo-input.ts`
- `models/time/src/index.ts`
