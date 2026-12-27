//! Hark as the desktop's input method: which text box is active, and writing into it.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use wayland_client::globals::{GlobalListContents, registry_queue_init};
use wayland_client::protocol::{wl_registry, wl_seat};
use wayland_client::{Connection, Dispatch, QueueHandle, WEnum, delegate_noop};
use wayland_protocols_misc::zwp_input_method_v2::client::{zwp_input_method_manager_v2, zwp_input_method_v2};
use zwp_input_method_manager_v2::ZwpInputMethodManagerV2;
use zwp_input_method_v2::ZwpInputMethodV2;

/// Wayland carries at most 4096 bytes per message.
const LONGEST: usize = 3900;
/// `text-input-v3`: the box hides what is typed.
const HIDDEN: u32 = 0x40;
const PASSWORD: u32 = 8;
const PIN: u32 = 9;

/// What stands just before the cursor.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Before {
    /// The app does not say, or said nothing new.
    #[default]
    Unknown,
    Nothing,
    Char(char),
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TextBox {
    /// For a password or PIN.
    pub secret: bool,
    pub before: Before,
}

pub enum Change {
    /// The active text box, if any. `entered`: it has just become active.
    Box { active: Option<TextBox>, entered: bool },
    /// The desktop ended, or another input method runs.
    Gone(String),
}

pub struct InputMethod {
    connection: Connection,
    proxy: ZwpInputMethodV2,
    serial: Arc<AtomicU32>,
}

impl InputMethod {
    pub fn start(tell: impl Fn(Change) + Send + 'static) -> Result<InputMethod, String> {
        let connection = Connection::connect_to_env().map_err(|e| format!("No Wayland desktop: {e}"))?;
        let (globals, mut queue) = registry_queue_init::<Reader>(&connection).map_err(|e| e.to_string())?;
        let handle = queue.handle();
        let missing = |e| format!("This desktop does not accept input methods: {e}");
        let manager: ZwpInputMethodManagerV2 = globals.bind(&handle, 1..=1, ()).map_err(missing)?;
        let seat: wl_seat::WlSeat = globals.bind(&handle, 1..=1, ()).map_err(missing)?;
        let proxy = manager.get_input_method(&seat, &handle, ());
        let serial = Arc::new(AtomicU32::new(0));
        let mut reader = Reader { tell: Box::new(tell), serial: serial.clone(), active: None, entered: false };
        // answers at once when another input method has the seat
        queue.roundtrip(&mut reader).map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            loop {
                if let Err(e) = queue.blocking_dispatch(&mut reader) {
                    return (reader.tell)(Change::Gone(format!("The desktop is gone: {e}")));
                }
            }
        });
        Ok(InputMethod { connection, proxy, serial })
    }

    /// Shows text in the box without writing it; it replaces what was shown before.
    pub fn preview(&self, text: &str) {
        let end = text.len() as i32;
        self.proxy.set_preedit_string(text.into(), end, end);
        self.done();
    }

    /// Writes text at the cursor, in place of the preview.
    pub fn write(&self, text: &str) {
        for part in parts(text) {
            self.proxy.commit_string(part.into());
            self.done();
        }
    }

    fn done(&self) {
        self.proxy.commit(self.serial.load(Ordering::Acquire));
        let _ = self.connection.flush(); // a lost connection is reported by the reading thread
    }
}

fn parts(mut text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    while !text.is_empty() {
        let (part, rest) = text.split_at(text.floor_char_boundary(LONGEST));
        parts.push(part);
        text = rest;
    }
    parts
}

struct Reader {
    tell: Box<dyn Fn(Change) + Send>,
    serial: Arc<AtomicU32>,
    /// What the messages since the last `done` add up to.
    active: Option<TextBox>,
    entered: bool,
}

impl Dispatch<ZwpInputMethodV2, ()> for Reader {
    fn event(
        reader: &mut Reader,
        _: &ZwpInputMethodV2,
        event: zwp_input_method_v2::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Reader>,
    ) {
        use zwp_input_method_v2::Event;
        match event {
            Event::Activate => (reader.active, reader.entered) = (Some(TextBox::default()), true),
            Event::Deactivate => reader.active = None,
            Event::SurroundingText { text, cursor, anchor } => {
                if let Some(b) = &mut reader.active {
                    b.before = before(&text, cursor.min(anchor) as usize);
                }
            }
            Event::ContentType { hint, purpose } => {
                let number = |v: u32| v == PASSWORD || v == PIN;
                let purpose = match purpose {
                    WEnum::Value(v) => v as u32,
                    WEnum::Unknown(v) => v,
                };
                let hint = match hint {
                    WEnum::Value(v) => v.bits(),
                    WEnum::Unknown(v) => v,
                };
                if let Some(b) = &mut reader.active {
                    b.secret = number(purpose) || hint & HIDDEN != 0;
                }
            }
            Event::Done => {
                reader.serial.fetch_add(1, Ordering::Release);
                let entered = std::mem::take(&mut reader.entered);
                (reader.tell)(Change::Box { active: reader.active, entered });
                if let Some(b) = &mut reader.active {
                    b.before = Before::Unknown; // told once
                }
            }
            Event::Unavailable => {
                let other = "Another input method is running (Fcitx, IBus or a second Hark). Only one can.";
                (reader.tell)(Change::Gone(other.into()));
            }
            _ => {}
        }
    }
}

/// Only this one character of the app's text is kept.
fn before(text: &str, cursor: usize) -> Before {
    match text.get(..cursor).map(|t| t.chars().next_back()) {
        Some(Some(c)) => Before::Char(c),
        Some(None) => Before::Nothing,
        None => Before::Unknown,
    }
}

impl Dispatch<wl_registry::WlRegistry, GlobalListContents> for Reader {
    fn event(
        _: &mut Reader,
        _: &wl_registry::WlRegistry,
        _: wl_registry::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Reader>,
    ) {
    }
}
delegate_noop!(Reader: ignore wl_seat::WlSeat);
delegate_noop!(Reader: ignore ZwpInputMethodManagerV2);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_text_is_cut_between_letters() {
        let text = "é".repeat(3000);
        let cut = parts(&text);
        assert!(cut.len() == 2 && cut.iter().all(|p| p.len() <= LONGEST) && cut.concat() == text);
        assert!(parts("").is_empty());
    }

    #[test]
    fn finds_what_stands_before_the_cursor() {
        assert_eq!(before("déjà vu", 6), Before::Char('à'));
        assert_eq!(before("hello", 0), Before::Nothing);
        assert_eq!(before("é", 1), Before::Unknown); // inside a letter
    }
}
