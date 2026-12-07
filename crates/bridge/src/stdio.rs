//! The stdio of sclang in the bridge: the readers of its stdout and stderr, the ring of their chunks, and the writer of
//! its stdin. `docs/bridge.md` holds the rules.

use std::collections::VecDeque;
use std::io::{self, ErrorKind, Read, Write};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use tokio::sync::watch;

/// The most that one read takes from a pipe.
const READ_SIZE: usize = 8_192;

/// The bytes of output that the ring keeps.
const RING_SIZE: usize = 1 << 20;

/// A stream of output of sclang.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Out,
    Err,
}

impl Stream {
    /// The name of the stream in the lines of `/stdio`.
    pub fn name(self) -> &'static str {
        match self {
            Stream::Out => "out",
            Stream::Err => "err",
        }
    }
}

/// A piece of the output of sclang, numbered across both streams in the order of the reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chunk {
    pub seq: u64,
    pub stream: Stream,
    pub bytes: Bytes,
}

#[derive(Default)]
struct Ring {
    chunks: VecDeque<Chunk>,
    size: usize,
    next: u64,
}

/// The output of sclang: its last chunks, up to `RING_SIZE` bytes, and the count of the chunks so far.
pub struct Output {
    /// The id of the ring: the time of its creation, in milliseconds, modulo 2^32.
    pub id: u32,
    ring: Mutex<Ring>,
    count: watch::Sender<u64>,
}

impl Output {
    pub fn new() -> Arc<Output> {
        let id = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u32;
        Arc::new(Output { id, ring: Mutex::default(), count: watch::Sender::new(0) })
    }

    fn lock(&self) -> MutexGuard<'_, Ring> {
        self.ring.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Adds `bytes` as the next chunk of `stream`, and drops the oldest chunks past `RING_SIZE` bytes. The newest chunk
    /// always stays.
    pub fn push(&self, stream: Stream, bytes: Bytes) {
        let mut ring = self.lock();
        let seq = ring.next;
        ring.next += 1;
        ring.size += bytes.len();
        ring.chunks.push_back(Chunk { seq, stream, bytes });
        while ring.size > RING_SIZE && ring.chunks.len() > 1 {
            if let Some(old) = ring.chunks.pop_front() {
                ring.size -= old.bytes.len();
            }
        }
        // Under the lock, so that the two readers publish their counts in order.
        self.count.send_replace(ring.next);
    }

    /// The chunks from the number `next` on. A number older than the ring gives every chunk of the ring.
    pub fn since(&self, next: u64) -> Vec<Chunk> {
        let ring = self.lock();
        let skip = ring.chunks.front().map_or(0, |oldest| next.saturating_sub(oldest.seq));
        ring.chunks.iter().skip(usize::try_from(skip).unwrap_or(usize::MAX)).cloned().collect()
    }

    /// The newest chunks, at most `size` bytes of them.
    pub fn recent(&self, size: usize) -> Vec<Chunk> {
        let ring = self.lock();
        let mut total = 0;
        let newest = ring.chunks.iter().rev().take_while(|chunk| {
            total += chunk.bytes.len();
            total <= size
        });
        let first = ring.chunks.len() - newest.count();
        ring.chunks.range(first..).cloned().collect()
    }

    /// A receiver of the count of the chunks so far: it changes at each new chunk.
    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.count.subscribe()
    }

    /// Reads `pipe` on a thread of its own until its end, and adds its chunks to `stream`, each after a copy to `echo`.
    /// Returns the thread, which ends at the end of `pipe`.
    pub fn read(
        self: &Arc<Self>,
        stream: Stream,
        mut pipe: impl Read + Send + 'static,
        mut echo: impl Write + Send + 'static,
    ) -> thread::JoinHandle<()> {
        let output = self.clone();
        thread::spawn(move || {
            let mut buffer = vec![0; READ_SIZE];
            let mut pending = Vec::new();
            loop {
                let size = match pipe.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(size) => size,
                    Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => break,
                };
                pending.extend_from_slice(&buffer[..size]);
                let whole = whole_characters(&pending);
                if whole == 0 {
                    continue;
                }
                let rest = pending.split_off(whole);
                let chunk = std::mem::replace(&mut pending, rest);
                let _ = echo.write_all(&chunk).and_then(|()| echo.flush());
                output.push(stream, Bytes::from(chunk));
            }
            if !pending.is_empty() {
                let _ = echo.write_all(&pending).and_then(|()| echo.flush());
                output.push(stream, Bytes::from(pending));
            }
        })
    }
}

/// The length of the start of `bytes` that does not end inside a UTF-8 character. Bytes that are not UTF-8 count as
/// whole characters.
fn whole_characters(bytes: &[u8]) -> usize {
    let end = bytes.len();
    for back in 1..=end.min(3) {
        let byte = bytes[end - back];
        if byte & 0b1100_0000 == 0b1000_0000 {
            continue;
        }
        let size = match byte {
            _ if byte & 0b1110_0000 == 0b1100_0000 => 2,
            _ if byte & 0b1111_0000 == 0b1110_0000 => 3,
            _ if byte & 0b1111_1000 == 0b1111_0000 => 4,
            _ => 1,
        };
        return if back < size { end - back } else { end };
    }
    end
}

/// The stdin of sclang, behind a thread that owns it, so that a write never blocks its caller.
#[derive(Clone)]
pub struct StdinWriter(mpsc::Sender<Option<Vec<u8>>>);

impl StdinWriter {
    /// Starts the thread that writes to `pipe`, and gives `on_error` the error of each write that fails. It drops the
    /// pipe at `close`, or when every writer is gone.
    pub fn spawn(mut pipe: impl Write + Send + 'static, on_error: impl Fn(io::Error) + Send + 'static) -> StdinWriter {
        let (writes, received) = mpsc::channel::<Option<Vec<u8>>>();
        thread::spawn(move || {
            while let Ok(Some(bytes)) = received.recv() {
                if let Err(error) = pipe.write_all(&bytes).and_then(|()| pipe.flush()) {
                    on_error(error);
                }
            }
        });
        StdinWriter(writes)
    }

    pub fn write(&self, bytes: Vec<u8>) {
        let _ = self.0.send(Some(bytes));
    }

    /// Closes the pipe after the writes that wait.
    pub fn close(&self) {
        let _ = self.0.send(None);
    }
}

#[cfg(test)]
mod tests {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    use super::*;

    const WAIT: Duration = Duration::from_secs(10);

    fn wait_for(mut done: impl FnMut() -> bool) -> bool {
        let deadline = Instant::now() + WAIT;
        while Instant::now() < deadline {
            if done() {
                return true;
            }
            thread::sleep(Duration::from_millis(10));
        }
        false
    }

    /// The text of the chunks of `stream` in the ring.
    fn text(output: &Output, stream: Stream) -> String {
        let bytes: Vec<u8> = output.since(0).into_iter().filter(|chunk| chunk.stream == stream).flat_map(|chunk| chunk.bytes.to_vec()).collect();
        String::from_utf8(bytes).unwrap()
    }

    /// A fake sclang: `sh -c script`, with its stdout and stderr read into a new output.
    fn reading(script: &str) -> (Arc<Output>, std::process::Child) {
        let mut child = Command::new("sh").args(["-c", script]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let output = Output::new();
        output.read(Stream::Out, child.stdout.take().unwrap(), std::io::sink());
        output.read(Stream::Err, child.stderr.take().unwrap(), std::io::sink());
        (output, child)
    }

    #[test]
    fn the_chunks_of_both_streams_come_numbered_in_the_order_of_the_reads() {
        let (output, mut child) = reading("printf 'one\\n'; sleep 0.1; printf 'two\\n' >&2; sleep 0.1; printf 'three\\n'");
        child.wait().unwrap();
        assert!(wait_for(|| text(&output, Stream::Out) == "one\nthree\n" && text(&output, Stream::Err) == "two\n"));
        let chunks = output.since(0);
        assert_eq!(chunks.iter().map(|chunk| chunk.seq).collect::<Vec<_>>(), (0..chunks.len() as u64).collect::<Vec<_>>());
        assert_eq!(chunks.iter().map(|chunk| chunk.stream).collect::<Vec<_>>(), [Stream::Out, Stream::Err, Stream::Out]);
    }

    #[test]
    fn the_ring_keeps_the_last_mib_and_an_old_cursor_starts_at_its_oldest_chunk() {
        let output = Output::new();
        for _ in 0..300 {
            output.push(Stream::Out, Bytes::from(vec![b'a'; 8_192]));
        }
        let chunks = output.since(0);
        let oldest = chunks[0].seq;
        assert_eq!(chunks.iter().map(|chunk| chunk.bytes.len()).sum::<usize>(), RING_SIZE);
        assert_eq!((oldest, chunks.last().unwrap().seq), (300 - 128, 299));
        assert_eq!(output.since(oldest + 5)[0].seq, oldest + 5);
        assert!(output.since(300).is_empty());
        assert_eq!(*output.subscribe().borrow(), 300);
    }

    #[test]
    fn recent_gives_the_newest_chunks_up_to_a_size() {
        let output = Output::new();
        assert!(output.recent(10).is_empty());
        for text in ["aaaa", "bbbb", "cccc"] {
            output.push(Stream::Out, Bytes::from_static(text.as_bytes()));
        }
        let seqs = |size| output.recent(size).iter().map(|chunk| chunk.seq).collect::<Vec<_>>();
        assert_eq!(seqs(8), [1, 2]);
        assert_eq!(seqs(9), [1, 2]);
        assert_eq!(seqs(100), [0, 1, 2]);
        assert!(seqs(3).is_empty());
    }

    #[test]
    fn a_chunk_larger_than_the_ring_stays_as_the_newest_one() {
        let output = Output::new();
        output.push(Stream::Out, Bytes::from_static(b"old"));
        output.push(Stream::Err, Bytes::from(vec![b'a'; RING_SIZE + 1]));
        assert_eq!(output.since(0).iter().map(|chunk| chunk.seq).collect::<Vec<_>>(), [1]);
    }

    #[test]
    fn a_character_cut_between_two_writes_arrives_whole() {
        // é, € and 😀 have 2, 3 and 4 bytes, and each write of the fake ends inside one of them.
        let (output, mut child) =
            reading("printf '\\303'; sleep 0.1; printf '\\251\\342\\202'; sleep 0.1; printf '\\254\\360\\237\\230'; sleep 0.1; printf '\\200\\n'");
        child.wait().unwrap();
        assert!(wait_for(|| text(&output, Stream::Out) == "é€😀\n"));
        for chunk in output.since(0) {
            assert!(std::str::from_utf8(&chunk.bytes).is_ok(), "{:?}", chunk.bytes);
        }
    }

    #[test]
    fn whole_characters_stops_before_a_cut_character_only() {
        let cases: [(&[u8], usize); 8] = [
            (b"ab", 2),
            ("é".as_bytes(), 2),
            (&[b'a', 0xc3], 1),
            (&[0xe2, 0x82], 0),
            ("😀".as_bytes(), 4),
            (&[0xf0, 0x9f, 0x98], 0),
            (&[0xc3, b'a'], 2),
            (&[0x80, 0x80, 0x80, 0x80], 4),
        ];
        for (bytes, whole) in cases {
            assert_eq!(whole_characters(bytes), whole, "{bytes:?}");
        }
    }

    #[test]
    fn a_sclang_that_writes_10_mb_while_nothing_reads_the_ring_still_exits() {
        let (output, mut child) = reading("head -c 10485760 /dev/zero");
        let started = Instant::now();
        while child.try_wait().unwrap().is_none() {
            assert!(started.elapsed() < WAIT, "the fake did not exit");
            thread::sleep(Duration::from_millis(10));
        }
        assert!(wait_for(|| output.since(0).last().is_some_and(|chunk| chunk.seq > 1_000)));
        assert!(output.since(0).iter().map(|chunk| chunk.bytes.len()).sum::<usize>() <= RING_SIZE);
    }

    #[test]
    fn the_writer_writes_in_order_then_closes_the_pipe() {
        let file = std::env::temp_dir().join(format!("sc-app-stdio-writer-{}", std::process::id()));
        let mut child = Command::new("sh").args(["-c", "exec cat > \"$0\"", file.to_str().unwrap()]).stdin(Stdio::piped()).spawn().unwrap();
        let stdin = StdinWriter::spawn(child.stdin.take().unwrap(), |error| panic!("{error}"));
        stdin.write(b"1 + 2".to_vec());
        stdin.write(b"\x0c".to_vec());
        stdin.close();
        stdin.write(b"after the close".to_vec());
        let started = Instant::now();
        while child.try_wait().unwrap().is_none() {
            assert!(started.elapsed() < WAIT, "cat did not see the end of its stdin");
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(std::fs::read(&file).unwrap(), b"1 + 2\x0c");
        std::fs::remove_file(&file).unwrap();
    }
}
