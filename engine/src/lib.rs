//! TinyASR as C functions for `src/engine.blood`.
//!
//! TinyASR's own C API takes the word list as running text, picks words out of it itself, and rounds word times to
//! 10 ms. Hark needs its phrases as they are and the exact times, so these few functions stand in for it.
//!
//! Every handle may be used from one thread at a time. A pass keeps its models alive: freeing them first is fine.

use std::sync::Arc;

use tinyasr::{Event, Models, Options, Session, Transcription, Word};

/// Text from the other side, which always sends UTF-8.
unsafe fn text<'a>(p: *const u8, n: usize) -> &'a str {
    // SAFETY: the caller passes n readable bytes; `n == 0` may come with any pointer.
    let bytes = if n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(p, n) } };
    std::str::from_utf8(bytes).unwrap_or("")
}

/// Copies as much as fits; returns the whole length.
unsafe fn copy(from: &[u8], to: *mut u8, room: usize) -> usize {
    let n = from.len().min(room);
    if n > 0 {
        // SAFETY: the caller passes `room` writable bytes, and they are not ours.
        unsafe { std::ptr::copy_nonoverlapping(from.as_ptr(), to, n) };
    }
    from.len()
}

unsafe fn fail<T>(why: &str, err: *mut u8, room: usize, len: *mut u64) -> *mut T {
    // SAFETY: as in `copy`; `len` points to one u64.
    unsafe { *len = copy(why.as_bytes(), err, room).min(room) as u64 };
    std::ptr::null_mut()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_load(
    pack: *const u8, pack_len: usize, vad: *const u8, vad_len: usize, threads: u32, err: *mut u8, room: usize, len: *mut u64,
) -> *mut Arc<Models> {
    // SAFETY: see `text` and `fail`.
    unsafe {
        match Models::load_file(text(pack, pack_len), text(vad, vad_len)) {
            Ok(mut models) => {
                models.set_threads(threads as usize);
                Box::into_raw(Box::new(Arc::new(models)))
            }
            Err(e) => fail(e, err, room, len),
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_unload(models: *mut Arc<Models>) {
    // SAFETY: it came from `hark_load` and is not used again.
    drop(unsafe { Box::from_raw(models) });
}

enum Kind {
    Full(Transcription<'static>),
    Live(Session<'static>),
}

/// One recognition and what it said last. Fields drop in order: `kind` borrows from `_models`.
pub struct Pass {
    kind: Kind,
    said: Vec<u8>,
    _models: Arc<Models>,
}

/// `words`: one phrase per line. `live`: the streaming session, else the full-context pass.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_pass_new(
    models: *const Arc<Models>, live: bool, lang: *const u8, lang_len: usize, words: *const u8, words_len: usize, beam: u32,
    err: *mut u8, room: usize, len: *mut u64,
) -> *mut Pass {
    // SAFETY: `models` came from `hark_load`. The borrow is stretched to 'static, which holds because the Arc beside it
    // keeps the models in place until after `kind` is dropped.
    unsafe {
        let keep = (*models).clone();
        let borrowed: &'static Models = &*Arc::as_ptr(&keep);
        let (lang, beam) = (text(lang, lang_len), beam as usize);
        let phrases: Vec<&str> = text(words, words_len).lines().collect();
        let score = tinyasr::DEFAULT_CONTEXT_SCORE;
        let kind = if live {
            Session::new(borrowed, lang, Options { beam, ..Options::default() }).map(|mut s| {
                s.set_context_phrases(&phrases, score);
                Kind::Live(s)
            })
        } else {
            Transcription::new(borrowed, lang, beam).map(|mut t| {
                t.set_context_phrases(&phrases, score);
                Kind::Full(t)
            })
        };
        match kind {
            Ok(kind) => Box::into_raw(Box::new(Pass { kind, said: Vec::new(), _models: keep })),
            Err(e) => fail(&e, err, room, len),
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_pass_free(pass: *mut Pass) {
    // SAFETY: it came from `hark_pass_new` and is not used again.
    drop(unsafe { Box::from_raw(pass) });
}

/// Hears `n` samples, or the end when `end`. Returns how many bytes `hark_pass_said` has.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_pass_push(pass: *mut Pass, pcm: *const f32, n: usize, end: bool) -> usize {
    // SAFETY: it came from `hark_pass_new`; the caller passes n samples.
    let (pass, pcm) = unsafe { (&mut *pass, if n == 0 { &[] } else { std::slice::from_raw_parts(pcm, n) }) };
    pass.said.clear();
    match &mut pass.kind {
        Kind::Full(t) => {
            t.push(pcm);
            if end {
                t.finish();
            }
            for words in t.by_ref() {
                put(&mut pass.said, SURE, &words);
            }
        }
        Kind::Live(s) => {
            let mut events = if n > 0 { s.push(pcm) } else { Vec::new() };
            if end {
                events.extend(s.finish());
            }
            for event in events {
                match event {
                    Event::Commit(words) => put(&mut pass.said, SURE, &words),
                    Event::Partial { open, tail } => put(&mut pass.said, OPEN, &[open, tail].concat()),
                    Event::Replace(_) | Event::Eou { .. } => {}
                }
            }
        }
    }
    pass.said.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn hark_pass_said(pass: *const Pass, to: *mut u8, room: usize) -> usize {
    // SAFETY: it came from `hark_pass_new`; see `copy`.
    unsafe { copy(&(*pass).said, to, room) }
}

/// Final words, after all earlier ones.
const SURE: u8 = 0;
/// Words not final yet, in place of the last ones like this.
const OPEN: u8 = 1;

/// Kind (1 byte), number of words (4); each word: start, end (4 each, f32), join (1), length (4), text.
fn put(out: &mut Vec<u8>, kind: u8, words: &[Word]) {
    out.push(kind);
    out.extend((words.len() as u32).to_le_bytes());
    for w in words {
        out.extend(w.start.to_le_bytes());
        out.extend(w.end.to_le_bytes());
        out.push(w.join.into());
        out.extend((w.text.len() as u32).to_le_bytes());
        out.extend(w.text.as_bytes());
    }
}
