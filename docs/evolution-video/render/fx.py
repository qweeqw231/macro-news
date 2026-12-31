# -*- coding: utf-8 -*-
"""fx.py · 基础视觉特效：背景/粒子/扫描线/字幕/设备模型/转场"""
import math
import os
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

# ---------- 调色（Visual Design System v1.0：#061326 → #0C2340 深蓝黑体系） ----------
BG_TOP = (6, 19, 38)
BG_BOT = (12, 35, 64)
GRID = (26, 46, 76)
ACCENT = (74, 123, 181)
ACCENT_BRIGHT = (96, 176, 240)
WHITE = (238, 243, 249)
GRAY = (150, 176, 205)
DIM = (105, 118, 136)
LOGO_DARK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "assets", "brand", "logo-dark-512.png")

def ease_io(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)

def ease_out(t):
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3

def ease_out_back(t, k=1.6):
    t = max(0.0, min(1.0, t))
    return 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2

def lerp(a, b, t):
    return a + (b - a) * t

def font(size, bold=False):
    for p in ([r"C:/Windows/Fonts/msyhbd.ttc"] if bold else []) + \
             [r"C:/Windows/Fonts/msyh.ttc", r"C:/Windows/Fonts/simhei.ttf"]:
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()

# ---------- 背景 ----------
def make_bg(w, h):
    import numpy as np
    t = np.linspace(0.0, 1.0, h)[:, None]
    top = np.array(BG_TOP, dtype=np.float32)
    bot = np.array(BG_BOT, dtype=np.float32)
    grad = top[None, :] * (1 - t) + bot[None, :] * t          # h x 3
    arr = np.repeat(grad[:, None, :], w, axis=1)
    img = Image.fromarray(arr.astype(np.uint8), "RGB")
    dr = ImageDraw.Draw(img)
    for x in range(0, w, 80):
        dr.line([(x, 0), (x, h)], fill=GRID, width=1)
    for y in range(0, h, 80):
        dr.line([(0, y), (w, y)], fill=GRID, width=1)
    # 暗角遮罩
    vg = Image.new("L", (w, h), 0)
    dv = ImageDraw.Draw(vg)
    steps = 48
    for i in range(steps):
        tt = i / steps
        a = int(115 * tt ** 2.4)
        dv.rectangle([int(w * 0.5 * tt), int(h * 0.5 * tt),
                      w - int(w * 0.5 * tt), h - int(h * 0.5 * tt)], outline=a, width=max(2, w // steps))
    vg = vg.filter(ImageFilter.GaussianBlur(w // 40))
    dark = Image.new("RGB", (w, h), (6, 9, 14))
    img = Image.composite(img, dark, vg.point(lambda v: 255 - v))
    return img

def make_scanlines(w, h):
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    for y in range(0, h, 4):
        dr.line([(0, y), (w, y)], fill=(255, 255, 255, 9))
    return ov

class Particles:
    """轻量粒子：少量缓慢漂移的柔光点（克制）"""
    def __init__(self, w, h, n=26, seed=7):
        rnd = random.Random(seed)
        self.w, self.h = w, h
        self.pts = [(rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(0.2, 1.0),
                     rnd.uniform(6, 22), rnd.uniform(0, math.tau)) for _ in range(n)]
        self.sprites = {}
        for size in (10, 16, 24):
            sp = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
            d = ImageDraw.Draw(sp)
            d.ellipse([size - size // 2, size - size // 2, size + size // 2, size + size // 2],
                      fill=(120, 158, 208, 34))
            sp = sp.filter(ImageFilter.GaussianBlur(size // 2.4))
            self.sprites[size] = sp

    def draw(self, base_rgba, t):
        layer = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))
        for (x0, y0, depth, speed, ph) in self.pts:
            x = (x0 + t * speed * 4) % (self.w + 40) - 20
            y = y0 + math.sin(t * 0.35 + ph) * 9 * depth
            size = 10 if depth < 0.45 else (16 if depth < 0.8 else 24)
            a = int(34 + 26 * math.sin(t * 1.1 + ph * 2)) * (0.4 + 0.6 * depth)
            sp = self.sprites[size].copy()
            sp.putalpha(sp.split()[3].point(lambda v: int(v * min(1.0, a / 60))))
            layer.alpha_composite(sp, (int(x) - size, int(y) - size))
        base_rgba.alpha_composite(layer)

class Glows:
    """局部冷蓝色光斑：大而柔，缓慢漂移，营造空间感"""
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.blobs = []
        rnd = random.Random(3)
        for i in range(3):
            bw, bh = int(w * rnd.uniform(0.34, 0.5)), int(h * rnd.uniform(0.3, 0.44))
            blob = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
            d = ImageDraw.Draw(blob)
            d.ellipse([bw * 0.12, bh * 0.12, bw * 0.88, bh * 0.88], fill=(60, 108, 168, 30))
            blob = blob.filter(ImageFilter.GaussianBlur(int(min(bw, bh) / 3.2)))
            self.blobs.append((blob, rnd.uniform(0, w), rnd.uniform(0, h),
                               rnd.uniform(5, 11), rnd.uniform(0, math.tau)))

    def draw(self, base_rgba, t):
        layer = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))
        for blob, x0, y0, sp, ph in self.blobs:
            x = (x0 + t * sp) % (self.w + blob.size[0]) - blob.size[0]
            y = y0 + math.sin(t * 0.22 + ph) * 26
            layer.alpha_composite(blob, (int(x), int(y)))
        base_rgba.alpha_composite(layer)

def data_streaks(dr, w, h, t, n=6):
    """数据流动：横向上移动的亮段"""
    for i in range(n):
        y = 140 + i * (h - 260) // max(1, n - 1)
        x = int((t * (90 + i * 34) + i * 617) % (w + 500)) - 250
        dr.line([(x, y), (x + 170, y)], fill=(96, 154, 216, 26), width=1)
        dr.line([(x + 170, y), (x + 240, y)], fill=(96, 154, 216, 60), width=1)

# ---------- 卡片与设备 ----------
def rounded_shadow(base_rgba, box, radius=14, blur=16, alpha=130, grow=14):
    sh = Image.new("RGBA", base_rgba.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    x0, y0, x1, y1 = box
    d.rounded_rectangle([x0 - grow, y0 - grow, x1 + grow, y1 + grow], radius + 6, fill=(0, 0, 0, alpha))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    base_rgba.alpha_composite(sh)

def paste_card(base_rgba, img_rgb, box, radius=14):
    """把截图贴成圆角卡片（统一阴影 + 细边界）"""
    x0, y0, x1, y1 = box
    bw, bh = x1 - x0, y1 - y0
    card = img_rgb.resize((bw, bh), Image.LANCZOS)
    mask = Image.new("L", (bw, bh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, bw, bh], radius, fill=255)
    base_rgba.paste(card, (x0, y0), mask)
    dr = ImageDraw.Draw(base_rgba)
    dr.rounded_rectangle([x0, y0, x1 - 1, y1 - 1], radius, outline=(96, 124, 158, 90), width=1)

def cover_crop(img, z, fx, fy, out_w, out_h):
    """以焦点 fx,fy（图内比例）截取 z 倍视野并缩放到 out 尺寸"""
    iw, ih = img.size
    s0 = max(out_w / iw, out_h / ih)
    cw, ch = out_w / (s0 * z), out_h / (s0 * z)
    cx, cy = fx * iw, fy * ih
    x0 = max(0, min(iw - cw, cx - cw / 2))
    y0 = max(0, min(ih - ch, cy - ch / 2))
    return img.crop((int(x0), int(y0), int(x0 + cw), int(y0 + ch))).resize((out_w, out_h), Image.LANCZOS)

def phone_bezel(screen_img, screen_h):
    """手机设备模型：真实截图 + 深色边框 + 刘海 + 阴影"""
    sw = int(screen_h * screen_img.size[0] / screen_img.size[1])
    screen = screen_img.resize((sw, screen_h), Image.LANCZOS)
    pad = max(8, screen_h // 60)
    bez_w, bez_h = sw + pad * 2, screen_h + pad * 2
    bez = Image.new("RGBA", (bez_w, bez_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(bez)
    d.rounded_rectangle([0, 0, bez_w - 1, bez_h - 1], pad * 3, fill=(28, 34, 44, 255),
                        outline=(70, 82, 98, 255), width=2)
    mask = Image.new("L", (sw, screen_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, sw, screen_h], pad * 2, fill=255)
    bez.paste(screen, (pad, pad), mask)
    d = ImageDraw.Draw(bez)
    nw = int(sw * 0.32)
    d.rounded_rectangle([pad + (sw - nw) // 2, pad + 6, pad + (sw + nw) // 2, pad + 18],
                        8, fill=(18, 22, 30, 255))
    return bez

def path_at(path, t):
    """路径关键帧插值：返回 (z, fx, fy)"""
    if len(path) == 1 or t <= path[0]["t"]:
        p = path[0]; return p["z"], p["f"][0], p["f"][1]
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        if a["t"] <= t <= b["t"]:
            u = ease_io((t - a["t"]) / max(1e-6, b["t"] - a["t"]))
            return (lerp(a["z"], b["z"], u),
                    lerp(a["f"][0], b["f"][0], u),
                    lerp(a["f"][1], b["f"][1], u))
    p = path[-1]; return p["z"], p["f"][0], p["f"][1]

# ---------- 转场：网格规律分解 → 背景淡出 → 新页从中心展开 ----------
def unfold_transition(fa, fb, p, bg, cols=8, rows=5):
    w, h = fa.size
    if p < 0.5:
        # 阶段一：旧页整体略缩小，瓦片按 (行+列) 对角波次序淡出——规律分解，无随机位移
        q = ease_io(p / 0.5)
        scaled = fa.resize((int(w * (1 - 0.06 * q)), int(h * (1 - 0.06 * q))), Image.LANCZOS)
        out = bg.copy().convert("RGBA")
        ox, oy = (w - scaled.size[0]) // 2, (h - scaled.size[1]) // 2
        sw, sh = scaled.size
        tw = math.ceil(sw / cols); th = math.ceil(sh / rows)
        for r in range(rows):
            for c in range(cols):
                tile = scaled.crop((c * tw, r * th, min(sw, (c + 1) * tw), min(sh, (r + 1) * th)))
                wave = ((c + r) / (cols + rows - 2)) * 0.45
                a = max(0.0, 1.0 - max(0.0, q * 1.45 - wave))
                if a <= 0:
                    continue
                tile = tile.convert("RGBA")
                tile.putalpha(tile.split()[3].point(lambda v: int(v * a)))
                out.alpha_composite(tile, (ox + c * tw, oy + r * th))
        return out.convert("RGB")
    # 阶段二：新页从中心展开（0.93 → 1.0）+ 淡入
    q = ease_io((p - 0.5) / 0.5)
    s = 0.93 + 0.07 * q
    fw, fh = int(w * s), int(h * s)
    scaled = fb.resize((fw, fh), Image.LANCZOS).convert("RGBA")
    scaled.putalpha(scaled.split()[3].point(lambda v: int(v * q)))
    out = bg.copy().convert("RGBA")
    # 中心一圈冷色微光，托起新页
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(glow).rounded_rectangle(
        [(w - fw) // 2 - 26, (h - fh) // 2 - 26, (w + fw) // 2 + 26, (h + fh) // 2 + 26],
        30, outline=(96, 154, 216, int(70 * (1 - q) + 20)), width=3)
    glow = glow.filter(ImageFilter.GaussianBlur(10))
    out.alpha_composite(glow)
    out.alpha_composite(scaled, ((w - fw) // 2, (h - fh) // 2))
    return out.convert("RGB")

# ---------- 字幕/标签 ----------
def make_caption(w, h, ver, date, desc, chip_progress=1.0):
    """底部信息带 v2：版本号收敛、日期辅助化、事件说明一行加大（RGBA）"""
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    if not desc:
        return layer
    dr = ImageDraw.Draw(layer)
    bh = 158
    for i in range(bh):
        a = int(218 * (i / bh) ** 1.15)
        dr.line([(0, h - bh + i), (w, h - bh + i)], fill=(7, 10, 15, a))
    x, y = 88, h - bh + 26
    F_VER = font(34, True)
    F_DATE = font(24)
    F_DESC = font(41, True)
    if ver:
        bw = int(dr.textlength(ver, font=F_VER)) + 40
        scale = ease_out_back(chip_progress)
        chw, chh = max(2, int(bw * scale)), max(2, int(52 * scale))
        chip = Image.new("RGBA", (bw, 52), (0, 0, 0, 0))
        dc = ImageDraw.Draw(chip)
        dc.rounded_rectangle([0, 0, bw - 1, 51], 10, fill=ACCENT + (235,))
        dc.text((20, 7), ver, font=F_VER, fill=(255, 255, 255, 255))
        chip = chip.resize((chw, chh), Image.LANCZOS)
        layer.alpha_composite(chip, (x, y + (52 - chh) // 2))
        if date:
            dr.text((x + chw + 18, y + 13), date, font=F_DATE, fill=GRAY + (255,))
    # 说明一行：加大加粗，白色高对比
    dr.text((x, y + 68), desc, font=F_DESC, fill=(236, 242, 250, 255))
    return layer

def make_act_label(text):
    w = 30 + int(len(text) * 20) + 120
    ov = Image.new("RGBA", (w, 44), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    dr.rounded_rectangle([0, 0, w - 1, 43], 22, fill=(10, 14, 20, 150), outline=(60, 74, 92, 160), width=1)
    dr.ellipse([16, 17, 26, 27], fill=ACCENT_BRIGHT + (255,))
    dr.text((36, 8), text, font=font(20, True), fill=(196, 208, 224, 255))
    return ov

def make_act_title(text):
    """幕标题大字卡：带深色衬底，压在页面上也保持可读（RGBA）"""
    W, H = 620, 236
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    dr.rounded_rectangle([0, 0, W - 1, H - 1], 18, fill=(8, 11, 16, 190), outline=(64, 78, 96, 170), width=1)
    parts = text.split("·", 1)
    act, sub = (parts[0].strip(), parts[1].strip()) if len(parts) == 2 else (text.strip(), "")
    dr.rectangle([40, 52, 50, 168], fill=ACCENT_BRIGHT + (255,))
    dr.text((78, 36), act, font=font(84, True), fill=(244, 248, 253, 255))
    if sub:
        dr.text((82, 148), sub, font=font(42), fill=(172, 188, 208, 255))
    return ov

def brand_lockup(w, logo_h=120):
    """品牌组合：新 Logo + MACRO·NEWS / PERSONAL MACRO RESEARCH（RGBA）"""
    W = int(w * 0.62)
    ov = Image.new("RGBA", (W, int(logo_h * 2.6)), (0, 0, 0, 0))
    if os.path.exists(LOGO_DARK):
        logo = Image.open(LOGO_DARK).convert("RGBA")
        lh = int(logo_h * 1.7)
        logo = logo.resize((lh, lh), Image.LANCZOS)
        ov.alpha_composite(logo, (W // 2 - lh // 2, 0))
    dr = ImageDraw.Draw(ov)
    cy = int(logo_h * 1.85)
    dr.text((W // 2, cy), "MACRO · NEWS", font=font(int(logo_h * 0.52), True),
            fill=(240, 246, 252, 255), anchor="mm")
    dr.text((W // 2, cy + int(logo_h * 0.44)), "PERSONAL MACRO RESEARCH", font=font(int(logo_h * 0.26)),
            fill=(150, 176, 205, 255), anchor="mm")
    return ov

def make_watermark(text, logo_h=26):
    w = 300
    ov = Image.new("RGBA", (w, 40), (0, 0, 0, 0))
    if os.path.exists(LOGO_DARK):
        logo = Image.open(LOGO_DARK).convert("RGBA")
        logo = logo.resize((logo_h, logo_h), Image.LANCZOS)
        ov.alpha_composite(logo, (0, (40 - logo_h) // 2))
    ImageDraw.Draw(ov).text((logo_h + 8, 4), text, font=font(22), fill=(120, 150, 190, 210))
    return ov
