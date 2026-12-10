// Server:scope without its window: a Stethoscope and its BusScopeSynth in one. Its synth records one page of cycle
// frames of the bus at each trigger, and the parts of the page go to the client as OSC messages /displays/scope: the id
// of the scope, the number of the page, the channels, the frames of the page, the offset of the first sample, then the
// samples, interleaved.
DisplaysScope {
    classvar <all;
    var <id, <server, <bus, <maxBufSize, <cycle;
    var aBusSpec, cBusSpec, busSpec, cycleSpec;
    var buffer, synth, playThread, replyFunc, partFunc;
    var generation = 0, triggers = 0, triggered = 0, page = 0, pending;

    *initClass { all = IdentityDictionary.new }

    // The arguments and the defaults of Server:scope. An argument that is nil takes its default too.
    *new { |server, numChannels, index, bufsize, zoom, rate|
        server = server ? Server.default;
        if (server.isLocal.not) { Error("Can not scope on remote server.").throw };
        index = index ? 0;
        numChannels = numChannels ?? { if (index == 0) { server.options.numOutputBusChannels } { 2 } };
        ^super.new.init(server, numChannels, index, bufsize ? 4096, zoom ? 1, rate ? \audio)
    }

    init { |argServer, numChannels, index, bufsize, zoom, rate|
        server = argServer;
        id = UniqueID.next;
        aBusSpec = ControlSpec(0, server.options.numAudioBusChannels, step: 1);
        cBusSpec = ControlSpec(0, server.options.numControlBusChannels, step: 1);
        busSpec = if (rate == \audio) { aBusSpec } { cBusSpec };
        bus = Bus(rate, busSpec.constrain(index).asInteger, numChannels.clip(1, 128).asInteger, server);
        this.prSetBufSize(bufsize);
        cycle = cycleSpec.constrain(1024 * zoom.asFloat.reciprocal).round.asInteger;
        all[id] = this;
        ServerTree.add(this, server);
        ServerQuit.add(this, server);
        this.prRun;
    }

    // The answer of displays.scope.
    settings {
        ^(scope: id.asString, numChannels: bus.numChannels, index: bus.index, bufsize: maxBufSize, cycle: cycle,
            rate: bus.rate.asString)
    }

    // The controls of the window, as in Stethoscope:setProperties: an argument that is nil changes nothing. A new
    // cycle goes with the next trigger, so the page in progress keeps its length.
    setProperties { |numChannels, index, bufsize, zoom, rate|
        bufsize !? { this.prSetBufSize(bufsize) };
        rate !? {
            busSpec = if (rate == \audio) { aBusSpec } { cBusSpec };
            bus = Bus(rate, busSpec.constrain(bus.index).asInteger, bus.numChannels, server);
            synth !? { synth.set(\rate, this.prRateIndex, \busIndex, bus.index) };
        };
        index !? {
            bus = Bus(bus.rate, busSpec.constrain(index).asInteger, bus.numChannels, server);
            synth !? { synth.set(\busIndex, bus.index) };
        };
        zoom !? { cycle = cycleSpec.constrain(1024 * zoom.asFloat.reciprocal).round.asInteger };
        numChannels !? { bus = Bus(bus.rate, bus.index, numChannels.clip(1, 128).asInteger, server) };
        if (bufsize.notNil or: { numChannels.notNil }) { this.prRun };
    }

    quit {
        this.prStop;
        buffer !? { buffer.free; buffer = nil };
        ServerTree.remove(this, server);
        ServerQuit.remove(this, server);
        all.removeAt(id);
    }

    doOnServerTree { this.prRun }

    doOnServerQuit { synth = nil; this.prStop; buffer = nil }

    prSetBufSize { |value|
        maxBufSize = max(value.asInteger, 128);
        cycleSpec = ControlSpec(maxBufSize, 64, \exponential);
        cycle !? { cycle = cycleSpec.constrain(cycle).round.asInteger };
    }

    prRateIndex { ^if (bus.rate == \audio) { 0 } { 1 } }

    // A new generation leaves the timers and the replies of the run before without effect.
    prStop {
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
    }

    // A reply or a part that never comes: the next page starts 1 s after the end of this one anyway.
    prWatch {
        var current = generation, count;
        triggers = triggers + 1;
        count = triggers;
        triggered = Main.elapsedTime;
        SystemClock.sched(1 + (cycle / (server.sampleRate ? 44100)), {
            if (generation == current and: { triggers == count }) { pending = nil; this.prTrigger };
            nil
        });
    }

    prTrigger {
        synth !? { synth.set(\cycle, cycle, \t_capture, 1) };
        this.prWatch;
    }

    // 50 ms: the updateInterval of a ScopeView.
    prNext {
        var current = generation;
        SystemClock.sched(max(0, triggered + 0.05 - Main.elapsedTime), {
            if (generation == current) { this.prTrigger };
            nil
        });
    }

    // 1633 samples: the most that one /b_getn answers, as in Buffer:getToFloatArray.
    prFetch { |frames|
        var total = frames * bus.numChannels;
        page = page + 1;
        pending = (page: page, frames: frames, total: total, received: 0);
        0.forBy(total - 1, 1633) { |offset|
            server.sendMsg("/b_getn", buffer.bufnum, offset, min(1633, total - offset))
        };
    }

    prPart { |msg|
        if (pending.notNil) {
            RPC.sendMsg('/displays/scope', id, pending[\page], bus.numChannels, pending[\frames], msg[2], *msg.copyToEnd(4));
            pending[\received] = pending[\received] + msg[3];
            if (pending[\received] >= pending[\total]) { pending = nil; this.prNext };
        }
    }

    prRun {
        var channels = bus.numChannels, current, bufnum, path, def;
        if (server.serverRunning) {
            this.prStop;
            current = generation;
            if (buffer.isNil or: { buffer.numChannels != channels } or: { buffer.numFrames != (maxBufSize + 1) }) {
                buffer !? (_.free);
                // After a page, BufWr writes at frame cycle, just after the page. So a page of maxBufSize frames
                // needs one frame more.
                buffer = Buffer.alloc(server, maxBufSize + 1, channels);
            };
            bufnum = buffer.bufnum;
            path = ("/displays/scope/" ++ id).asSymbol;
            def = SynthDef(("displaysScope" ++ bufnum).asSymbol, { |busIndex, rate, cycle, t_capture|
                var input = Select.ar(rate, [In.ar(busIndex, channels), K2A.ar(In.kr(busIndex, channels))]);
                var frame = Phasor.ar(t_capture, 1, 0, 1e9);
                BufWr.ar(input, bufnum, frame.min(cycle), 0);
                SendReply.ar(frame >= cycle, path, cycle, current);
            });
            replyFunc = OSCFunc({ |msg| if (msg[2] == current) { this.prFetch(msg[3].asInteger) } }, path, server.addr);
            partFunc = OSCFunc({ |msg| this.prPart(msg) }, '/b_setn', server.addr, argTemplate: [bufnum]);
            playThread = fork {
                def.send(server);
                server.sync;
                synth = Synth.tail(RootNode(server), def.name, [busIndex: bus.index, rate: this.prRateIndex, cycle: cycle]);
                this.prWatch;
            };
        };
    }
}
