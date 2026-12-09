// Compile-time checks of the signatures of the client: tsc checks them, nothing runs them.
import type { SclangClient } from "../src/client.ts";
import type { OscArgument } from "../src/codec.ts";
import type { Json } from "../src/protocol.ts";

export async function signatures(client: SclangClient): Promise<void> {
  const hello = await client.request("hello");
  hello.protocol satisfies 7;
  await client.request("history");
  await client.request("history", { limit: 5 });
  const evaluated = await client.request("eval", { code: "1 + 2" });
  evaluated.ref.class satisfies string;
  await client.request("eval", { code: "1 + 2" }, { timeout: Infinity });
  // @ts-expect-error: eval needs its params
  await client.request("eval");
  // @ts-expect-error: the params must be those of the method
  await client.request("inspect", { code: "1 + 2" });
  // @ts-expect-error: unknown method
  await client.request("nope");
  (await client.request("lsp.available")) satisfies boolean;
  const current = await client.request("document.setCurrent", {
    uri: "inmemory://model/1",
  });
  current.uri satisfies string;
  // @ts-expect-error: document.setCurrent needs its uri
  await client.request("document.setCurrent");
  await client.request("subscribe", {
    target: { env: "freq" },
    selector: "getSynchronous",
    dt: 0.1,
  });
  // @ts-expect-error: args need a selector
  await client.request("subscribe", {
    target: { env: "freq" },
    args: [{ int: 1 }],
  });
  client.on("changed", (params) => params.subscription satisfies string);
  // @ts-expect-error: unknown notification
  client.on("nope", () => undefined);
  (await client.call("example.scope", { index: 2 })) satisfies Json;
  client.onOsc("/example/scope", (args) => args satisfies OscArgument[]);
}
