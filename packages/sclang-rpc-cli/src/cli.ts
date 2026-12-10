import { parseArgs } from "node:util";

import { errorMessage } from "sclang-rpc";

import { buildLibrary, buildPage, startDev } from "./commands.ts";
import { runSclang } from "./sclang.ts";

const USAGE = `usage: sclang-rpc-cli <command>

Builds the plugin of sc-app in the current folder.

  dev            the page alone on the dev server, and the bridge of bridge.config.json
  build          the page alone, as static files, in the folder that rsbuild.config.ts names
  lib [--watch]  the library for the app in dist/lib, and again at each change with --watch
  sclang [args]  sclang -i rpc in this terminal, on the UDP port of bridge.config.json, with the include paths
                 of plugin.config.ts, then args`;

type Command =
  | { name: "dev" }
  | { name: "build" }
  | { name: "lib"; watch: boolean }
  | { name: "sclang"; args: string[] }
  | { name: "help" };

/** The command of `args`, the arguments after sclang-rpc-cli. Throws on a command or a flag that it does not know. */
function parseCommand(args: string[]): Command {
  // The arguments after sclang are those of sclang, which parseArgs would refuse.
  if (args[0] === "sclang") {
    return { name: "sclang", args: args.slice(1) };
  }
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      watch: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help === true) {
    return { name: "help" };
  }
  const [name, ...rest] = positionals;
  if (rest.length > 0) {
    throw new Error(`unexpected arguments: ${rest.join(" ")}`);
  }
  if (values.watch === true && name !== "lib") {
    throw new Error("--watch goes only with lib");
  }
  switch (name) {
    case "dev":
    case "build": {
      return { name };
    }
    case "lib": {
      return { name, watch: values.watch === true };
    }
    case undefined: {
      throw new Error("the command is missing");
    }
    default: {
      throw new Error(`unknown command ${name}`);
    }
  }
}

/** Runs `close`, then ends the process. */
async function stop(close: () => Promise<void>): Promise<void> {
  await close();
  process.exit(0);
}

/** Closes what `close` closes on SIGINT and SIGTERM, then ends the process. */
function closeOnSignal(close: () => Promise<void>): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      // A failure to close ends the process with that error.
      void stop(close);
    });
  }
}

let command: Command;
try {
  command = parseCommand(process.argv.slice(2));
} catch (error) {
  console.error(`${errorMessage(error)}\n\n${USAGE}`);
  process.exit(2);
}

const root = process.cwd();
try {
  switch (command.name) {
    case "help": {
      console.log(USAGE);
      break;
    }
    case "dev": {
      const dev = await startDev(root);
      closeOnSignal(dev.close);
      break;
    }
    case "build": {
      await buildPage(root);
      break;
    }
    case "sclang": {
      process.exitCode = await runSclang(root, command.args);
      break;
    }
    case "lib": {
      const library = await buildLibrary(root, { watch: command.watch });
      if (command.watch) {
        closeOnSignal(library.close);
      }
      break;
    }
  }
} catch (error) {
  console.error(errorMessage(error));
  process.exit(1);
}
