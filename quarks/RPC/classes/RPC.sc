RPCError : Error {
    var <code;

    *new { |code, message| ^super.new(message).init(code) }
    init { |argCode| code = argCode }
}

// The RPC of a client through its bridge: JSON-RPC messages in OSC messages /rpc, one per UDP datagram.
RPC {
    // client: the address of the last request, where the notifications go.
    classvar <protocol = 7, <null, client, dumpFunc;

    *initClass {
        null = Object.new;
        StartUp.add { this.autoStart };
    }

    // ---------------------------------------------------------------- transport

    *autoStart { this.start("SCLANG_RPC_PORT".getenv !? (_.asInteger)) }

    // Answers the requests that reach the language port, at the address of each request. port is
    // the port where the bridge sends them.
    *start { |port|
        this.stop;
        // A request holds its JSON as a blob: sclang turns an OSC string into a Symbol, which stays for the
        // life of sclang. A response of another quark holds a string, and gets no answer.
        OSCdef(\rpc, { |msg, time, from|
            if (msg[1].isKindOf(Int8Array)) { this.ipc(msg[1].collectAs(_.asAscii, String), from) }
        }, '/rpc').permanent_(true);
        dumpFunc = dumpFunc ?? {{ |code, result| client !? { this.notify(\evalResult, (code: code, ref: Objects.describe(result, false))) } }};
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc).addFunc(dumpFunc);
        API.load;
        if (port.notNil and: { port != NetAddr.langPort }) {
            "RPC: sclang listens on UDP port %, not %: the port was busy, and the bridge cannot reach this sclang."
            .format(NetAddr.langPort, port).error
        };
    }

    *stop {
        OSCdef.all[\rpc] !? (_.free);
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc);
        Objects.reset;
        client = nil;
    }

    // Sends message as the OSC message /rpc with the JSON as a string, to the address to, or else to the last client.
    *send { |message, to|
        var json = this.toJSON(message);
        to = to ? client;
        if (to.isNil) { ^this };
        // 65491 bytes: the most JSON that /rpc ,s holds in a UDP datagram of 65507 bytes over IPv4.
        if (json.size > 65491) {
            if (message[\id].isNil) {
                ^"RPC: a % notification of % bytes does not fit in a datagram".format(message[\method], json.size).warn
            };
            json = this.toJSON((jsonrpc: "2.0", id: message[\id], error: (code: -32004, message: "response too large: % bytes".format(json.size))));
        };
        to.sendMsg('/rpc', json);
    }

    *notify { |method, params| this.send((jsonrpc: "2.0", method: method, params: params)) }

    *sendMsg { |... args| client !? { client.sendMsg(*args) } }

    // ---------------------------------------------------------------- requests

    *ipc { |json, from|
        var request = try { json.parseJSON };
        client = from;
        if (request.isKindOf(Dictionary).not) { ^this.fail(nil, RPCError(-32700, "parse error"), from) };
        if (request["method"].isNil) { ^this.fail(request["id"], RPCError(-32600, "invalid request"), from) };
        API.call(request["id"], request["method"].asString, request["params"] ?? { Dictionary.new }, from);
    }

    *fail { |id, error, to|
        var own = error.isKindOf(RPCError);
        this.send((jsonrpc: "2.0", id: id ?? { null }, error: (
            code: if (own) { error.code } { -32000 },
            message: if (own) { error.what } { error.errorString },
            data: if (own.not) { (class: error.class.name.asString) }
        )), to);
    }

    *param { |params, key|
        if (params.isKindOf(Dictionary).not) { RPCError(-32602, "params must be an object").throw };
        ^params[key] ?? { RPCError(-32602, "missing param: " ++ key).throw }
    }

    *info {
        ^(protocol: protocol, version: Main.version, ide: Platform.ideName, langPort: NetAddr.langPort,
            pid: thisProcess.pid, transport: "udp", methods: API.selectors(\rpc), apis: API.paths)
    }

    *addDescriber { |className, func| Objects.addDescriber(className, func) }

    // A new page says hello: the handles of the page before it go.
    *rpc_hello { |params, reply| Objects.reset; reply.value(this.info) }

    *rpc_methods { |params, reply| reply.value(API.selectors(\rpc)) }

    *rpc_apis { |params, reply| reply.value(API.paths) }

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
