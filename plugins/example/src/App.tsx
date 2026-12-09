import { useEffect, useState } from "react";
import {
  connectSclang,
  createSclangService,
  statusLight,
  statusText,
} from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";
import { StatusBar } from "ui-components";

import styles from "./App.module.css";
import Freq from "./Freq.tsx";
import Gate from "./Gate.tsx";
import Pan from "./Pan.tsx";
import Scope from "./Scope.tsx";

import type { ReactElement } from "react";
import type { Status } from "sclang-rpc";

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
