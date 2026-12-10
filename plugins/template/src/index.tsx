import "ui-components/styles.css";
import "ui-components/fonts.css";
import "./global.css";
import { createRoot } from "react-dom/client";

import App from "./App.tsx";

// Only the index.html of the plugin loads this module: inside the app, #root is the root of the app.
const container = document.querySelector("#root");
if (!container) {
  throw new Error("the page has no #root element");
}
createRoot(container).render(<App />);
