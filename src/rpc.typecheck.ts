// Compile-time checks of the signature of rpc: npm run build type-checks them, nothing runs them.
import { rpc } from "./sclang";

export async function signatures() {
  const info = await rpc("hello");
  info.protocol satisfies 3;
  await rpc("history");
  await rpc("history", { limit: 5 });
  (await rpc("eval", { code: "1 + 2" })).ref.class satisfies string;
  // @ts-expect-error: eval needs its params
  await rpc("eval");
  // @ts-expect-error: the params must be those of the method
  await rpc("inspect", { code: "1 + 2" });
  // @ts-expect-error: unknown method
  await rpc("nope");
  (await rpc("lsp.available")) satisfies boolean;
  (await rpc("document.setCurrent", { uri: "inmemory://model/1" })).uri satisfies string;
  // @ts-expect-error: document.setCurrent needs its uri
  await rpc("document.setCurrent");
}
