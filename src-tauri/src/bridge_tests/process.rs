//! The sclang process: a start without the quark, code on stdin, and the shutdown.

use std::time::{Duration, Instant};

use super::{Bridge, TIMEOUT};
use crate::hub::{SclangEvent, Status};
use crate::sclang::{NOT_RUNNING, QUARK_MISSING};

#[test]
#[ignore]
fn a_missing_quark_fails_with_the_install_command() {
    let yaml = "includePaths: []\nexcludePaths: []\npostInlineWarnings: false\n";
    let b = Bridge::launch("a_missing_quark_fails_with_the_install_command", Some(yaml));
    let deadline = Instant::now() + Duration::from_secs(60);
    let status = loop {
        match b.next_event(deadline).expect("a final status within 60 s") {
            SclangEvent::Status { status } if status.is_final() => break status,
            SclangEvent::Notification { method, .. } => assert_ne!(method, "ready", "the bridge started without the quark"),
            _ => {}
        }
    };
    assert_eq!(status, Status::Failed { message: QUARK_MISSING.into() });
}

#[test]
#[ignore]
fn code_on_stdin_posts_its_result_and_shutdown_ends_sclang() {
    let b = Bridge::start("code_on_stdin_posts_its_result_and_shutdown_ends_sclang");
    b.sclang.eval("1 + 2").unwrap();
    let result = b.notification("evalResult", TIMEOUT);
    assert_eq!(result["ref"]["value"], 3, "{result}");
    b.post_containing("-> 3", TIMEOUT);

    b.sclang.eval("[1, 2]").unwrap();
    let result = b.notification("evalResult", TIMEOUT);
    assert_eq!(result["code"], "[1, 2]", "{result}");
    assert!(result["ref"].get("handle").is_none(), "{result}");

    let started = Instant::now();
    b.sclang.shutdown(Duration::from_secs(2));
    let elapsed = started.elapsed();
    assert_eq!(b.status(Status::is_final, Duration::from_secs(1)), Status::Exited { code: Some(0) });
    assert!(elapsed < Duration::from_secs(2), "shutdown took {elapsed:?}");
    assert_eq!(b.sclang.eval("1"), Err(NOT_RUNNING.to_owned()));
}
