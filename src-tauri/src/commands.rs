//! The commands of the frontend, and the state that they share.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::config;
use crate::hub::{Hub, SclangEvent, Status};
use crate::lsp::{self, Lsp, LspBridge};
use crate::rpc::{self, RpcError};
use crate::sclang::{self, Sclang};

const RPC_TIMEOUT: Duration = Duration::from_secs(30);

/// The hub, sclang if it started, and the LSP session over its bridge.
pub struct AppState {
    hub: Arc<Hub>,
    sclang: Option<Arc<Sclang>>,
    lsp: Arc<Lsp>,
}

impl AppState {
    /// Starts sclang from the path in the app configuration. If sclang cannot start, the status
    /// is failed and the LSP session answers that sclang is not running.
    pub fn start(app: &AppHandle) -> Self {
        let hub = Arc::new(Hub::default());
        let sclang = start_sclang(app, &hub)
            .inspect_err(|message| hub.set_status(Status::Failed { message: message.clone() }))
            .ok()
            .map(Arc::new);
        let bridge: Arc<dyn LspBridge> = match &sclang {
            Some(sclang) => sclang.clone(),
            None => Arc::new(lsp::Unavailable),
        };
        let lsp = Lsp::new(bridge, &hub);
        Self { hub, sclang, lsp }
    }

    pub fn shutdown(&self) {
        if let Some(sclang) = &self.sclang {
            sclang.shutdown(Duration::from_secs(2));
        }
    }

    fn sclang(&self) -> Result<&Sclang, String> {
        self.sclang.as_deref().ok_or_else(|| sclang::NOT_RUNNING.to_owned())
    }
}

fn start_sclang(app: &AppHandle, hub: &Arc<Hub>) -> Result<Sclang, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let (config, config_path) = config::load_or_create(&dir)?;
    Sclang::start(&config.sclang_path, &[], None, hub.clone()).map_err(|e| {
        format!(
            "cannot start {}: {e}. Check sclangPath in {}",
            config.sclang_path.display(),
            config_path.display()
        )
    })
}

#[tauri::command]
pub fn attach(state: State<'_, AppState>, on_event: Channel<SclangEvent>) {
    state.hub.attach(Box::new(move |event| {
        let _ = on_event.send(event);
    }));
}

#[tauri::command]
pub fn eval_code(state: State<'_, AppState>, code: String) -> Result<(), String> {
    state.sclang()?.eval(&code)
}

#[tauri::command]
pub fn stop_main(state: State<'_, AppState>) -> Result<(), String> {
    state.sclang()?.stop_main()
}

#[tauri::command]
pub async fn rpc(state: State<'_, AppState>, method: String, params: Option<Value>) -> Result<Value, RpcError> {
    let sclang = state
        .sclang
        .clone()
        .ok_or_else(|| RpcError::new(rpc::NOT_CONNECTED, sclang::NOT_RUNNING))?;
    tauri::async_runtime::spawn_blocking(move || sclang.rpc(&method, params, RPC_TIMEOUT))
        .await
        .map_err(|e| RpcError::new(-32000, e.to_string()))?
}

#[tauri::command]
pub fn lsp_attach(state: State<'_, AppState>, on_message: Channel<Value>) {
    state.lsp.attach(Box::new(move |message| {
        let _ = on_message.send(message);
    }));
}

#[tauri::command]
pub fn lsp_send(state: State<'_, AppState>, message: Value) {
    state.lsp.send(message);
}

/// Text of a class file, for the editor's view of a definition.
#[tauri::command]
pub fn read_source(path: String) -> Result<String, String> {
    let file = Path::new(&path);
    if !file.is_absolute() || file.extension().is_none_or(|extension| extension != "sc") {
        return Err(format!("{path}: the editor reads only .sc files with an absolute path"));
    }
    std::fs::read_to_string(file).map_err(|e| format!("{path}: {e}"))
}
