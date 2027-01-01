# -*- coding: utf-8 -*-
"""make_architecture.py · README 全貌层系统架构图
   基于项目真实结构生成（8 新闻源 / 78 行情标的 / 22 宏观卡片 / 7 页签 / 3 端），
   不是 UI 截图。运行：python docs/evolution-video/make_architecture.py
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "docs", "architecture.png")
W, H = 1600, 820
BG_TOP = (6, 19, 38); BG_BOT = (12, 35, 64)
GRID = (24, 44, 74); ACCENT = (96, 176, 240); CYAN = (59, 237, 252)
WHITE = (238, 245, 252); GRAY = (150, 176, 205); DIM = (110, 140, 175)

from PIL import ImageFont

def font(size, bold=False):
    for p in ([r"C:/Windows/Fonts/msyhbd.ttc"] if bold else []) + [r"C:/Windows/Fonts/msyh.ttc"]:
        try: return ImageFont.truetype(p, size)
        except Exception: pass
    return ImageFont.load_default()

t = np.linspace(0, 1, H)[:, None]
top = np.array(BG_TOP, float); bot = np.array(BG_BOT, float)
img = Image.fromarray(np.repeat((top[None, :] * (1 - t) + bot[None, :] * t)[:, None, :], W, axis=1).astype(np.uint8), "RGB")
glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
dg = ImageDraw.Draw(glow)
dg.ellipse([-200, -260, 620, 200], fill=(40, 110, 190, 38))
dg.ellipse([900, 560, 1750, 960], fill=(30, 90, 170, 30))
img = Image.alpha_composite(img.convert("RGBA"), glow.filter(ImageFilter.GaussianBlur(60)))
dr = ImageDraw.Draw(img)
for x in range(0, W, 60): dr.line([(x, 0), (x, H)], fill=GRID + (255,), width=1)
for y in range(0, H, 60): dr.line([(0, y), (W, y)], fill=GRID + (255,), width=1)

# 标题
dr.text((80, 58), "宏观资讯台 · 系统全貌", font=font(50, True), fill=WHITE)
dr.text((80, 122), "纯静态站（GitHub Pages）+ 定时采集写 JSON · 无服务器 / 数据库", font=font(24), fill=GRAY)
logo = Image.open(os.path.join(ROOT, "assets", "brand", "logo-512.png")).convert("RGBA").resize((76, 76), Image.LANCZOS)
img.alpha_composite(logo, (W - 156, 52))

def box(x, y, w, h, title, sub, accent=False):
    fill = (16, 34, 58, 240) if accent else (13, 26, 46, 232)
    edge = ACCENT + (220,) if accent else (64, 96, 136, 180)
    dr.rounded_rectangle([x, y, x + w, y + h], 14, fill=fill, outline=edge, width=2)
    dr.text((x + w // 2, y + (40 if sub else h // 2)), title, font=font(27, True), fill=WHITE, anchor="mm")
    if sub:
        dr.text((x + w // 2, y + 86), sub, font=font(20), fill=GRAY, anchor="mm")

def arrow(x0, y0, x1, y1):
    dr.line([(x0, y0), (x1, y1)], fill=ACCENT + (230,), width=3)
    import math
    a = math.atan2(y1 - y0, x1 - x0)
    for d in (-0.5, 0.5):
        dr.line([(x1, y1), (x1 - 14 * math.cos(a + d), y1 - 14 * math.sin(a + d))], fill=ACCENT + (230,), width=3)

# 三层标签
for label, yy in (("① 采集与数据", 192), ("② 静态站 · 7 个页签", 430), ("③ 多端呈现", 610)):
    dr.text((80, yy), label, font=font(24, True), fill=CYAN)

# ① 采集与数据
box(80, 228, 440, 132, "定时采集", "GitHub Actions · 5 分钟一轮", accent=True)
arrow(528, 294, 576, 294)
box(586, 228, 440, 132, "数据源", "8 新闻源 · 78 行情标的 · 22 宏观卡片")
arrow(1034, 294, 1082, 294)
box(1092, 228, 428, 132, "data/ 与衍生层", "JSON 归档 · 早报 · 周/月/年报 · 检索分片", accent=True)

# 层间连接
arrow(800, 368, 800, 404)

# ② 7 页签
tabs = ["首页", "要闻流", "行情", "宏观", "图谱", "归档", "来源"]
tw, gap = 192, 24
x0 = 80
for i, tab in enumerate(tabs):
    x = x0 + i * (tw + gap)
    dr.rounded_rectangle([x, 462, x + tw, 548], 12, fill=(14, 30, 52, 240),
                         outline=ACCENT + (200,), width=2)
    dr.text((x + tw // 2, 505), tab, font=font(29, True), fill=WHITE, anchor="mm")

arrow(800, 556, 800, 592)

# ③ 多端
for i, (name, sub) in enumerate([("桌面", "顶部页签 · 4~5 列"), ("平板", "顶部页签 · 3~4 列"), ("手机", "底部常驻 7 栏 · 2 列")]):
    x = 80 + i * 496
    box(x, 638, 448, 112, name, sub)

dr.line([(80, 786), (W - 80, 786)], fill=(60, 110, 170, 200), width=1)
dr.text((80, 796), "宏观数据 · 事件关系 · 历史检索 ｜ 视觉规范 v1.0", font=font(18), fill=DIM)
img.convert("RGB").save(OUT)
print("architecture saved:", OUT, os.path.getsize(OUT), "bytes")
