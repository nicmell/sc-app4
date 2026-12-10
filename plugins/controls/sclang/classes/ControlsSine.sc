// The sound of the plugin controls. When sclang starts, it boots Server.default and plays a sine that reads three
// control busses, which the widgets of the plugin set: its frequency ~freq, its position ~pan and its gate ~gate.
ControlsSine {
    *initClass {
        StartUp.add {
            var server = Server.default;
            server.waitForBoot {
                SynthDef(\controlsSine, { |freq = 440, amp = 0.1, pan = 0, gate = 1|
                    var env = EnvGen.kr(Env.asr(0.01, 1, 0.1), gate);
                    Out.ar(0, Pan2.ar(SinOsc.ar(freq), pan, amp) * env)
                }).add;
                server.sync;
                topEnvironment[\freq] = Bus.control(server, 1).set(440);
                topEnvironment[\pan] = Bus.control(server, 1).set(0);
                topEnvironment[\gate] = Bus.control(server, 1).set(1);
                // The test harness waits for ~controlsSine, so it comes last.
                topEnvironment[\controlsSine] = Synth(\controlsSine, [
                    freq: topEnvironment[\freq].asMap,
                    pan: topEnvironment[\pan].asMap,
                    gate: topEnvironment[\gate].asMap
                ]);
            };
        };
    }
}
