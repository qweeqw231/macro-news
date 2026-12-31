# -*- coding: utf-8 -*-
"""make_documentary.py · 《宏观资讯台 2026 年度产品演进》渲染入口

用法（在本目录 docs/evolution-video 下执行）:
  python make_documentary.py --preview            # 960x540@30 预览（含配乐）
  python make_documentary.py --final              # 1920x1080@60 正片 + 混音
  python make_documentary.py --final --from 30 --to 40   # 只渲染 30-40s 区间（调试）
"""
import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from render import fx, music, timeline  # noqa: E402
from PIL import Image  # noqa: E402
import numpy as np     # noqa: E402
import imageio         # noqa: E402
from imageio_ffmpeg import get_ffmpeg_exe  # noqa: E402

OUT_DIR = HERE
ASSET_DIR = os.path.join(HERE, "assets")


def build_ctx(sb, w, h):
    ctx = {
        "w": w, "h": h,
        "meta": sb["meta"],
        "shot_dir": os.path.join(HERE, sb["shot_dir"]),
        "shots": {},
        "bg": fx.make_bg(w, h),
        "scanlines": fx.make_scanlines(w, h),
        "watermark": fx.make_watermark("MACRO · NEWS · 2026"),
        "commits_per_day": [],
        "commits_cum": [],
    }
    fx.PARTICLES = fx.Particles(w, h, n=26)
    ctx["glows"] = fx.Glows(w, h)
    marks_path = os.path.join(HERE, "assets", "version-marks.json")
    if os.path.exists(marks_path):
        ctx["version_marks"] = json.load(open(marks_path, encoding="utf-8"))
    else:
        ctx["version_marks"] = []
    for sc in sb["scenes"]:
        if sc.get("data"):
            timeline.load_commits(ctx, os.path.join(HERE, sc["data"]))
    return ctx


def render(mode="preview", frame_from=None, frame_to=None, no_audio=False):
    with open(os.path.join(HERE, "storyboard.json"), encoding="utf-8") as f:
        sb = json.load(f)
    v = sb["video"]
    if mode == "preview":
        fps, scale = v["fps_preview"], 0.5
    else:
        fps, scale = v["fps_final"], 1.0
    # 内容始终按 1920x1080 渲染（文字/字幕为绝对字号），预览仅输出时降采样
    w, h = v["w"], v["h"]
    out_w, out_h = int(v["w"] * scale), int(v["h"] * scale)
    ctx = build_ctx(sb, w, h)
    tl = timeline.Timeline(ctx, sb)
    total_frames = int(round(tl.total * fps))
    lo = 0 if frame_from is None else int(frame_from * fps)
    hi = total_frames if frame_to is None else min(total_frames, int(frame_to * fps))

    tag = "preview" if mode == "preview" else "final"
    video_path = os.path.join(OUT_DIR, f"_video_{tag}.mp4")
    writer = imageio.get_writer(video_path, fps=fps, codec="libx264", quality=8 if mode == "final" else 6,
                                macro_block_size=1, ffmpeg_log_level="error")
    step = max(1, (hi - lo) // 24)
    for gf in range(lo, hi):
        tsec = gf / fps
        frame = tl.frame_at(tsec)
        if scale != 1.0:
            frame = frame.resize((out_w, out_h), Image.LANCZOS)
        writer.append_data(np.asarray(frame))
        if gf % step == 0:
            print(f"  frame {gf}/{hi}  t={tsec:.1f}s", flush=True)
    writer.close()
    print("video:", video_path)

    if no_audio:
        return video_path
    # 配乐：节拍与场景起点锁定
    starts = [sc["_start"] for sc in tl.scenes]
    act_of = []
    sid2act = {}
    for act in sb["acts"]:
        for sid in act["scenes"]:
            sid2act[sid] = act["id"]
    act_of = [sid2act[sc["id"]] for sc in tl.scenes]
    wav_path = os.path.join(OUT_DIR, f"_music_{tag}.wav")
    left, right = music.build(tl.total, starts, act_of)
    music.write_wav(wav_path, left, right)
    print("music:", wav_path)

    out_name = "宏观资讯台·2026年度演进-预览.mp4" if mode == "preview" else "宏观资讯台·2026年度产品演进.mp4"
    out_path = os.path.join(os.path.dirname(OUT_DIR), out_name) if mode == "final" else os.path.join(OUT_DIR, out_name)
    ff = get_ffmpeg_exe()
    cmd = [ff, "-y", "-loglevel", "error", "-i", video_path, "-i", wav_path,
           "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", out_path]
    subprocess.run(cmd, check=True)
    print("DONE ->", out_path)
    return out_path


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true")
    ap.add_argument("--final", action="store_true")
    ap.add_argument("--from", dest="frame_from", type=float, default=None)
    ap.add_argument("--to", dest="frame_to", type=float, default=None)
    ap.add_argument("--no-audio", action="store_true")
    args = ap.parse_args()
    mode = "final" if args.final else "preview"
    render(mode, args.frame_from, args.frame_to, args.no_audio)
