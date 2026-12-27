//! One dictation: the sound while the key is held, a preview of it, and the final text.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use tinyasr::{Models, Word};

use crate::audio::{Mic, Recorder, Sound};
use crate::dictation::{self, Dictation, Live, Settings};

/// People let go of the key on their last syllable: keep listening this long.
const TAIL: Duration = Duration::from_millis(150);
/// A Bluetooth headset needs a moment to switch its microphone on.
const SILENT: Duration = Duration::from_secs(5);

unsafe extern "C" {
    fn malloc_trim(keep: usize) -> i32;
}

pub enum Heard {
    /// The microphone is really on.
    Listening,
    /// What it sounds like so far.
    Preview(String),
    Text(String),
    Failed(String),
}

/// The language packs, loaded when first spoken.
pub struct Packs {
    root: PathBuf,
    settings: Settings,
    loaded: Mutex<HashMap<&'static str, Arc<Models>>>,
}

impl Packs {
    pub fn new(root: PathBuf, settings: Settings) -> Packs {
        Packs { root, settings, loaded: Mutex::default() }
    }

    fn get(&self, lang: &'static str) -> Result<Arc<Models>, String> {
        let mut loaded = self.loaded.lock().unwrap();
        if let Some(models) = loaded.get(lang) {
            return Ok(models.clone());
        }
        let models = Arc::new(dictation::load(&self.root, lang, &self.settings)?);
        loaded.insert(lang, models.clone());
        Ok(models)
    }

    pub fn unload(&self) {
        self.loaded.lock().unwrap().clear();
        // glibc keeps freed memory for later unless asked for it
        // SAFETY: no pointers are involved, and it may be called at any time from any thread.
        unsafe { malloc_trim(0) };
    }
}

struct State {
    pcm: Vec<f32>,
    lang: &'static str,
    /// When to stop recording.
    until: Option<Instant>,
    ended: bool,
    cancelled: bool,
}

pub struct Take {
    state: Mutex<State>,
    changed: Condvar,
    recorder: Mutex<Recorder>,
}

/// What a reader of the sound gets next.
enum Next {
    Sound(Vec<f32>),
    End,
    /// Cancelled, or spoken in another language after all.
    Stale,
}

impl Take {
    pub fn start(
        mic: &Mic,
        lang: &'static str,
        packs: Arc<Packs>,
        tell: impl Fn(Heard) + Clone + Send + Sync + 'static,
    ) -> Result<Arc<Take>, String> {
        let mut recorder = Recorder::start(mic)?;
        let sound = recorder.sound()?;
        let state = State { pcm: Vec::new(), lang, until: None, ended: false, cancelled: false };
        let take = Arc::new(Take { state: Mutex::new(state), changed: Condvar::new(), recorder: Mutex::new(recorder) });
        let (listener, say, name) = (take.clone(), tell.clone(), mic.title.clone());
        std::thread::spawn(move || listener.record(sound, &say));
        let writer = take.clone();
        std::thread::spawn(move || {
            if let Err(e) = writer.recognize(&packs, &name, &tell) {
                writer.cancel();
                tell(Heard::Failed(e));
            }
        });
        Ok(take)
    }

    /// Changes the language, also of what was already said.
    pub fn speak(&self, lang: &'static str) {
        let mut state = self.state.lock().unwrap();
        if state.until.is_none() {
            state.lang = lang;
            self.changed.notify_all();
        }
    }

    pub fn stop(&self) {
        let mut state = self.state.lock().unwrap();
        state.until = Some(Instant::now() + TAIL);
        let nothing_yet = state.pcm.is_empty();
        drop(state);
        if nothing_yet {
            self.recorder.lock().unwrap().stop();
        }
    }

    pub fn cancel(&self) {
        self.state.lock().unwrap().cancelled = true;
        self.changed.notify_all();
        self.recorder.lock().unwrap().stop();
    }

    fn record(&self, mut sound: Sound, tell: &impl Fn(Heard)) {
        while let Some(chunk) = sound.next_chunk() {
            let mut state = self.state.lock().unwrap();
            if state.pcm.is_empty() && !state.cancelled {
                tell(Heard::Listening);
            }
            state.pcm.extend(chunk);
            self.changed.notify_all();
            if state.until.is_some_and(|t| Instant::now() >= t) {
                break;
            }
        }
        self.recorder.lock().unwrap().stop();
        self.state.lock().unwrap().ended = true;
        self.changed.notify_all();
    }

    /// Waits for sound after the first `from` samples.
    fn next(&self, lang: &str, from: usize) -> Next {
        let state = self.state.lock().unwrap();
        let waiting = |s: &mut State| s.pcm.len() <= from && !s.ended && !s.cancelled && s.lang == lang;
        let state = self.changed.wait_while(state, waiting).unwrap();
        match () {
            _ if state.cancelled || state.lang != lang => Next::Stale,
            _ if state.pcm.len() > from => Next::Sound(state.pcm[from..].to_vec()),
            _ => Next::End,
        }
    }

    fn recognize(&self, packs: &Packs, mic: &str, tell: &(impl Fn(Heard) + Sync)) -> Result<(), String> {
        let state = self.state.lock().unwrap();
        let silent = |s: &mut State| s.pcm.is_empty() && !s.ended && !s.cancelled;
        if self.changed.wait_timeout_while(state, SILENT, silent).unwrap().1.timed_out() {
            return Err(format!("No sound came from \"{mic}\"."));
        }
        loop {
            let lang = {
                let state = self.state.lock().unwrap();
                if state.cancelled {
                    return Ok(());
                }
                state.lang
            };
            let models = packs.get(lang)?;
            let words = dictation::words(&packs.root, lang)?;
            let mut dictation = Dictation::new(&models, lang, &words, &packs.settings)?;
            let shown = Mutex::new(Vec::new());
            let finished = std::thread::scope(|s| {
                let live = s.spawn(|| {
                    let live = Live::new(&models, lang, &words, &packs.settings)?;
                    Ok::<_, String>(self.live(live, lang, &shown, tell))
                });
                let mut from = 0;
                loop {
                    match self.next(lang, from) {
                        Next::Sound(pcm) => {
                            from += pcm.len();
                            dictation.push(&pcm);
                        }
                        Next::End => {
                            let mut words = dictation.finish();
                            // the live pass needs a moment for its last words: wait only when they are needed
                            if shown.lock().unwrap().iter().any(|w| dictation::missing(&words, w)) {
                                let live = live.join().map_err(|_| "The recognizer stopped unexpectedly.")??;
                                let had = words.len();
                                words = dictation::fill(words, &live);
                                if words.len() > had {
                                    eprintln!("The full pass left out {} of {} words.", words.len() - had, words.len());
                                }
                            }
                            tell(Heard::Text(dictation::text(&words)));
                            return Ok::<_, String>(true);
                        }
                        Next::Stale => return Ok(false),
                    }
                }
            })?;
            if finished {
                return Ok(());
            }
        }
    }

    fn live(&self, mut live: Live, lang: &str, shown: &Mutex<Vec<Word>>, tell: &impl Fn(Heard)) -> Vec<Word> {
        let mut from = 0;
        loop {
            match self.next(lang, from) {
                Next::Sound(pcm) => {
                    from += pcm.len();
                    if let Some(words) = live.push(&pcm) {
                        tell(Heard::Preview(dictation::text(&words)));
                        *shown.lock().unwrap() = words;
                    }
                }
                Next::End => return live.finish(),
                Next::Stale => return Vec::new(),
            }
        }
    }
}
