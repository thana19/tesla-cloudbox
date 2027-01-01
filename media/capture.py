#!/usr/bin/env python3
"""Captures the virtual display and the null sink, writes H.264 and Opus packets to stdout.

Packet: u8 type (1 video, 3 audio), u8 flags (1 keyframe, 2 opus), u16 0, u64 pts us (CLOCK_MONOTONIC), u32 length, data.
Commands on stdin, one per line: "bitrate <kbps>", "keyframe".
"""
import os
import struct
import sys
import threading

import gi
gi.require_version("Gst", "1.0")
gi.require_version("GstVideo", "1.0")
from gi.repository import GLib, Gst, GstVideo  # noqa: E402

FPS = int(os.environ.get("FPS", "30"))
KBPS = int(os.environ.get("MAX_KBPS", "1200"))
AUDIO_BPS = int(os.environ.get("AUDIO_BPS", "96000"))

Gst.init(None)
pipe = Gst.parse_launch(f"""
  ximagesrc use-damage=false show-pointer=false do-timestamp=true ! video/x-raw,framerate={FPS}/1
    ! queue max-size-buffers=2 leaky=downstream ! videoconvert ! video/x-raw,format=I420
    ! x264enc name=enc tune=zerolatency speed-preset=veryfast threads=4 bitrate={KBPS} vbv-buf-capacity=300
        key-int-max={FPS * 2} option-string=scenecut=0
    ! video/x-h264,profile=constrained-baseline,stream-format=byte-stream,alignment=au
    ! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au
    ! appsink name=v emit-signals=true sync=false max-buffers=60
  pulsesrc device=cloudbox.monitor provide-clock=false buffer-time=60000 latency-time=10000
    ! audio/x-raw,rate=48000,channels=2 ! queue ! audioconvert ! audioresample
    ! opusenc bitrate={AUDIO_BPS} frame-size=20 audio-type=restricted-lowdelay
    ! appsink name=a emit-signals=true sync=false max-buffers=50
""")
clock = Gst.SystemClock.obtain()  # CLOCK_MONOTONIC, the clock of Node's process.hrtime
pipe.use_clock(clock)
loop = GLib.MainLoop()
out = sys.stdout.buffer
lock = threading.Lock()


def sample(sink, kind):
    smp = sink.emit("pull-sample")
    buf = smp.get_buffer()
    ok, info = buf.map(Gst.MapFlags.READ)
    if not ok or buf.pts == Gst.CLOCK_TIME_NONE:
        return Gst.FlowReturn.OK
    data = bytes(info.data)
    buf.unmap(info)
    if kind == 3:
        if buf.has_flags(Gst.BufferFlags.HEADER):
            return Gst.FlowReturn.OK
        flags = 2
    else:
        flags = 0 if buf.has_flags(Gst.BufferFlags.DELTA_UNIT) else 1
    # x264enc shifts its timestamps by 1000 h and says so in the segment; the running time is the real one.
    running = smp.get_segment().to_running_time(Gst.Format.TIME, buf.pts)
    if running == Gst.CLOCK_TIME_NONE:
        return Gst.FlowReturn.OK
    pts = (pipe.get_base_time() + running) // 1000
    try:
        with lock:
            out.write(struct.pack(">BBHQI", kind, flags, 0, pts, len(data)) + data)
            out.flush()
    except BrokenPipeError:
        loop.quit()
    return Gst.FlowReturn.OK


def commands():
    enc = pipe.get_by_name("enc")
    for line in sys.stdin:
        word, *args = line.split() or [""]
        if word == "bitrate" and args:
            enc.set_property("bitrate", int(args[0]))
        elif word == "keyframe":
            pipe.get_by_name("v").send_event(
                GstVideo.video_event_new_upstream_force_key_unit(Gst.CLOCK_TIME_NONE, True, 0))
    loop.quit()


def on_message(_bus, msg):
    if msg.type == Gst.MessageType.ERROR:
        err, dbg = msg.parse_error()
        print("gstreamer:", err.message, dbg, file=sys.stderr, flush=True)
        loop.quit()
    elif msg.type == Gst.MessageType.EOS:
        loop.quit()


pipe.get_by_name("v").connect("new-sample", sample, 1)
pipe.get_by_name("a").connect("new-sample", sample, 3)
bus = pipe.get_bus()
bus.add_signal_watch()
bus.connect("message", on_message)
threading.Thread(target=commands, daemon=True).start()
pipe.set_state(Gst.State.PLAYING)
loop.run()
pipe.set_state(Gst.State.NULL)
