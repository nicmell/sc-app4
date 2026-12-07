import type { Connection, SclangClient } from "sclang-rpc";
import type { CatalogEntry } from "sclang-rpc-bridge/plugin";
import type { LoadedPlugin } from "./load";

/**
 * Evaluates the sclang code of each plugin of `plugins`, in the order of the catalog, at the first answer of each new
 * sclang: at each status ready with a pid that the page did not see yet. A new WebSocket to the same sclang runs
 * nothing. A code that fails goes to `onError`, and the next one runs anyway. Returns the function that stops it.
 */
export function evaluateMains(
  plugins: LoadedPlugin[],
  connection: Pick<Connection, "onStatus" | "ready">,
  onError: (entry: CatalogEntry, error: unknown) => void,
): () => void {
  const mains = plugins.flatMap(({ entry, definition }) => (definition.main === undefined ? [] : [{ entry, code: definition.main }]));
  if (mains.length === 0) return () => {};
  let pid: number | undefined;
  let running = Promise.resolve();
  async function evaluate(client: SclangClient) {
    for (const { entry, code } of mains) {
      try {
        await client.request("eval", { code });
      } catch (error) {
        onError(entry, error);
      }
    }
  }
  return connection.onStatus((status) => {
    const client = connection.ready();
    if (status.state !== "ready" || status.info.pid === pid || !client) return;
    pid = status.info.pid;
    running = running.then(() => evaluate(client));
  });
}
