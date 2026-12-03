// sclang objects seen from the bridge: handles, descriptions, targets, values, and the methods
// that inspect, call, pin and watch them.
TauriObjects {
    classvar handles, objects, nextHandle = 0, <pins, <describers;
    classvar subscriptions, nextSubscription = 0, envRedirect;

    *initClass {
        #handles, objects, pins, describers, subscriptions = { IdentityDictionary.new } ! 5;
        describers.putPairs([
            \Function, { |f| (source: f.def.sourceCode ? TauriIPC.null, args: f.def.argNames.asArray.collect(_.asString)) },
            \SynthDef, { |d| (controls: d.allControlNames.collect { |c| (name: c.name.asString, default: c.defaultValue) }) },
            \NodeProxy, { |p| (source: p.source.asCompileString.keep(500), playing: p.isPlaying) }
        ]);
    }

    *reset {
        this.watchEnvironment(false);
        subscriptions.do(_.stop);
        #handles, objects, subscriptions = { IdentityDictionary.new } ! 3;
    }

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

    *environment { |document| ^if (document.isNil) { currentEnvironment } { this.document(document).envir } }

    // The document of uri. Only an IDE defines Document, and the one of SC IDE creates no documents.
    *document { |uri|
        var class = \Document.asClass, document;
        if (class.isNil) { TauriIPCError(-32000, "documents need sclang -i tauri").throw };
        document = class.findByQUuid(uri);
        if (document.isNil) { TauriIPCError(-32002, uri.asString ++ ": no such document").throw };
        ^document
    }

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

    // ---------------------------------------------------------------- descriptions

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
            { obj.isNil } { TauriIPC.null }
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

    *snapshot { |obj| ^try { [obj.class, obj.asString(500), if (obj.isKindOf(Collection)) { obj.size }] } }

    *addDescriber { |className, func| describers[className.asSymbol] = func }

    *extra { |obj|
        var cls = obj.class;
        while { cls.notNil and: { describers[cls.name].isNil } } { cls = cls.superclass };
        ^cls !? { try { describers[cls.name].value(obj) } { |e| (describerError: e.errorString) } }
    }

    // ---------------------------------------------------------------- methods

    *rpc_inspect { |params, reply|
        var obj = this.resolve(TauriIPC.param(params, "target")), offset = (params["offset"] ? 0).asInteger;
        var page = this.children(obj, offset, (params["limit"] ? 100).asInteger), detail = this.describe(obj);
        detail.putPairs([\offset, offset, \total, page[0],
            \children, page[1].collect { |pair| (key: pair[0], ref: this.describe(pair[1])) }]);
        this.extra(obj) !? { |extra| detail[\extra] = extra };
        reply.value(detail);
    }

    *rpc_perform { |params, reply|
        var obj = this.resolve(TauriIPC.param(params, "target")), selector = TauriIPC.param(params, "selector").asSymbol;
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
            TauriIPC.param(params, "handles").do { |handle|
                handles.removeAt(handle.asInteger) !? { |obj| objects.removeAt(obj); released = released + 1 }
            }
        };
        reply.value((released: released, live: handles.size));
    }

    *rpc_roots { |params, reply|
        var roots = [\currentEnvironment, currentEnvironment, \topEnvironment, topEnvironment,
            \interpreter, thisProcess.interpreter, \pins, pins];
        \Document.asClass !? { |cls| roots = roots ++ [\documents, cls.allDocuments] };
        [\Ndef, \Pdef, \Tdef, \Pdefn, \Fdef].do { |name| name.asClass !? { |cls| roots = roots ++ [name, cls.all] } };
        reply.value(roots.clump(2).collect { |pair| (name: pair[0].asString, ref: this.describe(pair[1])) });
    }

    *rpc_pin { |params, reply|
        var name = TauriIPC.param(params, "name").asSymbol;
        pins[name] = this.resolve(TauriIPC.param(params, "target"));
        reply.value((name: name));
    }

    *rpc_unpin { |params, reply| reply.value((removed: pins.removeAt(TauriIPC.param(params, "name").asSymbol).notNil)) }

    *rpc_subscribe { |params, reply|
        var target = TauriIPC.param(params, "target"), obj = this.resolve(target), last = this.snapshot(obj);
        var id = (nextSubscription = nextSubscription + 1).asString;
        subscriptions[id.asSymbol] = SkipJack({
            var now;
            obj = try { this.resolve(target) };
            now = this.snapshot(obj);
            if (now != last) { last = now; TauriIPC.notify(\changed, (subscription: id, ref: this.describe(obj))) };
        }, (params["interval"] ? 0.25).asFloat, false, "tauriIPC" ++ id);
        reply.value((subscription: id, ref: this.describe(obj)));
    }

    *rpc_unsubscribe { |params, reply|
        var skipJack = subscriptions.removeAt(TauriIPC.param(params, "subscription").asSymbol);
        skipJack !? (_.stop);
        reply.value((removed: skipJack.notNil));
    }

    *rpc_watchEnvironment { |params, reply|
        reply.value((enabled: this.watchEnvironment(TauriIPC.param(params, "enabled") == "true")));
    }

    *watchEnvironment { |enable|
        if (enable and: { envRedirect.isNil }) {
            envRedirect = EnvironmentRedirect(currentEnvironment).dispatch_({ |key, value|
                TauriIPC.notify(\envChanged, (key: key.asString, ref: value !? { this.describe(value) } ?? { TauriIPC.null }))
            });
            envRedirect.push;
        };
        if (enable.not and: { envRedirect.notNil }) {
            if (currentEnvironment === envRedirect) { envRedirect.pop };
            envRedirect = nil;
        };
        ^envRedirect.notNil
    }
}
