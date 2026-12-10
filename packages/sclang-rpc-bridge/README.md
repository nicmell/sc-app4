# sclang-rpc-bridge

sclang-rpc-bridge is the Node bridge between one WebSocket client and the UDP port of sclang. The page of a plugin alone connects to it. `sclang-rpc-cli dev` runs the bridge next to the dev server of that page, and `yarn dev` runs it alone. [docs/bridge.md](../../docs/bridge.md) holds the contract of the bridge, with a warning about its security. The tools that build a plugin are in [sclang-rpc-cli](../sclang-rpc-cli/README.md).

The package holds:

- `src/bridge/index.ts`: the export `.`, which gives `startBridge`, the settings and `logBridge`.
- `src/bridge/bridge.ts`: the bridge, as the function `startBridge`.
- `src/bridge/settings.ts`: the settings of the bridge, their defaults and their checks.
- `src/bridge/log.ts`: `logBridge`, the lines that the bridge writes to the terminal.
- `src/bridge/server.ts`: the bridge alone, which the script `dev` runs.
- `test/bridge/`: the unit tests, with a fake sclang in UDP.

Rslib builds the package in `dist`. `sclang-rpc-cli` loads the bridge from there, under the commands of a plugin. So run `yarn build:packages` at the root of sc-app before them.

## The bridge alone

`yarn dev` runs the bridge alone, from the TypeScript sources. It starts the bridge again at each change of a source file:

```sh
yarn dev --sclang 127.0.0.1:57120 --ws-port 57131
```

- Both flags are optional, with the defaults above.
- A flag that is not valid gives the usage, and `server.ts` exits with 2.
- An error, such as a port in use, gives one line, and `server.ts` exits with 1.
- Under `yarn dev`, `node --watch` keeps running after such an exit. It runs `server.ts` again at the next change of a source file.
- SIGINT and SIGTERM close the bridge.

## Package scripts

- `yarn dev`: the bridge alone, as above.
- `yarn build`: builds the package with Rslib.
- `yarn test`: runs the unit tests.
- `yarn check`: type-checks the package.
