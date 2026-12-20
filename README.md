# Alpscity plugins

This repository hosts MIT-licensed plugin packages and public SDK releases for Alpscity.

## Build a first plugin

Use Node.js 24 or later and npm. SDK 1.x targets plugin protocol 1. Download versioned packages and checksums from [SDK releases](https://github.com/telicity-ai/alpscity-plugins/releases).

```sh
release=https://github.com/telicity-ai/alpscity-plugins/releases/download/sdk-v1.0.0
npm install --prefix tools "$release/alpscity-plugin-cli-1.0.0.tgz"
tools/node_modules/.bin/alpscity-plugin init hello
cd hello
npm install
npm test
npm run build
npm run check
npx alpscity-plugin pack --out ../hello.alpscityplugin
```

In Alpscity, choose Settings → Plugins → Install .alpscityplugin, select the archive and review the manifest. Run **Say Hello** in the palette to see your first command.

Use a unique reverse-domain id, request only the grants your plugin needs and keep the entry bundle in its own output directory. Review [the MIT license](LICENSE) before contributing.
