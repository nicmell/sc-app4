// LSP exists only with sclang -i rpc.
var lsp = { \LSP.asClass ?? { RPCError(-32000, "the language server needs sclang -i rpc").throw } };
(
    available: { |reply| reply.value(\LSP.asClass.notNil and: { \LSP.asClass.available }) },
    start: { |reply, params| reply.value(lsp.value.start(RPC.param(params, "capabilities"))) }
)
