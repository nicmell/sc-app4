TauriIPCError : Error {
    var <code;

    *new { |code, message| ^super.new(message).init(code) }
    init { |argCode| code = argCode }
}

// The connection with the app: transports, JSON-RPC messages and JSON.
TauriIPC {
    classvar <protocol = 3, <null, <transport, addr, token, dumpFunc;

    *initClass {
        null = Object.new;
        StartUp.add { this.autoStart };
    }

    // ---------------------------------------------------------------- transports

    *autoStart {
        var socket = "TAURI_IPC_SOCKET".getenv, port = "TAURI_IPC_PORT".getenv;
        case
        { socket.notNil } { this.startSocket(socket) }
        { port.notNil } { this.startTCP(port.asInteger, "TAURI_IPC_TOKEN".getenv ? "") };
    }

    *startTCP { |port, tok|
        this.stop;
        token = tok;
        addr = NetAddr("127.0.0.1", port);
        addr.connect({ transport = nil });
        OSCdef(\tauriIPC, { |msg|
            if (msg[1].asString == token) { this.ipc(msg[2].collectAs(_.asAscii, String)) }
        }, '/tauri/ipc').permanent_(true);
        this.start(\tcp);
    }

    *startSocket { |name|
        this.stop;
        if (this.prConnected.not) { this.prConnect(name) };
        this.start(\socket);
    }

    *start { |kind|
        transport = kind;
        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: TauriObjects.describe(result, false))) }};
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc).addFunc(dumpFunc);
        TauriAPI.load;
        this.notify(\ready, this.info);
    }

    *stop {
        if (transport == \tcp) { addr.disconnect };
        OSCdef.all[\tauriIPC] !? (_.free);
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc);
        TauriObjects.reset;
        transport = nil;
    }

    *send { |message|
        var json = this.toJSON(message);
        switch (transport,
            \tcp, { addr.sendRaw(json ++ "\n") },
            \socket, { defer { this.prSend(\tauri, json) } });
    }

    *notify { |method, params| this.send((jsonrpc: "2.0", method: method, params: params)) }

    *prConnected { _ScIDE_Connected ^this.primitiveFailed }
    *prConnect { |name| _ScIDE_Connect ^this.primitiveFailed }
    *prSend { |selector, data| _ScIDE_Send ^this.primitiveFailed }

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
