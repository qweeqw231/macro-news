# -*- coding: utf-8 -*-
"""make_reference_panels.py · Visual Design System v1.0 七张静态参照图
   全部使用现行品牌资产（assets/brand/logo-dark-512.png）与真实项目素材，
   不含 AI 生成 UI、不含资产配置/收益类图表。
   运行：python make_reference_panels.py  （在 docs/evolution-video/ 下）
"""
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from render import fx  # noqa: E402

W, H = 1920, 1080
OUT = os.path.join(HERE, "reference")
os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(HERE, "assets", "shots")
BG = fx.make_bg(W, H)
BG_TOP, BG_BOT = fx.BG_TOP, fx.BG_BOT

def base_frame():
    f = BG.copy().convert("RGBA")
    fx.Glows(W, H).draw(f, 2.0)
    f.alpha_composite(fx.make_scanlines(W, H))
    return f

def header(dr, num, title, sub):
    dr.rounded_rectangle([80, 64, 118, 112], 10, fill=fx.ACCENT + (255,))
    dr.text((99, 88), num, font=fx.font(34, True), fill=(255, 255, 255, 255), anchor="mm")
    dr.text((140, 70), title, font=fx.font(46, True), fill=(240, 246, 252, 255))
    dr.text((142, 128), sub, font=fx.font(24), fill=fx.GRAY + (255,))
    wm = fx.make_watermark("MACRO · NEWS · 2026")
    return wm

def finish(frame, wm, path):
    frame.alpha_composite(wm, (W - 310, 74))
    dr = ImageDraw.Draw(frame)
    dr.line([(80, H - 66), (W - 80, H - 66)], fill=(50, 66, 88, 200), width=1)
    dr.text((80, H - 52), "MACRO-NEWS VISUAL DESIGN SYSTEM v1.0 · 2026-12-31", font=fx.font(18),
            fill=(96, 112, 134, 255))
    dr.text((W - 80 - dr.textlength("宏观资讯台 · 宏观研究基础设施", font=fx.font(18)), H - 52),
            "宏观资讯台 · 宏观研究基础设施", font=fx.font(18), fill=(96, 112, 134, 255))
    frame.convert("RGB").save(path)
    print("saved", os.path.basename(path))

def shot(name):
    return Image.open(os.path.join(SHOTS, name)).convert("RGB")

def card(frame, img, box, radius=14):
    fx.rounded_shadow(frame, box)
    fx.paste_card(frame, img, box, radius)

# ── 01 全片背景规范 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
wm = header(dr, "01", "全片背景规范", "深蓝黑背景 · 低密度网格 · 克制的蓝色光效")
sw = [("#061326", 0.0), ("#081B32", 0.5), ("#0C2340", 1.0), ("#60B0F0 强调", 2), ("#3BEDFC 高光", 3)]
x = 96
for name, tt in sw:
    if tt == 2:   c = (96, 176, 240)
    elif tt == 3: c = (59, 237, 252)
    else:         c = tuple(int(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * tt) for i in range(3))
    dr.rounded_rectangle([x, 200, x + 150, 250], 10, fill=c, outline=(90, 120, 160, 160), width=1)
    dr.text((x + 75, 276), name, font=fx.font(20, True), fill=(210, 224, 240, 255), anchor="mm")
    x += 170
ok_items = ["极细网格（26,46,76）", "少量冷蓝环境光（3 块大而柔的漂移光斑）", "有规律的细线与扫描线", "低强度空间渐变 + 暗角"]
no_items = ["随机大面积暗色方块", "常驻网页模糊残影", "无意义白色横向矩形", "过量粒子 / 随机玻璃碎片"]
dr.text((96, 340), "背景允许", font=fx.font(28, True), fill=(120, 210, 160, 255))
for i, s in enumerate(ok_items):
    dr.text((120, 386 + i * 44), "· " + s, font=fx.font(26), fill=(210, 224, 240, 255))
dr.text((980, 340), "背景禁止", font=fx.font(28, True), fill=(235, 130, 130, 255))
for i, s in enumerate(no_items):
    dr.text((1004, 386 + i * 44), "· " + s, font=fx.font(26), fill=(210, 224, 240, 255))
fx.Particles(W, H, n=26).draw(f, 2.0)
finish(f, wm, os.path.join(OUT, "01-背景规范.png"))

# ── 02 品牌与开场 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
lockup = fx.brand_lockup(W, logo_h=170)
f.alpha_composite(lockup, (W // 2 - lockup.size[0] // 2, 190))
dr = ImageDraw.Draw(f)
dr.line([(W // 2 - 190, 680), (W // 2 + 190, 680)], fill=fx.ACCENT_BRIGHT + (255,), width=3)
dr.text((W // 2, 740), "2026 · 年度回顾", font=fx.font(44), fill=fx.GRAY + (255,), anchor="mm")
dr.text((W // 2, 820), "开场 / 结束 / 片头水印统一使用本品牌组合，禁止变形或替换 Logo",
        font=fx.font(24), fill=(120, 146, 180, 255), anchor="mm")
finish(f, wm, os.path.join(OUT, "02-品牌与开场.png"))

# ── 03 章节标题 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
ttl = fx.make_act_title("第三幕 · 研究能力")
f.alpha_composite(ttl, (150, 130))
dr.text((820, 170), "章节标题三级层级", font=fx.font(40, True), fill=(240, 246, 252, 255))
rows = [("第一层", "第 X 幕（84px 加粗，深色衬底 + 左侧竖条）"),
        ("第二层", "章节主题（42px，蓝灰）"),
        ("第三层", "辅助说明（可选，随场景字幕出现）")]
for i, (a, b) in enumerate(rows):
    dr.rounded_rectangle([820, 240 + i * 74, 900, 296 + i * 74], 8, fill=(16, 22, 32, 215))
    dr.text((860, 268 + i * 74), a, font=fx.font(24, True), fill=fx.ACCENT_BRIGHT + (255,), anchor="mm")
    dr.text((924, 268 + i * 74), b, font=fx.font(24), fill=(214, 226, 240, 255))
dr.text((150, 420), "全片五幕（真实时间线，不得为结构篡改开发顺序）：", font=fx.font(26), fill=fx.GRAY + (255,))
acts = [("第一幕", "起点"), ("第二幕", "信息组织"), ("第三幕", "研究能力"), ("第四幕", "成熟"), ("第五幕", "现在与数据")]
for i, (a, b) in enumerate(acts):
    x = 150 + i * 356
    dr.rounded_rectangle([x, 470, x + 326, 560], 14, fill=(16, 22, 32, 215), outline=(58, 72, 90, 220), width=1)
    dr.text((x + 30, 492), a, font=fx.font(28, True), fill=fx.ACCENT_BRIGHT + (255,))
    dr.text((x + 30, 524), b, font=fx.font(30, True), fill=(240, 246, 252, 255))
dr.text((150, 620), "章节标题不得长期覆盖真实网页内容：每幕开场显示 2.2 秒后淡出。",
        font=fx.font(24), fill=(120, 146, 180, 255))
finish(f, wm, os.path.join(OUT, "03-章节标题.png"))

# ── 04 桌面页面展示 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
box = (84, 150, 84 + 1752, 150 + 818)
card(f, shot("24-latest-home.png"), box)
dr.text((84, 92), "桌面页面 · 统一安全区 1752 × 818（1920×1080 画布内）", font=fx.font(26), fill=fx.GRAY + (255,))
dr.rounded_rectangle([84, 150, 84 + 1752, 150 + 818], 14, outline=(96, 154, 216, 140), width=2)
dim = fx.font(22)
dr.text((W // 2, 994), "必须保留：网站标题 · 顶部导航 · 页面主要内容 · 必要底部信息 ｜ 推近深度 ≤ 1.5，结束回到完整页面",
        font=dim, fill=(170, 190, 214, 255), anchor="mm")
finish(f, wm, os.path.join(OUT, "04-桌面页面展示.png"))

# ── 05 移动端展示 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
bx = (110, 150, 110 + int(1330 * 0.86), 150 + 818)
bx = (110, 150, 110 + 1144, 968)
card(f, shot("24-latest-home.png"), bx)
phone = fx.phone_bezel(shot("15-latest-mobile.png"), 600)
px = bx[2] + 150
py = (H - 220 - phone.size[1]) // 2
fx.rounded_shadow(f, (px - 10, py - 10, px + phone.size[0] + 10, py + phone.size[1] + 10), blur=18)
f.alpha_composite(phone, (px, py))
dr.text((110, 92), "移动端 · 完整设备外框 · 屏幕为真实 390×844 截图", font=fx.font(26), fill=fx.GRAY + (255,))
dr.line([(px - 60, 160), (px - 60, 890)], fill=(96, 176, 240, 160), width=2)
dr.text((px - 74, 920), "安全边距 ≥ 170px", font=fx.font(22), fill=fx.ACCENT_BRIGHT + (255,), anchor="mm")
dr.text((110, 994), "桌面与手机同一内容源 · 响应式用真实多宽度截图逐档收窄（1440 / 1280 / 1024 / 768 / 640 / 430）",
        font=fx.font(22), fill=(170, 190, 214, 255))
finish(f, wm, os.path.join(OUT, "05-移动端展示.png"))

# ── 06 数据可视化 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
dr.text((84, 80), "数据可视化 · 全部来自项目真实数据", font=fx.font(34, True), fill=(240, 246, 252, 255))
dr.text((84, 130), "允许：宏观指标折线 / 真实数据卡片 / 新闻时间轴 / 事件图谱 / GitHub 真实开发统计", font=fx.font(24), fill=fx.GRAY + (255,))
dr.text((84, 168), "禁止：投资组合 · 基金持仓 · 收益率 · 资产配置饼图 · 盈亏统计", font=fx.font(24, True), fill=(235, 150, 130, 255))
# 真实提交热力柱（commits-per-day）
data = []
for line in open(os.path.join(HERE, "assets", "commits-per-day.txt"), encoding="utf-8"):
    d, c = line.strip().rsplit(":", 1)
    data.append((d, int(c)))
maxc = max(c for _, c in data)
bx = (84, 240, 906, 620)
fx.rounded_shadow(f, bx)
tile = Image.new("RGB", (bx[2] - bx[0], bx[3] - bx[1]), (10, 15, 24))
td = ImageDraw.Draw(tile)
tw = (bx[2] - bx[0]) / len(data)
for i, (_, c) in enumerate(data):
    bh = (c / maxc) ** 0.72 * 300
    td.rectangle([i * tw + 1, 300 - bh, (i + 1) * tw - 1, 300], fill=fx.ACCENT_BRIGHT if c > maxc * 0.6 else fx.ACCENT)
mask = Image.new("L", tile.size, 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, tile.size[0], tile.size[1]], 12, fill=255)
f.paste(tile, (bx[0], bx[1]), mask)
dr.text((100, 256), "91 天 · 11,333 次提交（git 真实数据）", font=fx.font(24, True), fill=(220, 232, 246, 255))
card(f, shot("07b-3.8.0-fed-drawer.png").crop((60, 40, 1380, 700)).resize((822, 380), Image.LANCZOS), (946, 240, 1768, 620))
dr.text((962, 212), "联邦基金利率抽屉（真实页面·FOMC 事件层）", font=fx.font(24, True), fill=(220, 232, 246, 255))
card(f, shot("08-3.10.0-graph.png").crop((120, 120, 1320, 700)).resize((822, 344), Image.LANCZOS), (84, 660, 906, 1004))
dr.text((100, 632), "热点·传导图谱（真实页面）", font=fx.font(24, True), fill=(220, 232, 246, 255))
card(f, shot("09-3.16.0-macro.png").crop((120, 60, 1320, 640)).resize((822, 344), Image.LANCZOS), (946, 660, 1768, 1004))
dr.text((962, 632), "中美宏观指标卡片（真实页面）", font=fx.font(24, True), fill=(220, 232, 246, 255))
finish(f, wm, os.path.join(OUT, "06-数据可视化.png"))

# ── 07 转场与视觉动效 ─────────────────────────────────────────────
f = base_frame()
dr = ImageDraw.Draw(f)
dr.text((84, 80), "转场与视觉动效 · 有明确逻辑，禁止随机碎片", font=fx.font(34, True), fill=(240, 246, 252, 255))
dr.text((84, 130), "unfold：旧页整体略缩 + 瓦片按（行+列）对角波次序淡出 → 新页从中心展开；全程同一时刻至多一个完整页面，无残影",
        font=fx.font(24), fill=fx.GRAY + (255,))
fa = shot("24-latest-home.png")
fb = shot("08-3.10.0-graph.png")
ps = [0.12, 0.5, 0.88, 1.0]
for i, p in enumerate(ps):
    frame = fx.unfold_transition(fa, fb, p, BG, cols=8, rows=5)
    bw = 430
    bh = int(bw * 818 / 1752)
    x = 84 + i * (bw + 40)
    y = 190
    fx.rounded_shadow(f, (x, y, x + bw, y + bh))
    f.paste(frame.resize((bw, bh), Image.LANCZOS), (x, y))
    dr.text((x + bw // 2, y + bh + 26), ["旧页分解", "过渡", "新页展开", "完整新页"][i], font=fx.font(22),
            fill=(180, 200, 224, 255), anchor="mm")
lockup = fx.brand_lockup(W, logo_h=80)
f.alpha_composite(lockup, (W // 2 - lockup.size[0] // 2, 800))
dr = ImageDraw.Draw(f)
dr.text((W // 2, 1020), "从新闻聚合，到个人宏观研究基础设施", font=fx.font(30, True),
        fill=(220, 234, 248, 255), anchor="mm")
finish(f, wm, os.path.join(OUT, "07-转场与视觉动效.png"))

print("ALL 7 reference panels done ->", OUT)
