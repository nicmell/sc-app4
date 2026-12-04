import { parseArgs } from "node:util";

export const USAGE = `usage: sclang-rpc-bridge <command> [--config <file>]

  dev [--no-bridge]  the bridge and the Rsbuild dev server of the plugin in this folder
  bridge             the bridge alone
  sclang             sclang -i rpc on the UDP port of the configuration

--config names the configuration file, by default sclang-rpc-bridge.json in this folder.`;

export type Command =
  | { name: "dev"; config?: string; bridge: boolean }
  | { name: "bridge"; config?: string }
  | { name: "sclang"; config?: string }
  | { name: "help" };

/** The command of the arguments after `sclang-rpc-bridge`. Throws on a command or an option it does not know. */
export function parseCommand(args: string[]): Command {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { config: { type: "string" }, "no-bridge": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [name, ...rest] = positionals;
  if (values.help || name === undefined) return { name: "help" };
  if (rest.length > 0) throw new Error(`unexpected arguments: ${rest.join(" ")}`);
  if (values["no-bridge"] && name !== "dev") throw new Error("--no-bridge goes only with dev");
  switch (name) {
    case "dev":
      return { name, config: values.config, bridge: !values["no-bridge"] };
    case "bridge":
    case "sclang":
      return { name, config: values.config };
    default:
      throw new Error(`unknown command ${name}`);
  }
}
