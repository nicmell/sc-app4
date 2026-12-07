mod config;
mod plugins;

use std::sync::Mutex;

use sclang_bridge::Bridge;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

/// The bridge of the app, while it runs.
#[derive(Default)]
struct BridgeState(Mutex<Option<Bridge>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BridgeState::default())
        .setup(|app| {
            let (bridge, plugins) = match start(app.handle()) {
                Ok((url, plugins, lsp_port)) => {
                    let mut bridge = json!({ "url": url });
                    if let Some(port) = lsp_port {
                        bridge["lspPort"] = port.into();
                    }
                    (bridge, json!(plugins))
                }
                Err(error) => (json!({ "error": error }), Value::Null),
            };
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sc-app")
                .inner_size(1100.0, 750.0)
                .initialization_script(format!("window.__SCLANG_RPC__ = {bridge}; window.__SC_APP_PLUGINS_URL__ = {plugins};"))
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event
                && let Some(bridge) = app.state::<BridgeState>().0.lock().unwrap().take()
            {
                tauri::async_runtime::block_on(bridge.stop());
            }
        });
}

/// Reads the configuration, then starts the bridge, which starts sclang when the page connects. Returns the URL of the
/// WebSocket, the URL of the list of the plugins, which the bridge serves, and the port of the channel of the language
/// server, when the bridge has it.
fn start(app: &AppHandle) -> Result<(String, String, Option<u16>), String> {
    let (dir, plugins) = match config::dev_app_dir() {
        Some(app_dir) => (app_dir.join("config"), app_dir.join("plugins")),
        None => {
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let plugins = dir.join("plugins");
            (dir, plugins)
        }
    };
    let (config, path) = config::load_or_create(&dir)?;
    let lsp = if config.lsp.enabled { bind_lsp(config.lsp.port) } else { None };
    let lsp_port = lsp.as_ref().and_then(|listener| listener.local_addr().ok()).map(|address| address.port());
    match lsp_port {
        Some(port) => eprintln!("lsp: waiting for sclang on 127.0.0.1:{port}, for the language server"),
        None if !config.lsp.enabled => eprintln!("lsp: off in {}", path.display()),
        None => {}
    }
    let cannot_start = |e: std::io::Error| format!("cannot start the bridge of {}: {e}", path.display());
    let listener = std::net::TcpListener::bind(("127.0.0.1", config.port)).map_err(&cannot_start)?;
    let plugins_url = format!("http://127.0.0.1:{}/plugins/", listener.local_addr().map_err(&cannot_start)?.port());
    let routes = plugins::routes(&plugins, &plugins_url);
    let options = sclang_bridge::Options {
        listener,
        sclang: config.sclang.clone(),
        sclang_path: config.sclang_path.clone(),
        echo: true,
        routes,
        lsp,
        files: None,
    };
    let started = sclang_bridge::start(options, |event| eprintln!("bridge: {event}"));
    let bridge = tauri::async_runtime::block_on(started).map_err(&cannot_start)?;
    eprintln!(
        "bridge: waiting for a client on ws://127.0.0.1:{}, for sclang {} at UDP {}, from {}, with the plugins of {}",
        bridge.port,
        config.sclang_path,
        config.sclang,
        path.display(),
        plugins.display()
    );
    let url = format!("ws://127.0.0.1:{}", bridge.port);
    *app.state::<BridgeState>().0.lock().unwrap() = Some(bridge);
    Ok((url, plugins_url, lsp_port))
}

/// The listener of the language server on 127.0.0.1:`port`. On a busy port, a line in the log and None: the app runs
/// without the language server.
fn bind_lsp(port: u16) -> Option<std::net::TcpListener> {
    std::net::TcpListener::bind(("127.0.0.1", port))
        .inspect_err(|error| eprintln!("lsp: port {port} is busy: the language server stays off ({error})"))
        .ok()
}
