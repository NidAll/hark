//! The background service: hold the key, speak, and the text is written in the active text box.

use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use crate::audio;
use crate::dictation::Settings;
use crate::input_method::{Before, Change, InputMethod, TextBox};
use crate::keys::{self, Action, Hotkey, Press};
use crate::take::{Heard, Packs, Take};

/// The language packs leave memory after this long without a dictation.
const IDLE: Duration = Duration::from_secs(300);
/// Letters of the preview kept on screen: about two minutes of speech, and what one Wayland message carries in Arabic.
const SHOWN: usize = 1900;
const LISTENING: &str = "…";

enum Event {
    Press(Press),
    Desktop(Change),
    /// From the dictation with this number.
    Heard(u64, Heard),
}

struct Hark {
    desktop: InputMethod,
    events: mpsc::Sender<Event>,
    packs: Arc<Packs>,
    mic: Option<String>,
    hotkey: Hotkey,
    active: Option<TextBox>,
    /// Hark wrote the last thing in this box.
    wrote: bool,
    previewing: bool,
    take: Option<Arc<Take>>,
    /// It has words already.
    said: bool,
    number: u64,
    /// When to unload the packs.
    idle: Option<Instant>,
    notice: Option<String>,
}

pub fn run(root: PathBuf, mic: Option<String>, keyboard: Option<PathBuf>, settings: Settings) -> Result<(), String> {
    let (events, inbox) = channel();
    let (desktop, presses) = (events.clone(), events.clone());
    let mut hark = Hark {
        desktop: InputMethod::start(move |c| drop(desktop.send(Event::Desktop(c))))?,
        events,
        packs: Arc::new(Packs::new(root, settings)),
        mic,
        hotkey: Hotkey::default(),
        active: None,
        wrote: false,
        previewing: false,
        take: None,
        said: false,
        number: 0,
        idle: None,
        notice: None,
    };
    keys::watch(keyboard, move |p| drop(presses.send(Event::Press(p))))?;
    eprintln!("Ready: hold Right Ctrl and speak (with Shift: French, with Alt: Arabic).");
    loop {
        let event = match hark.idle {
            None => inbox.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(t) => inbox.recv_timeout(t.saturating_duration_since(Instant::now())),
        };
        match event {
            Ok(Event::Press(p)) => hark.press(p),
            Ok(Event::Desktop(Change::Gone(why))) => return Err(why),
            Ok(Event::Desktop(Change::Box { active, entered })) => hark.switch(active, entered),
            Ok(Event::Heard(number, heard)) => hark.hear(number, heard),
            Err(_) => {
                hark.idle = None;
                hark.packs.unload();
            }
        }
    }
}

impl Hark {
    fn press(&mut self, press: Press) {
        match self.hotkey.press(press) {
            Some(Action::Start(lang)) => self.start(lang),
            // later it is a slip next to Right Ctrl, and would change everything said
            Some(Action::Language(lang)) if !self.said => {
                if let Some(take) = &self.take {
                    take.speak(lang);
                }
            }
            Some(Action::Language(_)) => {}
            // a shortcut comes before any words; a key after them is a slip, or Enter pressed early
            Some(Action::Cancel) if self.said => self.stop(),
            Some(Action::Stop) => self.stop(),
            Some(Action::Cancel | Action::Discard) => {
                self.wrote = false;
                if let Some(take) = self.take.take() {
                    take.cancel();
                    self.show("");
                }
            }
            Some(Action::Typed) => self.wrote = false,
            None => {}
        }
    }

    fn stop(&self) {
        if let Some(take) = &self.take {
            take.stop();
        }
    }

    fn start(&mut self, lang: &'static str) {
        if self.active.is_some_and(|b| b.secret) {
            return self.notify("Hark does not write passwords", "");
        }
        self.number += 1;
        self.said = false;
        let (number, events) = (self.number, self.events.clone());
        let tell = move |h| drop(events.send(Event::Heard(number, h)));
        let take = audio::microphone(self.mic.as_deref()).and_then(|m| Take::start(&m, lang, self.packs.clone(), tell));
        self.idle = Some(Instant::now() + IDLE);
        match take {
            Ok(take) => self.take = Some(take),
            Err(e) => self.notify("Hark can't listen", &e),
        }
    }

    fn switch(&mut self, active: Option<TextBox>, entered: bool) {
        let before = self.active.map_or(Before::Unknown, |b| b.before);
        self.active = active;
        if entered || active.is_none() {
            (self.wrote, self.previewing) = (false, false);
        } else if let Some(b) = self.active.as_mut().filter(|b| b.before == Before::Unknown) {
            b.before = before; // nothing new was said about it
        }
    }

    fn hear(&mut self, number: u64, heard: Heard) {
        let current = number == self.number && self.take.is_some();
        match heard {
            Heard::Listening if current && self.active.is_none() => {
                self.notify("Listening", "No text box is active: the text will go to the clipboard.");
            }
            Heard::Listening if current => self.show(LISTENING),
            Heard::Preview(text) if current => {
                self.said = true;
                self.show(&ending(&text));
            }
            Heard::Listening | Heard::Preview(_) => {}
            Heard::Text(text) => {
                self.idle = Some(Instant::now() + IDLE);
                if current {
                    self.take = None;
                }
                self.write(tidy(&text));
            }
            Heard::Failed(why) => {
                if current {
                    self.take = None;
                }
                self.show("");
                self.notify("Hark can't listen", &why);
            }
        }
    }

    fn show(&mut self, text: &str) {
        if self.active.is_some_and(|b| !b.secret) && (self.previewing || !text.is_empty()) {
            self.desktop.preview(text);
            self.previewing = !text.is_empty();
        }
    }

    fn write(&mut self, text: &str) {
        match self.active {
            _ if text.is_empty() => self.show(""),
            Some(b) if !b.secret => {
                let space = if needs_space(b.before, self.wrote) { " " } else { "" };
                self.desktop.write(&format!("{space}{text}"));
                (self.wrote, self.previewing) = (true, false);
                // Brave tells only a second later, or later still
                if let (Some(b), Some(last)) = (&mut self.active, text.chars().next_back())
                    && b.before != Before::Unknown
                {
                    b.before = Before::Char(last);
                }
            }
            _ => match copy(text) {
                Ok(()) => self.notify("Copied to the clipboard", text),
                Err(e) => self.notify("Hark could not copy the text", &e),
            },
        }
    }

    /// Each notice takes the place of the one before.
    fn notify(&mut self, title: &str, body: &str) {
        let body = body.replace('&', "&amp;").replace('<', "&lt;");
        let mut command = Command::new("notify-send");
        command.args(["--app-name=Hark", "--print-id", "--expire-time=4000"]);
        if let Some(id) = &self.notice {
            command.arg(format!("--replace-id={id}"));
        }
        match command.args(["--", title, &body]).output() {
            Ok(out) if out.status.success() => {
                self.notice =
                    Some(String::from_utf8_lossy(&out.stdout).trim().into()).filter(|id: &String| !id.is_empty());
            }
            _ => eprintln!("{title}"),
        }
    }
}

fn copy(text: &str) -> Result<(), String> {
    let failed = |e| format!("wl-copy: {e}");
    let mut child = Command::new("wl-copy").stdin(Stdio::piped()).spawn().map_err(failed)?;
    if let Some(mut input) = child.stdin.take() {
        input.write_all(text.as_bytes()).map_err(failed)?;
    }
    let status = child.wait().map_err(failed)?;
    status.success().then_some(()).ok_or(format!("wl-copy: {status}"))
}

/// TinyASR ends with "..." when it thinks you had more to say. You let go of the key, so you hadn't.
fn tidy(text: &str) -> &str {
    text.trim().trim_end_matches("...").trim_end()
}

fn needs_space(before: Before, wrote: bool) -> bool {
    match before {
        Before::Char(c) => !c.is_whitespace() && !"([{<«“‘\"'’/\\@#-_=".contains(c),
        Before::Nothing => false,
        Before::Unknown => wrote,
    }
}

/// The last words of a long preview.
fn ending(text: &str) -> String {
    let extra = text.chars().count().saturating_sub(SHOWN);
    if extra == 0 {
        return text.into();
    }
    let rest: String = text.chars().skip(extra).collect();
    format!("{LISTENING}{}", rest.split_once(' ').map_or(rest.as_str(), |(_, words)| words))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spaces_go_between_dictations() {
        for (before, wrote, space) in [
            (Before::Char('.'), false, true),
            (Before::Char('é'), false, true),
            (Before::Char(' '), true, false),
            (Before::Char('('), true, false),
            (Before::Nothing, true, false),
            (Before::Unknown, true, true),
            (Before::Unknown, false, false),
        ] {
            assert_eq!(needs_space(before, wrote), space, "{before:?} {wrote}");
        }
    }

    #[test]
    fn text_is_tidied() {
        assert_eq!(tidy("weather in Paris..."), "weather in Paris");
        assert_eq!(tidy("Done."), "Done.");
        assert_eq!(tidy("..."), "");
        let long = "word ".repeat(1000);
        let end = ending(long.trim());
        assert!(end.starts_with("…word ") && end.ends_with("word") && end.chars().count() <= SHOWN);
        assert_eq!(ending("short"), "short");
    }
}
