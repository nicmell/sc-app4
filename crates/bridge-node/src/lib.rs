//! The Node addon of the bridge of `crates/bridge`, which `packages/sclang-rpc-bridge/src/native.ts` loads.

use std::io;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use sclang_bridge::{Bridge, Event, Options};

/// The options of `startBridge`.
#[napi(object)]
pub struct NativeOptions {
    /// The UDP address of sclang, such as "127.0.0.1:57120" or "[::1]:57120".
    pub sclang: String,
    /// The path of sclang, which the bridge starts when a client connects.
    pub sclang_path: String,
    /// Whether the output of sclang also goes to the stdout and the stderr of the process.
    pub echo: bool,
    /// The port of the WebSocket on 127.0.0.1. Port 0 picks a free port.
    pub port: u32,
    /// The port on 127.0.0.1 where sclang dials the channel of the language server. Port 0 picks a free port.
    pub lsp_port: Option<u32>,
    /// A folder that the bridge serves to `GET` and `HEAD`.
    pub files: Option<String>,
}

/// An event of the bridge: its kind, and its text for a log.
#[napi(object)]
pub struct NativeEvent {
    pub kind: String,
    pub text: String,
}

/// The callback of the events, which JavaScript calls with the event alone.
type OnEvent = ThreadsafeFunction<NativeEvent, (), NativeEvent, Status, false>;

/// A running bridge.
#[napi]
pub struct NativeBridge {
    port: u32,
    lsp_port: Option<u32>,
    lsp_error: Option<String>,
    bridge: Mutex<Option<Bridge>>,
    /// The callback keeps the Node process alive until `close` drops it.
    on_event: Arc<Mutex<Option<OnEvent>>>,
}

#[napi]
impl NativeBridge {
    /// The port of the WebSocket.
    #[napi(getter)]
    pub fn port(&self) -> u32 {
        self.port
    }

    /// The port of the channel of the language server, unless the channel is off.
    #[napi(getter)]
    pub fn lsp_port(&self) -> Option<u32> {
        self.lsp_port
    }

    /// Why the channel of the language server is off, such as a busy port.
    #[napi(getter)]
    pub fn lsp_error(&self) -> Option<String> {
        self.lsp_error.clone()
    }

    /// Writes `bytes` to the stdin of the sclang that runs. While none runs, they go nowhere.
    #[napi]
    pub fn write_stdin(&self, bytes: Buffer) {
        if let Some(bridge) = lock(&self.bridge).as_ref() {
            bridge.write_stdin(bytes.to_vec());
        }
    }

    /// Stops the bridge and its sclang, then drops the callback of its events, so that the process can exit.
    #[napi]
    pub async fn close(&self) -> Result<()> {
        let bridge = lock(&self.bridge).take();
        if let Some(bridge) = bridge {
            bridge.stop().await;
        }
        lock(&self.on_event).take();
        Ok(())
    }
}

/// Binds the ports on 127.0.0.1, and starts a bridge between a client of the WebSocket and sclang, which a client
/// starts. A busy port of the language server leaves the channel off, with the error in `lspError`. Rejects on a busy
/// port of the WebSocket, and when the host of sclang does not resolve or has no IPv4 address.
#[napi]
pub async fn start_bridge(options: NativeOptions, on_event: OnEvent) -> Result<NativeBridge> {
    let (lsp, lsp_port, lsp_error) = match options.lsp_port.map(bind) {
        Some(Ok(listener)) => {
            let port = listener.local_addr().map_err(|error| Error::from_reason(error.to_string()))?.port();
            (Some(listener), Some(u32::from(port)), None)
        }
        Some(Err(error)) => (None, None, Some(error)),
        None => (None, None, None),
    };
    let listener = bind(options.port).map_err(Error::from_reason)?;
    let on_event = Arc::new(Mutex::new(Some(on_event)));
    let emit = on_event.clone();
    let files = options.files.map(PathBuf::from);
    let options = Options {
        listener,
        sclang: options.sclang,
        sclang_path: options.sclang_path,
        echo: options.echo,
        routes: axum::Router::new(),
        lsp,
        files,
    };
    let started = sclang_bridge::start(options, move |event| {
        if let Some(on_event) = lock(&emit).as_ref() {
            on_event.call(NativeEvent { kind: kind(&event).into(), text: event.to_string() }, ThreadsafeFunctionCallMode::NonBlocking);
        }
    });
    let bridge = started.await.map_err(|error| Error::from_reason(error.to_string()))?;
    Ok(NativeBridge { port: u32::from(bridge.port), lsp_port, lsp_error, bridge: Mutex::new(Some(bridge)), on_event })
}

/// A listener on 127.0.0.1 at `port`, or its error in the words of Node, such as `listen EADDRINUSE: …`.
fn bind(port: u32) -> std::result::Result<TcpListener, String> {
    let port = u16::try_from(port).map_err(|_| format!("{port} is not a port"))?;
    TcpListener::bind(("127.0.0.1", port)).map_err(|error| {
        let code = match error.kind() {
            io::ErrorKind::AddrInUse => " EADDRINUSE",
            io::ErrorKind::AddrNotAvailable => " EADDRNOTAVAIL",
            io::ErrorKind::PermissionDenied => " EACCES",
            _ => "",
        };
        format!("listen{code}: {error} 127.0.0.1:{port}")
    })
}

/// The kind of `event`, as `BridgeEvent` in `packages/sclang-rpc-bridge/src/bridge.ts` names it.
fn kind(event: &Event) -> &'static str {
    match event {
        Event::ClientConnected => "client-connected",
        Event::ClientClosed => "client-closed",
        Event::Unreachable(_) => "unreachable",
        Event::LspConnected => "lsp-connected",
        Event::LspClosed => "lsp-closed",
        Event::LspInvalid(_) => "lsp-invalid",
        Event::LspRefused => "lsp-refused",
        Event::LspAcceptFailed(_) => "lsp-accept-failed",
        Event::BlobInvalid(_) => "blob-invalid",
        Event::SclangStarted(_) => "sclang-started",
        Event::SclangStopped(_) => "sclang-stopped",
        Event::StdinDropped => "stdin-dropped",
        Event::StdinFailed(_) => "stdin-failed",
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
