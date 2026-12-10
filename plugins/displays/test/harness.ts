// A real sclang for the tests of the sclang code of displays. It starts sclang with the RPC quark on a free UDP
// port, and with the include paths of displays and of test/fixtures. Its Server.default runs on another free port
// with no inputs and no outputs, as the class of test/fixtures says.
import { spawn, spawnSync } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { connectUdp, SclangClient, udpTransport } from "sclang-rpc/node";

import type { ChildProcess } from "node:child_process";
import type { ObjectRef, Scalar } from "sclang-rpc";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCLANG = process.env["SCLANG"] ?? "sclang";

export async function sleep(ms: number): Promise<void> {
  await delay(ms);
}

/** The first value of `read` that is not undefined, read every 20 ms. */
export async function waitFor<T>(
  read: () => Promise<T | undefined> | T | undefined,
  timeout: number,
  what: string,
): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`${what} within ${timeout} ms`);
    }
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

/** One sclang, with the server of DisplaysTestServer as Server.default. */
export class Sclang {
  readonly client: SclangClient;
  readonly serverPort: number;
  post = "";
  private readonly child: ChildProcess;

  private constructor(
    child: ChildProcess,
    client: SclangClient,
    serverPort: number,
  ) {
    this.child = child;
    this.client = client;
    this.serverPort = serverPort;
    const decoder = new TextDecoder();
    const output = (chunk: Buffer) => {
      this.post += decoder.decode(chunk, { stream: true });
    };
    child.stdout?.on("data", output);
    child.stderr?.on("data", output);
  }

  static async start(): Promise<Sclang> {
    const port = await freeUdpPort();
    const serverPort = await freeUdpPort();
    const client = new SclangClient(
      udpTransport(await connectUdp("127.0.0.1", port)),
      { timeout: 10_000 },
    );
    const includePaths = [
      path.join(ROOT, "sclang"),
      path.join(ROOT, "test/fixtures"),
    ].flatMap((folder) => ["--include-path", folder]);
    const child = spawn(
      SCLANG,
      ["-i", "rpc", "-u", String(port), ...includePaths],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          SCLANG_RPC_PORT: String(port),
          SC_APP_TEST_SERVER_PORT: String(serverPort),
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    try {
      const sclang = new Sclang(child, client, serverPort);
      await waitFor(
        async () =>
          await client
            .request("hello", undefined, { timeout: 500 })
            .catch(() => undefined),
        60_000,
        "no hello",
      );
      return sclang;
    } catch (error) {
      client.close();
      child.kill("SIGKILL");
      throw error;
    }
  }

  /** The number that `code` evaluates to. Throws if it is not a number. */
  async evalNumber(code: string): Promise<number> {
    const { value } = await this.eval(code);
    if (typeof value !== "number") {
      throw new TypeError(
        `${code} gives ${JSON.stringify(value)}, not a number`,
      );
    }
    return value;
  }

  async eval(code: string): Promise<ObjectRef> {
    const { ref } = await this.client.request("eval", { code });
    return ref;
  }

  /** The value of the result of `code`: a scalar, or undefined for any other object. */
  async value(code: string): Promise<Scalar | undefined> {
    const { value } = await this.eval(code);
    return value;
  }

  /** The command line of the scsynth of the test server, or undefined while none runs. */
  scsynthCommand(): string | undefined {
    const { stdout } = spawnSync("ps", ["-axo", "args="], { encoding: "utf8" });
    return stdout
      .split("\n")
      .find((line) => line.includes(`scsynth -u ${this.serverPort} `));
  }

  /** Boots Server.default, the server of DisplaysTestServer, and waits for the end of the boot. */
  async booted(): Promise<void> {
    await this.eval("s.waitForBoot { ~booted = true }; nil");
    await waitFor(
      async () => ((await this.value("~booted")) === true ? true : undefined),
      30_000,
      "no boot of the server",
    );
  }

  async [Symbol.asyncDispose](): Promise<void> {
    try {
      await this.eval("DisplaysTestServer.server.quit; nil");
    } catch {
      // The wait below kills a server that did not quit.
    }
    await waitFor(
      () => (running(this.serverPort) ? undefined : true),
      5000,
      "scsynth still runs",
    ).catch(() => {
      spawnSync("pkill", ["-f", `scsynth -u ${this.serverPort} `]);
    });
    this.client.close();
    if (this.child.exitCode !== null || this.child.signalCode !== null) {
      return;
    }
    const exited = once(this.child, "exit");
    this.child.stdin?.write("0.exit\f");
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 2000);
    await exited;
    clearTimeout(timer);
  }
}
