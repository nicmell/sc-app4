import { useEffect, useState } from "react";

import { appendOutput } from "../output";
import { started } from "../sclang";

import { fetchCatalog, loadPlugins } from "./load";
import { PluginSlot } from "./plugin-slot";

import type { LoadedPlugin } from "./load";

// The plugins load once per page: a hot update of this module would load them again.
import.meta.webpackHot?.decline();

/** The messages of the plugins that did not load, and of the sclang code that sclang did not get. */
const failures: string[] = [];

/** Shows `failure` in the output and in the panel. */
function report(failure: string) {
  failures.push(failure);
  appendOutput(`ERROR: ${failure}\n`);
}

/** Shows `message` in the output and in the panel, with the message of `error`. */
function fail(message: string, error: unknown) {
  report(
    `${message}: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/** The plugins of the list that the server of the app serves, at the URL that the Tauri app puts in the page. */
const plugins: Promise<LoadedPlugin[]> = (async () => {
  for (const problem of (await started)?.problems ?? []) {
    report(problem);
  }
  const url = window.__SC_APP_PLUGINS_URL__;
  if (!url) {
    return [];
  }
  try {
    const catalog = await fetchCatalog(url);
    return await loadPlugins(catalog, (entry, error) => {
      fail(`the plugin ${entry.id} is not available`, error);
    });
  } catch (error) {
    fail("the list of the plugins is not available", error);
    return [];
  }
})();

/** The widgets of the plugins to the panel, and the plugins that did not load. */
export default function PluginPanel() {
  const [loaded, setLoaded] = useState<LoadedPlugin[] | undefined>();
  useEffect(() => {
    let mounted = true;
    void plugins.then((value) => mounted && setLoaded(value));
    return () => {
      mounted = false;
    };
  }, []);
  if (!loaded) {
    return null;
  }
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
