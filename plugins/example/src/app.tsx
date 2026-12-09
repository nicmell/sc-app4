import { useEffect, useState } from "react";
import { connectSclang, createSclangService, statusText } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";

import styles from "./app.module.css";
import Scope from "./scope";
import Slider from "./slider";

import type { Status } from "sclang-rpc";

// One connection per page: a second connection takes the bridge from the first.
const connection = connectSclang({ url: SCLANG_RPC_URL });
const service = createSclangService(connection);

/** The page of the plugin alone: the slider, the scope, and the status of sclang. */
export default function App() {
  const [status, setStatus] = useState<Status>();
  useEffect(() => connection.onStatus(setStatus), []);
  return (
    <SclangRpcProvider service={service}>
      <div className={styles["page"]}>
        <main className={styles["main"]}>
          <Slider />
          <Scope />
        </main>
        <div role="status" className={styles["status"]}>
          {status ? statusText(status) : ""}
        </div>
      </div>
    </SclangRpcProvider>
  );
}
