import { statusText } from "sclang-rpc";
import { useSclangStatus } from "sclang-rpc/react";
import styles from "./App.module.css";
import Slider from "./Slider";

/** The page of the plugin alone: the slider, and the status of sclang. */
export default function App() {
  const status = useSclangStatus();
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <Slider />
      </main>
      <div role="status" className={styles.status}>
        {status ? statusText(status) : ""}
      </div>
    </div>
  );
}
