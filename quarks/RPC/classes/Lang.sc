// The interpreter and the class library seen from the bridge: eval, history, classes, classInfo.
Lang {
    *rpc_eval { |params, reply|
        var code = RPC.param(params, "code").asString, env = Objects.environment(params["document"]);
        var pre = thisProcess.interpreter.preProcessor, savedPath = thisProcess.nowExecutingPath, func, before, result;
        pre !? { code = pre.value(code, thisProcess.interpreter) };
        func = code.compile ?? { RPCError(-32001, "compile error").throw };
        before = this.plain(env).copy;
        protect {
            thisProcess.nowExecutingPath = params["path"];
            result = env.use(func);
        } { thisProcess.nowExecutingPath = savedPath };
        if (params["post"] == "true") { ("-> " ++ result).postln };
        reply.value((ref: Objects.describe(result), changed: this.changed(before, this.plain(env))));
    }

    *rpc_history { |params, reply|
        var limit = (params["limit"] ? 100).asInteger;
        var lines = History.current !? { |h| h.lines.asArray } ? [];
        reply.value((
            started: History.started,
            lines: lines.keep(limit).collect { |line| (time: line[0], who: line[1].asString, code: line[2]) }
        ));
    }

    *rpc_classes { |params, reply| reply.value(Class.allClasses.reject(_.isMetaClass).collect { |c| c.name.asString }) }

    *rpc_classInfo { |params, reply|
        var cls = RPC.param(params, "name").asSymbol.asClass ?? { RPCError(-32602, "unknown class").throw };
        var method = { |m|
            (name: m.name.asString, file: m.filenameSymbol.asString, charPos: m.charPos,
                args: m.argNames.asArray.drop(1).collect { |argName, i|
                    (name: argName.asString, default: (m.prototypeFrame ? [])[i + 1] !? (_.asCompileString) ?? { RPC.null })
                })
        };
        reply.value((name: cls.name.asString, superclass: cls.superclass !? { |s| s.name.asString } ?? { RPC.null },
            file: cls.filenameSymbol.asString, charPos: cls.charPos,
            instVars: cls.instVarNames.asArray.collect(_.asString), classVars: cls.classVarNames.asArray.collect(_.asString),
            methods: cls.methods.asArray.collect(method), classMethods: cls.class.methods.asArray.collect(method),
            subclasses: cls.subclasses.asArray.collect { |c| c.name.asString }));
    }

    *plain { |env| ^if (env.isKindOf(EnvironmentRedirect)) { env.envir } { env } }

    *changed { |before, after|
        ^(before.keys ++ after.keys).asArray.select { |key| before[key] !== after[key] }
            .sort { |a, b| a.asString < b.asString }
            .collect { |key| (key: key.asString, ref: after[key] !? { |value| Objects.describe(value) } ?? { RPC.null }) }
    }
}
