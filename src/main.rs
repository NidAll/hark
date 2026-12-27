//! Hark's commands: the dictation service, and the read-aloud test that says how well TinyASR writes what you say.
mod audio;
mod compare;
mod dictation;
mod input_method;
mod keys;
mod screen;
mod service;
mod take;

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::process::exit;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tinyasr::Word;

use audio::Mic;
use compare::Diff;
use dictation::{Dictation, LANGS, Live, Settings, fill, text};
use screen::show;

const HELP: &str = "\
hark run                 dictate anywhere: hold Right Ctrl and speak (with Shift: French, with Alt: Arabic)
hark read <en|fr|ar>     read the sentences aloud; shows what was heard after each one
hark say <en|fr|ar>      say anything, as often as you like; nothing is saved
hark score [en] [fr] [ar]  score the saved recordings, with and without your word list

  --mic <name>     record from this source (names: pactl list short sources)
  --again          read: record every sentence again
  --threads <n>    processor threads (default 4)
  --beam <n>       search width (default 4; 1 is faster but ignores your word list)";

type Res<T> = Result<T, String>;

struct Args {
    command: String,
    langs: Vec<String>,
    mic: Option<String>,
    again: bool,
    keyboard: Option<PathBuf>,
    settings: Settings,
}

fn parse() -> Res<Args> {
    let mut a = Args {
        command: String::new(),
        langs: Vec::new(),
        mic: None,
        again: false,
        keyboard: None,
        settings: Settings::default(),
    };
    let mut rest = std::env::args().skip(1);
    while let Some(arg) = rest.next() {
        let mut value = || rest.next().ok_or(format!("{arg} needs a value"));
        let number = |v: String| {
            v.parse::<usize>().ok().filter(|n| (1..=16).contains(n)).ok_or(format!("{v} is not between 1 and 16"))
        };
        match arg.as_str() {
            "--mic" => a.mic = Some(value()?),
            "--again" => a.again = true,
            "--keyboard" => a.keyboard = Some(value()?.into()), // for tests
            "--threads" => a.settings.threads = number(value()?)?,
            "--beam" => a.settings.beam = number(value()?)?,
            "run" | "read" | "say" | "score" if a.command.is_empty() => a.command = arg,
            l if LANGS.iter().any(|(code, _)| *code == l) => a.langs.push(arg),
            _ => return Err(format!("I don't know \"{arg}\".\n\n{HELP}")),
        }
    }
    match (a.command.as_str(), a.langs.len()) {
        ("score", 0) => a.langs = LANGS.iter().map(|(code, _)| code.to_string()).collect(),
        ("score", _) | ("read" | "say", 1) | ("run", 0) => {}
        _ => return Err(HELP.into()),
    }
    Ok(a)
}

fn main() {
    let done = parse().and_then(|a| match a.command.as_str() {
        "run" => service::run(root(), a.mic, a.keyboard, a.settings),
        "read" => read(&a),
        "say" => say(&a),
        _ => score(&a),
    });
    if let Err(e) = done {
        eprintln!("{e}");
        exit(1);
    }
}

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn ask(prompt: &str) -> Option<String> {
    print!("{prompt}");
    std::io::stdout().flush().ok()?;
    let mut line = String::new();
    let n = std::io::stdin().lock().read_line(&mut line).ok()?;
    (n > 0).then(|| line.trim().to_lowercase())
}

struct Take {
    pcm: Vec<f32>,
    words: Vec<Word>,
    /// From your Enter to the finished text (ms).
    delay: f64,
}

/// Records until Enter. The model works while you speak, so only the end is left to do afterwards.
fn take(dictation: Dictation, mic: &Mic) -> Res<Take> {
    let mut recorder = audio::Recorder::start(mic)?;
    let mut sound = recorder.sound()?;
    let (ready, started) = mpsc::channel();
    std::thread::scope(|s| {
        let worker = s.spawn(move || {
            let (mut dictation, mut pcm) = (dictation, Vec::new());
            while let Some(chunk) = sound.next_chunk() {
                if pcm.is_empty() {
                    let _ = ready.send(());
                }
                dictation.push(&chunk);
                pcm.extend(chunk);
            }
            (dictation.finish(), pcm, Instant::now())
        });
        // a Bluetooth headset needs a moment to switch its microphone on
        if started.recv_timeout(Duration::from_secs(5)).is_err() {
            recorder.stop();
            return Err(format!(
                "No sound came from {}. Choose another with --mic (names: pactl list short sources).",
                mic.title
            ));
        }
        ask("  Speak now, then press Enter. ");
        let released = Instant::now();
        recorder.stop();
        let (words, pcm, done) = worker.join().map_err(|_| "The recognizer stopped unexpectedly.")?;
        Ok(Take { pcm, words, delay: done.duration_since(released).as_secs_f64() * 1000.0 })
    })
}

fn too_quiet(pcm: &[f32], mic: &Mic) -> bool {
    let quiet = pcm.iter().all(|x| x.abs() < 0.01);
    if quiet {
        println!("  That was almost silent. Is \"{}\" the right microphone? Choose another with --mic.\n", mic.title);
    }
    quiet
}

fn read(a: &Args) -> Res<()> {
    let (lang, mic) = (&a.langs[0], audio::microphone(a.mic.as_deref())?);
    let sentences = dictation::lines(&root().join(format!("sentences/{lang}.txt")))?;
    let words = dictation::words(&root(), lang)?;
    let folder = root().join("recordings").join(lang);
    std::fs::create_dir_all(&folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    let models = dictation::load(&root(), lang, &a.settings)?;
    println!("Microphone: {}\nSpeak as you normally would. Recordings stay in {}\n", mic.title, folder.display());

    let (mut i, mut last) = (0, None);
    while i < sentences.len() {
        let (sentence, wav) = (&sentences[i], folder.join(format!("{:02}.wav", i + 1)));
        let said = wav.with_extension("txt");
        let saved = wav.exists() && std::fs::read_to_string(&said).is_ok_and(|t| t == *sentence);
        if saved && !a.again && last != Some(i) {
            i += 1;
            continue;
        }
        println!("{} of {}\n\n{}\n", i + 1, sentences.len(), show(sentence));
        let redo = if i > 0 { ", b = go back one" } else { "" };
        match ask(&format!("  Enter = start, s = skip{redo}, q = quit: ")).as_deref() {
            Some("") => {}
            Some("s") => {
                i += 1;
                continue;
            }
            Some("b") if i > 0 => {
                i -= 1;
                last = Some(i);
                continue;
            }
            None | Some("q") => return Ok(()),
            _ => continue,
        }
        let t = take(Dictation::new(&models, lang, &words, &a.settings)?, &mic)?;
        if too_quiet(&t.pcm, &mic) {
            continue;
        }
        audio::save(&wav, &t.pcm)?;
        std::fs::write(&said, sentence).map_err(|e| format!("{}: {e}", said.display()))?;
        let heard = text(&fill(t.words, &Live::new(&models, lang, &words, &a.settings)?.hear(&t.pcm)));
        let d = Diff::new(sentence, &heard);
        let verdict =
            if d.errors == 0 { "no word to fix".into() } else { format!("{} of {} words to fix", d.errors, d.words) };
        println!("\n{}\n\n  {verdict}, ready in {:.0} ms\n", show(&heard), t.delay);
        (last, i) = (None, i + 1);
    }
    println!("All sentences are recorded. Now run: hark score {lang}");
    Ok(())
}

fn say(a: &Args) -> Res<()> {
    let (lang, mic) = (&a.langs[0], audio::microphone(a.mic.as_deref())?);
    let words = dictation::words(&root(), lang)?;
    let models = dictation::load(&root(), lang, &a.settings)?;
    println!("Microphone: {}\n", mic.title);
    while ask("  Enter = start, q = quit: ").is_some_and(|x| x != "q") {
        let t = take(Dictation::new(&models, lang, &words, &a.settings)?, &mic)?;
        if !too_quiet(&t.pcm, &mic) {
            let heard = text(&fill(t.words, &Live::new(&models, lang, &words, &a.settings)?.hear(&t.pcm)));
            println!("\n{}\n\n  ready in {:.0} ms\n", show(&heard), t.delay);
        }
    }
    Ok(())
}

#[derive(Default)]
struct Total {
    sentences: usize,
    clean: usize,
    words: usize,
    errors: usize,
    delays: Vec<f64>,
    busy: f64,
}

fn score(a: &Args) -> Res<()> {
    let mut any = false;
    for lang in &a.langs {
        let folder = root().join("recordings").join(lang);
        let mut wavs: Vec<PathBuf> = std::fs::read_dir(&folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|f| f.path())
            .filter(|p| p.extension().is_some_and(|e| e == "wav"))
            .collect();
        wavs.sort();
        if wavs.is_empty() {
            continue;
        }
        any = true;
        let words = dictation::words(&root(), lang)?;
        let models = dictation::load(&root(), lang, &a.settings)?;
        let takes = wavs
            .iter()
            .map(|w| {
                Ok((
                    audio::load(w)?,
                    std::fs::read_to_string(w.with_extension("txt")).map_err(|e| format!("{}: {e}", w.display()))?,
                ))
            })
            .collect::<Res<Vec<_>>>()?;
        let seconds: f64 = takes.iter().map(|(pcm, _)| audio::seconds(pcm.len())).sum();
        dictation::replay(Dictation::new(&models, lang, &[], &a.settings)?, &takes[0].0); // warm-up

        println!("\n{lang}: {} recordings, {seconds:.0} s of speech", takes.len());
        for (name, list) in [("without word list", &[][..]), ("with word list", &words[..])] {
            let mut total = Total::default();
            for (pcm, sentence) in &takes {
                let r = dictation::replay(Dictation::new(&models, lang, list, &a.settings)?, pcm);
                let heard = text(&fill(r.words, &Live::new(&models, lang, list, &a.settings)?.hear(pcm)));
                let d = Diff::new(sentence, &heard);
                total.sentences += 1;
                total.clean += usize::from(d.errors == 0);
                total.words += d.words;
                total.errors += d.errors;
                total.delays.push(r.delay);
                total.busy += r.busy;
                if d.errors > 0 && !list.is_empty() {
                    println!("\n  said   {}\n  heard  {}", show(sentence), show(&heard));
                }
            }
            total.delays.sort_by(f64::total_cmp);
            println!(
                "\n  {name}: {} of {} sentences need no word fixed, {:.1}% of words wrong; ready in {:.0} ms (slowest {:.0} ms), {:.0}x real time",
                total.clean,
                total.sentences,
                100.0 * total.errors as f64 / total.words.max(1) as f64,
                total.delays[total.delays.len() / 2],
                total.delays[total.delays.len() - 1],
                seconds / total.busy
            );
        }
    }
    if any { Ok(()) } else { Err("Nothing is recorded yet. Start with: hark read en".into()) }
}
