#!/usr/bin/env bash
# Builds tests/fixtures/replay.webm (640x480, 30 fps, 6 s, VP9) from tests/fixtures/face.y4m: the face still with
# scripted motion (slow pan, zoom in and out, small rotation) so the tracker has something to follow. Every motion has
# a 6 s period, so the clip loops without a jump. Needs ffmpeg.
set -euo pipefail
cd "$(dirname "$0")/.."

IN=tests/fixtures/face.y4m
OUT=tests/fixtures/replay.webm
FPS=30
SECS=6
FRAMES=$((FPS * SECS))
FFMPEG=${FFMPEG:-ffmpeg}

# Large still, rotated (+-3 degrees), then cropped to 4:3 and zoom/panned into the 640x480 frame.
# zoompan: zoom 1.15 +- 0.15, pan +-6% of the free range around the centre; `on` is the output frame number.
VF="loop=loop=-1:size=1,scale=1200:1200:flags=lanczos,\
rotate=a='0.05*sin(2*PI*n/${FRAMES})':ow=iw:oh=ih:c=black,\
crop=1000:750,\
zoompan=z='1.15+0.15*sin(2*PI*on/${FRAMES})':\
x='(iw-iw/zoom)/2*(1+0.6*sin(2*PI*on/${FRAMES}+1))':\
y='(ih-ih/zoom)/2*(1+0.3*sin(4*PI*on/${FRAMES}))':d=1:s=640x480:fps=${FPS},\
format=yuv420p"

"$FFMPEG" -y -v error -i "$IN" -vf "$VF" -frames:v "$FRAMES" \
  -c:v libvpx-vp9 -b:v 0 -crf 36 -deadline good -cpu-used 2 -an "$OUT"
echo "wrote $OUT ($(du -k "$OUT" | cut -f1) KB)"
