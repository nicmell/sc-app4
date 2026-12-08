// A real sclang for the tests of main.scd. It starts sclang with the RPC quark on a free UDP port, gives it a
// server on another free port with no inputs and no outputs, so that nothing sounds, and evaluates main.scd.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ObjectRef } from "sclang-rpc";
import { connectUdp, SclangClient, udpTransport } from "sclang-rpc/node";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The first value of `read` that is not undefined, read every 20 ms. */
export async function waitFor<T>(read: () => Promise<T | undefined> | T | undefined, timeout: number, what: string): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`${what} within ${timeout} ms`);
    await sleep(20);
  }
}

async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  return port;
}

function running(serverPort: number): boolean {
  return spawnSync("pgrep", ["-f", `scsynth -u ${serverPort} `]).status === 0;
}

/** One sclang, with the server ~testServer as Server.default. */
export class Example {
  readonly client: SclangClient;
  readonly serverPort: number;
  post = "";
  private readonly child: ChildProcess;

  private constructor(child: ChildProcess, client: SclangClient, serverPort: number) {
    this.child = child;
    this.client = client;
    this.serverPort = serverPort;
    const decoder = new TextDecoder();
    const output = (chunk: Buffer) => (this.post += decoder.decode(chunk, { stream: true }));
    child.stdout?.on("data", output);
    child.stderr?.on("data", output);
  }

  static async start(): Promise<Example> {
    const port = await freeUdpPort();
    const client = new SclangClient(udpTransport(await connectUdp("127.0.0.1", port)), { timeout: 10_000 });
    const child = spawn(SCLANG, ["-i", "rpc", "-u", String(port)], {
      cwd: ROOT,
      env: { ...process.env, SCLANG_RPC_PORT: String(port) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      const example = new Example(child, client, await freeUdpPort());
      await waitFor(() => client.request("hello", undefined, { timeout: 500 }).catch(() => undefined), 60_000, "no hello");
      await example.eval(
        `~testServer = Server(\\exampleTest, NetAddr("127.0.0.1", ${example.serverPort})); Server.default = ~testServer; s = ~testServer;` +
          " s.options.numInputBusChannels = 0; s.options.numOutputBusChannels = 0; nil",
      );
      return example;
    } catch (error) {
      client.close();
      child.kill("SIGKILL");
      throw error;
    }
  }

  async eval(code: string): Promise<ObjectRef> {
    return (await this.client.request("eval", { code })).ref;
  }

  /**
   * Evaluates main.scd. With `boot`, it waits for the synth of the example, then takes the busses 0 and 1 that the
   * synth writes, so that `Bus.audio` gives the tests the busses after them.
   */
  async main({ boot = true } = {}) {
    await this.eval(readFileSync(path.join(ROOT, "main.scd"), "utf8"));
    if (!boot) return;
    await waitFor(async () => ((await this.eval("~synth.notNil")).value === true ? true : undefined), 30_000, "no synth of main.scd");
    await this.eval("~synthBusses = ~synthBusses ?? { Bus.audio(s, 2) }; nil");
  }

  async [Symbol.asyncDispose]() {
    await this.eval("~testServer.quit; nil").catch(() => {});
    await waitFor(() => (running(this.serverPort) ? undefined : true), 5000, "scsynth still runs").catch(() => {
      spawnSync("pkill", ["-f", `scsynth -u ${this.serverPort} `]);
    });
    this.client.close();
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const exited = once(this.child, "exit");
    this.child.stdin?.write("0.exit\f");
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 2000);
    await exited;
    clearTimeout(timer);
  }
}
