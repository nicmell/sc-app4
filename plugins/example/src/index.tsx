import "./global.css";
import { createRoot } from "react-dom/client";
import App from "./App";

// Only the index.html of the plugin loads this module: inside the app, #root is the root of the app.
createRoot(document.getElementById("root")!).render(<App />);
