(
    available: { |reply| reply.value(TauriLSP.available) },
    start: { |reply, params| reply.value(TauriLSP.start(TauriIPC.param(params, "capabilities"))) },
    // parseJSON gives the true of JSON as the string "true".
    message: { |reply, params| TauriLSP.receive(TauriIPC.param(params, "message").asString, params["more"].asString == "true"); reply.value(nil) }
)
