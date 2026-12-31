# -*- coding: utf-8 -*-
"""make_cover.py · 年度纪录片封面（1920×1080，Visual Design System v1.0）
   运行：python make_cover.py   （在 docs/evolution-video/ 下）
"""
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from render import fx  # noqa: E402

W, H = 1920, 1080
OUT = os.path.join(HERE, "cover.png")

bg = fx.make_bg(W, H).convert("RGBA")
fx.Glows(W, H).draw(bg, 3.0)
bg.alpha_composite(fx.make_scanlines(W, H))
fx.Particles(W, H, n=22).draw(bg, 2.0)

# 品牌组合（新 Logo 居中偏上）
lockup = fx.brand_lockup(W, logo_h=150)
bg.alpha_composite(lockup, (W // 2 - lockup.size[0] // 2, 120))

dr = ImageDraw.Draw(bg)
dr.text((W // 2, 570), "宏观资讯台 · 2026 年度产品演进", font=fx.font(72, True),
        fill=(240, 246, 252, 255), anchor="mm")
dr.line([(W // 2 - 260, 640), (W // 2 + 260, 640)], fill=fx.ACCENT_BRIGHT + (255,), width=3)
dr.text((W // 2, 700), "从新闻聚合，到个人宏观研究基础设施", font=fx.font(36),
        fill=(168, 190, 216, 255), anchor="mm")

# 真实提交热力柱（底部数据带）
data = []
for line in open(os.path.join(HERE, "assets", "commits-per-day.txt"), encoding="utf-8"):
    d, c = line.strip().rsplit(":", 1)
    data.append((d, int(c)))
maxc = max(c for _, c in data)
x0, x1 = 200, W - 200
y_base, band_top = 1010, 830
bw = (x1 - x0) / len(data)
for i, (_, c) in enumerate(data):
    bh = (c / maxc) ** 0.72 * (y_base - band_top)
    hue = fx.ACCENT_BRIGHT if c > maxc * 0.6 else fx.ACCENT
    dr.rectangle([x0 + i * bw + 1, y_base - bh, x0 + (i + 1) * bw - 1, y_base], fill=hue + (230,))
dr.line([(x0, y_base), (x1, y_base)], fill=(70, 90, 118, 255), width=2)

# 年度数据条
stats = "212 个正式版本 · 11,392 次提交 · 814 项自动化测试 · 91 天"
dr.text((W // 2, y_base + 34), stats, font=fx.font(24), fill=(150, 176, 205, 255), anchor="mm")
dr.text((x0, band_top - 30), "91 天 · 每一天都在提交（真实 git 数据）", font=fx.font(20),
        fill=(120, 146, 180, 255))

bg.convert("RGB").save(OUT)
print("cover saved:", OUT, os.path.getsize(OUT), "bytes")
