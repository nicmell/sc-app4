TauriIPCError : Error {
    var <code;

    *new { |code, message| ^super.new(message).init(code) }
    init { |argCode| code = argCode }
}

// The connection with a client through its bridge: transport, JSON-RPC messages and JSON.
TauriIPC {
    classvar <protocol = 3, <null, <transport, addr, token, dumpFunc, connector, heartbeat;

    *initClass {
        null = Object.new;
        StartUp.add { this.autoStart };
    }

    // ---------------------------------------------------------------- transport

    *autoStart {
        "TAURI_IPC_PORT".getenv !? { |port|
            this.startTCP("TAURI_IPC_HOST".getenv ? "127.0.0.1", port.asInteger, "TAURI_IPC_TOKEN".getenv ? "")
        }
    }

    // Connects to the bridge at host:port, every second until it listens, and again after the
    // connection drops, until stop.
    *startTCP { |host, port, tok|
        this.stop;
        token = tok;
        addr = NetAddr(host, port);
        OSCdef(\tauriIPC, { |msg|
            if (msg[1].asString == token) { this.ipc(msg[2].collectAs(_.asAscii, String)) }
        }, '/tauri/ipc').permanent_(true);
        this.prConnect;
    }

    *prConnect {
        connector = Routine {
            while { this.prTryConnect.not } { 1.wait };
            connector = nil;
        }.play(AppClock);
    }

    *prTryConnect {
        ^try {
            addr.connect({ this.prDisconnected });
            this.start(\tcp);
            true
        } { |error|
            if (error.isKindOf(PrimitiveFailedError).not or: { error.failedPrimitiveName != '_NetAddr_Connect' }) {
                error.throw
            };
            false
        }
    }

    *prDisconnected {
        var beat = heartbeat;
        transport = nil;
        heartbeat = nil;
        TauriObjects.reset;
        if (addr.notNil) { this.prConnect };
        // Last: when the heartbeat finds the drop, stopping the running routine never returns.
        beat !? (_.stop);
    }

    *start { |kind|
        transport = kind;
        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: TauriObjects.describe(result, false))) }};
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc).addFunc(dumpFunc);
        TauriAPI.load;
        this.notify(\ready, this.info);
        // sclang notices that the bridge closed the connection only when a write fails: an empty
        // line every second, which clients skip, finds out.
        heartbeat = Routine { loop { 1.wait; this.prWrite("\n") } }.play(AppClock);
    }

    *stop {
        var old = addr;
        // prDisconnected connects again unless addr is nil.
        addr = nil;
        connector !? (_.stop);
        connector = nil;
        heartbeat !? (_.stop);
        heartbeat = nil;
        old !? { if (old.isConnected) { old.disconnect } };
        OSCdef.all[\tauriIPC] !? (_.free);
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc);
        TauriObjects.reset;
        transport = nil;
    }

    *send { |message|
        if (transport == \tcp) { this.prWrite(this.toJSON(message) ++ "\n") };
    }

    // A failed write means the bridge closed the connection: prDisconnected connects again.
    *prWrite { |text|
        addr !? {
            try { addr.sendRaw(text) } { |error|
                if (error.isKindOf(PrimitiveFailedError).not) { error.throw };
                try { addr.prDisconnect };
                addr.prConnectionClosed;
            }
        }
    }

    *notify { |method, params| this.send((jsonrpc: "2.0", method: method, params: params)) }

    // ---------------------------------------------------------------- requests

    *ipc { |json|
        var request = try { json.parseJSON };
        if (request.isKindOf(Dictionary).not) { ^this.fail(nil, TauriIPCError(-32700, "parse error")) };
        if (request["method"].isNil) { ^this.fail(request["id"], TauriIPCError(-32600, "invalid request")) };
        TauriAPI.call(request["id"], request["method"].asString, request["params"] ?? { Dictionary.new });
    }

    *fail { |id, error|
        var own = error.isKindOf(TauriIPCError);
        this.send((jsonrpc: "2.0", id: id ?? { null }, error: (
            code: if (own) { error.code } { -32000 },
            message: if (own) { error.what } { error.errorString },
            data: if (own.not) { (class: error.class.name.asString) }
        )));
    }

    *param { |params, key|
        if (params.isKindOf(Dictionary).not) { TauriIPCError(-32602, "params must be an object").throw };
        ^params[key] ?? { TauriIPCError(-32602, "missing param: " ++ key).throw }
    }

    *info {
        ^(protocol: protocol, version: Main.version, ide: Platform.ideName, langPort: NetAddr.langPort,
            pid: thisProcess.pid, transport: transport, methods: TauriAPI.selectors(\tauri), apis: TauriAPI.paths)
    }

    *addDescriber { |className, func| TauriObjects.addDescriber(className, func) }

    *rpc_hello { |params, reply| reply.value(this.info) }

    *rpc_methods { |params, reply| reply.value(TauriAPI.selectors(\tauri)) }

    *rpc_apis { |params, reply| reply.value(TauriAPI.paths) }

    // ---------------------------------------------------------------- JSON

    *toJSON { |obj|
        ^case
        { obj.isNil or: { obj === null } } { "null" }
        { obj === true or: { obj === false } or: { obj.isKindOf(Integer) } } { obj.asString }
        { obj.isKindOf(Float) } { if (obj.isNaN or: { obj.abs == inf }) { "null" } { obj.asString } }
        { obj.isKindOf(Dictionary) } {
            "{" ++ obj.keys.asArray.collect { |key| this.quote(key.asString) ++ ":" ++ this.toJSON(obj[key]) }.join(",") ++ "}"
        }
        { obj.isKindOf(SequenceableCollection) and: { obj.isString.not } } {
            "[" ++ obj.asArray.collect { |x| this.toJSON(x) }.join(",") ++ "]"
        }
        { this.quote(obj.asString) }
    }

    *quote { |str|
        ^String.streamContents { |s|
            s.put($");
            str.do { |c|
                case
                { c == $" or: { c == $\\ } } { s.put($\\); s.put(c) }
                { c.ascii.inclusivelyBetween(0, 31) } { s.putAll("\\u" ++ c.ascii.asHexString(4)) }
                { s.put(c) };
            };
            s.put($");
        }
    }
}
