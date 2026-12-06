// sclang as VS Code runs it: sclang -i vscode on UDP $SC_APP_SCLANG_PORT (default 57120), with the LanguageServer
// quark on its own UDP ports, and no SCLANG_LSP_PORT. The script plays VS Code: it sends initialize, which also lets
// the quark run StartUp and the RPC, and answers the requests of the server with nulls. It prints the output of
// sclang, and each message that the quark sends to VS Code, until SIGINT or SIGTERM.
//   node .claude/skills/run-sc-app/vscode-sclang.mjs
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";

const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";
const PORT = process.env.SC_APP_SCLANG_PORT ?? "57120";

const freeUdpPort = async () => {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  return port;
};

const vscode = dgram.createSocket("udp4");
vscode.bind(0, "127.0.0.1");
await once(vscode, "listening");
const sclangLspPort = await freeUdpPort();
const send = (message) => {
  const json = JSON.stringify(message);
  vscode.send(Buffer.from(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`), sclangLspPort, "127.0.0.1");
};

let buffer = Buffer.alloc(0);
let initialized;
const ready = new Promise((resolve) => (initialized = resolve));
vscode.on("message", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/Content-Length: *(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
    if (buffer.length < end + 4 + length) return;
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString());
    buffer = buffer.subarray(end + 4 + length);
    console.log(`vscode got: ${message.method ?? `the response to ${message.id}`}`);
    if (message.id === 0 && !message.method) initialized();
    if (message.method && message.id !== undefined) {
      send({ jsonrpc: "2.0", id: message.id, result: (message.params?.items ?? []).map(() => null) });
    }
  }
});

const env = { ...process.env, SCLANG_LSP_ENABLE: "1", SCLANG_LSP_CLIENTPORT: String(sclangLspPort), SCLANG_LSP_SERVERPORT: String(vscode.address().port) };
delete env.SCLANG_LSP_PORT;
delete env.SCLANG_RPC_PORT;
const sclang = spawn(SCLANG, ["-i", "vscode", "-u", PORT], { env, stdio: ["pipe", "pipe", "pipe"] });
let output = "";
const post = (chunk) => {
  process.stdout.write(chunk);
  output += chunk;
};
sclang.stdout.on("data", post);
sclang.stderr.on("data", post);
sclang.on("exit", (code) => {
  console.log(`sclang exited with ${code}`);
  process.exit(code ?? 1);
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    sclang.stdin.write("0.exit\f");
    setTimeout(() => sclang.kill("SIGKILL"), 5_000).unref();
  });
}

while (!output.includes("***LSP READY***")) await new Promise((resolve) => setTimeout(resolve, 50));
const capabilities = {
  textDocument: {
    synchronization: { didSave: true }, completion: { completionItem: { snippetSupport: true } },
    hover: { contentFormat: ["markdown", "plaintext"] }, signatureHelp: {}, definition: {}, references: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true }, foldingRange: {}, codeLens: {}, formatting: {},
  },
  workspace: { configuration: true, symbol: {}, executeCommand: {} },
  window: { showDocument: { support: true } },
  supercollider: { serverStatus: {} },
};
send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { processId: null, rootUri: null, capabilities, initializationOptions: {} } });
await ready;
send({ jsonrpc: "2.0", method: "initialized", params: {} });
console.log(`VS Code initialized the language server: sclang runs the RPC on UDP ${PORT}`);
