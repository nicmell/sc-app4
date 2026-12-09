# Review of the Rstest and Yarn branches

## Context

On 2026-12-09, after the merge of PR #48, the user asked for a full review of the work of the session. The fixes go on a new branch. The work was PR #47, the switch to Rstest (`9b5a267..4cddaf3`), and PR #48, the switch to Yarn 4 (`e746331..a6e340e`). Two reviewer agents read one PR each. Each finding below was checked again on this branch before its fix.

Other sessions worked in the main checkout at the same time, and its untracked skills made `prettier --check .` fail. So the branch was finished in a separate worktree.

## PR #47: Rstest

1. The cut removed the only test of the guard of `pluginLibrary` on the target `web`. The plan said that only an error message changes. But without the guard, the build succeeds and drops the CSS.
   - Measured with the guard removed: the library of the default target, `node`, had no CSS rule. Its `index.js` had 905 bytes, against 14,390 for the target `web`.
   - Fix: the test "a library without the web target fails to build, instead of leaving out its CSS". Without the guard, the test fails.
2. The cut removed the check that `unreachable` reaches its listeners, and no other test covers it. Without the dispatch, the page stays ready after sclang goes away.
   - Fix: the assertion goes back into the test of `unreachable`. If the client stops dispatching the notification, the test fails.
3. The project `sclang` of the example ran in happy-dom, because rstack gives each inline project the environment of `define.app()`.
   - Measured with a probe test: `window` was an object, with the user agent of happy-dom.
   - Fix: `testEnvironment: "node"`. The probe then found no `window`, and the 11 tests pass.
4. `docs/development.md` named an override of happy-dom, which PR #48 removed. Fix: one bullet in the traps of the tests, with the reason for 21.0.4 and what Yarn does with the peer.
5. The comment of `conditionNames` in `packages/sclang-rpc-bridge/rstest.config.ts` repeated `docs/development.md`. Fix: a pointer to the docs.

Not taken: the guard of `callerName`, whose test the cut also removed. Without that guard, the page throws at its load, so the error still shows.

## PR #48: Yarn

1. To use free ports, the skill run-sc-app started the bridge with `yarn workspace sclang-rpc-bridge dev -- --ws-port W`. Yarn gives the `--` to the script, so the bridge stopped with `Unexpected argument '--ws-port'`.
   - Measured: with the `--`, nothing listened on the port. Without it, the bridge listened.
   - Fix: no `--` in the skill, and the trap in the Yarn notes of `docs/development.md`.
2. The rule `.yarn/` of `.gitignore` also hid `.yarn/patches` and `.yarn/plugins`. If someone runs `yarn patch-commit`, the commit misses the patch, and the install of a fresh clone fails.
   - Fix: `**/.yarn/*`, then `!**/.yarn/patches` and `!**/.yarn/plugins`.
   - The `**/` keeps the install state of the example ignored. `.yarn/*` alone applies only at the root, as `git status` showed.
3. `docs/development.md` said that `yarn audit` runs three audits. But the script chains them with `&&`, and `yarn npm audit` exits with 1 on any advisory, as measured on the root. So while the root has advisories, the example and the crates get no audit. The behavior is older than PR #48. Fix: the docs say so.
4. Text that still named npm: `.git-blame-ignore-revs` named `prepare`, `plans/roadmap.md` named `npm run tauri`, and `docs/architecture.md` named `file:` links.

Not in the repo: the workspace of RustRover sets npm as its package manager, and runs `npm.tauri dev`. npm sets no `$PROJECT_CWD`, so `SC_APP_DIR` becomes `/appdir`, and `dev-tauri.ts` cannot create its folder. The fix is the package manager of RustRover: Yarn.

## Verification

- `yarn test`: 82 and 10 tests pass.
- `yarn --cwd plugins/example test:sclang`: 11 tests pass in `node`, in 37 s.
- `yarn check` passes in the hook of each commit.
