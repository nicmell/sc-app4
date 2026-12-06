import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand } from "../src/command.ts";

test("dev starts the bridge unless --no-bridge", () => {
  assert.deepEqual(parseCommand(["dev"]), { name: "dev", bridge: true });
  assert.deepEqual(parseCommand(["dev", "--no-bridge"]), { name: "dev", bridge: false });
});

test("build --app builds the library, into an app directory with --app-dir, and again at each change with --watch", () => {
  assert.deepEqual(parseCommand(["build", "--app"]), { name: "build", appDir: undefined, watch: false });
  assert.deepEqual(parseCommand(["build", "--app", "--app-dir", "../app", "--watch"]), { name: "build", appDir: "../app", watch: true });
});

test("build without --app, or --app, --app-dir or --watch without build, is an error", () => {
  assert.throws(() => parseCommand(["build"]), /build needs --app/);
  assert.throws(() => parseCommand(["build", "--app", "--app-dir", ""]), /--app-dir needs a folder/);
  assert.throws(() => parseCommand(["dev", "--watch"]), /--app, --app-dir and --watch go only with build/);
  assert.throws(() => parseCommand(["bridge", "--app-dir", "app"]), /--app, --app-dir and --watch go only with build/);
});

test("bridge and sclang take no option", () => {
  assert.deepEqual(parseCommand(["bridge"]), { name: "bridge" });
  assert.deepEqual(parseCommand(["sclang"]), { name: "sclang" });
});

test("no command, or --help, is help", () => {
  assert.deepEqual(parseCommand([]), { name: "help" });
  assert.deepEqual(parseCommand(["dev", "--help"]), { name: "help" });
});

test("an unknown command or option, or --no-bridge without dev, is an error", () => {
  assert.throws(() => parseCommand(["serve"]), /unknown command serve/);
  assert.throws(() => parseCommand(["bridge", "--config", "a.json"]), /--config/);
  assert.throws(() => parseCommand(["bridge", "--no-bridge"]), /--no-bridge goes only with dev/);
  assert.throws(() => parseCommand(["dev", "extra"]), /unexpected arguments: extra/);
});
