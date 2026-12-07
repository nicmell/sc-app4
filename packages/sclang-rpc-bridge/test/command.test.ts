import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand } from "../src/command.ts";

test("dev starts the bridge unless --frontend-only", () => {
  assert.deepEqual(parseCommand(["dev"]), { name: "dev", bridge: true });
  assert.deepEqual(parseCommand(["dev", "--frontend-only"]), { name: "dev", bridge: false });
});

test("build builds the page and its server, or only the page with --frontend-only", () => {
  assert.deepEqual(parseCommand(["build"]), { name: "build", server: true });
  assert.deepEqual(parseCommand(["build", "--frontend-only"]), { name: "build", server: false });
});

test("lib builds the library, and again at each change with --watch", () => {
  assert.deepEqual(parseCommand(["lib"]), { name: "lib", watch: false });
  assert.deepEqual(parseCommand(["lib", "--watch"]), { name: "lib", watch: true });
});

test("sclang takes no option, and bridge is no command", () => {
  assert.deepEqual(parseCommand(["sclang"]), { name: "sclang" });
  assert.throws(() => parseCommand(["bridge"]), /unknown command bridge/);
});

test("no command, or --help, is help", () => {
  assert.deepEqual(parseCommand([]), { name: "help" });
  assert.deepEqual(parseCommand(["dev", "--help"]), { name: "help" });
});

test("an unknown command or option, or an option of another command, is an error", () => {
  assert.throws(() => parseCommand(["serve"]), /unknown command serve/);
  assert.throws(() => parseCommand(["bridge", "--config", "a.json"]), /--config/);
  assert.throws(() => parseCommand(["dev", "--no-bridge"]), /--no-bridge/);
  assert.throws(() => parseCommand(["lib", "--frontend-only"]), /--frontend-only goes only with dev and build/);
  assert.throws(() => parseCommand(["dev", "--watch"]), /--watch goes only with lib/);
  assert.throws(() => parseCommand(["dev", "extra"]), /unexpected arguments: extra/);
});
