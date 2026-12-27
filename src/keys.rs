//! The key you hold to talk. niri 26.04 cannot tell when a key is released, so the keyboards are read directly.
//! Which other key was pressed is dropped right where it is read: the rest of Hark only learns that one was.

use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::mem::MaybeUninit;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rustix::fs::inotify;

const FOLDER: &str = "/dev/input";
const KEY_A: usize = 30;
const RIGHT_CTRL: usize = 97;
const ESCAPE: usize = 1;
/// Shorter than this is a tap, not a dictation.
const SHORTEST: Duration = Duration::from_millis(300);

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Key {
    Talk,
    Shift,
    Alt,
    Escape,
    Other,
}

#[derive(Clone, Copy, Debug)]
pub struct Press {
    pub key: Key,
    pub down: bool,
    pub at: Instant,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Action {
    Start(&'static str),
    Language(&'static str),
    Stop,
    /// Not a dictation: a tap, or a shortcut with Right Ctrl.
    Cancel,
    /// Escape: throw away what was said.
    Discard,
    /// Some other key was typed.
    Typed,
}

/// Right Ctrl talks in English; with Shift in French, with Alt in Arabic, before or while holding it. Any other key
/// means Right Ctrl was part of a shortcut, unless something was said already (`service.rs` decides that).
#[derive(Default)]
pub struct Hotkey {
    since: Option<Instant>,
    shift: bool,
    alt: bool,
}

impl Hotkey {
    pub fn press(&mut self, p: Press) -> Option<Action> {
        match (p.key, p.down) {
            (Key::Talk, true) => {
                self.since = Some(p.at);
                Some(Action::Start(self.language()))
            }
            (Key::Talk, false) => {
                let long = p.at.duration_since(self.since.take()?) >= SHORTEST;
                Some(if long { Action::Stop } else { Action::Cancel })
            }
            (Key::Shift | Key::Alt, down) => {
                *(if p.key == Key::Shift { &mut self.shift } else { &mut self.alt }) = down;
                (down && self.since.is_some()).then(|| Action::Language(self.language()))
            }
            (Key::Escape, true) if self.since.take().is_some() => Some(Action::Discard),
            (Key::Escape | Key::Other, true) => {
                Some(if self.since.take().is_some() { Action::Cancel } else { Action::Typed })
            }
            (Key::Escape | Key::Other, false) => None,
        }
    }

    fn language(&self) -> &'static str {
        match (self.alt, self.shift) {
            (true, _) => "ar",
            (_, true) => "fr",
            _ => "en",
        }
    }
}

/// Reads every keyboard, also those plugged in later. `only`: this one file instead (for tests).
pub fn watch(only: Option<PathBuf>, tell: impl Fn(Press) + Clone + Send + 'static) -> Result<(), String> {
    if let Some(path) = only {
        std::thread::spawn(move || File::open(path).map(|f| read(f, &tell)));
        return Ok(());
    }
    let failed = |e| format!("{FOLDER}: {e}");
    let news = inotify::init(inotify::CreateFlags::CLOEXEC).map_err(failed)?;
    // a new keyboard's file appears first and becomes readable a moment later
    inotify::add_watch(&news, FOLDER, inotify::WatchFlags::CREATE | inotify::WatchFlags::ATTRIB).map_err(failed)?;

    let open = Arc::new(Mutex::new(HashSet::new()));
    let add = move |name: String| {
        let path = Path::new(FOLDER).join(&name);
        if !is_keyboard(&name) || !open.lock().unwrap().insert(name.clone()) {
            return false;
        }
        let Ok(file) = File::open(path) else {
            open.lock().unwrap().remove(&name);
            return false;
        };
        let (open, tell) = (open.clone(), tell.clone());
        std::thread::spawn(move || {
            read(file, &tell);
            open.lock().unwrap().remove(&name);
        });
        true
    };
    let names = std::fs::read_dir(FOLDER).map_err(|e| format!("{FOLDER}: {e}"))?;
    let names = names.flatten().map(|f| f.file_name().to_string_lossy().into_owned());
    if names.filter(|n| add(n.clone())).count() == 0 {
        return Err("I can't read any keyboard. Your user must be in the \"input\" group.".into());
    }
    std::thread::spawn(move || {
        let mut space = [MaybeUninit::uninit(); 4096];
        let mut events = inotify::Reader::new(news, &mut space);
        while let Ok(event) = events.next() {
            if let Some(name) = event.file_name() {
                add(name.to_string_lossy().into_owned());
            }
        }
    });
    Ok(())
}

fn is_keyboard(name: &str) -> bool {
    let keys = std::fs::read_to_string(format!("/sys/class/input/{name}/device/capabilities/key"));
    name.starts_with("event") && keys.is_ok_and(|k| has(&k, KEY_A) && has(&k, RIGHT_CTRL))
}

/// The kernel lists a device's keys as 64-bit words in hexadecimal, the highest first.
fn has(keys: &str, key: usize) -> bool {
    let word = keys.split_whitespace().rev().nth(key / 64).and_then(|w| u64::from_str_radix(w, 16).ok());
    word.is_some_and(|w| w >> (key % 64) & 1 == 1)
}

fn read(mut keyboard: File, tell: &impl Fn(Press)) {
    let mut event = [0; 24]; // time (16 bytes), type, code, value
    while keyboard.read_exact(&mut event).is_ok() {
        if let Some((key, down)) = parse(&event) {
            tell(Press { key, down, at: Instant::now() });
        }
    }
    // unplugged: nothing on it is held any more
    for key in [Key::Talk, Key::Shift, Key::Alt] {
        tell(Press { key, down: false, at: Instant::now() });
    }
}

fn parse(event: &[u8; 24]) -> Option<(Key, bool)> {
    let half = |i: usize| u16::from_ne_bytes([event[i], event[i + 1]]);
    let value = i32::from_ne_bytes([event[20], event[21], event[22], event[23]]);
    let key = match usize::from(half(18)) {
        RIGHT_CTRL => Key::Talk,
        42 | 54 => Key::Shift,
        56 | 100 => Key::Alt,
        ESCAPE => Key::Escape,
        _ => Key::Other,
    };
    // type 1: a key. Value 0: up, 1: down, 2: still held.
    (half(16) == 1 && value < 2).then_some((key, value == 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holding_the_key_talks_and_shortcuts_do_not() {
        use Action::*;
        use Key::*;
        let cases: [(&str, &[(Key, bool, u64)], &[Action]); 9] = [
            ("hold", &[(Talk, true, 0), (Talk, false, 900)], &[Start("en"), Stop]),
            ("tap", &[(Talk, true, 0), (Talk, false, 100)], &[Start("en"), Cancel]),
            ("French first", &[(Shift, true, 0), (Talk, true, 50), (Shift, false, 90)], &[Start("fr")]),
            (
                "Arabic after",
                &[(Talk, true, 0), (Alt, true, 80), (Talk, false, 900)],
                &[Start("en"), Language("ar"), Stop],
            ),
            ("shortcut", &[(Talk, true, 0), (Other, true, 500), (Talk, false, 900)], &[Start("en"), Cancel]),
            ("escape", &[(Talk, true, 0), (Escape, true, 500), (Talk, false, 900)], &[Start("en"), Discard]),
            ("typing", &[(Other, true, 0), (Other, false, 50)], &[Typed]),
            ("Shift alone", &[(Shift, true, 0), (Shift, false, 50)], &[]),
            ("unplugged while idle", &[(Talk, false, 0)], &[]),
        ];
        let start = Instant::now();
        for (name, presses, wanted) in cases {
            let mut hotkey = Hotkey::default();
            let press = |&(key, down, ms)| hotkey.press(Press { key, down, at: start + Duration::from_millis(ms) });
            assert_eq!(presses.iter().filter_map(press).collect::<Vec<_>>(), wanted, "{name}");
        }
    }

    #[test]
    fn reads_what_the_kernel_writes() {
        let event = |kind: u16, code: u16, value: i32| {
            let mut e = [0; 24];
            e[16..18].copy_from_slice(&kind.to_ne_bytes());
            e[18..20].copy_from_slice(&code.to_ne_bytes());
            e[20..24].copy_from_slice(&value.to_ne_bytes());
            parse(&e)
        };
        assert_eq!(event(1, 97, 1), Some((Key::Talk, true)));
        assert_eq!(event(1, 54, 0), Some((Key::Shift, false)));
        assert_eq!(event(1, 30, 1), Some((Key::Other, true)));
        assert_eq!(event(1, 97, 2), None); // repeating
        assert_eq!(event(4, 4, 97), None); // not a key
        let laptop = "2000000000000000 0 40000 0 0 0 0 11100f02902007 f780307cfb10";
        assert!(!has(laptop, KEY_A)); // a volume knob, not a keyboard
        assert!(has("200000000 40000000", RIGHT_CTRL) && has("200000000 40000000", KEY_A));
    }
}
