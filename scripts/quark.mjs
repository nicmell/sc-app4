// Links the TauriIPC quark into the class library of sclang, or removes the link:
// npm run quark:install, npm run quark:uninstall. SCLANG overrides the path of sclang.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";
const QUARK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../quarks/TauriIPC");
const MARK = "TAURI-QUARK";

const actions = {
  // Quarks.install refuses a quark that is already linked from another folder.
  install: { code: `Quarks.uninstall("TauriIPC"); Quarks.install(${JSON.stringify(QUARK)});`, expect: QUARK },
  uninstall: { code: `Quarks.uninstall("TauriIPC");`, expect: "none" },
};

const action = actions[process.argv[2]];
if (!action) {
  console.error("uso: node scripts/quark.mjs install|uninstall");
  process.exit(2);
}

const report = `("${MARK} " ++ (Quarks.installed.detect { |q| q.name == "TauriIPC" } !? (_.localPath) ? "none")).postln;`;
const run = spawnSync(SCLANG, ["-i", "tauri"], {
  input: `${action.code}\x0c${report}\x0c0.exit\x0c`,
  encoding: "utf8",
  timeout: 120_000,
});
if (run.error) {
  console.error(`impossibile eseguire ${SCLANG}: ${run.error.message}`);
  process.exit(1);
}

const output = `${run.stdout}${run.stderr}`;
const installed = output
  .split("\n")
  .find((line) => line.startsWith(`${MARK} `))
  ?.slice(MARK.length + 1)
  .trim();
if (installed !== action.expect) {
  console.error(output.split("\n").slice(-40).join("\n"));
  console.error(`TauriIPC: atteso ${action.expect}, trovato ${installed ?? "nessun risultato"}`);
  process.exit(1);
}
console.log(installed === "none" ? "TauriIPC non è più installato" : `TauriIPC installato da ${installed}`);
