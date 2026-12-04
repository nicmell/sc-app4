import { parseArgs } from "node:util";

export const USAGE = `usage: sclang-rpc-bridge <command>

  dev [--no-bridge]  the bridge and the Rsbuild dev server of the plugin in this folder
  bridge             the bridge alone
  sclang             sclang -i rpc on the UDP port of the plugin

The settings come from the options of pluginSclangRpc in the rsbuild.config.ts of this folder.`;

export type Command = { name: "dev"; bridge: boolean } | { name: "bridge" } | { name: "sclang" } | { name: "help" };

/** The command of the arguments after `sclang-rpc-bridge`. Throws on a command or an option it does not know. */
export function parseCommand(args: string[]): Command {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { "no-bridge": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [name, ...rest] = positionals;
  if (values.help || name === undefined) return { name: "help" };
  if (rest.length > 0) throw new Error(`unexpected arguments: ${rest.join(" ")}`);
  if (values["no-bridge"] && name !== "dev") throw new Error("--no-bridge goes only with dev");
  switch (name) {
    case "dev":
      return { name, bridge: !values["no-bridge"] };
    case "bridge":
    case "sclang":
      return { name };
    default:
      throw new Error(`unknown command ${name}`);
  }
}
