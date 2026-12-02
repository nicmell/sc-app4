//! The text of sclang's output, which arrives in chunks of bytes.

const WELCOME: &str = "*** Welcome to SuperCollider";

/// Finds sclang's welcome line in output that arrives in chunks.
#[derive(Default)]
pub struct WelcomeWatch {
    tail: String,
    seen: bool,
}

impl WelcomeWatch {
    /// True for the chunk that completes the first welcome line.
    pub fn feed(&mut self, text: &str) -> bool {
        if self.seen {
            return false;
        }
        self.tail.push_str(text);
        if self.tail.contains(WELCOME) {
            self.seen = true;
            self.tail = String::new();
            return true;
        }
        let cut = self.tail.ceil_char_boundary(self.tail.len().saturating_sub(WELCOME.len()));
        self.tail.drain(..cut);
        false
    }
}

/// UTF-8 decoder for text that arrives in chunks: it keeps the bytes of a character split
/// between two chunks, and replaces invalid bytes with U+FFFD.
#[derive(Default)]
pub struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    pub fn decode(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        let mut text = String::new();
        let mut rest = self.pending.as_slice();
        loop {
            match std::str::from_utf8(rest) {
                Ok(valid) => {
                    text.push_str(valid);
                    rest = &[];
                    break;
                }
                Err(error) => {
                    let (valid, after) = rest.split_at(error.valid_up_to());
                    text.push_str(std::str::from_utf8(valid).expect("valid up to the error"));
                    match error.error_len() {
                        Some(len) => {
                            text.push(char::REPLACEMENT_CHARACTER);
                            rest = &after[len..];
                        }
                        None => {
                            rest = after;
                            break;
                        }
                    }
                }
            }
        }
        let pending = rest.to_vec();
        self.pending = pending;
        text
    }

    pub fn finish(self) -> String {
        String::from_utf8_lossy(&self.pending).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_char_split_between_chunks_comes_out_whole() {
        let bytes = "aé".as_bytes();
        let mut decoder = Utf8Decoder::default();
        assert_eq!(decoder.decode(&bytes[..2]), "a");
        assert_eq!(decoder.decode(&bytes[2..]), "é");
        assert_eq!(decoder.finish(), "");
    }

    #[test]
    fn welcome_split_between_chunks_is_found_once() {
        let mut watch = WelcomeWatch::default();
        assert!(!watch.feed("compile done\n*** Wel"));
        assert!(watch.feed("come to SuperCollider 3.14.1. ***\n"));
        assert!(!watch.feed("*** Welcome to SuperCollider 3.14.1. ***\n"));
        let mut watch = WelcomeWatch::default();
        assert!(!watch.feed(&"é".repeat(100)));
        assert!(watch.tail.len() <= WELCOME.len() + 1);
    }

    #[test]
    fn invalid_utf8_becomes_a_replacement_char() {
        let mut decoder = Utf8Decoder::default();
        assert_eq!(decoder.decode(b"a\xffb"), "a\u{fffd}b");
    }
}
