//! One dictation through TinyASR, twice while the sound arrives. The full-context pass is the more accurate one, but on
//! speech it finds hard it can leave out whole sentences. The live pass, there for the preview, fills those in; alone it
//! would not do: at 39021c5 it can lose the first word of a sentence (issue 30).

use std::path::Path;
use std::time::Instant;

use tinyasr::{Event, Models, Options, Session, Transcription, Word};

use crate::audio;

pub const LANGS: [(&str, &str); 3] = [("en", "en-ru-uk.tzf"), ("fr", "fr-de.tzf"), ("ar", "ar.tzf")];

/// The library reads at most this many phrases.
pub const MAX_WORDS: usize = 64;
/// The two passes put the same word at most 0.2 s apart; words that one of them left out are 0.4 s or more from any other
/// (measured on 1,141 words of clear speech and 450 of hard speech).
const APART: f32 = 0.3;

pub struct Settings {
    pub threads: usize,
    pub beam: usize,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings { threads: 4, beam: tinyasr::DEFAULT_BEAM }
    }
}

pub fn load(root: &Path, lang: &str, settings: &Settings) -> Result<Models, String> {
    let folder = root.join("runtime/models");
    let (_, pack) = LANGS.iter().find(|(code, _)| *code == lang).ok_or(format!("no pack for {lang}"))?;
    let mut models = Models::load_file(folder.join(pack), folder.join("silero_vad.onnx"))
        .map_err(|e| format!("{pack}: {e}. Run ./setup.py first."))?;
    models.set_threads(settings.threads);
    Ok(models)
}

/// The names and terms to expect in this language.
pub fn words(root: &Path, lang: &str) -> Result<Vec<String>, String> {
    lines(&root.join(format!("words/{lang}.txt")))
}

/// The lines of a text file, without blanks and # comments.
pub fn lines(path: &Path) -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect())
}

pub fn text<'w>(words: impl IntoIterator<Item = &'w Word>) -> String {
    let mut text = String::new();
    for word in words {
        if !word.join && !text.is_empty() {
            text.push(' ');
        }
        text.push_str(&word.text);
    }
    text
}

pub struct Dictation<'m> {
    pass: Transcription<'m>,
    words: Vec<Word>,
}

impl<'m> Dictation<'m> {
    pub fn new(models: &'m Models, lang: &str, words: &[String], settings: &Settings) -> Result<Dictation<'m>, String> {
        if words.len() > MAX_WORDS {
            return Err(format!(
                "The word list for {lang} has {} lines; TinyASR reads {MAX_WORDS} at most.",
                words.len()
            ));
        }
        let mut pass = Transcription::new(models, lang, settings.beam)?;
        let phrases: Vec<&str> = words.iter().map(String::as_str).collect();
        pass.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE);
        Ok(Dictation { pass, words: Vec::new() })
    }

    pub fn push(&mut self, pcm: &[f32]) {
        self.pass.push(pcm);
        self.collect();
    }

    pub fn finish(mut self) -> Vec<Word> {
        self.pass.finish();
        self.collect();
        self.words
    }

    fn collect(&mut self) {
        self.words.extend(self.pass.by_ref().flatten());
    }
}

pub struct Live<'m> {
    session: Session<'m>,
    sure: Vec<Word>,
    shown: Vec<Word>,
}

impl<'m> Live<'m> {
    pub fn new(models: &'m Models, lang: &str, words: &[String], settings: &Settings) -> Result<Live<'m>, String> {
        let mut session = Session::new(models, lang, Options { beam: settings.beam, ..Options::default() })?;
        let phrases: Vec<&str> = words.iter().map(String::as_str).collect();
        session.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE);
        Ok(Live { session, sure: Vec::new(), shown: Vec::new() })
    }

    /// The words so far, when they changed.
    pub fn push(&mut self, pcm: &[f32]) -> Option<Vec<Word>> {
        let events = self.session.push(pcm);
        let shown = self.take(events)?;
        self.shown.clone_from(&shown);
        Some(shown)
    }

    /// Its last step can go blank on hard speech, like the full pass: words that were on screen stay.
    pub fn finish(mut self) -> Vec<Word> {
        let events = self.session.finish();
        self.take(events);
        fill(self.sure, &self.shown)
    }

    /// All of a recording at once.
    pub fn hear(mut self, pcm: &[f32]) -> Vec<Word> {
        for chunk in pcm.chunks(audio::CHUNK) {
            self.push(chunk);
        }
        self.finish()
    }

    fn take(&mut self, events: Vec<Event>) -> Option<Vec<Word>> {
        let mut shown = None;
        for event in events {
            match event {
                Event::Commit(words) => self.sure.extend(words),
                Event::Partial { open, tail } => shown = Some([&self.sure[..], &open, &tail].concat()),
                Event::Replace(_) | Event::Eou { .. } => {}
            }
        }
        shown.filter(|w| !w.is_empty())
    }
}

/// The silence between two words (s); 0 when they overlap.
fn apart(a: &Word, b: &Word) -> f32 {
    (a.start - b.end).max(b.start - a.end).max(0.0)
}

/// Whether the full pass left this word out: it has nothing near it.
pub fn missing(full: &[Word], word: &Word) -> bool {
    full.iter().all(|f| apart(f, word) > APART)
}

/// The full pass, with the live pass's words where it left some out.
pub fn fill(mut full: Vec<Word>, live: &[Word]) -> Vec<Word> {
    let letters = |w: &Word| w.text.to_lowercase().replace(|c: char| !c.is_alphanumeric(), "");
    // the first and last words of a gap stand close to words the full pass has: they must not be the same ones
    let free = |w: &Word| full.iter().all(|f| apart(f, w) > APART || (apart(f, w) > 0.0 && letters(f) != letters(w)));
    let gaps = live.chunk_by(|a, b| free(a) == free(b));
    let gaps = gaps.filter(|g| free(&g[0]) && g.iter().any(|w| missing(&full, w)));
    let found: Vec<Word> = gaps.flatten().cloned().collect();
    full.extend(found);
    full.sort_by(|a, b| a.start.total_cmp(&b.start));
    full
}

pub struct Replay {
    pub words: Vec<Word>,
    /// From the end of the sound to the finished text (ms), had it arrived at the speed of speech.
    pub delay: f64,
    /// Time spent recognizing (s).
    pub busy: f64,
}

/// Runs a recording as if it were being spoken now, without waiting: each chunk starts when it would have arrived, or
/// when the work before it is done.
pub fn replay(mut dictation: Dictation, pcm: &[f32]) -> Replay {
    let (mut arrived, mut free, mut busy) = (0.0, 0.0_f64, 0.0);
    let mut spend = |from: f64, work: &mut dyn FnMut()| {
        let t = Instant::now();
        work();
        let cost = t.elapsed().as_secs_f64();
        busy += cost;
        from + cost
    };
    for chunk in pcm.chunks(audio::CHUNK) {
        arrived += audio::seconds(chunk.len());
        free = spend(free.max(arrived), &mut || dictation.push(chunk));
    }
    let (mut words, mut last) = (Vec::new(), Some(dictation));
    free = spend(free.max(arrived), &mut || words = last.take().map(Dictation::finish).unwrap_or_default());
    Replay { words, delay: (free - arrived) * 1000.0, busy }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_live_pass_fills_what_the_full_one_left_out() {
        // each word lasts 0.4 s
        let words = |list: &[(&str, f32)]| -> Vec<Word> {
            list.iter().map(|&(t, at)| Word { text: t.into(), start: at, end: at + 0.4, join: false }).collect()
        };
        let dog = [("Ay", 0.0), ("dog.", 0.5), ("It", 1.1), ("ran", 1.6), ("off.", 2.1), ("Bye.", 2.7)];
        let good = [("good", 0.0), ("enough", 1.0)];
        type List<'a> = &'a [(&'a str, f32)];
        let cases: [(List, List, &str); 6] = [
            (&dog, &[("A", 0.0), ("dog.", 0.5), ("Bye!", 2.7)], "A dog. It ran off. Bye!"), // a sentence inside
            (&dog, &[("A", 0.0), ("dog.", 0.5)], "A dog. It ran off. Bye."),                // the end
            (&dog, &[], "Ay dog. It ran off. Bye."),                                        // everything
            (&dog, &dog, "Ay dog. It ran off. Bye."),
            (&good, &[("Good", 0.5), ("enough.", 1.5)], "Good enough."), // the same words, a little later
            (&[], &dog, "Ay dog. It ran off. Bye."),
        ];
        for (live, full, wanted) in cases {
            assert_eq!(text(&fill(words(full), &words(live))), wanted);
        }
    }
}
