//! Arabic on terminals that only write left to right.

use std::io::Write;
use std::process::{Command, Stdio};

const WIDTH: usize = 70;

/// The text, indented, in lines short enough to read aloud; Arabic lines end at the right.
pub fn show(text: &str) -> String {
    let arabic = text.chars().any(|c| ('\u{600}'..='\u{6FF}').contains(&c));
    let kitty = std::env::var_os("KITTY_WINDOW_ID").is_some();
    let lines = wrap(text).into_iter().map(|line| match (arabic, kitty) {
        (false, _) => line,
        // kitty draws each Arabic word correctly but puts the words in the wrong order
        (true, true) => line.split(' ').rev().collect::<Vec<_>>().join(" "),
        (true, false) => fribidi(&line).unwrap_or(line),
    });
    lines.map(|l| if arabic { format!("  {l:>WIDTH$}") } else { format!("  {l}") }).collect::<Vec<_>>().join("\n")
}

fn wrap(text: &str) -> Vec<String> {
    let mut lines = vec![String::new()];
    for word in text.split_whitespace() {
        let line = lines.last_mut().expect("never empty");
        if line.is_empty() {
            line.push_str(word);
        } else if line.chars().count() + 1 + word.chars().count() <= WIDTH {
            line.push(' ');
            line.push_str(word);
        } else {
            lines.push(word.into());
        }
    }
    lines
}

fn fribidi(line: &str) -> Option<String> {
    let mut child =
        Command::new("fribidi").args(["--nopad", "--rtl"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().ok()?;
    child.stdin.take()?.write_all(line.as_bytes()).ok()?;
    let out = child.wait_with_output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}
