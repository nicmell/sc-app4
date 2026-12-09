import "./global.css";
import { createRoot } from "react-dom/client";

import App from "./app";

// Only the index.html of the plugin loads this module: inside the app, #root is the root of the app.
createRoot(document.querySelector("#root")!).render(<App />);
