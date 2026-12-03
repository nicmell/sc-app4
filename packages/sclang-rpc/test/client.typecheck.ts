// Compile-time checks of the signatures of the client: tsc checks them, nothing runs them.
import type { SclangClient } from "../src/client.ts";

export async function signatures(client: SclangClient) {
  (await client.request("hello")).protocol satisfies 4;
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
  client.on("changed", (params) => params.subscription satisfies string);
  // @ts-expect-error: unknown notification
  client.on("nope", () => {});
}
