// The methods example.scope and example.unscope: API.load of the RPC quark takes the namespace from the name of this
// file.
(
    // Server:scope. With the id of a scope, the controls of its window.
    scope: { |reply, params|
        var id = params["scope"], scope;
        var numChannels = params["numChannels"] !? (_.asInteger), index = params["index"] !? (_.asInteger);
        var bufsize = params["bufsize"] !? (_.asInteger), zoom = params["zoom"] !? (_.asFloat);
        var rate = params["rate"] !? { |name|
            if (#["audio", "control"].includesEqual(name.asString).not) { RPCError(-32602, "rate must be audio or control").throw };
            name.asSymbol
        };
        if (id.isNil) {
            scope = ExampleScope(Server.default, numChannels, index, bufsize, zoom, rate);
        } {
            scope = ExampleScope.all[id.asInteger] ?? { RPCError(-32002, "unknown scope " ++ id).throw };
            scope.setProperties(numChannels, index, bufsize, zoom, rate);
        };
        reply.value(scope.settings);
    },
    unscope: { |reply, params|
        var scope = ExampleScope.all[RPC.param(params, "scope").asInteger];
        scope !? (_.quit);
        reply.value((removed: scope.notNil));
    }
)
