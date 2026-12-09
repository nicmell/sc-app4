import { useEffect, useState } from "react";
import { connectSclang, createSclangService } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";
import { StatusBar } from "ui-components";

import styles from "./App.module.css";
import Freq from "./Freq.tsx";
import Gate from "./Gate.tsx";
import Pan from "./Pan.tsx";
import Scope from "./Scope.tsx";

import type { ReactElement } from "react";
import type { Status } from "sclang-rpc";
import type { StatusLight } from "ui-components";

/** The text of the status bar for `status`. */
function statusText(status: Status): string {
  switch (status.state) {
    case "connecting":
      return "sclang: connecting…";
    case "ready":
      return `sclang ${status.info.version} · UDP ${status.info.langPort}`;
    case "sclang-gone":
      return "sclang is not connected";
    case "bridge-gone":
      return `cannot reach the bridge at ${status.url}`;
    case "replaced":
      return "another window took the bridge: reload to take it back";
    case "failed":
      return `error: ${status.message}`;
  }
}

/** The light of the status bar for `status`: on while sclang answers, waiting while the page connects, else error. */
function statusLight(status: Status): StatusLight {
  switch (status.state) {
    case "ready":
      return "on";
    case "connecting":
      return "waiting";
    case "sclang-gone":
    case "bridge-gone":
    case "replaced":
    case "failed":
      return "error";
  }
}

// One connection per page: a second connection takes the bridge from the first.
const connection = connectSclang({ url: SCLANG_RPC_URL });
const service = createSclangService(connection);

/** The page of the plugin alone: the controls of the synth, the scope, and the status of sclang. */
export default function App(): ReactElement {
  const [status, setStatus] = useState<Status>();
  useEffect(() => connection.onStatus(setStatus), []);
  return (
    <SclangRpcProvider service={service}>
      <div className={styles["page"]}>
        <main className={styles["main"]}>
          <Freq />
          <Pan />
          <Gate />
          <Scope />
        </main>
        <StatusBar
          className={styles["status"]}
          light={status ? statusLight(status) : "waiting"}
        >
          {status ? statusText(status) : ""}
        </StatusBar>
      </div>
    </SclangRpcProvider>
  );
}
