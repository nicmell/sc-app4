// The sclang side of the example plugin: a sine synth whose frequency follows the control bus ~freq, and
// the methods example.scope and example.unscope of the scope widget.
// The app evaluates it when it starts. Alone in a browser, the plugin does not: evaluate it in your editor.
// It frees the synth and the bus of the run before, so it can run again. The scopes of the run before go on,
// with their code of then, so that the widgets that show them go on too.
s.waitForBoot {
    SynthDef(\scAppExample, { |freq = 440, amp = 0.1|
        Out.ar(0, SinOsc.ar(freq, 0, amp) ! 2)
    }).add;
    s.sync;
    ~synth !? (_.free);
    ~freq !? (_.free);
    ~freq = Bus.control(s, 1).set(440);
    ~synth = Synth(\scAppExample, [freq: ~freq.asMap]);
};

// Server:scope without its window. Each page of a scope goes to the client as OSC messages
// /example/scope: the id of the scope, the number of the page, the channels, the frames of the page,
// the offset of the first sample, then the samples, interleaved.
{
    var scopes = Library.at(\example, \scopes) ?? { IdentityDictionary.new }, newScope;

    Library.put(\example, \scopes, scopes);

    // A Stethoscope and its BusScopeSynth, without the window. Its synth records one page of cycle frames
    // of the bus at each trigger, and the parts of the page go to the client.
    newScope = { |id, server, numChannels, index, bufsize, zoom, rate|
        var aBusSpec, cBusSpec, busSpec, cycleSpec, bus, cycle, buffer, synth, playThread, replyFunc, partFunc;
        var generation = 0, triggers = 0, triggered = 0, page = 0, pending;
        var setBufsize, rateIndex, stop, watch, trigger, next, fetch, part, run, onTree, onQuit;

        if (server.isLocal.not) { Error("Can not scope on remote server.").throw };

        setBufsize = { |value|
            bufsize = max(value.asInteger, 128);
            cycleSpec = ControlSpec(bufsize, 64, \exponential);
            cycle !? { cycle = cycleSpec.constrain(cycle).round.asInteger };
        };
        rateIndex = { if (bus.rate == \audio) { 0 } { 1 } };

        // A new generation leaves the timers and the replies of the run before without effect.
        stop = {
            generation = generation + 1;
            pending = nil;
            playThread !? { playThread.stop; playThread = nil };
            synth !? {
                server.sendBundle(nil, ['/error', -1], ['/n_free', synth.nodeID], ['/error', -2]);
                synth = nil;
            };
            replyFunc !? (_.free);
            partFunc !? (_.free);
            replyFunc = partFunc = nil;
        };

        // A reply or a part that never comes: the next page starts 1 s after the end of this one anyway.
        watch = {
            var current = generation, count;
            triggers = triggers + 1;
            count = triggers;
            triggered = Main.elapsedTime;
            SystemClock.sched(1 + (cycle / (server.sampleRate ? 44100)), {
                if (generation == current and: { triggers == count }) { pending = nil; trigger.value };
                nil
            });
        };

        trigger = {
            synth !? { synth.set(\cycle, cycle, \t_capture, 1) };
            watch.value;
        };

        // 50 ms: the updateInterval of a ScopeView.
        next = {
            var current = generation;
            SystemClock.sched(max(0, triggered + 0.05 - Main.elapsedTime), {
                if (generation == current) { trigger.value };
                nil
            });
        };

        // 1633 samples: the most that one /b_getn answers, as in Buffer:getToFloatArray.
        fetch = { |frames|
            var total = frames * bus.numChannels;
            page = page + 1;
            pending = (page: page, frames: frames, total: total, received: 0);
            0.forBy(total - 1, 1633) { |offset|
                server.sendMsg("/b_getn", buffer.bufnum, offset, min(1633, total - offset))
            };
        };

        part = { |msg|
            if (pending.notNil) {
                RPC.sendMsg('/example/scope', id, pending[\page], bus.numChannels, pending[\frames], msg[2], *msg.copyToEnd(4));
                pending[\received] = pending[\received] + msg[3];
                if (pending[\received] >= pending[\total]) { pending = nil; next.value };
            }
        };

        run = {
            var channels = bus.numChannels, current, bufnum, path, def;
            if (server.serverRunning) {
                stop.value;
                current = generation;
                if (buffer.isNil or: { buffer.numChannels != channels } or: { buffer.numFrames != (bufsize + 1) }) {
                    buffer !? (_.free);
                    // After a page, BufWr writes at frame cycle, just after the page. So a page of bufsize
                    // frames needs one frame more.
                    buffer = Buffer.alloc(server, bufsize + 1, channels);
                };
                bufnum = buffer.bufnum;
                path = ("/example/scope/" ++ id).asSymbol;
                def = SynthDef(("exampleScope" ++ bufnum).asSymbol, { |busIndex, rate, cycle, t_capture|
                    var input = Select.ar(rate, [In.ar(busIndex, channels), K2A.ar(In.kr(busIndex, channels))]);
                    var frame = Phasor.ar(t_capture, 1, 0, 1e9);
                    BufWr.ar(input, bufnum, frame.min(cycle), 0);
                    SendReply.ar(frame >= cycle, path, cycle, current);
                });
                replyFunc = OSCFunc({ |msg| if (msg[2] == current) { fetch.value(msg[3].asInteger) } }, path, server.addr);
                partFunc = OSCFunc({ |msg| part.value(msg) }, '/b_setn', server.addr, argTemplate: [bufnum]);
                playThread = fork {
                    def.send(server);
                    server.sync;
                    synth = Synth.tail(RootNode(server), def.name, [busIndex: bus.index, rate: rateIndex.value, cycle: cycle]);
                    watch.value;
                };
            };
        };

        onTree = { run.value };
        onQuit = { synth = nil; stop.value; buffer = nil };

        aBusSpec = ControlSpec(0, server.options.numAudioBusChannels, step: 1);
        cBusSpec = ControlSpec(0, server.options.numControlBusChannels, step: 1);
        busSpec = if (rate == \audio) { aBusSpec } { cBusSpec };
        bus = Bus(rate, busSpec.constrain(index).asInteger, numChannels.clip(1, 128).asInteger, server);
        setBufsize.value(bufsize);
        cycle = cycleSpec.constrain(1024 * zoom.asFloat.reciprocal).round.asInteger;
        ServerTree.add(onTree, server);
        ServerQuit.add(onQuit, server);
        run.value;

        (
            settings: {
                (scope: id.asString, numChannels: bus.numChannels, index: bus.index, bufsize: bufsize, cycle: cycle,
                    rate: bus.rate.asString)
            },
            // The controls of the window, in the order of Stethoscope:setProperties. A new cycle goes with the
            // next trigger, so the page in progress keeps its length.
            change: { |newChannels, newIndex, newBufsize, newZoom, newRate|
                newBufsize !? { setBufsize.value(newBufsize) };
                newRate !? {
                    busSpec = if (newRate == \audio) { aBusSpec } { cBusSpec };
                    bus = Bus(newRate, busSpec.constrain(bus.index).asInteger, bus.numChannels, server);
                    synth !? { synth.set(\rate, rateIndex.value, \busIndex, bus.index) };
                };
                newIndex !? {
                    bus = Bus(bus.rate, busSpec.constrain(newIndex).asInteger, bus.numChannels, server);
                    synth !? { synth.set(\busIndex, bus.index) };
                };
                newZoom !? { cycle = cycleSpec.constrain(1024 * newZoom.asFloat.reciprocal).round.asInteger };
                newChannels !? { bus = Bus(bus.rate, bus.index, newChannels.clip(1, 128).asInteger, server) };
                if (newBufsize.notNil or: { newChannels.notNil }) { run.value };
            },
            quit: {
                stop.value;
                buffer !? { buffer.free; buffer = nil };
                ServerTree.remove(onTree, server);
                ServerQuit.remove(onQuit, server);
            }
        )
    };

    API.addAll(\example, (
        // Server:scope. With the id of a scope, the controls of its window.
        scope: { |reply, params|
            var id = params["scope"], server = Server.default, scope;
            var numChannels = params["numChannels"] !? (_.asInteger), index = params["index"] !? (_.asInteger);
            var bufsize = params["bufsize"] !? (_.asInteger), zoom = params["zoom"] !? (_.asFloat);
            var rate = params["rate"] !? { |name|
                if (#["audio", "control"].includesEqual(name.asString).not) { RPCError(-32602, "rate must be audio or control").throw };
                name.asSymbol
            };
            if (id.isNil) {
                index = index ? 0;
                numChannels = numChannels ?? { if (index == 0) { server.options.numOutputBusChannels } { 2 } };
                id = UniqueID.next;
                scope = newScope.value(id, server, numChannels, index, bufsize ? 4096, zoom ? 1, rate ? \audio);
                scopes[id] = scope;
            } {
                scope = scopes[id.asInteger] ?? { RPCError(-32002, "unknown scope " ++ id).throw };
                scope[\change].value(numChannels, index, bufsize, zoom, rate);
            };
            reply.value(scope[\settings].value);
        },
        unscope: { |reply, params|
            var scope = scopes.removeAt(RPC.param(params, "scope").asInteger);
            scope !? { scope[\quit].value };
            reply.value((removed: scope.notNil));
        }
    ));

    API.addReset(\example, {
        scopes.do { |scope| scope[\quit].value };
        scopes.clear;
    });
}.value;
