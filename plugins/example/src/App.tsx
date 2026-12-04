import { useEffect, useState } from "react";
import { statusText, type Connection, type Status } from "sclang-rpc";
import styles from "./App.module.css";
import Slider from "./Slider";

/** The page of the plugin alone: the slider, and the status of sclang. */
export default function App({ connection }: { connection: Connection }) {
  const [status, setStatus] = useState<Status>({ state: "connecting" });
  useEffect(() => connection.onStatus(setStatus), [connection]);
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <Slider />
      </main>
      <div role="status" className={styles.status}>
        {statusText(status)}
      </div>
    </div>
  );
}
