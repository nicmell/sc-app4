import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand } from "../src/command.ts";

test("dev starts the bridge unless --no-bridge", () => {
  assert.deepEqual(parseCommand(["dev"]), { name: "dev", config: undefined, bridge: true });
  assert.deepEqual(parseCommand(["dev", "--no-bridge", "--config", "a.json"]), { name: "dev", config: "a.json", bridge: false });
});

test("bridge and sclang take --config", () => {
  assert.deepEqual(parseCommand(["bridge", "--config", "a.json"]), { name: "bridge", config: "a.json" });
  assert.deepEqual(parseCommand(["sclang"]), { name: "sclang", config: undefined });
});

test("no command, or --help, is help", () => {
  assert.deepEqual(parseCommand([]), { name: "help" });
  assert.deepEqual(parseCommand(["dev", "--help"]), { name: "help" });
});

test("an unknown command or option, or --no-bridge without dev, is an error", () => {
  assert.throws(() => parseCommand(["serve"]), /unknown command serve/);
  assert.throws(() => parseCommand(["dev", "--port", "1"]), /--port/);
  assert.throws(() => parseCommand(["bridge", "--no-bridge"]), /--no-bridge goes only with dev/);
  assert.throws(() => parseCommand(["dev", "extra"]), /unexpected arguments: extra/);
});
