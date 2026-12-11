# sclang-rpc-cli

sclang-rpc-cli is the CLI that builds a plugin of sc-app. It runs Rsbuild and Rslib with the configuration files of the plugin, and adds two Rsbuild plugins of its own: `pluginBridge` for the page alone, and `pluginLibrary` for the library of the app. It builds that library as a remote of Module Federation, with `@module-federation/rsbuild-plugin`. The package also holds the contract between the app and a plugin. [docs/plugins.md](../../docs/plugins.md) holds the contract of a plugin. The page alone connects to the bridge of [sclang-rpc-bridge](../sclang-rpc-bridge/README.md).

The package holds:

- `bin/sclang-rpc-cli.js`: the bin, which runs `dist/cli.js`.
- `src/cli.ts`: the commands, their flags and their exit codes.
- `src/commands.ts`: the commands. `startDev` and `buildPage` run the Rsbuild of the page alone, for `dev` and `build`. `buildLibrary` runs the Rslib of the library, for `lib`. They load the configuration files of the plugin as the CLIs of Rsbuild and Rslib do.
- `src/sclang.ts`: `runSclang`, the command `sclang`.
- `src/bridge-config.ts`: `readBridgeConfig`, which reads `bridge.config.json` and checks it.
- `src/plugin-config.ts`: the loader of `plugin.config.ts` in Node, and the checks of its id and its include paths.
- `src/widgets.ts`: `widgetModules`, the probe that finds the module of each widget of `plugin.config.ts`, and checks the widgets, with their fields and their default props.
- `src/rsbuild/bridge.ts`: `pluginBridge`, the Rsbuild plugin of the page alone.
- `src/rsbuild/library.ts`: `remoteLibrary`, the library for Rslib as a remote of Module Federation, and `pluginLibrary`, the Rsbuild plugin of the library.
- `src/plugin.ts`: the contract between the app and a plugin, with `definePlugin` and `defineWidget`, as `sclang-rpc-cli/plugin`. It has no Node imports, because the page of the app bundles it.
- `client.d.ts`: the types of the page of a plugin, such as `SCLANG_RPC_URL`, as `sclang-rpc-cli/client`.
- `test/`: the unit tests. `yarn check` also compiles `test/widget.typecheck.ts`, which holds the checks of the types of `defineWidget`.

Rslib builds the package in `dist`, and the bin runs it from there. So run `yarn build:packages` at the root of sc-app before the commands of a plugin.

## The commands

A plugin runs the CLI from the scripts of its `package.json`, in its root, as the plugins of `plugins/` do:

```json
{
  "dev": "sclang-rpc-cli dev",
  "build": "sclang-rpc-cli build",
  "lib": "sclang-rpc-cli lib",
  "sclang": "sclang-rpc-cli sclang"
}
```

- `sclang-rpc-cli dev`: the page alone on the dev server of Rsbuild, and the bridge of `bridge.config.json`.
- `sclang-rpc-cli build`: the page alone, as static files, in the folder that `rsbuild.config.ts` names.
- `sclang-rpc-cli lib`: the library for the app, in `dist/lib`. With `--watch`, it builds again at each change of a file of the plugin.
- `sclang-rpc-cli sclang`: sclang in this terminal, with the include paths of `plugin.config.ts`, as the next section describes.
- `--help` prints the usage. A missing or unknown command, or an unknown flag, prints the usage and exits with 2. An error prints one line and exits with 1.
- SIGINT and SIGTERM close the dev server and its bridge, or the watch build.

The CLI calls the JavaScript API of Rsbuild and Rslib: `loadConfig`, `createRsbuild` and `createRslib`.

- `dev` and `build` load `rsbuild.config.ts` with the `loadConfig` of Rsbuild. `lib` loads `rslib.config.ts` with the `loadConfig` of Rslib. A missing file stops the command with its path.
- If `NODE_ENV` is not set, the CLI sets it before it loads the configuration: `development` for `dev`, and `production` for `build` and `lib`. The `.env` files follow that mode, and their values reach the configuration files, as under the CLIs of Rsbuild and Rslib.
- `@rsbuild/core` and `@rslib/core` are peer dependencies, which the configuration files of the plugin also import. A plugin that installs the CLI from a registry runs its own copies. The `portal:` link of a plugin of sc-app is a symlink into `packages/`, so Node resolves them from the root of sc-app. So a new version of either one goes to the root and to the plugins together.
- The plugin runs its tests with `rstest` and its `rstest.config.ts`. The CLI has no command for the tests.

## sclang

`sclang-rpc-cli sclang` runs `sclang -i rpc` in this terminal, for the page alone:

- It listens on the UDP port of the address `sclang` of `bridge.config.json`, and sets `SCLANG_RPC_PORT` to that port, where the RPC quark starts. The command starts sclang on this machine, so it takes only the port of the address.
- It gives sclang a `--include-path` for each folder of `includePaths` of `plugin.config.ts`, then the arguments after `sclang`, as they are. For example, `sclang-rpc-cli sclang --include-path "$PWD/test/fixtures"` adds a folder.
- Give a folder of `--include-path` as an absolute path. sclang does not find a relative one: it warns `Could not open directory`, and the RPC quark then loads no `apis/*.rpc.scd` file, because `API.load` stops with `Quark 'test/fixtures' not found`.
- It runs the `sclang` of the `PATH`, and `SCLANG` overrides it. SuperCollider.app puts no `sclang` on the `PATH`. Add its folder, `/Applications/SuperCollider.app/Contents/MacOS`, or a script that runs its `sclang`. Without `sclang` on the `PATH` and without `SCLANG`, the command stops with an error that names both fixes.
- The command ends with the exit code of sclang. `0.exit`, and a Ctrl-C in the terminal, end sclang and its scsynth.
- The command passes SIGTERM on to sclang, which then ends without its scsynth, as after a kill of sclang. The scsynth keeps running, with the UDP port of sclang.

## bridge.config.json

`dev` and `build` read `bridge.config.json` at the root of the plugin:

```json
{ "sclang": "127.0.0.1:57120", "wsPort": 57131 }
```

- `sclang` is the UDP address of sclang. `wsPort` is the port of the WebSocket, on 127.0.0.1.
- A missing key takes the default above. A plugin without the file gets both defaults.
- An unknown key, such as `wsport`, or a value that is not valid, stops the command with the path of the file.

## pluginBridge

`pluginBridge(settings)`, the plugin `sclang-rpc-cli:bridge`, goes in the Rsbuild of `dev` and `build`:

- It defines `SCLANG_RPC_URL`, the URL of the bridge, for the page. So the page and the bridge use one port.
- Under `dev`, it starts the bridge once the dev server listens, and closes it with the server. A start that fails leaves no bridge behind.
- A change of `rsbuild.config.ts`, of a file that it imports, or of `bridge.config.json` restarts the dev server and its bridge. If the restart fails, such as on a `bridge.config.json` that is not valid, the dev server stays closed. Rsbuild prints the error, and the next change of the file starts the server again.
- `build` builds the page alone without a bridge. `rsbuild preview` serves it, also without a bridge.
- If another process holds `wsPort`, such as the bridge of the app, `dev` stops with `EADDRINUSE`.

## The library

`sclang-rpc-cli lib` builds the library of the plugin in `dist/lib`, as a remote of Module Federation:

- It reads the `plugin.config.ts` of the root in Node, and checks its id, its include paths and its widgets. `widgetModules` calls the `component` of each widget under a hook of `module.registerHooks`, which records the module that it imports and loads nothing. It also checks the fields and the default props of each widget. The app keeps the names `id` and `layout` for itself, so the check refuses them.
- `remoteLibrary` gives Rslib one library, in the format `mf`, with `pluginModuleFederation` of `@module-federation/rsbuild-plugin`. Each widget is the expose `./<id>`, and the shared modules have `import: false`. The container and the keys of the chunks take the name `__sc_app_plugin_<id>`, and the minifier shortens the names in the code. Its `mf-manifest.json` holds the data of the app in `metaData.scApp`. [docs/plugins.md](../../docs/plugins.md) describes the library, and how to install it.
- `pluginLibrary(plugin)`, the plugin `sclang-rpc-cli:lib`, goes after the plugins of `rslib.config.ts`. It sets the folder and the prefix of the classes, and gives the files URLs relative to the manifest. It copies each folder of `includePaths`, the sclang code of the plugin.
- The type check of the plugin checks the rest. In a widget of `defineWidget`, it refuses a module whose default export is no component. It also refuses fields and default props that do not fit the props. The plugins of sc-app run `pluginTypeCheck()` in their `rslib.config.ts`.
- The CLI gives the library the target `web`. If `rslib.config.ts` sets another target, the plugin stops with an error that names the fix.
- The CLI sets `lib`. If `rslib.config.ts` sets `lib` too, the CLI stops with an error.
- The library takes the shared modules from the page of the app. An import of a file of `ui-components`, such as `ui-components/styles.css`, fails the build: [docs/plugins.md](../../docs/plugins.md) gives the reason.
- A build that fails leaves `dist/lib` as it was, because the app reads it through a link. A build that succeeds removes from `dist/lib` each file that it did not emit, also under `--watch`: the old files of an expose, or a class that left the plugin.
- `lib --watch` reads `plugin.config.ts` and `rslib.config.ts` once. A change of either file needs a new start.

## Package scripts

- `yarn build`: builds the package with Rslib.
- `yarn test`: runs the unit tests.
- `yarn check`: type-checks the package.
