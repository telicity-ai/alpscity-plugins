# Alpscity plugins

This repository hosts MIT-licensed plugin packages and public SDK releases for Alpscity.

## Build a first plugin

Use Node.js 24 or later and npm. SDK 1.x targets plugin protocol 1. Download versioned packages and checksums from [SDK releases](https://github.com/telicity-ai/alpscity-plugins/releases).

```sh
release=https://github.com/telicity-ai/alpscity-plugins/releases/download/sdk-v1.3.0
npm install --prefix tools "$release/alpscity-plugin-cli-1.3.0.tgz"
tools/node_modules/.bin/alpscity-plugin init hello
cd hello
npm install
npm test
npm run build
npm run check
npx alpscity-plugin pack --out ../hello.alpscityplugin
```

In Alpscity, choose Settings → Plugins → Install .alpscityplugin, select the archive and review the manifest. Run **Say Hello** in the palette to see your first command.

SDK 1.1.0 adds list filters, date fields, a detail panel, grids, paged lists and images. They need Alpscity 0.0.11 or later. Set `minAppVersion` in the manifest when your plugin cannot do its job without one of them. A package with an `assets/` folder always needs it.

SDK 1.2.0 adds `destructive` to `host.confirm`. It draws the button in red, for what cannot be undone. Desktop 0.0.11 and earlier ignore it.

SDK 1.3.0 adds two permissions for Alpscity 0.0.12 or later. The user approves each with one switch at installation.

- **`localNetwork`.** `host.fetch` reaches a device on the local network, such as a smart home hub or a NAS, by HTTPS or HTTP. Take the address from a preference, because it differs in every home. Pass `{ allowInvalidCertificate: true }` for a device with a certificate no authority signed. Such a request never goes to a public server. A loopback endpoint still needs a `localServices` grant for its port.
- **`appleScript`.** `host.runAppleScript(script, args, options)` runs AppleScript, or JavaScript for Automation with `{ language: "JavaScript" }`, and resolves with the text the script returns. The installer shows it as "Control other apps and run commands on this Mac". Pass values in `args` and read them from `argv`. Never build a script from text a user or a server gave you. Other processes on this Mac can read the arguments while the script runs, so pass no secret. The default time limit is 10 seconds and `timeoutMs` raises it to at most 60,000.

Set `minAppVersion` to `0.0.12` in a plugin that needs either. An earlier desktop then does not run it and says why in Settings. Without `minAppVersion` an earlier stable release runs the plugin, shows no line for the permission and refuses the request. The catalog requires it. CLI 1.2.0 and earlier pass the two fields without checking them. CLI 1.3.0 checks that each is `true` or `false`.

The code of a plugin that moves from SDK 1.2.0 to 1.3.0 needs no change. Tests and hand-written types can need one:

- **Test host.** `createFakeHost` without `permissions` approves every grant, so a request to a device address such as `http://192.168.1.10/` now reaches your `fetch` handler. It was refused before. Pass `permissions: {}` where a test expects the refusal. With a permission set, a device address needs `localNetwork`. Pass `appleScript` to answer `host.runAppleScript`. No script runs in a test.
- **Types.** `Host` has a new member, `runAppleScript`, and `HostRequest` a new method, `host/appleScript.run`. An object that implements `Host` by hand has to add the member. `host.automation.run` is deprecated, since no desktop implements it.
- **Paged lists.** `usePagedRows` no longer calls `keyOf` for a page that arrives after its view closed.

The code of a plugin that moves from SDK 1.1.0 to 1.2.0 needs no change. These fixes come with the new packages, on every desktop:

- **Paged lists.** `usePagedRows` drops a page that arrives after its view closed or its search changed. An error thrown by `keyOf` counts as a failed page.
- **Tools.** A tool whose result cannot be written as JSON, such as one with a `BigInt`, answers with an error. The caller waited until the time limit before. In a test, `callTool` rejects for such a result.
- **Icons.** `check` and `pack` warn when a manifest names a built-in icon that does not exist. The desktop shows a plug for it.

When you move a plugin from SDK 1.0.0 to 1.1.0 or later:

- **Network.** Newer desktops let `host.fetch` reach any public HTTPS host. Stable 0.0.10 and the previews up to 0.0.10.4 still allow only the hosts in `permissions.network`, and the test host of SDK 1.1.0 no longer checks that list. While your plugin supports one of them, list every host it contacts and try it there.
- **Navigation.** `pop()` from `useNavigation()`, called in a pushed view, removes that view only. In 1.0.0 it removed whichever view was on top. This holds on every desktop, because the SDK is bundled with the plugin.
- **Errors.** An error that a React error boundary handles no longer stops the plugin. In 1.0.0 the error reporter itself failed on the desktop. An error without a boundary still stops the plugin, and the desktop offers Retry.
- **Components.** `List` uses React hooks. Write `<List>` or `createElement(List, props)`. Calling `List(props)` as a function outside a render worked in 1.0.0 and now fails.
- **Split lists.** A list that already sets `split` showed as a plain list. Desktops with the detail panel open it in the wide window.
- **Packaging.** The CLI treats an `assets/` folder beside `package.json` as images to ship, checks every file in it and requires `minAppVersion`. SDK 1.0.0 ignored such a folder. Keep development files elsewhere. The CLI also refuses a `minAppVersion` that is not a version such as 1.2.3, an entry bundle inside `assets/`, hard-linked package files and the id of a plugin that comes with the desktop, such as `ai.telicity.apple-reminders`.
- **Types.** `CommandContext` and `ToolContext` have a new required field, `locale`. The SDK fills it on every desktop, and so do `renderCommand`, `runNoViewCommand` and `callTool`. A TypeScript test that builds a context by hand has to add it, and one that implements `FakeView` itself has to add `loadMore`. The `icon` of `ListItem` can be an image object as well as a string, and `NodeKind` has new members. Code that reads either has to handle them.

Use a unique reverse-domain id, request only the grants your plugin needs and keep the entry bundle in its own output directory. Review [the MIT license](LICENSE) before contributing.

## Catalog

Each directory in [plugins](plugins) owns one id. [Hello](plugins/ai.telicity.catalog-hello) sends no requests and shows how to package an icon. [GitHub](plugins/ai.telicity.github-inbox) searches public repositories and checks notifications through a connected account. See [Contributing](CONTRIBUTING.md) to add or update a plugin.

Run `npm run verify -- ai.telicity.catalog-hello --save` at the repository root with Node 24 or later. It verifies the latest catalog signature against [the public key](catalog-key.txt), checks the validity window and downloads one archive to compare its length and SHA-256. Omit `--save` to verify in memory. No npm install or login is needed for verification.

The [workflow](.github/workflows/catalog.yml) uses GitHub-hosted runners. Pull requests run checks without publication credentials. On main, separate jobs build the JS entry, assemble a package from that output and the reviewed files, including any images in `assets/`, and sign an index of immutable releases. The signing job runs no plugin code. It requires the main-only `catalog-signing` environment. The dedicated Ed25519 key is separate from plugin and application credentials. Review changes to the workflows, scripts, toolchain and public key as release changes.

The latest release contains `catalog.json`. Its payload and signature are base64 strings. Verify the signature over the payload bytes before decoding the UTF-8 JSON. Each schema 1 snapshot contains a strictly increasing sequence, Unix timestamps in seconds and a lifetime of at most 14 days. Clients must reject a lower sequence, different bytes at an equal sequence, an issue time over five minutes in the future or an expired snapshot. Tuesday publication renews the signature without replacing archives. If a run fails, rerun publication on current main. Keep older versions at their immutable URLs.

To withdraw a plugin, remove its directory. To block a bad version, add an object with `id`, `version` and a plain-language `reason` to [revocations.json](revocations.json). Remove that version from the active list or publish its replacement at the same time. The catalog check holds back a manifest that desktops up to 0.0.12 cannot read, because one such entry makes them refuse the whole catalog. [Contributing](CONTRIBUTING.md) says what that covers and until when. A signature establishes provenance. Users still review permissions at installation. On desktops with open network access, installation shows that a plugin can send requests to any public website. Older desktops, including 0.0.10, show the requested hosts. Stable releases from 0.0.12 also show a line for access to the local network and one for AppleScript when a plugin asks for them. A plugin with AppleScript acts with the user's account outside the sandbox, so reviewers read every script before a merge.

## Publication recovery

GitHub can disable scheduled runs after 60 days without activity in public repositories. A scheduled run warns after 45 days without a main commit. Check the weekly run and expiry as part of release maintenance. If runs stop, re-enable the workflow in Actions, dispatch it on main, then run `npm run verify`. The current archive releases must come from GitHub Actions and use tags on main. Investigate unexpected tags or publishers before retrying. Never upload a manual replacement.
