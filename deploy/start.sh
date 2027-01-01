#!/bin/sh
# Virtual display and sound card, then the server (it starts Chromium and the capture).
set -e
export DISPLAY=:1 XDG_RUNTIME_DIR=/tmp/run
# A restarted container keeps its files: the leftovers of the last run would stop PulseAudio, Xvfb and Chromium.
rm -rf "$XDG_RUNTIME_DIR" /tmp/.X1-lock /tmp/.X11-unix/X1 /data/profile/Singleton*
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
Xvfb :1 -screen 0 "${WIDTH:-960}x${HEIGHT:-664}x24" -nolisten tcp >/dev/null 2>&1 &
pulseaudio -n --daemonize=yes --exit-idle-time=-1 --disallow-exit \
  -L "module-native-protocol-unix" -L "module-null-sink sink_name=cloudbox rate=48000 channels=2"
i=0; while [ ! -S /tmp/.X11-unix/X1 ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
exec node /app/server/index.js
