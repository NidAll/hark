//! Scratch harness: feeds a 16 kHz mono s16 raw file through Hark's own two passes and prints what it would show and type.
#[path = "../audio.rs"] #[allow(dead_code)] mod audio;
#[path = "../dictation.rs"] #[allow(dead_code)] mod dictation;
use dictation::*;
use std::path::Path;
fn esc(s:&str)->String{s.replace('\\',"\\\\").replace('"',"\\\"")}
fn main(){
    let a:Vec<String>=std::env::args().collect();
    let (lang,file)=(&a[1],&a[2]);
    let root=Path::new(env!("CARGO_MANIFEST_DIR"));
    let s=Settings::default();
    let bytes=std::fs::read(file).unwrap();
    let pcm:Vec<f32>=bytes.chunks_exact(2).map(|b| i16::from_le_bytes([b[0],b[1]]) as f32/32768.0).collect();
    let models=load(root,lang,&s).unwrap();
    let w=words(root,lang).unwrap();
    let mut live=Live::new(&models,lang,&w,&s).unwrap();
    print!("{{\"previews\":[");
    let mut first=true; let mut last=String::new();
    for (i,c) in pcm.chunks(audio::CHUNK).enumerate(){
        if let Some(ws)=live.push(c){ let t=text(&ws); if t!=last { if !first{print!(",")} first=false;
            print!("[{:.3},\"{}\"]",(i+1) as f64*0.04,esc(&t)); last=t; } }
    }
    let mut d=Dictation::new(&models,lang,&w,&s).unwrap();
    for c in pcm.chunks(audio::CHUNK){ d.push(c); }
    let full=d.finish(); let l=live.finish();
    let all=fill(full,&l);
    print!("],\"words\":[");
    for (i,w) in all.iter().enumerate(){ if i>0{print!(",")} print!("[{:.3},{:.3},\"{}\",{}]",w.start,w.end,esc(&w.text),w.join); }
    println!("],\"text\":\"{}\"}}",esc(&text(&all)));
}
