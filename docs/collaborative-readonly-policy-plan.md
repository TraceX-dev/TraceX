# Collaborative Content Readonly Policy Implementation Plan

Status: planned, not implemented.

Add a class-based server policy that determines whether an existing document's
collaborative content is readonly for the caller. Collaborator selects and
evaluates the policy locally when a document connection is established, using
the bundled model and server plugin resource registry. The selected policy and
readonly mode remain fixed for that connection. The first policy restricts new
write connections to owners and coauthors of a clean Draft.

Version one protects Collaborator mutation entry points. It does not establish
complete write authorization across the platform: direct replacement of a
collaborative field's blob reference through a platform transaction remains
outside this change.

## Agreed scope

- Add a class mixin containing a server resource for a readonly predicate.
- Evaluate one domain decision for the entire document, covering all its
  collaborative fields. Existing attribute-level restrictions still apply.
- Enforce the decision for WebSocket changes, RPC updates, and agent operations,
  including MCP calls routed through Collaborator.
- Execute the predicate inside Collaborator. Load server resources without
  constructing or calling the server pipeline.
- Load the bundled server model once per Collaborator process. Resolve policies
  locally by document class, including inherited declarations. If a known class
  has no policy, skip the domain check without extra server requests for it.
- Select and evaluate the policy at document connection establishment. Retain
  the selected policy and readonly result until that connection ends; do not
  reevaluate them for incoming updates.
- Preserve the current storage adapter and persistence of already accepted
  changes. Do not add a checkpoint operation or persistence exception to the
  transactor.
- Preserve content upload before the owning document is created, with a fresh
  blob reference that cannot overwrite previously issued content.
- Keep existing UI checks and behavior.

The following are excluded:

- Transactor middleware and authorization of ordinary `TxUpdateDoc` operations.
- A freeze protocol, distributed locking, or atomic coordination of content
  changes with workflow transitions.
- Policies for `ControlledDocumentSnapshot` or other snapshot classes.
- New workflow restrictions based on project readonly state or latest version.
- A reason-code catalog, new UI messages, and automatic rollback of local edits.

## Policy contract and ownership

The names below describe the intended new contract; these APIs do not exist yet.

| Location | Responsibility |
| --- | --- |
| `foundations/server/packages/core` | Export the policy context, function contract, and `CollaborativeReadonlyPolicy` mixin ID. |
| `models/server-core` | Define and register the class mixin with an `isReadonly` resource property. |
| `server-plugins/controlled-documents` | Declare the controlled-document predicate resource ID once. |
| `server-plugins/controlled-documents-resources` | Implement and export the predicate. |
| `models/server-controlled-documents` | Attach the mixin to `ControlledDocument`, referencing the declared resource. |
| `server/collaborator` | Load resources and enforce the policy at mutation entry points. |

The predicate has the conceptual signature:

```typescript
interface CollaborativeReadonlyContext {
  client: Client
  account: AccountUuid
}

type CollaborativeReadonlyCheck = (
  document: Doc,
  context: CollaborativeReadonlyContext
) => Promise<boolean>
```

`true` means readonly. Only when a policy is selected, the connection gate
supplies the current owning document, loaded through the caller's
visibility-checking client, and the authenticated caller's account. The predicate
may read related domain data through that client; it must not mutate documents.
Domain-specific person resolution belongs to the domain predicate rather than
the generic gate. These reads happen at connection establishment, not on each
incoming update.

The context does not expose a raw token to the predicate. Account identity must
come from authentication, not operation parameters or transaction attribution.

Keep resource IDs in their owning server plugin. Model packages reference these
IDs and must not redeclare them while merging plugin descriptions.

## Lookup and decision rules

Use the existing lookup:

```typescript
const policy = bundledHierarchy.classHierarchyMixin(objectClass, policyMixin)
```

`classHierarchyMixin` checks the actual class, then walks `extends`, returning
the nearest declaration. A subclass policy replaces its parent's policy; the
policies are not combined. Do not add a second inheritance traversal or use a
filter that skips an invalid selected declaration and falls back to a parent.
Resolve the target class locally before creating a policy-specific caller
client or loading the document for the predicate. Preserve baseline validation
of the target class and collaborative address; an invalid class or a caller's
substitution of an unprotected base class must not become a no-policy shortcut.

The effective decision follows these rules:

1. Preserve applicable baseline checks: caller access, account readonly,
   attribute readonly, document readonly, and existing historical-version guards.
2. A baseline denial cannot be overridden by a domain predicate.
3. If the bundled model declares no policy for the validated class or its
   ancestors, skip the domain check. Do not open a client, load the document,
   resolve the caller's person, or fetch model metadata solely for that check.
   Existing baseline checks still determine access and may require their own
   data reads.
4. If a policy is declared, load its resource with `getResource()` and evaluate
   it against the current document and caller at connection establishment.
5. A missing or invalid declared resource, predicate failure, or inability to
   establish write access must prevent the mutation. Never fall back to allow
   or to a parent policy after such a failure.

Store the selected policy and effective readonly result on the document
connection. Neither is recomputed for subsequent mutation batches. A new
connection performs a new lookup and, when applicable, a new evaluation using
current document data. Do not share caller-specific results across connections.

## Controlled document predicate

Allow a new write connection only when all conditions hold at connection
establishment:

- `document.state === DocumentState.Draft`;
- `document.controlledState` is absent;
- the caller resolves to the document owner or a member of `coAuthors`.

Use the existing account-to-person lookup conventions and compare the resulting
person reference with the document's owner and coauthor references. If no
matching person can be resolved, the predicate returns readonly.

Administrators, AI accounts, processor services, and the system account have no
automatic domain-policy bypass. In particular, a process running as the system
account may be denied an update that requires document authorship. Initial
uploads and persistence of already admitted Yjs changes are separate paths,
described below.

Do not copy the editor's local mode condition into the server predicate. Viewing
versus editing is UI state, while status and authorship are domain conditions.
Do not add project or latest-version restrictions to this initial predicate.

## Local resource loading and caller context

Reuse `registerServerPlugins()` and `getResource()`. The registry already
registers the controlled-document resource package lazily; MCP uses the same
registration without creating a pipeline.

Initialize a shared `Hierarchy` and the required model data from the repository's
bundled model artifact, including server-core declarations and the controlled-
document binding. Reuse the existing bundled-model loading conventions; do not
construct a separate model format or fetch the model from the transactor for
each connection or operation. Policy discovery must not depend on downloading
the caller client's model. Where a policy requires a caller client, reuse the
bundled model in client initialization through the existing supported mechanism.

The bundled model is authoritative for policy selection. Changes to policy
bindings require an updated bundle and process deployment; they are not picked
up by fetching workspace model metadata per connection. Unknown or invalid
classes and bundle initialization failures are errors, not evidence that a
known class has no policy. No duplicate binding in a client model is needed.

RPC and WebSocket policy evaluation must use a client authenticated as the real
caller. Their current storage `clientFactory` connects as the system account and
must not be reused for this check. The agent API already has a caller-token
client factory that provides a pattern for caller-authenticated reads. Only
create such a client for domain evaluation after the bundled lookup finds a
policy; existing baseline authorization remains separate. Preserve existing
storage factories and their author-attribution behavior.

## Mutation entry points

### Agent and RPC operations

Introduce a shared connection authorization gate and apply it before opening a
mutable direct connection:

- Agent apply: extend the existing authorization before opening the direct
  connection. Use the selected mode for the entire operation.
- RPC update: evaluate once before opening its direct connection and replacing
  fragments in the live document.
- Copy: authorize the target through its update path; preserve source read
  authorization. There is no separate copy endpoint to secure.

Each current agent or RPC operation leases its own direct connection, so a new
operation obtains a fresh connection decision. Direct connections bypass
WebSocket authentication hooks and need the same gate called explicitly.
Denied RPC and agent writes use their existing error handling; the new policy
does not introduce a domain-specific reason-code catalog.

### WebSocket operations

Evaluate the policy in the document connection authentication/setup path before
accepting incoming sync changes. Resolve the class from the bundled model;
skip domain evaluation when no policy is declared. For a selected policy, use
the caller's identity and current document data once.

Combine the result with baseline connection restrictions and set the connection's
readonly configuration before it starts processing sync messages. Preserve the
selected policy and mode for the connection's entire lifetime. Catch check
failures explicitly and prevent writes; do not leave a writable default after
a declared-policy failure.

Rely on Hocuspocus's readonly handling to reject both SyncStep2 and Update,
including Sync and SyncReply envelopes, before applying or broadcasting changes.
Read-handshake and awareness messages must continue to work. Do not add
per-frame predicate calls or asynchronous permission-result toggling through
`beforeHandleMessage` or `beforeSync`.

Changing document status, authorship, or service availability does not change
the established connection's mode. A readonly connection requires reconnection
to acquire write access; an already writable connection also remains writable
until it ends, even if the document subsequently enters review or approval.
This is an explicit connection-lifetime authorization decision, not merely a
race between a fresh check and a write.

## Initial uploads and existing persistence

`createContent` uploads JSON blobs and returns references; it does not replace
the owning document's reference or mutate its live Yjs state. Preserve this
staging behavior so card creation and process operations can upload content
before creating the owning document.

Guarantee a new blob ID for every initial upload. The current
`objectId-objectAttr-Date.now()` scheme can collide for the same field within a
millisecond. Scope the uniqueness change to initial upload creation; preserve
the storage adapter's existing save flow and persisted Yjs key format.

Do not require an existing owning document for a staging upload. Preserve
existing upload validation and do not turn the upload operation into an
alternative live-update path.

Already accepted Yjs updates continue through the current storage adapter,
including delayed persistence after a document becomes readonly. Do not
reevaluate the domain predicate during flush or add authorization to its
platform reference update. No new checkpoint RPC, receipt, or transactor
exception is part of this version.

## Implementation sequence

1. Add the typed policy contract, mixin ID, model definition, and public exports
   in server core. Add tests for lookup behavior and selected-policy failures.
2. Implement the controlled-document predicate, declare its resource, and attach
   its model binding. Cover status and caller-role combinations.
3. Initialize the bundled model once, register server resource loaders in
   Collaborator, and add required package dependencies using existing monorepo
   conventions. Add the class lookup fast path, connection gate, and
   caller-authenticated read-client plumbing without changing storage context.
4. Connect the gate to agent and RPC direct-connection setup and WebSocket
   connection establishment with a fixed readonly mode. Do not add per-update
   policy evaluation.
5. Ensure initial uploads issue unique references while preserving upload-before-
   document creation and the current adapter save path.
6. Run focused verification and update deployment/model rollout instructions.

When editing implementation files, preserve existing notices and add the
required TraceX SAS copyright notice to materially changed source files. Do not
run formatting or build commands automatically.

## Verification and acceptance

Use focused tests at the shared gate and actual mutation entry points, rather
than testing only the domain predicate.

| Area | Required cases |
| --- | --- |
| Lookup | Own policy; inherited policy; subclass replacement; selected-resource failure without fallback; invalid class/address cannot bypass selection. |
| Bundled model and fast path | Model initialized once from the bundle; no server model fetch for policy discovery; no-policy classes trigger no domain client creation, document/person query, or predicate call. |
| Baseline access | Unreadable or missing target, readonly account, readonly field/document, and existing historical-version guards cannot be overridden. |
| Controlled documents | At connection establishment, owner and coauthor get write mode for a clean Draft; unrelated users cannot; every non-Draft or populated controlledState gives readonly. |
| Privileges | No implicit administrator, AI, processor, or system-account bypass. |
| Agent and RPC | Denial happens before mutation; caller identity is preserved; copy checks its target. |
| WebSocket | One policy evaluation per document connection; none per frame; both mutating sync forms are blocked before apply/broadcast for readonly connections; read sync continues; setup failures cannot allow writes. |
| Connection lifetime | Status and authorship changes do not alter either an existing writable or readonly connection; a new connection evaluates current data and may select a different mode. |
| Uploads | Creation before the owning document still works; uploads for the same field at the same timestamp receive distinct references and do not overwrite content. |
| Persistence | A previously admitted change is saved through the unchanged adapter after status changes; denied changes never enter the server Yjs state. |

For implementation changes, use available TypeScript/Svelte diagnostics and
targeted tests. Follow the repository's restriction against automatic builds
and formatting. This documentation-only task does not require executing them.

Manual verification must cover MCP, an open browser editor, status changes,
page reload after denial, and content persistence after reload. Explicitly
verify that a write connection opened in Draft stays writable after a status
change, while a new connection is readonly. Confirm that normal workflow and
initial content creation continue to work.

## Rollout and accepted limitations

Deploy the updated Collaborator with a bundled model containing the new mixin
and controlled-document binding, and the matching server resource code. Verify
that the deployed bundle resolves the binding before claiming protection.
Resource code or a server-side workspace model update alone does not activate
a policy missing from the deployed bundle. Existing connections retain their
chosen mode; reconnection is required to obtain a new decision.

- Authorization is evaluated once per connection. A writable connection may
  continue changing content after the document leaves Draft, until it ends.
  This version provides neither continuous permission revocation nor an atomic
  freeze guarantee.
- An admitted change may be persisted after the status transition. This is
  intentional to avoid losing already accepted changes.
- A rejected update is not applied or broadcast by the server, but the provider
  does not undo the local browser Yjs edit. It may remain visible and unsynced;
  replayed updates on a new connection are subject to the current permission.
- A denied connection remains readonly until reconnection, even if the denial
  was caused by a temporary check failure.
- Existing UI checks remain separate from the new server predicate.
- Ordinary platform transactions can still replace collaborative blob
  references. Protection against that path is explicitly deferred.
- Snapshot immutability and snapshot initialization protocols are deferred.

## Source map

- [Class mixin inheritance](../foundations/core/packages/core/src/hierarchy.ts):
  `classHierarchyMixin`.
- [Server resource registration](../server/server-pipeline/src/serverPlugins.ts):
  `registerServerPlugins`.
- [MCP registration precedent](../services/mcp/pod-mcp/src/index.ts).
- [Current agent authorization](../server/collaborator/src/agent/access.ts) and
  [direct connection operations](../server/collaborator/src/agent/service.ts).
- [RPC update](../server/collaborator/src/rpc/methods/updateContent.ts) and
  [initial upload](../server/collaborator/src/rpc/methods/createContent.ts).
- [Caller and storage client factories](../server/collaborator/src/platform.ts),
  [authentication](../server/collaborator/src/extensions/authentication.ts), and
  [adapter persistence](../server/collaborator/src/storage/platform.ts).
- [Current editor rules](../plugins/controlled-documents-resources/src/stores/editors/document/editor.ts).
- [Server document resources](../server-plugins/controlled-documents-resources/src/index.ts)
  and [server document model](../models/server-controlled-documents/src/index.ts).
- [Blob ID helpers](../foundations/core/packages/core/src/collaboration.ts) and
  [JSON blob storage](../foundations/server/packages/collaboration/src/storage.ts).
