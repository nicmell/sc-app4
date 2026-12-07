// The sclang side of the example plugin: a sine synth whose frequency follows the control bus ~freq.
// The app evaluates it for each new sclang. Alone in a browser, the plugin does not: type "main.scd".load
// in the terminal of npm run dev, then Ctrl+L and Enter.
// It frees the synth and the bus of the run before, so it can run again.
s.waitForBoot {
    SynthDef(\scAppExample, { |freq = 440, amp = 0.0|
        Out.ar(0, SinOsc.ar(freq, 0, amp) ! 2)
    }).add;
    s.sync;
    ~synth !? (_.free);
    ~freq !? (_.free);
    ~freq = Bus.control(s, 1).set(440);
    ~synth = Synth(\scAppExample, [freq: ~freq.asMap]);
};
