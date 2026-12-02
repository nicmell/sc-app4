import { useEffect, useState } from "react";
import CodeEditor, { DOCUMENT_URI } from "./CodeEditor";
import { startLanguageClient } from "./lsp";
import PostWindow from "./PostWindow";
import { attach, type Status } from "./sclang";
import "./App.css";

const POST_LIMIT = 200_000;

function statusText(status: Status): string {
  switch (status.state) {
    case "starting":
      return "sclang: avvio…";
    case "ready":
      return `sclang ${status.version} · UDP ${status.langPort}`;
    case "exited":
      return `sclang terminato (codice ${status.code ?? "?"})`;
    case "failed":
      return `errore: ${status.message}`;
  }
}

export default function App() {
  const [post, setPost] = useState("");
  const [status, setStatus] = useState<Status>({ state: "starting" });

  useEffect(() => {
    // StrictMode runs this effect twice in development: events of the first channel are dropped.
    let active = true;
    attach((event) => {
      if (!active) return;
      if (event.type === "post") setPost((text) => (text + event.text).slice(-POST_LIMIT));
      else if (event.type === "status") setStatus(event.status);
    }).catch((error) => {
      if (active) setStatus({ state: "failed", message: String(error) });
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (status.state === "ready") startLanguageClient(DOCUMENT_URI);
  }, [status.state]);

  return (
    <div className="app">
      <div className="editor">
        <CodeEditor />
      </div>
      <PostWindow text={post} />
      <div className="status">{statusText(status)}</div>
    </div>
  );
}
