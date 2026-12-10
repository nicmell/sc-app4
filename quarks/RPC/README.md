# RPC

RPC is a quark that connects sclang to a client such as sc-app, an IDE for SuperCollider. A client sends JSON-RPC 2.0 requests to the language port of sclang, over UDP, directly or through a bridge. RPC answers them: it evaluates code, inspects objects and serves the LanguageServer quark.

## Install

From the sc-app repository, run `yarn quark:install`. In sclang, `Quarks.install("<path of this folder>")` does the same. Both commands link this folder in the class library, so every change takes effect at the next start of sclang.

Do not install RPC together with the API quark (crucialfelix/API). Both define a class named `API`, and sclang then stops the compile of the class library, also in the SC IDE.

The RPC classes are in `classes/`, which sclang compiles with any IDE, or with none. The documents of the editor and the language server are in `scide_rpc/`. sclang compiles that folder only with `-i rpc`, so they need it.

## Use

RPC starts in every sclang that has it installed. In the sc-app repository, the app starts sclang with `-i rpc` on the UDP port of its configuration, and with the include paths of its plugins. `yarn sclang <id>` does the same for one plugin, such as `yarn sclang controls`.

- RPC answers every request at the address of that request, with the OSC message `/rpc` and the JSON as a string, one per datagram. It sends notifications to the address of the last request.
- A quark, or a folder of `--include-path`, adds methods with an `apis/<namespace>.rpc.scd` file. Code in sclang can also add them with `API.add` or `API.addAll`. `RPC.sendMsg` sends an OSC message of its own to the last client.
- A request is the OSC message `/rpc` with the JSON as a blob. RPC answers nothing to a `/rpc` message with a string, such as a response of another RPC.
- There is no connection, so RPC posts nothing while no client sends requests.
- The app and `yarn sclang` also set `SCLANG_RPC_PORT` to the port of `-u`. If that port is busy, sclang takes the next free port, and RPC posts an error, because the bridge cannot reach sclang. The app checks the port first, and does not start sclang on a busy port.
- Without `-i rpc`, the methods of documents and of the language server answer with an error, and `lsp.available` answers false.
- `RPC.stop` stops the answers, and `RPC.start` starts them again.

Warning: RPC checks neither a token nor the sender of a request, and sclang listens on every network interface. If another machine can reach the language port of sclang, it can run any code with `eval`.

## Requirements

SuperCollider 3.14 or later. The LanguageServer quark is optional: without it, the editor works without completion and help.
