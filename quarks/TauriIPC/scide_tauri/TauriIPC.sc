TauriIPCError : Error {
    var <code;

    *new { |code, message| ^super.new(message).init(code) }
    init { |argCode| code = argCode }
}

TauriIPC {
    classvar <protocol = 3, <null, <transport, addr, token;
    classvar handles, objects, nextHandle = 0, <pins, <documents, <describers;
    classvar subscriptions, nextSubscription = 0, envRedirect, dumpFunc;

    *initClass {
        null = Object.new;
        #handles, objects, pins, documents, describers, subscriptions = { IdentityDictionary.new } ! 6;
        describers.putPairs([
            \Function, { |f| (source: f.def.sourceCode ? null, args: f.def.argNames.asArray.collect(_.asString)) },
            \SynthDef, { |d| (controls: d.allControlNames.collect { |c| (name: c.name.asString, default: c.defaultValue) }) },
            \NodeProxy, { |p| (source: p.source.asCompileString.keep(500), playing: p.isPlaying) }
        ]);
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
        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: this.describe(result, false))) }};
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc).addFunc(dumpFunc);
        this.registerAPI;
        this.notify(\ready, this.info);
    }

    *stop {
        if (transport == \tcp) { addr.disconnect };
        OSCdef.all[\tauriIPC] !? (_.free);
        thisProcess.interpreter.codeDump = thisProcess.interpreter.codeDump.removeFunc(dumpFunc);
        this.watchEnvironment(false);
        subscriptions.do(_.stop);
        #handles, objects, subscriptions = { IdentityDictionary.new } ! 3;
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
        this.dispatch(request["id"], request["method"].asString, request["params"] ?? { Dictionary.new });
    }

    *dispatch { |id, method, params|
        var selector = ("rpc_" ++ method).asSymbol;
        var reply = { |result| id !? { this.send((jsonrpc: "2.0", id: id, result: result ?? { null })) } };
        case
        { this.respondsTo(selector) } { try { this.perform(selector, params, reply) } { |e| this.fail(id, e) } }
        { this.apiPaths.includesEqual(method) } {
            \API.asClass.async(method, if (params.isKindOf(Array)) { params } { [params] }, reply, { |e| this.fail(id, e) })
        }
        { this.fail(id, TauriIPCError(-32601, "method not found: " ++ method)) };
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
            pid: thisProcess.pid, transport: transport, methods: this.methodNames, apis: this.apiPaths)
    }

    *methodNames {
        ^this.class.methods.collect { |m| m.name.asString }.select(_.beginsWith("rpc_")).collect(_.drop(4)).sort
    }

    *registerAPI {
        \API.asClass !? { |api|
            this.methodNames.do { |name|
                api.new(\tauri).add(name.asSymbol, { |reply, params| this.perform(("rpc_" ++ name).asSymbol, params, reply) })
            };
            api.loadAll(false);
        }
    }

    *apiPaths { ^\API.asClass !? { |api| api.allPaths.asArray.sort } ? [] }

    // ---------------------------------------------------------------- targets

    *resolve { |target|
        var kind, name;
        if (target.isKindOf(Dictionary).not) { TauriIPCError(-32602, "target must be an object").throw };
        kind = #["handle", "env", "interp", "pin", "class"].detect { |k| target[k].notNil }
            ?? { TauriIPCError(-32602, "target needs handle, env, interp, pin or class").throw };
        name = target[kind];
        ^switch (kind,
            "handle", { handles[name.asInteger] },
            "env", { this.environment(target["document"])[name.asSymbol] },
            "interp", { if (name.size == 1 and: { name[0].isLower }) { thisProcess.interpreter.perform(name.asSymbol) } },
            "pin", { pins[name.asSymbol] },
            "class", { name.asSymbol.asClass }
        ) ?? {
            if (kind == "interp" and: { name.size == 1 and: { name[0].isLower } }) { nil } {
                TauriIPCError(-32002, "unknown % %".format(kind, name)).throw
            }
        }
    }

    *environment { |document|
        var env;
        if (document.isNil) { ^currentEnvironment };
        env = documents[document.asSymbol];
        if (env.isNil) { env = Environment(32, nil, topEnvironment); documents[document.asSymbol] = env };
        ^env
    }

    // ---------------------------------------------------------------- methods

    *rpc_hello { |params, reply| reply.value(this.info) }

    *rpc_methods { |params, reply| reply.value(this.methodNames) }

    *rpc_apis { |params, reply| reply.value(this.apiPaths) }

    *rpc_history { |params, reply|
        var limit = (params["limit"] ? 100).asInteger;
        var lines = History.current !? { |h| h.lines.asArray } ? [];
        reply.value((
            started: History.started,
            lines: lines.keep(limit).collect { |line| (time: line[0], who: line[1].asString, code: line[2]) }
        ));
    }

    *rpc_eval { |params, reply|
        var code = this.param(params, "code").asString, env = this.environment(params["document"]);
        var pre = thisProcess.interpreter.preProcessor, savedPath = thisProcess.nowExecutingPath, func, before, result;
        pre !? { code = pre.value(code, thisProcess.interpreter) };
        func = code.compile ?? { TauriIPCError(-32001, "compile error").throw };
        before = this.plain(env).copy;
        protect {
            thisProcess.nowExecutingPath = params["path"];
            result = env.use(func);
        } { thisProcess.nowExecutingPath = savedPath };
        if (params["post"] == "true") { ("-> " ++ result).postln };
        reply.value((ref: this.describe(result), changed: this.changed(before, this.plain(env))));
    }

    *rpc_inspect { |params, reply|
        var obj = this.resolve(this.param(params, "target")), offset = (params["offset"] ? 0).asInteger;
        var page = this.children(obj, offset, (params["limit"] ? 100).asInteger), detail = this.describe(obj);
        detail.putPairs([\offset, offset, \total, page[0],
            \children, page[1].collect { |pair| (key: pair[0], ref: this.describe(pair[1])) }]);
        this.extra(obj) !? { |extra| detail[\extra] = extra };
        reply.value(detail);
    }

    *rpc_perform { |params, reply|
        var obj = this.resolve(this.param(params, "target")), selector = this.param(params, "selector").asSymbol;
        var args = (params["args"] ? []).collect { |value| this.decode(value) }, kwargs = [];
        params["kwargs"] !? { |pairs| pairs.keysValuesDo { |key, value| kwargs = kwargs ++ [key.asSymbol, this.decode(value)] } };
        reply.value(this.describe(
            if (kwargs.isEmpty) { obj.performList(selector, args) } { obj.performArgs(selector, args, kwargs) }));
    }

    *rpc_release { |params, reply|
        var released = 0;
        if (params["all"] == "true") {
            released = handles.size;
            #handles, objects = { IdentityDictionary.new } ! 2;
        } {
            this.param(params, "handles").do { |handle|
                handles.removeAt(handle.asInteger) !? { |obj| objects.removeAt(obj); released = released + 1 }
            }
        };
        reply.value((released: released, live: handles.size));
    }

    *rpc_roots { |params, reply|
        var roots = [\currentEnvironment, currentEnvironment, \topEnvironment, topEnvironment,
            \interpreter, thisProcess.interpreter, \pins, pins, \documents, documents];
        [\Ndef, \Pdef, \Tdef, \Pdefn, \Fdef].do { |name| name.asClass !? { |cls| roots = roots ++ [name, cls.all] } };
        reply.value(roots.clump(2).collect { |pair| (name: pair[0].asString, ref: this.describe(pair[1])) });
    }

    *rpc_pin { |params, reply|
        var name = this.param(params, "name").asSymbol;
        pins[name] = this.resolve(this.param(params, "target"));
        reply.value((name: name));
    }

    *rpc_unpin { |params, reply| reply.value((removed: pins.removeAt(this.param(params, "name").asSymbol).notNil)) }

    *rpc_subscribe { |params, reply|
        var target = this.param(params, "target"), obj = this.resolve(target), last = this.snapshot(obj);
        var id = (nextSubscription = nextSubscription + 1).asString;
        subscriptions[id.asSymbol] = SkipJack({
            var now;
            obj = try { this.resolve(target) };
            now = this.snapshot(obj);
            if (now != last) { last = now; this.notify(\changed, (subscription: id, ref: this.describe(obj))) };
        }, (params["interval"] ? 0.25).asFloat, false, "tauriIPC" ++ id);
        reply.value((subscription: id, ref: this.describe(obj)));
    }

    *rpc_unsubscribe { |params, reply|
        var skipJack = subscriptions.removeAt(this.param(params, "subscription").asSymbol);
        skipJack !? (_.stop);
        reply.value((removed: skipJack.notNil));
    }

    *rpc_watchEnvironment { |params, reply|
        reply.value((enabled: this.watchEnvironment(this.param(params, "enabled") == "true")));
    }

    *watchEnvironment { |enable|
        if (enable and: { envRedirect.isNil }) {
            envRedirect = EnvironmentRedirect(currentEnvironment).dispatch_({ |key, value|
                this.notify(\envChanged, (key: key.asString, ref: value !? { this.describe(value) } ?? { null }))
            });
            envRedirect.push;
        };
        if (enable.not and: { envRedirect.notNil }) {
            if (currentEnvironment === envRedirect) { envRedirect.pop };
            envRedirect = nil;
        };
        ^envRedirect.notNil
    }

    *rpc_classes { |params, reply| reply.value(Class.allClasses.reject(_.isMetaClass).collect { |c| c.name.asString }) }

    *rpc_classInfo { |params, reply|
        var cls = this.param(params, "name").asSymbol.asClass ?? { TauriIPCError(-32602, "unknown class").throw };
        var method = { |m|
            (name: m.name.asString, file: m.filenameSymbol.asString, charPos: m.charPos,
                args: m.argNames.asArray.drop(1).collect { |argName, i|
                    (name: argName.asString, default: (m.prototypeFrame ? [])[i + 1] !? (_.asCompileString) ?? { null })
                })
        };
        reply.value((name: cls.name.asString, superclass: cls.superclass !? { |s| s.name.asString } ?? { null },
            file: cls.filenameSymbol.asString, charPos: cls.charPos,
            instVars: cls.instVarNames.asArray.collect(_.asString), classVars: cls.classVarNames.asArray.collect(_.asString),
            methods: cls.methods.asArray.collect(method), classMethods: cls.class.methods.asArray.collect(method),
            subclasses: cls.subclasses.asArray.collect { |c| c.name.asString }));
    }

    // ---------------------------------------------------------------- objects

    *isScalar { |obj|
        ^obj.isNil or: { obj.isKindOf(Boolean) } or: { obj.isKindOf(SimpleNumber) }
            or: { obj.isKindOf(Symbol) } or: { obj.isKindOf(Char) }
    }

    *describe { |obj, withHandle = true|
        var error, string, ref;
        string = try { obj.asString(200) } { |e| error = e.errorString; "a " ++ obj.class.name };
        ref = (class: obj.class.name.asString, string: string.keep(200), expandable: this.isExpandable(obj));
        if (string.size > 200) { ref[\truncated] = true };
        if (withHandle and: { this.isScalar(obj).not }) { ref[\handle] = objects[obj] ?? { this.newHandle(obj) } };
        if (obj.isKindOf(Collection) and: { obj.isString.not }) { ref[\size] = obj.size };
        ref[\value] = case
            { obj.isNil } { null }
            { obj.isKindOf(Boolean) or: { obj.isKindOf(Integer) } } { obj }
            { obj.isKindOf(Float) and: { obj.isNaN.not and: { obj.abs != inf } } } { obj }
            { obj.isKindOf(Symbol) or: { obj.isKindOf(Char) } } { obj.asString }
            { obj.isString and: { obj.size <= 200 } } { obj };
        error !? { ref[\error] = error };
        ^ref
    }

    *newHandle { |obj|
        nextHandle = nextHandle + 1;
        handles[nextHandle] = obj;
        objects[obj] = nextHandle;
        ^nextHandle
    }

    *isExpandable { |obj|
        ^case
        { this.isScalar(obj) or: { obj.isString } } { false }
        { obj.isKindOf(EnvironmentRedirect) } { obj.envir.size > 0 }
        { obj.isKindOf(Collection) } { obj.size > 0 }
        { obj.class.instVarNames.notNil and: { obj.class.instVarNames.notEmpty } }
    }

    *children { |obj, offset, limit|
        var keys, size = 0, at;
        case
        { obj.isKindOf(EnvironmentRedirect) } { ^this.children(obj.envir, offset, limit) }
        { obj.isKindOf(Dictionary) } {
            keys = obj.keys.asArray.sort { |a, b| a.asString < b.asString };
            size = keys.size;
            at = { |i| [keys[i].asString, obj[keys[i]]] };
        }
        { this.isScalar(obj) or: { obj.isString } } { }
        { obj.isKindOf(SequenceableCollection) } { size = obj.size; at = { |i| [i, obj[i]] } }
        { obj.isKindOf(Collection) } { keys = obj.asArray; size = keys.size; at = { |i| [i, keys[i]] } }
        { keys = obj.class.instVarNames ? []; size = keys.size; at = { |i| [keys[i].asString, obj.instVarAt(i)] } };
        ^[size, Array.series(max(0, min(offset + limit, size) - offset), offset).collect(at)]
    }

    *plain { |env| ^if (env.isKindOf(EnvironmentRedirect)) { env.envir } { env } }

    *changed { |before, after|
        ^(before.keys ++ after.keys).asArray.select { |key| before[key] !== after[key] }
            .sort { |a, b| a.asString < b.asString }
            .collect { |key| (key: key.asString, ref: after[key] !? { |value| this.describe(value) } ?? { null }) }
    }

    *snapshot { |obj| ^try { [obj.class, obj.asString(500), if (obj.isKindOf(Collection)) { obj.size }] } }

    *decode { |value|
        var key, item;
        if (value.isKindOf(Dictionary).not or: { value.size != 1 }) { TauriIPCError(-32602, "bad value").throw };
        key = value.keys.asArray.first;
        item = value[key];
        ^switch (key,
            "nil", { nil },
            "bool", { item == "true" },
            "int", { item.asInteger },
            "float", { item.asFloat },
            "str", { item.asString },
            "sym", { item.asSymbol },
            "array", { item.collect { |x| this.decode(x) } },
            "ref", { this.resolve(item) },
            { TauriIPCError(-32602, "bad value type: " ++ key).throw })
    }

    *addDescriber { |className, func| describers[className.asSymbol] = func }

    *extra { |obj|
        var cls = obj.class;
        while { cls.notNil and: { describers[cls.name].isNil } } { cls = cls.superclass };
        ^cls !? { try { describers[cls.name].value(obj) } { |e| (describerError: e.errorString) } }
    }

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
