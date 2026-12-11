import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { Alert, AlertDescription } from "ui-components";

import { LayoutView } from "./LayoutView.tsx";
import { defaultLayout, registryOf } from "./registry.ts";
import { loadLayout, loadStore, setStoreAside } from "./store.ts";

import type { LoadedPlugin } from "../plugins/load.ts";
import type { LayoutData } from "./model.ts";
import type { StoredLayout } from "./store.ts";
import type { ReactElement } from "react";
import "./layout.css";

// The layout loads once per page: a hot update of this module would load it again.
import.meta.webpackHot?.decline();

/** The layout of layout.json, read once per page. */
const stored: Promise<StoredLayout> = (async () => {
  try {
    return await loadLayout({
      load: async () => await loadStore("layout"),
      setAside: async () => {
        await setStoreAside("layout");
      },
    });
  } catch (error) {
    return {
      layout: null,
      error: `the layout is not available: ${errorMessage(error)}`,
    };
  }
})();

/** The panel of the layout: the stored layout, else the default layout of `plugins`. */
export function LayoutPanel({
  plugins,
}: {
  readonly plugins: LoadedPlugin[];
}): ReactElement | null {
  const registry = useMemo(() => registryOf(plugins), [plugins]);
  const [state, setState] = useState<{
    data: LayoutData;
    error: string | undefined;
  }>();
  useEffect(() => {
    let mounted = true;
    const show = async () => {
      const { layout, error } = await stored;
      if (mounted) {
        setState({ data: layout ?? defaultLayout(registry), error });
      }
    };
    // stored never rejects: its failure is its error.
    void show();
    return () => {
      mounted = false;
    };
  }, [registry]);
  if (!state) {
    return null;
  }
  return (
    <div className="layout-panel">
      {state.error === undefined ? null : (
        <Alert variant="destructive" className="plugin-failure">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <div className="layout-body">
        <div className="layout-canvas">
          <LayoutView data={state.data} registry={registry} />
        </div>
      </div>
    </div>
  );
}
