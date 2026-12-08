// The sound of the example. When sclang starts, it boots Server.default and plays a sine whose frequency follows the
// control bus ~freq, which the slider of the plugin sets.
Example {
    *initClass {
        StartUp.add {
            var server = Server.default;
            server.waitForBoot {
                SynthDef(\scAppExample, { |freq = 440, amp = 0.1|
                    Out.ar(0, SinOsc.ar(freq, 0, amp) ! 2)
                }).add;
                server.sync;
                topEnvironment[\freq] = Bus.control(server, 1).set(440);
                topEnvironment[\synth] = Synth(\scAppExample, [freq: topEnvironment[\freq].asMap]);
            };
        };
    }
}
