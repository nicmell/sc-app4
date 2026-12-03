TauriIPCError : Error {
    var <code;

    *new { |code, message| ^super.new(message).init(code) }
    init { |argCode| code = argCode }
}

// The RPC of a client through its bridge: one JSON line per UDP datagram, JSON-RPC messages and JSON.
TauriIPC {
    // client: the address of the last request with the token, where the notifications go.
    classvar <protocol = 4, <null, token, client, dumpFunc;

    *initClass {
        null = Object.new;
        StartUp.add { this.autoStart };
    }

    // ---------------------------------------------------------------- transport

    *autoStart {
        "TAURI_IPC_TOKEN".getenv !? { |tok| this.start(tok, "TAURI_IPC_PORT".getenv !? (_.asInteger)) }
    }

    // Answers the requests with tok that reach the language port, at the address of each request.
    // port is the port where the bridge sends them.
    *start { |tok, port|
        this.stop;
        token = tok;
        OSCdef(\tauriIPC, { |msg, time, from|
            if (msg[1].asString == token) { this.ipc(msg[2].collectAs(_.asAscii, String), from) }
        }, '/tauri/ipc').permanent_(true);
        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: TauriObjects.describe(result, false))) }};
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc).addFunc(dumpFunc);
        TauriAPI.load;
        if (port.notNil and: { port != NetAddr.langPort }) {
            "TauriIPC: sclang listens on UDP port %, not %: the port was busy, and the bridge cannot reach this sclang."
            .format(NetAddr.langPort, port).error
        };
    }

    *stop {
        OSCdef.all[\tauriIPC] !? (_.free);
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc);
        TauriObjects.reset;
        client = nil;
    }

    // Writes message as one line in one datagram, to the address to, or else to the last client.
    *send { |message, to|
        var line = this.toJSON(message) ++ "\n";
        to = to ? client;
        if (to.isNil) { ^this };
        // 65507 bytes: the most that one UDP datagram holds over IPv4.
        if (line.size > 65507) {
            if (message[\id].isNil) {
                ^"TauriIPC: a % notification of % bytes does not fit in a datagram".format(message[\method], line.size).warn
            };
            line = this.toJSON((jsonrpc: "2.0", id: message[\id], error: (code: -32004, message: "response too large: % bytes".format(line.size)))) ++ "\n";
        };
        to.sendRaw(line);
    }

    *notify { |method, params| this.send((jsonrpc: "2.0", method: method, params: params)) }

    // ---------------------------------------------------------------- requests

    *ipc { |json, from|
        var request = try { json.parseJSON };
        client = from;
        if (request.isKindOf(Dictionary).not) { ^this.fail(nil, TauriIPCError(-32700, "parse error"), from) };
        if (request["method"].isNil) { ^this.fail(request["id"], TauriIPCError(-32600, "invalid request"), from) };
        TauriAPI.call(request["id"], request["method"].asString, request["params"] ?? { Dictionary.new }, from);
    }

    *fail { |id, error, to|
        var own = error.isKindOf(TauriIPCError);
        this.send((jsonrpc: "2.0", id: id ?? { null }, error: (
            code: if (own) { error.code } { -32000 },
            message: if (own) { error.what } { error.errorString },
            data: if (own.not) { (class: error.class.name.asString) }
        )), to);
    }

    *param { |params, key|
        if (params.isKindOf(Dictionary).not) { TauriIPCError(-32602, "params must be an object").throw };
        ^params[key] ?? { TauriIPCError(-32602, "missing param: " ++ key).throw }
    }

    *info {
        ^(protocol: protocol, version: Main.version, ide: Platform.ideName, langPort: NetAddr.langPort,
            pid: thisProcess.pid, transport: "udp", methods: TauriAPI.selectors(\tauri), apis: TauriAPI.paths)
    }

    *addDescriber { |className, func| TauriObjects.addDescriber(className, func) }

    // A new page says hello: the handles of the page before it go.
    *rpc_hello { |params, reply| TauriObjects.reset; reply.value(this.info) }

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
