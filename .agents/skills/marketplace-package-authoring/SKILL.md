---
name: marketplace-package-authoring
description: Author and edit private TraceX Marketplace package drafts, reuse published process packages, and configure live card definitions through TraceX MCP.
---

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

# TraceX Marketplace package authoring

## Resolve the workspace and contracts

Run these workflows through the external TraceX MCP connection and use the tool IDs advertised by that server. Call `my_workspaces` and pass the exact returned `workspace` ID to subsequent calls. Clarify the workspace when several accessible workspaces match. Resolve installed type, field, association and tag IDs with `card_list_master_tags` and `card_master_tag_details`. Use the user’s requested target to choose the workflow for an existing card type, a card record or a private draft.

Package tools require OAuth workspace consent and an administrator-approved author account. Creating or editing live card type definitions requires a workspace maintainer or owner. `package_attach_processes` requires both. The MCP server supplies the tool schemas and package authoring guide. In a TraceX checkout, see `services/mcp/pod-mcp/README.md` for connection and access setup.

For draft authoring, start with `package_authoring_guide` to get the section index. Read `Design preferences`, `YAML contract`, `Validation boundaries`, and the sections relevant to the request. Request `schema` or `example:<filename>` when useful. Use `package_contracts` to confirm methods, triggers and functions in the selected workspace. Resolve workspace-specific bindings from the target model or a supplied export.

If MCP is unavailable and a TraceX checkout is available, use `plugins/process/docs/authoring.md` and its schema and examples for supported local YAML work. The guide documents an offline validator that uses existing compiled artifacts. Report which workspace contracts, bindings, or draft operations require MCP access. If a required capability or binding cannot be confirmed, identify it and the business behavior it blocks before generating that definition. Use the guide's `Checking support before stopping` section when support is unclear.

## Work with existing card types and cards

- **Create a card type.** Use `card_type_create` with `name` and optional `description` or `parentTypeId`. Use the returned type ID for subsequent live configuration.
- **Set a type or tag icon.** Use `card_type_set_icon` with `typeId` and `icon: {emoji: ...}`, `icon: {blobId: ...}`, or `icon: {contentType: ..., base64: ...}`. Images support PNG, JPEG and WebP up to 512 KiB. Reuse an image's returned `iconColor` as `blobId` in subsequent calls in the same workspace.
- **Attach a Marketplace process package.** Inspect the exact release with `package_inspect` and check current installations with `package_installed` / `package_inspect_installed`. When the user requests live attachment, call `package_attach_processes` with `typeId` and the inspected `id`, `author`, `version` and `contentHash`. Provide `bindings` by process member key for its `externalSlots`. Use stored field keys for attribute slots and compatible local IDs for model slots. The tool attaches all root process members to the selected type and installs locked dependencies with their recorded destinations. Check the returned `installationId` and local process IDs through `package_inspect_installed`. Identical attachments reuse the same installation. Read `Reusing a Marketplace process` for the full contract.
- **Add a Select field.** Call `card_type_add_field` with `typeId`, `label`, and `type: {"kind":"enum","name":"Priority","values":["Low","High"]}` to create the enum and field together. To use an existing enum, find its `enumId` with `card_list_enums` and pass `type: {"kind":"enum","enumId":"<enum-id>"}`. Use `card_create_enum` for an enum without a field. Verify the field and its allowed values with `card_master_tag_details`.
- **Configure an Identifier.** In sequential card ID examples such as `CH-XXX`, repeated Xs usually stand for digits. Use `CH-{counter:3}` for `CH-001` and `CH-002` unless the user specifies a different format. For a prefix alone, use `CH-{counter}` for `CH-1` and `CH-2`. Add a live field with `card_type_add_field` and `type: {"kind":"identifier","template":"CH-{counter}"}`. Use `card_type_set_field_identifier_format` for an unconfigured or compound custom Identifier. Omit `groupBy` for a single series. For package drafts, read `Card identifier prefixes` to choose a plain sequence or a padded format. Verify live settings with `card_master_tag_details`.
- **Set a field default.** Call `card_type_set_field_default` with the declaring `ownerId` as `typeId` and the stored `key`. For a Select use an exact value from `type.values`, such as `Open`. Pass `defaultValue: null` to clear it. Defaults apply when callers omit the field on new cards.
- **Set field visibility.** Use `card_type_set_field_visibility` with the field’s `ownerId` as `typeId` and its stored `key`. `showInForm: false` switches off **Show in public form**. `showInCreate: false` switches off **Show when creating a card**. For **Show when** on a checked checkbox, pass `showWhen: {"key":"<source-field-key>","operator":"eq","value":true}`. Use `showWhen: null` to clear the filter. A change on the declaring type applies wherever the field is inherited.
- **Set Automation only.** Use `card_type_set_field_automation_only` with the declaring `ownerId`, stored `key`, and `automationOnly`. The switch controls manual editing. Configure actual automatic writes through a process when the user requests them.
- **Convert an unused Select to Checkbox.** Call `card_type_convert_field_to_checkbox` with the declaring `ownerId` as `typeId`, the stored `key`, and the two exact option strings as `checkedValue` and `uncheckedValue`. Stored card values and referencing **Show when** filters require a migration.
- **Reorder or set a field's Mandatory flag.** Use the declaring `ownerId` as `typeId` and the stored `key`. Call `card_type_move_field` with one of `beforeKey` or `afterKey` on the same owner, or `card_type_set_field_required` with `required: true` or `false`. Check the order and `mandatory` flag with `card_master_tag_details`. Use **Show when creating a card** when the user wants the field in the creation form.
- **Create a relation definition.** Use `card_type_create_relation` with `classA`, `classB`, `nameA`, `nameB` and the required cardinality in `type` (`1:1`, `1:N` or `N:N`). For `1:N`, A is the one side and B is the many side. Each side displays the opposite side’s name. Use the returned association ID for process bindings. Check the definition in `card_master_tag_details.relations`.
- **Create a tag definition.** Use `card_type_create_tag` with the parent card type or tag ID in `parentId` and the displayed `name`. `description` is optional. Read the tag name and ID from `card_master_tag_details.tags`.
- **Move a tag beneath a new parent.** Use `card_type_set_tag_parent` with `tagId` and `parentId` within the same card type. The tag and its descendants must be unused on cards. Check `parentId` in the type details after the edit.
- **Assign a tag to a card.** Pass `tags: [{"name":"Review"}]` or `tags: [{"id":"<tag-id>"}]` to `card_create` or `card_update`. A tag can be assigned without attribute values. When the same name resolves to multiple applicable tags, use the returned candidate IDs and their parent types to identify the intended tag.

## Design and validate a draft

1. Search for reusable packages with `package_search` before designing new logic. Use `package_releases` when choosing among versions and `package_inspect` for the exact release and its contracts. When reuse involves an existing installation, use `package_installed` and `package_inspect_installed` to verify the current graph, local process IDs and bindings. Catalog member keys identify members in a release. Process slots for child execution use compatible local IDs.
2. Present the card fields, state graph, transitions with ordered actions, context dependencies and required bindings before generating the definition. Resolve routine technical choices from the confirmed contracts and document assumptions in the review. Ask about business rules only when they materially change the outcome or contradict each other.
3. Author plain YAML `version: 2` with `kind: card` or `kind: process`. Define draft tags in `tags` using their displayed `label` and parent `extends`, and relation definitions in `relations`. Set `showInForm` and `showInCreate` on the field block when the draft needs those visibility settings. Keep stable member and field keys when editing. Use `package_validate` with `workspace` and `source`, and resolve reported errors before saving. Use the returned portable `source` with explicit outputs for the draft write. Validation checks compiler and installed operation contracts. Destination review and manual execution are still required for acceptance.

## Save the requested draft

- **New package.** Use `package_save_draft` with `workspace`, validated `source`, `name`, `description`, and `review`. The service assigns identity, version and hash. A request to create a package includes saving its private draft. A request to inspect, validate, or generate a local file only stays within that scope.
- **Edit card definitions in a saved draft.** Read `package_get_draft` and pass its `draftId` and `expectedRevision` to `package_edit_card_draft` with the requested `edits` in order. Use the draft block name as `memberId` and the field's stored `name` as `key`. Supported edits are `createType` with `memberId`, `name` and optional `parentId`; `setIcon` with `memberId` and the same icon inputs as the live tool; `setTagParent` with tag `memberId` and `parentId` in the same type hierarchy; `moveField` with `key` and either `beforeKey` or `afterKey` on the same owner; and `setFieldRequired` with `key` and `required`. Images are embedded for portable installation. Supply an updated `review` when the edit changes the review. The batch saves one revision and preserves dependency locks and the package version. Read the draft back to verify it.
- **Edit a private draft.** Find it with `package_list_drafts` using the exact display `name` if the ID is unknown. For pagination, pass `nextCursor` as `after` with the same filter. Clarify duplicate names using modification times. Read the selected draft with `package_get_draft`, preserve its dependency locks, validate the edit, and add `draftId` and `expectedRevision` to `package_save_draft`. This increments the draft revision.
- **Prepare a new release version.** Read `Editing packages and creating versions` and use `package_create_version_draft` only when the user asks for a new version. Pass the same draft content fields and one verified `base`, either `{draftId, expectedRevision}` from an owned draft or `{id, author, version, contentHash}` from the latest owned published release. The service creates a separate private draft and increments the patch version. Use ordinary draft edits for follow-up changes.
- **Reuse a published package.** Read `Reusing a Marketplace process`. Lock the dependency to the inspected original `id`, `author`, `version`, and `contentHash`, and map its members and required slots in `destinations`. In a new definition use the top-level `dependencies` map. In a saved draft use `package_add_dependency` with `workspace`, `draftId`, `expectedRevision`, `alias`, `dependency`, and the updated `review`. Use `$parent.<member>` for model identities in the immediate parent and stored field names for attribute slots. Keep the dependency's graph in its original package. Read the child-execution contracts separately if the business request includes launching and waiting for a child execution.

On a revision conflict, reload the draft and reconcile the latest source before retrying. After an uncertain write, check the draft list or read back the affected draft before retrying.

Write the review in the user's language with fields, graph, ordered actions, context and destination bindings, pinned dependency releases, assumptions and manual acceptance scenarios. Report the saved draft ID, revision and package version from the result. Direct the user to **Settings → Package drafts** for review and download of the `.package.yaml`. Draft installation and publication are separate user-requested actions in the TraceX UI.
