# TraceX Mobile SDK

Class IDs, document types and small helpers of TraceX plugins for clients that cannot use the web UI packages, such as the mobile app.

The original plugin packages (`@hcengineering/chunter`, `@hcengineering/contact`, …) depend on `@hcengineering/ui` and Svelte. This package repeats the parts a client needs and depends only on `@hcengineering/core` and `@hcengineering/platform`.

## What is inside

| Module         | Mirrors                       | Contents                                                                     |
| -------------- | ----------------------------- | ---------------------------------------------------------------------------- |
| `chunter`      | `@hcengineering/chunter`      | Channels, direct messages, chat and thread messages, chat notification types |
| `activity`     | `@hcengineering/activity`     | Activity messages, reactions, saved messages                                 |
| `contact`      | `@hcengineering/contact`      | Persons, employees, person spaces, social identities, avatars                |
| `attachment`   | `@hcengineering/attachment`   | Attachments, saved attachments                                               |
| `notification` | `@hcengineering/notification` | Inbox notifications, notification contexts, types, providers and settings    |
| `preference`   | `@hcengineering/preference`   | Base preference type                                                         |
| `names`        | `@hcengineering/contact`      | Person name helpers (`formatName`, `getFirstName`, …)                        |
| `i18n`         | `@hcengineering/platform`     | `addStringsBundle`: registers the exported translations in the platform     |

## Usage

```ts
import { connect } from '@hcengineering/api-client'
import { chunter, type ChatMessage } from '@tracex/mobile-sdk'

const client = await connect(url, { token, workspace })
const messages = await client.findAll<ChatMessage>(chunter.class.ChatMessage, { attachedTo: channelId })
```

## Translations

Inbox notifications and activity messages store translation keys (for example `notification:string:NoNotifications`), not texts. The web client resolves them from the plugins' translation files. This package exports the same files, so a client shows the same texts:

- `lang/en.json`, `lang/fr.json`: translations of all plugins, keyed by plugin id.
- `lang/plugins.json`: the list of plugin ids.

```ts
import { translate } from '@hcengineering/platform'
import { addStringsBundle } from '@tracex/mobile-sdk'
import plugins from '@tracex/mobile-sdk/lang/plugins.json'

addStringsBundle(plugins, async (language) =>
  language === 'fr'
    ? (await import('@tracex/mobile-sdk/lang/fr.json')).default
    : (await import('@tracex/mobile-sdk/lang/en.json')).default
)

const text = await translate(notification.title, notification.intlParams ?? {}, 'fr')
```

`translate` returns the key itself when it has no text for it, which happens when the server is newer than the client. Check for that and show a neutral fallback.

The files are generated from `plugins/*-assets/lang` (plus `core`, `platform`, `presentation` and `ui`) and committed. After changing a translation file run:

```bash
rushx lang
```

`src/__tests__/lang.test.ts` fails when the committed files are out of date. To add a language, add it to `LANGUAGES` in `scripts/export-lang.js`.

## Keeping it in sync

The SDK must match the plugins it mirrors. Two tests guard this, so run them after changing a plugin:

- `src/__tests__/ids.test.ts` compares every identifier with the original plugin.
- `src/__tests__/types.test.ts` is checked by the compiler: it fails to build when a mirrored type no longer matches the original.

When you add a field to a mirrored document type in a plugin, add it here too. To expose a new class, add its interface and identifier to the module and a line to both tests.

Rules for this package:

- No dependencies on packages that depend on `@hcengineering/ui`, except as `devDependencies` for the tests.
- Data only: identifiers, types and pure functions.

## License

EPL-2.0
