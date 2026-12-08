// The scopes of the bridge: Server:scope without its window. Each page of a scope goes to the
// client as OSC messages /scope.
Scopes {
    classvar scopes, nextScope = 0;

    *initClass { scopes = IdentityDictionary.new }

    *reset {
        scopes.do(_.quit);
        scopes = IdentityDictionary.new;
    }

    // Server:scope. With the id of a scope, the controls of its window.
    *rpc_scope { |params, reply|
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
            id = nextScope = nextScope + 1;
            scope = RPCScope(id, server, numChannels, index, bufsize ? 4096, zoom ? 1, rate ? \audio);
            scopes[id] = scope;
        } {
            scope = scopes[id.asInteger] ?? { RPCError(-32002, "unknown scope " ++ id).throw };
            scope.change(numChannels, index, bufsize, zoom, rate);
        };
        reply.value(scope.settings);
    }

    *rpc_unscope { |params, reply|
        var scope = scopes.removeAt(RPC.param(params, "scope").asInteger);
        scope !? (_.quit);
        reply.value((removed: scope.notNil));
    }
}

// A Stethoscope and its BusScopeSynth, without the window. Its synth records one page of cycle
// frames of the bus at each trigger, and sclang sends the page to the client.
RPCScope {
    // The most samples that one /b_getn answers, as in Buffer:getToFloatArray.
    classvar <partSize = 1633;
    var <id, <server, <bus, <bufsize, <cycle;
    var aBusSpec, cBusSpec, busSpec, cycleSpec;
    var buffer, synth, playThread, replyFunc, partFunc;
    var generation = 0, triggers = 0, triggered = 0, page = 0, pending;

    *new { |id, server, numChannels = 2, index = 0, bufsize = 4096, zoom = 1.0, rate = \audio|
        server = server ? Server.default;
        if (server.isLocal.not) { Error("Can not scope on remote server.").throw };
        ^super.new.init(id, server, numChannels, index, bufsize, 1024 * zoom.asFloat.reciprocal, rate)
    }

    init { |argId, argServer, numChannels, index, argBufsize, argCycle, rate|
        id = argId;
        server = argServer;
        aBusSpec = ControlSpec(0, server.options.numAudioBusChannels, step: 1);
        cBusSpec = ControlSpec(0, server.options.numControlBusChannels, step: 1);
        busSpec = if (rate == \audio) { aBusSpec } { cBusSpec };
        bus = Bus(rate, busSpec.constrain(index).asInteger, numChannels.clip(1, 128).asInteger, server);
        this.setBufsize(argBufsize);
        cycle = cycleSpec.constrain(argCycle).round.asInteger;
        ServerTree.add(this, server);
        ServerQuit.add(this, server);
        this.run;
    }

    settings {
        ^(scope: id.asString, numChannels: bus.numChannels, index: bus.index, bufsize: bufsize, cycle: cycle,
            rate: bus.rate.asString)
    }

    // The controls of the window, in the order of Stethoscope:setProperties.
    change { |numChannels, index, argBufsize, zoom, rate|
        argBufsize !? { this.setBufsize(argBufsize) };
        rate !? { this.rate = rate };
        index !? { this.index = index };
        zoom !? { this.xZoom = zoom };
        numChannels !? { bus = Bus(bus.rate, bus.index, numChannels.clip(1, 128).asInteger, server) };
        if (argBufsize.notNil or: { numChannels.notNil }) { this.run };
    }

    index_ { |value|
        bus = Bus(bus.rate, busSpec.constrain(value).asInteger, bus.numChannels, server);
        synth !? { synth.set(\busIndex, bus.index) };
    }

    rate_ { |value|
        busSpec = if (value == \audio) { aBusSpec } { cBusSpec };
        bus = Bus(value, busSpec.constrain(bus.index).asInteger, bus.numChannels, server);
        synth !? { synth.set(\rate, this.rateIndex, \busIndex, bus.index) };
    }

    // The new cycle goes with the next trigger, so the page in progress keeps its length.
    xZoom_ { |value| cycle = cycleSpec.constrain(1024 * value.asFloat.reciprocal).round.asInteger }

    setBufsize { |value|
        bufsize = max(value.asInteger, 128);
        cycleSpec = ControlSpec(bufsize, 64, \exponential);
        cycle !? { cycle = cycleSpec.constrain(cycle).round.asInteger };
    }

    rateIndex { ^if (bus.rate == \audio) { 0 } { 1 } }

    doOnServerTree { this.run }

    doOnServerQuit {
        synth = nil;
        this.stop;
        buffer = nil;
    }

    run {
        var numChannels = bus.numChannels, current, bufnum, path, def;
        if (server.serverRunning.not) { ^this };
        this.stop;
        current = generation;
        if (buffer.isNil or: { buffer.numChannels != numChannels } or: { buffer.numFrames != (bufsize + 1) }) {
            buffer !? (_.free);
            // The frames after a page go to the last frame, out of the longest page.
            buffer = Buffer.alloc(server, bufsize + 1, numChannels);
        };
        bufnum = buffer.bufnum;
        path = ("/rpcScope" ++ id).asSymbol;
        def = SynthDef(("rpcScope" ++ id).asSymbol, { |busIndex, rate, cycle, t_capture|
            var input = Select.ar(rate, [In.ar(busIndex, numChannels), K2A.ar(In.kr(busIndex, numChannels))]);
            var frame = Phasor.ar(t_capture, 1, 0, 1e9);
            BufWr.ar(input, bufnum, frame.min(cycle), 0);
            SendReply.ar(frame >= cycle, path, cycle, current);
        });
        replyFunc = OSCFunc({ |msg| if (msg[2] == current) { this.fetch(msg[3].asInteger) } }, path, server.addr);
        partFunc = OSCFunc({ |msg| this.part(msg) }, '/b_setn', server.addr, argTemplate: [bufnum]);
        playThread = fork {
            def.send(server);
            server.sync;
            synth = Synth.tail(RootNode(server), def.name, [busIndex: bus.index, rate: this.rateIndex, cycle: cycle]);
            this.watch;
        };
    }

    fetch { |frames|
        var total = frames * bus.numChannels;
        page = page + 1;
        pending = (page: page, frames: frames, total: total, received: 0);
        0.forBy(total - 1, partSize) { |offset|
            server.sendMsg("/b_getn", buffer.bufnum, offset, min(partSize, total - offset))
        };
    }

    part { |msg|
        if (pending.isNil) { ^this };
        RPC.sendMsg('/scope', id, pending[\page], bus.numChannels, pending[\frames], msg[2], *msg.copyToEnd(4));
        pending[\received] = pending[\received] + msg[3];
        if (pending[\received] >= pending[\total]) { pending = nil; this.next };
    }

    // 50 ms: the updateInterval of a ScopeView.
    next {
        var current = generation;
        SystemClock.sched(max(0, triggered + 0.05 - Main.elapsedTime), {
            if (generation == current) { this.trigger };
            nil
        });
    }

    trigger {
        synth !? { synth.set(\cycle, cycle, \t_capture, 1) };
        this.watch;
    }

    // A reply or a part that never comes: the next page starts after 1 s anyway.
    watch {
        var current = generation, count;
        triggers = triggers + 1;
        count = triggers;
        triggered = Main.elapsedTime;
        SystemClock.sched(1, {
            if (generation == current and: { triggers == count }) { pending = nil; this.trigger };
            nil
        });
    }

    // A new generation leaves the timers and the replies of the run before without effect.
    stop {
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

    quit {
        this.stop;
        buffer !? { buffer.free; buffer = nil };
        ServerTree.remove(this, server);
        ServerQuit.remove(this, server);
    }
}
