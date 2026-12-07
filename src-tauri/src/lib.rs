mod config;
mod plugins;
mod sclang;

use std::sync::Mutex;
use std::time::Duration;

use sclang_bridge::stdio;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

/// How long sclang gets to quit its servers and exit when the app stops.
const SCLANG_GRACE: Duration = Duration::from_secs(5);

/// The sclang of the app, while it runs.
#[derive(Default)]
struct SclangProcess(Mutex<Option<sclang::Sclang>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SclangProcess::default())
        .setup(|app| {
            let (bridge, plugins) = match start(app.handle()) {
                Ok((url, plugins, lsp_port, stdio)) => {
                    let mut bridge = json!({ "url": url });
                    if let Some(port) = lsp_port {
                        bridge["lspPort"] = port.into();
                    }
                    if stdio {
                        bridge["stdio"] = true.into();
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
                && let Some(sclang) = app.state::<SclangProcess>().0.lock().unwrap().take()
                && let Err(e) = sclang.stop(SCLANG_GRACE)
            {
                eprintln!("sclang: cannot stop: {e}");
            }
        });
}

/// Reads the configuration, starts sclang, then the bridge. Returns the URL of the WebSocket, the URL of the list of the
/// plugins, which the bridge serves, the port of the channel of the language server, when the bridge has it, and
/// whether the bridge carries the stdio of sclang.
fn start(app: &AppHandle) -> Result<(String, String, Option<u16>, bool), String> {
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
    let output = config.stdio.enabled.then(stdio::Output::new);
    let errors = output.clone();
    let on_stdin_error = move |error: std::io::Error| {
        let line = format!("ERROR: cannot write to the stdin of sclang: {error}\n");
        eprint!("stdio: {line}");
        if let Some(output) = &errors {
            output.push(stdio::Stream::Err, line.into());
        }
    };
    let mut sclang = sclang::start(&config.sclang_path, config.sclang_port(), output.is_some(), on_stdin_error)?;
    eprintln!("sclang: {} runs on UDP port {}, pid {}", config.sclang_path, config.sclang_port(), sclang.pid());
    match lsp_port {
        Some(port) => eprintln!("lsp: waiting for sclang on 127.0.0.1:{port}, for the language server"),
        None if !config.lsp.enabled => eprintln!("lsp: off in {}", path.display()),
        None => {}
    }
    let stdio = output.zip(sclang.take_output()).map(|(output, (stdout, stderr))| {
        output.read(stdio::Stream::Out, stdout, std::io::stdout());
        output.read(stdio::Stream::Err, stderr, std::io::stderr());
        sclang_bridge::Stdio { output, stdin: sclang.stdin() }
    });
    let has_stdio = stdio.is_some();
    if !has_stdio {
        eprintln!("stdio: off in {}", path.display());
    }
    *app.state::<SclangProcess>().0.lock().unwrap() = Some(sclang);
    let cannot_start = |e: std::io::Error| format!("cannot start the bridge of {}: {e}", path.display());
    let listener = std::net::TcpListener::bind(("127.0.0.1", config.port)).map_err(&cannot_start)?;
    let plugins_url = format!("http://127.0.0.1:{}/plugins/", listener.local_addr().map_err(&cannot_start)?.port());
    let routes = plugins::routes(&plugins, &plugins_url);
    let options = sclang_bridge::Options { listener, sclang: config.sclang.clone(), routes, lsp, stdio, files: None };
    let started = sclang_bridge::start(options, |event| eprintln!("bridge: {event}"));
    let bridge = tauri::async_runtime::block_on(started).map_err(&cannot_start)?;
    eprintln!(
        "bridge: waiting for a client on ws://127.0.0.1:{}, for sclang at UDP {}, from {}, with the plugins of {}",
        bridge.port,
        config.sclang,
        path.display(),
        plugins.display()
    );
    Ok((format!("ws://127.0.0.1:{}", bridge.port), plugins_url, lsp_port, has_stdio))
}

/// The listener of the language server on 127.0.0.1:`port`. On a busy port, a line in the log and None: the app runs
/// without the language server.
fn bind_lsp(port: u16) -> Option<std::net::TcpListener> {
    std::net::TcpListener::bind(("127.0.0.1", port))
        .inspect_err(|error| eprintln!("lsp: port {port} is busy: the language server stays off ({error})"))
        .ok()
}
