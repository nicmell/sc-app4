import assert from "node:assert/strict";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { onTestFinished, test } from "@rstest/core";

import { linkPlugins } from "./plugin-folders.ts";

test("linkPlugins links each plugin, removes the link of a plugin that left plugins/, and keeps the folders and links that it did not make", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "sc-app-link-plugins-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const repository = path.join(root, "repository");
  const library = (name: string) =>
    path.join(repository, "plugins", name, "dist", "lib");
  mkdirSync(path.join(repository, "plugins", "controls"), { recursive: true });
  writeFileSync(
    path.join(repository, "plugins", "controls", "plugin.config.ts"),
    "",
  );
  // git removed the files of example, and left its ignored dist.
  mkdirSync(library("example"), { recursive: true });

  const app = path.join(root, "app");
  const plugins = path.join(app, "plugins");
  mkdirSync(path.join(plugins, "copied"), { recursive: true });
  writeFileSync(path.join(plugins, "copied", "mf-manifest.json"), "{}");
  symlinkSync(library("example"), path.join(plugins, "example"));
  const elsewhere = path.join(root, "elsewhere", "dist", "lib");
  mkdirSync(elsewhere, { recursive: true });
  symlinkSync(elsewhere, path.join(plugins, "elsewhere"));

  linkPlugins(app, repository);

  assert.equal(
    readlinkSync(path.join(plugins, "controls")),
    library("controls"),
  );
  assert.equal(
    lstatSync(path.join(plugins, "example"), { throwIfNoEntry: false }),
    undefined,
  );
  assert.ok(lstatSync(path.join(plugins, "copied")).isDirectory());
  assert.equal(readlinkSync(path.join(plugins, "elsewhere")), elsewhere);
});
