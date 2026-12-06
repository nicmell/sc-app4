import { useEffect, useState } from "react";
import { connection } from "../connection";
import { appendOutput } from "../output";
import { fetchCatalog, loadPlugins, type LoadedPlugin } from "./load";
import { evaluateMains } from "./mains";
import { PluginSlot } from "./PluginSlot";

// The plugins load once per page: a hot update of this module would load them, and evaluate their main, again.
import.meta.webpackHot?.decline();

/** The messages of the plugins that did not load. */
const failures: string[] = [];

/** Shows `message` in the output and in the panel, with the message of `error`. */
function fail(message: string, error: unknown) {
  const failure = `${message}: ${error instanceof Error ? error.message : String(error)}`;
  failures.push(failure);
  appendOutput(`ERROR: ${failure}\n`);
}

/** The plugins of the list that the server of the app serves, at the URL that the Tauri app puts in the page. */
const plugins: Promise<LoadedPlugin[]> = (async () => {
  const url = window.__SC_APP_PLUGINS_URL__;
  if (!url) return [];
  try {
    const catalog = await fetchCatalog(url);
    return await loadPlugins(catalog, (entry, error) => fail(`the plugin ${entry.id} is not available`, error));
  } catch (error) {
    fail("the list of the plugins is not available", error);
    return [];
  }
})();

void plugins.then((loaded) =>
  evaluateMains(loaded, connection, (entry, error) => {
    const message = error instanceof Error ? error.message : String(error);
    appendOutput(`ERROR: the main of ${entry.id}: ${message.replace(/^ERROR: /, "")}\n`);
  }),
);

/** The contributions of the plugins to the panel, and the plugins that did not load. */
export default function PluginPanel() {
  const [loaded, setLoaded] = useState<LoadedPlugin[] | undefined>();
  useEffect(() => {
    let mounted = true;
    void plugins.then((value) => mounted && setLoaded(value));
    return () => {
      mounted = false;
    };
  }, []);
  if (!loaded) return null;
  return (
    <>
      {failures.map((failure) => (
        <div key={failure} role="alert" className="plugin-failure">
          {failure}
        </div>
      ))}
      <PluginSlot slot="panel" plugins={loaded} />
    </>
  );
}
