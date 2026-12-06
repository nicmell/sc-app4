import type { Connection, SclangClient } from "sclang-rpc";
import type { CatalogEntry } from "sclang-rpc-bridge/plugin";
import type { LoadedPlugin } from "./load";

/** The first client of `connection` that sclang answers. */
function firstClient(connection: Connection): Promise<SclangClient> {
  return new Promise((resolve) => {
    let found = false;
    let stop: (() => void) | undefined;
    stop = connection.onClient((client) => {
      if (!client || found) return;
      found = true;
      resolve(client);
      stop?.();
    });
    // onClient calls the listener before it returns stop, so a client of now stops the listener here.
    if (found) stop();
  });
}

/**
 * Evaluates the sclang code of each plugin of `plugins` once, in the order of the catalog, with the first client of
 * `connection` that sclang answers. A code that fails goes to `onError`, and the next one runs anyway.
 */
export async function evaluateMains(
  plugins: LoadedPlugin[],
  connection: Connection,
  onError: (entry: CatalogEntry, error: unknown) => void,
): Promise<void> {
  const mains = plugins.flatMap(({ entry, definition }) => (definition.main === undefined ? [] : [{ entry, code: definition.main }]));
  if (mains.length === 0) return;
  const client = await firstClient(connection);
  for (const { entry, code } of mains) {
    try {
      await client.request("eval", { code });
    } catch (error) {
      onError(entry, error);
    }
  }
}
