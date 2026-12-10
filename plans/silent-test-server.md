# Plan: a silent test server, whatever startup.scd sets

## Context

On 2026-12-10, during the split of the example (PR #57), the sclang tests and the flows of run-sc-app played the sine aloud. The fixtures set the busses of the inputs and the outputs of the test server to 0 in `*initClass`. Then `Main:startup` sets `s` to `Server.default`, the test server. It runs `startup.scd`, and only then `StartUp.run`, where `ControlsSine` boots the server. The `startup.scd` of the user sets `s.options.numInputBusChannels = 2` and `s.options.numOutputBusChannels = 2`. So scsynth started with `-i 2 -o 2`, and JACK connected its outputs to the speakers.

On 2026-12-10 the user chose option A: each fixture class becomes a subclass of `Server`, whose `boot` sets those busses to 0 again.

Measured on `main` at 3ee2fb9, with SuperCollider 3.14.1:

- `Server:boot` takes `| startAliveThread = true, recover = false, onFailure |`. `waitForBoot` calls `this.boot(onFailure: true)`, with a keyword. When a server already answers on the port, `boot` quits it and calls `this.boot` again.
- `bootServerApp` builds the command line of scsynth from `options.asOptionsString`, after that ping. `asOptionsString` always writes `-i <n>` and `-o <n>`.
- `DefaultLibrary/Main.sc`: `interpreter.s = Server.default`, then `this.platform.startup`, which runs `startup.scd`, then `StartUp.run`.
- No test of `packages/sclang-rpc` boots a server. Only the sclang tests of `controls` and `displays` boot one, and the flows of run-sc-app with the fixture of `controls`.

## The change

The same change in `plugins/controls/test/fixtures/ControlsTestServer.sc` and `plugins/displays/test/fixtures/DisplaysTestServer.sc`:

- The class becomes `ControlsTestServer : Server`, and `DisplaysTestServer : Server`. Its `*initClass` makes the server with `this.new(...)` and sets `Server.default`, as now.
- `Class.initClassTree(Server)` goes: sclang inits a class after its superclass.
- `boot` takes the arguments of `Server:boot`, sets `options.numInputBusChannels` and `options.numOutputBusChannels` to 0, and calls `super.boot` with the same arguments. So every boot of the server has no inputs and no outputs: the first one, `waitForBoot`, and a boot after `s.quit`.
- The comment of the class gives the trap of `startup.scd` in one sentence, as the reason for `boot`.

## Tests

Each test names its bug, and comes before the change. Both read the command line of the scsynth of the test. A new method `scsynthCommand()` of `Sclang`, in each copy of `test/harness.ts`, returns the line of `ps` with `scsynth -u <serverPort> `.

- `plugins/displays/test/scope.test.ts`: "the test server boots with no inputs and no outputs, whatever the options of s ask for". The test sets 2 and 2 on `s.options`, as a `startup.scd` does, then calls `booted()`. Bug: a `startup.scd` gives the test server its outputs back, and the tests play aloud.
- `plugins/controls/test/synth.test.ts`: the same check after the boot of `ControlsSine`, then after `s.quit`, 2 and 2 on `s.options`, and `s.boot`. Bug: the same, in the fixture of `controls`.
- On this machine, the `startup.scd` of the user already asks for two outputs. So in the red run of the test of `controls`, the sine plays for one or two seconds, until the test quits the server. The red run of `displays` plays nothing.

## Docs

- `docs/plugins.md`: the bullet of the fixtures says that a `startup.scd` cannot give their server inputs or outputs. The warning about `startup.scd` goes.
- `.claude/skills/run-sc-app/SKILL.md`: the gotcha about `startup.scd` goes, with its two pointers.
- `plans/silent-test-server.md`: this plan, with a "Done" section at the end.
- After the merge, I update the memory `sclang-flow-traps`.

## Workflow

- Branch `fix/silent-test-server` from `main` at 3ee2fb9, in my worktree `<scratchpad>/split-example`. Its installs and the packages are ready.
- Step 0: this plan, as `plans/silent-test-server.md`, in one commit.
- Step 1: the two tests, red, then the change, green, in one commit. Checks: `yarn test:sclang`, `sclang-lint` on the two fixtures, and the hook.
- Step 2: the flow "Plugins in the page of the app" with the real sclang, once. Its log shows no `JackDriver: connected  SuperCollider:out_1`, and `ps` shows `-i 0 -o 0`. Then the docs, in one commit.
- Step 3: `nick-rules:reviewer` reviews the branch, I fix what it finds, push, open the PR against `main`, and stop for your merge.
- Before each run, I read `ps` and `memory_pressure -Q`, time it, and add the numbers to `build-timings.md`. I stop only processes that I started.

## Done

Measured on 2026-12-10, on this branch:

- The red runs: the test of `displays` read `-i 2 -o 2` in the command line of scsynth, and the test of `controls` failed on the boot of `ControlsSine`. The startup.scd of the user gave both servers two busses of each.
- With the change, both tests pass. `yarn test:sclang` passes 38 tests of `sclang-rpc`, 4 in `controls` and 11 in `displays`, and leaves no scsynth.
- The flow "Plugins in the page of the app" shows the five widgets, and the fader goes to 220 Hz. Its log shows the JACK client of scsynth, and no connection of an output.
- The test server now has no outputs on this machine too, so the scope of the flow shows one channel: the sine takes 17 rows of 212. The 18 rows of the skill came from two channels.

What changed against the text above:

- `*initClass` no longer sets the busses to 0, because `boot` does it, and nothing reads them before the first boot.
- The comments of the fixtures point at `docs/plugins.md`, which holds the reasons of the class: the silence and the free port 57110.
- The review found that the tests depended on the order of the flags of scsynth. They now look for `-i 0` and `-o 0` apart.
