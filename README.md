# sc-app

sc-app is a Tauri 2 IDE for SuperCollider. Its window shows an editor of sclang, with completion from the LanguageServer quark, and the plugins of its plugins folder. A plugin is a frontend of its own, which the app loads as a library. The app starts sclang with the sclang code of its plugins. It reaches sclang through a bridge from WebSocket to the UDP port of sclang, where the RPC quark answers.

[docs/](docs/README.md) describes the architecture, the app, the plugins and the workflows.

## Start

You need macOS, SuperCollider 3.14 in `/Applications`, Node 24 and rustup. At the first cargo command, rustup installs the Rust of `src-tauri/rust-toolchain.toml`. At the first `yarn` command, Corepack installs the Yarn of `packageManager`. If `yarn` is not found, run `corepack enable` once.

1. Run `yarn install`, then `yarn plugins:install` for the plugins of `plugins/`.
2. Run `yarn quark:install` once, to link the RPC quark in the class library of sclang.
3. Run `yarn tauri dev` for the app, or `yarn dev:plugin controls` for the plugin `controls` alone in a browser.
