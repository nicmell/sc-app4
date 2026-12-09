// Links the RPC quark into the class library of sclang, or removes the link:
// npm run quark:install, npm run quark:uninstall. SCLANG overrides the path of sclang.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCLANG =
  process.env["SCLANG"] ??
  "/Applications/SuperCollider.app/Contents/MacOS/sclang";
const QUARK = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../quarks/RPC",
);
const MARK = "RPC-QUARK";

const actions = new Map([
  // Quarks.install refuses a quark that is already linked from another folder.
  [
    "install",
    {
      code: `Quarks.uninstall("RPC"); Quarks.install(${JSON.stringify(QUARK)});`,
      expect: QUARK,
    },
  ],
  ["uninstall", { code: `Quarks.uninstall("RPC");`, expect: "none" }],
]);

const action = actions.get(process.argv[2] ?? "");
if (!action) {
  console.error("usage: node scripts/quark.ts install|uninstall");
  process.exit(2);
}

const report = `("${MARK} " ++ (Quarks.installed.detect { |q| q.name == "RPC" } !? (_.localPath) ? "none")).postln;`;
const run = spawnSync(SCLANG, ["-i", "rpc"], {
  input: `${action.code}\u{C}${report}\u{C}0.exit\u{C}`,
  encoding: "utf8",
  timeout: 120_000,
});
if (run.error) {
  console.error(`cannot run ${SCLANG}: ${run.error.message}`);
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
  console.error(
    `RPC: expected ${action.expect}, found ${installed ?? "no result"}`,
  );
  process.exit(1);
}
console.log(
  installed === "none"
    ? "the RPC quark is no longer installed"
    : `the RPC quark is installed from ${installed}`,
);
