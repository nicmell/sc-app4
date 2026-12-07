//! The Rust bridge of sc-app, which `bridge.rs` describes.

mod bridge;
mod lsp;
mod osc;
mod sclang;
mod stdio;

pub use bridge::{Bridge, CLOSE_REPLACED, Event, Options, start};
