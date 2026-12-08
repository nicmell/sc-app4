// Compile-time checks of the signatures of the client: tsc checks them, nothing runs them.
import type { SclangClient } from "../src/client.ts";

export async function signatures(client: SclangClient) {
  (await client.request("hello")).protocol satisfies 7;
  await client.request("history");
  await client.request("history", { limit: 5 });
  (await client.request("eval", { code: "1 + 2" })).ref.class satisfies string;
  await client.request("eval", { code: "1 + 2" }, { timeout: Infinity });
  // @ts-expect-error: eval needs its params
  await client.request("eval");
  // @ts-expect-error: the params must be those of the method
  await client.request("inspect", { code: "1 + 2" });
  // @ts-expect-error: unknown method
  await client.request("nope");
  (await client.request("lsp.available")) satisfies boolean;
  (await client.request("document.setCurrent", { uri: "inmemory://model/1" })).uri satisfies string;
  // @ts-expect-error: document.setCurrent needs its uri
  await client.request("document.setCurrent");
  await client.request("subscribe", { target: { env: "freq" }, selector: "getSynchronous", dt: 0.1 });
  // @ts-expect-error: args need a selector
  await client.request("subscribe", { target: { env: "freq" }, args: [{ int: 1 }] });
  client.on("changed", (params) => params.subscription satisfies string);
  (await client.request("scope")).cycle satisfies number;
  await client.request("scope", { scope: "1", numChannels: 2, index: 4, bufsize: 4096, zoom: 2, rate: "control" });
  // @ts-expect-error: a rate is audio or control
  await client.request("scope", { rate: "fast" });
  (await client.request("unscope", { scope: "1" })).removed satisfies boolean;
  // @ts-expect-error: unscope needs the id of the scope
  await client.request("unscope");
  client.on("scope", (page) => page.data satisfies Float32Array);
  // @ts-expect-error: unknown notification
  client.on("nope", () => {});
}
