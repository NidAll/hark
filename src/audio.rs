//! The microphone (through PipeWire's `parec`) and the saved recordings: 16 kHz, mono, 16 bits.

use std::io::Read;
use std::path::Path;
use std::process::{Child, ChildStdout, Command, Stdio};

const RATE: u32 = tinyasr::SAMPLE_RATE;
/// Samples handed on at a time: 40 ms, the model's own step.
pub const CHUNK: usize = 640;

pub fn seconds(samples: usize) -> f64 {
    samples as f64 / RATE as f64
}

fn pactl(args: &[&str]) -> Result<String, String> {
    let out = Command::new("pactl").env("LC_ALL", "C").args(args).output().map_err(|e| format!("pactl: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[derive(Clone, Debug, PartialEq)]
pub struct Mic {
    /// What PipeWire calls it.
    pub id: String,
    /// What people call it.
    pub title: String,
}

/// The source to record from: the one asked for, else the system's default when it is a real microphone, else the first
/// real one that is plugged in.
pub fn microphone(asked: Option<&str>) -> Result<Mic, String> {
    if let Some(id) = asked {
        return Ok(Mic { id: id.into(), title: id.into() });
    }
    let real = real_microphones(&pactl(&["list", "sources"])?);
    let default = pactl(&["get-default-source"])?;
    real.iter().find(|m| m.id == default.trim()).or(real.first()).cloned().ok_or("I found no microphone.".into())
}

/// Reads `pactl list sources`. Left out: what the speakers play, the loopback device, and unplugged sockets.
fn real_microphones(list: &str) -> Vec<Mic> {
    list.split("\nSource #")
        .filter_map(|block| {
            let field = |key: &str| block.lines().find_map(|l| l.trim().strip_prefix(key)).map(str::trim);
            let name = field("Name:")?;
            let unplugged = field("Active Port:").is_some_and(|port| {
                block.lines().any(|l| l.trim().starts_with(&format!("{port}:")) && l.contains("not available"))
            });
            let title = field("Description:").unwrap_or(name);
            (!name.ends_with(".monitor") && !name.contains("snd_aloop") && !unplugged)
                .then(|| Mic { id: name.into(), title: title.into() })
        })
        .collect()
}

pub struct Recorder(Child);

impl Recorder {
    pub fn start(mic: &Mic) -> Result<Recorder, String> {
        Command::new("parec")
            .args(["--raw", "--format=s16le", "--channels=1", "--latency-msec=20"])
            .args([format!("--rate={RATE}"), format!("--device={}", mic.id)])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map(Recorder)
            .map_err(|e| format!("parec: {e}"))
    }

    pub fn sound(&mut self) -> Result<Sound, String> {
        self.0.stdout.take().map(Sound).ok_or("The recorder has no output.".into())
    }

    /// Ends the recording; what was already captured can still be read.
    pub fn stop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct Sound(ChildStdout);

impl Sound {
    pub fn next_chunk(&mut self) -> Option<Vec<f32>> {
        let mut bytes = Vec::with_capacity(CHUNK * 2);
        self.0.by_ref().take(CHUNK as u64 * 2).read_to_end(&mut bytes).ok()?;
        (bytes.len() >= 2).then(|| samples(&bytes))
    }
}

fn samples(bytes: &[u8]) -> Vec<f32> {
    bytes.as_chunks::<2>().0.iter().map(|b| i16::from_le_bytes(*b) as f32 / 32768.0).collect()
}

/// The 44 bytes before the samples of a WAV file.
fn header(data: u32) -> Vec<u8> {
    let mut h = Vec::with_capacity(44);
    h.extend(b"RIFF");
    h.extend((36 + data).to_le_bytes());
    h.extend(b"WAVEfmt ");
    h.extend(16u32.to_le_bytes());
    h.extend([1u16, 1].map(u16::to_le_bytes).concat()); // whole numbers, one channel
    h.extend([RATE, RATE * 2].map(u32::to_le_bytes).concat());
    h.extend([2u16, 16].map(u16::to_le_bytes).concat()); // bytes per sample, bits
    h.extend(b"data");
    h.extend(data.to_le_bytes());
    h
}

pub fn save(path: &Path, pcm: &[f32]) -> Result<(), String> {
    let mut bytes = header(pcm.len() as u32 * 2);
    bytes.extend(pcm.iter().flat_map(|x| ((x * 32768.0) as i16).to_le_bytes()));
    std::fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}

/// Reads a file written by [`save`].
pub fn load(path: &Path) -> Result<Vec<f32>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if bytes.len() < 44 || bytes[..44] != header(bytes.len() as u32 - 44) {
        return Err(format!("{}: not a recording made by hark", path.display()));
    }
    Ok(samples(&bytes[44..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recording_survives_saving() {
        let path = std::env::temp_dir().join(format!("hark-test-{}.wav", std::process::id()));
        let pcm = [0.0, 0.5, -0.5, -1.0];
        save(&path, &pcm).unwrap();
        assert_eq!(load(&path).unwrap(), pcm);
        std::fs::write(&path, b"RIFF").unwrap();
        assert!(load(&path).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn only_plugged_in_microphones_count() {
        let source = |name: &str, port: &str, state: &str| {
            format!(
                "Source #1\n\tName: {name}\n\tDescription: My {name}\n\tPorts:\n\t\t{port}: Port (type: Mic, {state})\n\tActive Port: {port}\n"
            )
        };
        let list = [
            source("speakers.monitor", "[Out] Speaker", "availability unknown"),
            source("headset", "[In] Headset", "priority: 300, not available"),
            source("alsa_input.platform-snd_aloop.0", "analog-input", "availability unknown"),
            source("built-in", "[In] Mic1", "availability unknown"),
        ]
        .join("\n");
        assert_eq!(real_microphones(&list), [Mic { id: "built-in".into(), title: "My built-in".into() }]);
    }
}
