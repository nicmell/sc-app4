import styles from "./Widget.module.css";

import type { ReactElement } from "react";

/** The widget of the template, which a new plugin replaces with its own. */
export default function Widget(): ReactElement {
  return (
    <p className={styles["widget"]}>
      A plugin starts as a copy of plugins/template: see Write a plugin in
      docs/plugins.md.
    </p>
  );
}
