// TauriLSP exists only with sclang -i tauri.
var lsp = { \TauriLSP.asClass ?? { TauriIPCError(-32000, "the language server needs sclang -i tauri").throw } };
(
    available: { |reply| reply.value(\TauriLSP.asClass.notNil and: { \TauriLSP.asClass.available }) },
    start: { |reply, params| reply.value(lsp.value.start(TauriIPC.param(params, "capabilities"))) },
    // parseJSON gives the true of JSON as the string "true".
    message: { |reply, params| lsp.value.receive(TauriIPC.param(params, "message").asString, params["more"].asString == "true"); reply.value(nil) }
)
