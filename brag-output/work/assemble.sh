#!/bin/bash
# frames + score -> ../brag.mp4 and ../brag.jpg. Frame 0 becomes the poster (frame $POSTER), nothing is added.
set -e; cd "$(dirname "$0")"; POSTER=${POSTER:-696}; OUT=${FRAMES:-film/out}
T=$(mktemp -d); for f in "$OUT"/c?????.mkv; do echo "file '$(realpath "$f")'"; done > "$T/chunks.txt"; RGB="-f concat -safe 0 -i $T/chunks.txt"
ffmpeg -v error -y $RGB -vf "select=eq(n\,$POSTER)" -frames:v 1 "$T/poster.png"
ffmpeg -v error -y -i "$T/poster.png" -q:v 2 -pix_fmt yuvj444p ../brag.jpg
ffmpeg -v error -y $RGB -i "$T/poster.png" -i music/score.wav -filter_complex "[0:v][1:v]overlay=enable='eq(n,0)':format=gbrp,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]" -map "[v]" -map 2:a \
  -c:v libx264 -preset slow -crf ${CRF:-17} -profile:v high -r 30 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -c:a aac -b:a 256k -movflags +faststart ../brag.mp4
rm -r "$T"; ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,r_frame_rate,nb_read_frames,duration -of compact ../brag.mp4; ls -l ../brag.mp4 ../brag.jpg
