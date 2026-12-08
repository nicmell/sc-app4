// The registry of the bridge methods: namespaces of selectors, each with a function
// { |reply, params| }. A method without a namespace belongs to rpc.
API {
    // resets: one function per namespace, which hello runs.
    classvar <namespaces, resets;

    *initClass {
        namespaces = IdentityDictionary.new;
        resets = IdentityDictionary.new;
        [RPC, Objects, Lang].do { |class| this.expose(\rpc, class) };
    }

    *add { |namespace, selector, function|
        var functions = namespaces[namespace.asSymbol];
        if (functions.isNil) { functions = IdentityDictionary.new; namespaces[namespace.asSymbol] = functions };
        functions[selector.asSymbol] = function;
    }

    *addAll { |namespace, functions|
        functions.keysValuesDo { |selector, function| this.add(namespace, selector, function) }
    }

    *addReset { |namespace, function| resets[namespace.asSymbol] = function }

    *reset { |namespace|
        var functions = if (namespace.isNil) { resets.values } { [resets[namespace.asSymbol]] };
        functions.do { |function| function !? { try { function.value } { |error| error.reportError } } };
    }

    // Adds every class method rpc_<selector> { |params, reply| } of class.
    *expose { |namespace, class|
        class.class.methods.do { |method|
            var name = method.name.asString;
            if (name.beginsWith("rpc_")) {
                this.add(namespace, name.drop(4), { |reply, params| class.perform(method.name, params, reply) })
            }
        }
    }

    // Adds the functions of every apis/<namespace>.rpc.scd file in the installed quarks and
    // extensions. Each file returns an Event of functions.
    *load {
        Main.packages.do { |package|
            (package.value +/+ "apis" +/+ "*.rpc.scd").pathMatch.sort.do { |path|
                var functions = try { path.load } { |error| error.reportError; nil };
                if (functions.isKindOf(Dictionary)) {
                    this.addAll(path.basename.split($.).first, functions)
                } {
                    "API: % does not return an Event of functions".format(path).warn
                }
            }
        }
    }

    *selectors { |namespace|
        ^(namespaces[namespace.asSymbol] ? ()).keys.asArray.collect(_.asString).sort
    }

    // "namespace.selector" of every method outside rpc.
    *paths {
        ^namespaces.keys.asArray.reject { |namespace| namespace == \rpc }.collect { |namespace|
            this.selectors(namespace).collect { |selector| namespace.asString ++ "." ++ selector }
        }.flatten.sort
    }

    *find { |method|
        var parts = method.asString.split($.), namespace, selector;
        #namespace, selector = if (parts.size == 1) { [\rpc, parts[0]] } { [parts[0], parts.drop(1).join($.)] };
        ^namespaces[namespace.asSymbol] !? { |functions| functions[selector.asSymbol] }
    }

    // Runs method and answers id once, at the address from: an error raised after the answer goes
    // to the post window.
    *call { |id, method, params, from|
        var function = this.find(method), answered = false, reply;
        if (function.isNil) { ^RPC.fail(id, RPCError(-32601, "method not found: " ++ method), from) };
        reply = { |result|
            if (answered.not) {
                answered = true;
                id !? { RPC.send((jsonrpc: "2.0", id: id, result: result ?? { RPC.null }), from) }
            }
        };
        // Qt refuses calls outside AppClock, and the OSC message of a request arrives outside it.
        {
            try { function.value(reply, params) } { |error|
                if (answered) { error.reportError } { answered = true; RPC.fail(id, error, from) }
            };
        }.defer;
    }
}
