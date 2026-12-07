//! The OSC messages of the WebSocket of the bridge, which `docs/bridge.md` lists.

use axum::body::Bytes;

/// A message of the client, by its address.
#[derive(Debug, PartialEq, Eq)]
pub enum FromClient<'a> {
    /// `/stdio ,b`, with its blob: bytes for the stdin of sclang.
    Stdio(&'a [u8]),
    /// `/lsp ,b`, for the language server, which reads the whole message.
    Lsp,
    /// `/start`: start sclang, unless it runs.
    Start,
    /// `/stop`: stop sclang.
    Stop,
    /// A `/stdio` or a `/lsp` whose blob does not fit the message: its address.
    Invalid(&'static str),
    /// Any other message, for the UDP port of sclang.
    Other,
}

/// Reads the address of `message`, and the blob of `/stdio` and `/lsp`.
pub fn from_client(message: &[u8]) -> FromClient<'_> {
    if message.starts_with(b"/start\0\0") {
        return FromClient::Start;
    }
    if message.starts_with(b"/stop\0\0\0") {
        return FromClient::Stop;
    }
    if let Some(rest) = message.strip_prefix(b"/stdio\0\0") {
        return blob(rest).map_or(FromClient::Invalid("/stdio"), FromClient::Stdio);
    }
    if let Some(rest) = message.strip_prefix(b"/lsp\0\0\0\0") {
        return blob(rest).map_or(FromClient::Invalid("/lsp"), |_| FromClient::Lsp);
    }
    FromClient::Other
}

/// The blob of a message after its address: the type tags `,b`, then the size of the blob and its bytes, which fill
/// the rest of the message up to a multiple of 4.
fn blob(rest: &[u8]) -> Option<&[u8]> {
    let (size, blob) = rest.strip_prefix(b",b\0\0")?.split_first_chunk::<4>()?;
    let size = u32::from_be_bytes(*size) as usize;
    (blob.len() == size.next_multiple_of(4)).then(|| &blob[..size])
}

/// The OSC message `address` with the type tags `,b` and `bytes` as its blob.
pub fn with_blob(address: &str, bytes: &[u8]) -> Bytes {
    let mut message = Vec::with_capacity(address.len() + 12 + bytes.len());
    push_string(&mut message, address);
    push_string(&mut message, ",b");
    message.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    message.extend_from_slice(bytes);
    message.resize(message.len().next_multiple_of(4), 0);
    Bytes::from(message)
}

/// The OSC message `address` with the type tags `,i` and `value`.
pub fn with_int(address: &str, value: i32) -> Bytes {
    let mut message = Vec::new();
    push_string(&mut message, address);
    push_string(&mut message, ",i");
    message.extend_from_slice(&value.to_be_bytes());
    Bytes::from(message)
}

/// The OSC message `address` with the type tags `,s` and `text`.
pub fn with_string(address: &str, text: &str) -> Bytes {
    let mut message = Vec::new();
    push_string(&mut message, address);
    push_string(&mut message, ",s");
    push_string(&mut message, text);
    Bytes::from(message)
}

/// The OSC message `address` without arguments.
pub fn without_arguments(address: &str) -> Bytes {
    let mut message = Vec::new();
    push_string(&mut message, address);
    push_string(&mut message, ",");
    Bytes::from(message)
}

/// Appends `text` as an OSC string: its bytes, then 1 to 4 NULs, up to a multiple of 4.
fn push_string(message: &mut Vec<u8>, text: &str) {
    message.extend_from_slice(text.as_bytes());
    message.resize((message.len() + 1).next_multiple_of(4), 0);
}

/// The argument of a message of the bridge, for the tests.
#[cfg(test)]
#[derive(Debug, PartialEq, Eq)]
pub enum Argument {
    None,
    Blob(Vec<u8>),
    Int(i32),
    String(String),
}

/// The address of a message of the bridge, and its argument, for the tests.
#[cfg(test)]
pub fn decode(message: &[u8]) -> (String, Argument) {
    let string = |at: usize| {
        let end = at + message[at..].iter().position(|byte| *byte == 0).expect("a string ends with a NUL");
        (String::from_utf8(message[at..end].to_vec()).unwrap(), (end + 1).next_multiple_of(4))
    };
    let (address, at) = string(0);
    let (tags, at) = string(at);
    let argument = match tags.as_str() {
        "," => Argument::None,
        ",b" => {
            let size = u32::from_be_bytes(message[at..at + 4].try_into().unwrap()) as usize;
            assert_eq!(message.len(), (at + 4 + size).next_multiple_of(4), "the blob fills {address}");
            Argument::Blob(message[at + 4..at + 4 + size].to_vec())
        }
        ",i" => Argument::Int(i32::from_be_bytes(message[at..at + 4].try_into().unwrap())),
        ",s" => Argument::String(string(at).0),
        other => panic!("{address} with the type tags {other}"),
    };
    (address, argument)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blob_message_pads_its_address_its_type_tags_and_its_blob() {
        assert_eq!(&with_blob("/rpc", b"{}\n")[..], b"/rpc\0\0\0\0,b\0\0\0\0\0\x03{}\n\0");
        assert_eq!(&with_blob("/stdio", b"")[..], b"/stdio\0\0,b\0\0\0\0\0\0");
        assert_eq!(&without_arguments("/lsp/closed")[..], b"/lsp/closed\0,\0\0\0");
        assert_eq!(&with_int("/start", 4242)[..], b"/start\0\0,i\0\0\0\0\x10\x92");
        assert_eq!(&with_string("/stop", "exited")[..], b"/stop\0\0\0,s\0\0exited\0\0");
    }

    #[test]
    fn the_client_messages_go_by_their_address() {
        assert_eq!(from_client(&with_blob("/stdio", "1 + 2\x0c é".as_bytes())), FromClient::Stdio("1 + 2\x0c é".as_bytes()));
        assert_eq!(from_client(&with_blob("/lsp", b"{\"id\":1}")), FromClient::Lsp);
        assert_eq!(from_client(&without_arguments("/start")), FromClient::Start);
        assert_eq!(from_client(b"/stop\0\0\0"), FromClient::Stop);
        for other in [&with_blob("/rpc", b"{}")[..], b"/stdio/send\0,b\0\0\0\0\0\0", b"/lspx\0\0\0,b\0\0", b"not osc"] {
            assert_eq!(from_client(other), FromClient::Other, "{other:?}");
        }
    }

    #[test]
    fn a_blob_that_does_not_fit_its_message_is_invalid() {
        let mut short = with_blob("/stdio", b"abcd").to_vec();
        short.truncate(short.len() - 4);
        let mut long = with_blob("/lsp", b"ab").to_vec();
        long.extend_from_slice(&[0; 4]);
        let cases: [(&[u8], &str); 4] =
            [(&short, "/stdio"), (&long, "/lsp"), (b"/stdio\0\0,s\0\0a\0\0\0", "/stdio"), (b"/lsp\0\0\0\0,b\0\0\0\0", "/lsp")];
        for (message, address) in cases {
            assert_eq!(from_client(message), FromClient::Invalid(address), "{message:?}");
        }
    }
}
