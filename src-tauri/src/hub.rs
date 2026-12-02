use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Serialize;
use serde_json::Value;

/// Event sent to the frontend.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SclangEvent {
    Post { text: String },
    Status { status: Status },
    Notification { method: String, params: Value },
}

/// State of the sclang process.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Status {
    #[default]
    Starting,
    Ready { lang_port: u16, version: String },
    Exited { code: Option<i32> },
    Failed { message: String },
}

impl Status {
    pub fn is_final(&self) -> bool {
        matches!(self, Status::Exited { .. } | Status::Failed { .. })
    }
}

/// Version of the bridge protocol that this app speaks.
pub const PROTOCOL: u64 = 3;

/// Receiver of the events, such as the frontend's channel.
pub type Sink = Box<dyn Fn(SclangEvent) + Send + Sync>;

/// Receiver of the params of the `lsp` notifications.
pub type LspHandler = Box<dyn Fn(&Value) + Send + Sync>;

const BACKLOG_BYTES: usize = 256 * 1024;

/// Keeps the recent output and the status of sclang, and forwards every event to the attached sink.
#[derive(Default)]
pub struct Hub {
    state: Mutex<HubState>,
}

#[derive(Default)]
struct HubState {
    backlog: String,
    status: Status,
    sink: Option<Sink>,
    lsp: Option<LspHandler>,
}

impl HubState {
    fn emit(&self, event: SclangEvent) {
        if let Some(sink) = &self.sink {
            sink(event);
        }
    }

    fn set_status(&mut self, status: Status) {
        if self.status.is_final() {
            return;
        }
        self.status = status.clone();
        self.emit(SclangEvent::Status { status });
    }
}

impl Hub {
    /// Sends the backlog and the current status to `sink`, then sends new events to it
    /// instead of the previous sink.
    pub fn attach(&self, sink: Sink) {
        let mut state = self.lock();
        if !state.backlog.is_empty() {
            sink(SclangEvent::Post {
                text: state.backlog.clone(),
            });
        }
        sink(SclangEvent::Status {
            status: state.status.clone(),
        });
        state.sink = Some(sink);
    }

    pub fn post(&self, text: &str) {
        let mut state = self.lock();
        state.backlog.push_str(text);
        trim_front(&mut state.backlog, BACKLOG_BYTES);
        state.emit(SclangEvent::Post {
            text: text.to_owned(),
        });
    }

    /// Sets the status, unless the current one is final.
    pub fn set_status(&self, status: Status) {
        self.lock().set_status(status);
    }

    /// Sends the `lsp` notifications to `handler` instead of the sink.
    pub fn set_lsp_handler(&self, handler: LspHandler) {
        self.lock().lsp = Some(handler);
    }

    /// Forwards a notification of the bridge. `ready` also sets the status: ready, or failed when
    /// the quark speaks another protocol.
    pub fn notify(&self, method: String, params: Value) {
        let mut state = self.lock();
        if method == "lsp" {
            if let Some(handler) = &state.lsp {
                return handler(&params);
            }
        }
        if method == "ready" {
            let lang_port = params["langPort"].as_u64().and_then(|port| u16::try_from(port).ok());
            let version = params["version"].as_str().unwrap_or_default().to_owned();
            state.set_status(match params["protocol"].as_u64() {
                Some(PROTOCOL) => Status::Ready {
                    lang_port: lang_port.unwrap_or_default(),
                    version,
                },
                protocol => Status::Failed {
                    message: format!(
                        "il quark TauriIPC parla il protocollo {}, l'app vuole il {PROTOCOL}: aggiorna il quark",
                        protocol.map_or("sconosciuto".into(), |p| p.to_string())
                    ),
                },
            });
        }
        state.emit(SclangEvent::Notification { method, params });
    }

    pub fn status(&self) -> Status {
        self.lock().status.clone()
    }

    fn lock(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Drops the start of `text` so that it fits in `limit` bytes, cutting on a character boundary.
fn trim_front(text: &mut String, limit: usize) {
    if text.len() > limit {
        let cut = text.ceil_char_boundary(text.len() - limit);
        text.drain(..cut);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::json;

    use super::*;

    fn recorder() -> (Sink, Arc<Mutex<Vec<SclangEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        (Box::new(move |event| sink_events.lock().unwrap().push(event)), events)
    }

    fn ready() -> Status {
        Status::Ready {
            lang_port: 57120,
            version: "3.14.1".into(),
        }
    }

    fn post(text: &str) -> SclangEvent {
        SclangEvent::Post { text: text.into() }
    }

    #[test]
    fn attach_gets_backlog_and_status_before_new_events() {
        let hub = Hub::default();
        hub.post("a");
        hub.post("b");
        hub.set_status(ready());
        let (sink, events) = recorder();
        hub.attach(sink);
        hub.post("c");
        let status = SclangEvent::Status { status: ready() };
        assert_eq!(*events.lock().unwrap(), [post("ab"), status, post("c")]);
    }

    #[test]
    fn attach_replaces_the_previous_sink() {
        let hub = Hub::default();
        let (first, first_events) = recorder();
        let (second, second_events) = recorder();
        hub.attach(first);
        hub.attach(second);
        hub.post("x");
        assert_eq!(first_events.lock().unwrap().len(), 1);
        assert_eq!(second_events.lock().unwrap().last(), Some(&post("x")));
    }

    #[test]
    fn backlog_is_cut_on_a_char_boundary() {
        let mut text = String::from("éa");
        trim_front(&mut text, 2);
        assert_eq!(text, "a");
        let mut text = String::from("abc");
        trim_front(&mut text, 3);
        assert_eq!(text, "abc");
    }

    #[test]
    fn ready_sets_the_status_and_is_forwarded() {
        let hub = Hub::default();
        let (sink, events) = recorder();
        hub.attach(sink);
        let params = json!({"protocol": 3, "langPort": 57120, "version": "3.14.1"});
        hub.notify("ready".into(), params.clone());
        assert_eq!(hub.status(), ready());
        let notification = SclangEvent::Notification {
            method: "ready".into(),
            params,
        };
        assert_eq!(events.lock().unwrap().last(), Some(&notification));
    }

    #[test]
    fn lsp_notifications_go_to_their_handler() {
        let hub = Hub::default();
        let (sink, events) = recorder();
        hub.attach(sink);
        hub.notify("lsp".into(), json!({"message": "{}"}));
        assert_eq!(events.lock().unwrap().len(), 2, "without a handler, the sink gets lsp too");
        let handled = Arc::new(Mutex::new(Vec::new()));
        let handler_log = handled.clone();
        hub.set_lsp_handler(Box::new(move |params| handler_log.lock().unwrap().push(params.clone())));
        hub.notify("lsp".into(), json!({"message": "{\"id\":1}"}));
        assert_eq!(*handled.lock().unwrap(), [json!({"message": "{\"id\":1}"})]);
        assert_eq!(events.lock().unwrap().len(), 2);
    }

    #[test]
    fn final_status_is_not_overwritten() {
        let hub = Hub::default();
        hub.set_status(Status::Exited { code: Some(0) });
        hub.set_status(Status::Starting);
        hub.notify("ready".into(), json!({"protocol": 3, "langPort": 57120, "version": "3.14.1"}));
        assert_eq!(hub.status(), Status::Exited { code: Some(0) });
    }

    #[test]
    fn another_protocol_fails_the_start() {
        let hub = Hub::default();
        hub.notify("ready".into(), json!({"protocol": 4, "langPort": 57120, "version": "3.15.0"}));
        let Status::Failed { message } = hub.status() else { panic!("{:?}", hub.status()) };
        assert!(message.contains("protocollo 4"), "{message}");
    }

    #[test]
    fn events_serialize_like_the_frontend_types() {
        let event = SclangEvent::Status { status: ready() };
        let expected = json!({"type": "status", "status": {"state": "ready", "langPort": 57120, "version": "3.14.1"}});
        assert_eq!(serde_json::to_value(event).unwrap(), expected);
        let event = SclangEvent::Status {
            status: Status::Exited { code: None },
        };
        let expected = json!({"type": "status", "status": {"state": "exited", "code": null}});
        assert_eq!(serde_json::to_value(event).unwrap(), expected);
    }
}
