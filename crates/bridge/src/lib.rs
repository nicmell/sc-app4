//! The Rust bridge of sc-app, which `bridge.rs` describes.

mod bridge;
mod lsp;
mod osc;
pub mod sclang;
pub mod stdio;

pub use bridge::{Bridge, CLOSE_REPLACED, Event, Options, Stdio, start};
