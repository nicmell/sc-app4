# sc-app

sc-app is a Tauri 2 IDE for SuperCollider. Its window shows an editor of sclang, with completion from the LanguageServer quark, and the plugins of its catalog. A plugin is a frontend of its own, which the app loads with Module Federation. The app starts sclang, and reaches it through a bridge from WebSocket to the UDP port of sclang, where the RPC quark answers.

[docs/](docs/README.md) describes the architecture, the app, the plugins and the workflows.

## Start

You need macOS, SuperCollider 3.14 in `/Applications`, Node 24, npm 11 and stable Rust.

1. Run `npm install`. It also installs the example plugin, in `plugins/example`.
2. Run `npm run quark:install` once, to link the RPC quark in the class library of sclang.
3. Run `npm run tauri dev` for the app, or `npm run dev:plugin` for the example plugin in a browser.
