import { useEffect, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { Alert, AlertDescription } from "ui-components";

import { appendOutput } from "../output.ts";
import { started } from "../sclang.ts";

import { fetchCatalog, loadPlugins } from "./load.ts";
import { PluginSlot } from "./PluginSlot.tsx";

import type { LoadedPlugin } from "./load.ts";
import type { ReactElement } from "react";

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
  report(`${message}: ${errorMessage(error)}`);
}

/** The plugins of the list that the server of the app serves, at the URL that the Tauri app puts in the page. */
const plugins: Promise<LoadedPlugin[]> = (async () => {
  const answer = await started;
  for (const problem of answer?.problems ?? []) {
    report(problem);
  }
  const url = globalThis.__SC_APP_PLUGINS_URL__;
  if (typeof url !== "string" || url === "") {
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
export default function PluginPanel(): ReactElement | null {
  const [loaded, setLoaded] = useState<LoadedPlugin[] | undefined>();
  useEffect(() => {
    let mounted = true;
    const show = async () => {
      const value = await plugins;
      if (mounted) {
        setLoaded(value);
      }
    };
    // plugins never rejects: its failures go to the output.
    void show();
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
        <Alert key={failure} variant="destructive" className="plugin-failure">
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      ))}
      <PluginSlot slot="panel" plugins={loaded} />
    </>
  );
}
