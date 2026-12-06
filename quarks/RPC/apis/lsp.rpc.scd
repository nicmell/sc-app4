(
    available: { |reply| reply.value(LSP.available) },
    start: { |reply, params| reply.value(LSP.start(RPC.param(params, "capabilities"), params["port"] !? (_.asInteger))) }
)
