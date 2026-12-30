# Hark: launch video plan

1920×1080, 30 fps, 24.5 s, 735 frames. 120 BPM, first downbeat at 0.5 s, on the first key press.

**Angle.** The text cursor is the edge of a paper ribbon. Speak, and it runs forward leaving your words behind it.

**Hook.** A chat message asks "Wait, how do you type so fast?" One key goes down and the answer is spoken straight into the
text field, then bursts out of the window.

**Highlights.** One key plus Shift or Alt changes the language. Small packs, no cloud. It refuses to write passwords.

**Punchline.** Everything said in the film folds into one word: hark.

**Tone.** Playful and tactile, with a quiet middle.

## What is real

- The words on the ribbon are the output of Hark's own engine (full pass, live pass and `dictation::fill`) on the voices in
  the soundtrack, printed by a small extra program, `work/engine/film.rs`. No text was typed by hand.
- Each word appears at the time stamp the engine gives it. That is tidier than real life: the live preview comes in steps of
  about a third of a second and corrects itself on the way.
- Right Ctrl, Right Ctrl + Shift and Right Ctrl + Alt are the real keys. "Hark does not write passwords" is the real notice.
- Coloured, underlined words with a ragged edge are the preview. Flat black words are the final text. Hark does the same.
- "About 40 megabytes" is the README's figure.
- Placeholders: the chat window, the sign-in window and `you@example.com`. The voices are synthetic and belong to nobody.

## Look

| Part | Choice |
| --- | --- |
| Worlds | One paper colour each: English `#ff4a1c`, French `#2740ff`, Arabic `#008a5e`, dark `#15110f` |
| Type | Kufam 700 and 500, whose Latin and Arabic were drawn together |
| Faces | Tone-on-tone paper reliefs from Muse Image 2, turned into depth, with mouths that follow the voice |
| Ribbon edge | Cut by the waveform of the voice that is speaking |
| Arabic | Printed on the back of the ribbon, seen from the other side, so time really runs right to left |
| Camera | One take without a cut. Motion blur, depth of field and soft shadows are averaged from 32 moments per frame |

## Storyboard

| Time | Length | Scene | On screen |
| --- | --- | --- | --- |
| 0.0 to 4.5 | 4.5 s | The answer | Chat window, Right Ctrl. "Hold right control and talk. Your words land where your cursor is." |
| 4.5 to 5.5 | 1.0 s | Turn | The key comes up, the paper snaps flat, the ink goes black. Shift slides in |
| 5.5 to 7.5 | 2.0 s | French | Blue floods out of the key. "Et maintenant, je parle français." |
| 7.5 to 8.5 | 1.0 s | Turn | The camera goes round the end of the ribbon to its back |
| 8.5 to 11.0 | 2.5 s | Arabic | Green. "والآن أتكلم العربية." runs to the left |
| 11.0 to 12.5 | 1.5 s | Turn | Along the ribbon to the front again |
| 12.5 to 16.5 | 4.0 s | Lights out | The cursor is the only lamp, an ear listens. "About 40 megabytes each, no cloud, nothing leaves this computer." The cloud's strings are cut and it falls on its face |
| 16.5 to 18.75 | 2.25 s | Password | The ribbon stops at a password field. Key down. "Hark does not write passwords" |
| 18.75 to 20.5 | 1.75 s | Fold | The camera rises, the whole ribbon folds into letters: k, r, a, h |
| 20.5 to 24.5 | 4.0 s | Name | hark. The cursor writes "Local dictation for Linux" and "github.com/NidAll/hark" |

Total: 24.5 s.

## Sound

- D flat major, because the English voice already speaks on that note.
- The melody is the speech: every syllable's pitch, moved to the nearest note of the key, doubles the voice on kalimba and on a
  plucked string. While the ribbon folds, the same notes come back fast.
- Drums and effects are paper: snaps, rustle, tearing, riffled sheets. The Arabic scene plays maqsum.
- Changes fall on the beat: 5.5, 8.5, 12.5, 17.5, 20.5. The music stops for the password.
- Everything is synthesised for this film; there are no samples. Master at -14 LUFS.
