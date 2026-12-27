//! How many words you would have to fix.

pub struct Diff {
    pub errors: usize,
    pub words: usize,
}

impl Diff {
    /// Words added, missing or different. Capitals, punctuation and Arabic vowel marks don't count. What `said` has in
    /// (brackets) is spoken but should not be written.
    pub fn new(said: &str, heard: &str) -> Diff {
        let wanted: String = said
            .split('(')
            .enumerate()
            .map(|(i, s)| if i == 0 { s } else { s.split_once(')').map_or(s, |(_, after)| after) })
            .collect();
        let (said, heard) = (words(&wanted), words(heard));
        let mut row: Vec<usize> = (0..=heard.len()).collect();
        for (i, s) in said.iter().enumerate() {
            let mut corner = std::mem::replace(&mut row[0], i + 1);
            for (j, h) in heard.iter().enumerate() {
                let change = corner + usize::from(s != h);
                corner = row[j + 1];
                row[j + 1] = change.min(corner + 1).min(row[j] + 1);
            }
        }
        Diff { errors: row[heard.len()], words: said.len() }
    }
}

fn words(text: &str) -> Vec<String> {
    let mark = |c: &char| ('\u{64B}'..='\u{652}').contains(c) || *c == '\u{640}' || *c == '\u{670}';
    let plain: String =
        text.to_lowercase().chars().filter(|c| !mark(c)).map(|c| if c == '’' { '\'' } else { c }).collect();
    plain
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .map(|w| w.trim_matches('\'').to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_words_to_fix() {
        for (said, heard, errors) in [
            ("Send it to Maya, please.", "send it to maya please", 0),
            ("Send it to Maya", "Send it to my uh", 2),
            ("Open the file", "", 3),
            ("Open", "Open the file", 2),
            ("L’équipe est prête", "l'équipe est prête.", 0),
            ("ComfyUI", "Comfy UI", 2),
            ("Maybe, (um,) we should (you know) wait", "Maybe we should wait.", 0),
            ("Maybe (um) we should wait", "Maybe um we should wait", 1),
            ("مُحَمَّد هنا", "محمد هنا.", 0),
            ("أرسل الملف", "ارسل الملف", 1),
        ] {
            assert_eq!(Diff::new(said, heard).errors, errors, "{said} / {heard}");
        }
    }
}
