import { useEffect, useState } from "react";
import type { ParcelProps } from "sc-app-plugin";

/** Whether sclang answers, as the plugin sees it through the app. */
export default function Ready({ host }: ParcelProps) {
  const [ready, setReady] = useState(false);
  useEffect(() => host.sclang.onReady(setReady), [host]);
  return <p className="ready">{ready ? "sclang answers the example plugin" : "the example plugin waits for sclang"}</p>;
}
