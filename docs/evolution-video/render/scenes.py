# -*- coding: utf-8 -*-
"""scenes.py · 各类型场景的内容渲染（不含字幕层，字幕由 timeline 统一叠加）"""
import math
import os
from PIL import Image, ImageDraw, ImageFilter

from . import fx

CARD_MARGIN_X = 84
CARD_TOP = 72
CARD_BOTTOM_GAP = 190   # 给字幕带留出空间

def card_box(ctx):
    w, h = ctx["w"], ctx["h"]
    return (CARD_MARGIN_X, CARD_TOP, w - CARD_MARGIN_X, h - CARD_BOTTOM_GAP)

def load_shot(ctx, name):
    cache = ctx["shots"]
    if name not in cache:
        path = os.path.join(ctx["shot_dir"], name)
        cache[name] = Image.open(path).convert("RGB")
    return cache[name]

def _content(ctx, rgb_img, z=1.0, f=(0.5, 0.5), alpha=1.0):
    """页面卡片置于背景上"""
    w, h = ctx["w"], ctx["h"]
    frame = ctx["bg"].copy().convert("RGBA")
    fx.rounded_shadow(frame, card_box(ctx))
    shot = fx.cover_crop(rgb_img, z, f[0], f[1], card_box(ctx)[2] - card_box(ctx)[0],
                         card_box(ctx)[3] - card_box(ctx)[1])
    fx.paste_card(frame, shot, card_box(ctx))
    if alpha < 1.0:
        a = frame.split()[3].point(lambda v: int(v * alpha))
        frame.putalpha(a)
    return frame

def sc_title(ctx, sc, lt):
    """片头：品牌组合（新 Logo）+ 标题 + 提交计数滚动"""
    w, h = ctx["w"], ctx["h"]
    frame = ctx["bg"].copy().convert("RGBA")
    over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(over)
    a1 = fx.ease_out(lt / 0.9)
    a2 = fx.ease_out(max(0.0, (lt - 0.6) / 0.9))
    if a1 > 0:
        lockup = fx.brand_lockup(w, logo_h=92)
        lockup.putalpha(lockup.split()[3].point(lambda v: int(v * a1)))
        frame.alpha_composite(lockup, (w // 2 - lockup.size[0] // 2, 96))
    if a2 > 0:
        a_title = int(255 * a2)
        col = tuple(int(c * a2) for c in WHITE_TXT)
        dr.text((w // 2, 620), ctx["meta"]["title"], font=fx.font(76, True), fill=col, anchor="mm")
        dr.line([(w // 2 - 230, 700), (w // 2 + 230, 700)], fill=fx.ACCENT_BRIGHT + (int(220 * a2),), width=3)
        dr.text((w // 2, 760), "2026.10.02 — 2026.12.31 · v0.1 → v3.20.0", font=fx.font(40), fill=(150, 176, 205, int(255 * a2)), anchor="mm")
        target = ctx["meta"]["commits"]
        shown = int(target * fx.ease_out(min(1.0, lt / 3.2)))
        dr.text((w // 2, 850), f"{shown:,} 次真实提交 · 每一帧都来自仓库", font=fx.font(28), fill=(110, 132, 160, int(255 * a2)), anchor="mm")
    d2 = ImageDraw.Draw(over)
    fx.data_streaks(d2, w, h, lt)
    frame.alpha_composite(over)
    return frame

WHITE_TXT = (238, 243, 249)
BG_TXT = (13, 18, 26)

def sc_showcase(ctx, sc, lt):
    frac = lt / sc["dur"]
    z, f0, f1 = fx.path_at(sc["path"], frac)
    img = load_shot(ctx, sc["asset"])
    return _content(ctx, img, z, (f0, f1))

def _detect_card_bands(img, max_bands=5, y_limit=800):
    """按行方差聚类找新闻卡片块，返回 (y0, y1) 列表"""
    import numpy as np
    g = np.asarray(img.convert("L"), dtype=np.float32)
    rows = g[:y_limit].std(axis=1)
    dense = rows > 9
    bands = []
    y = 150
    while y < y_limit and len(bands) < max_bands:
        if dense[y]:
            y0 = y
            gap = 0
            while y < y_limit and gap <= 16:
                if dense[y]:
                    gap = 0
                else:
                    gap += 1
                y += 1
            y1 = y - gap
            if y1 - y0 >= 40:
                bands.append((max(0, y0 - 10), min(y_limit, y1 + 8)))
        y += 1
    return bands

def sc_cards_flow(ctx, sc, lt):
    """新闻卡片沿屏幕流动（信息流效果）"""
    w, h = ctx["w"], ctx["h"]
    img = load_shot(ctx, sc["asset"])
    key = "flow_" + sc["id"]
    if key not in ctx["shots"]:
        base = img.resize((int(w * 1.15), int(h * 1.15)), Image.LANCZOS).crop(
            (int(w * 0.075), int(h * 0.075), int(w * 1.075), int(h * 1.075))).resize((w, h), Image.LANCZOS)
        base = base.filter(ImageFilter.GaussianBlur(10))
        dark = base.point(lambda v: int(v * 0.42 + 8))
        bands = _detect_card_bands(img)
        strips = [img.crop((0, y0, img.size[0], y1)) for y0, y1 in bands]
        ctx["shots"][key] = (dark, strips)
    dark, strips = ctx["shots"][key]
    frame = Image.blend(ctx["bg"], dark, 0.55).convert("RGBA")
    over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    speeds = [46, -34, 58, -42, 30]
    for i, strip in enumerate(strips):
        sw, sh = strip.size
        x = int((lt * speeds[i % len(speeds)] + i * 523) % (w + sw)) - sw
        y = 150 + i * int((h - 330) / max(1, len(strips)))
        sh_im = Image.new("RGBA", (sw + 24, sh + 24), (0, 0, 0, 0))
        ImageDraw.Draw(sh_im).rounded_rectangle([12, 12, sw + 12, sh + 12], 10, fill=(0, 0, 0, 110))
        sh_im = sh_im.filter(ImageFilter.GaussianBlur(8))
        over.alpha_composite(sh_im, (x - 6, y - 6))
        card = strip.convert("RGBA")
        m = Image.new("L", (sw, sh), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, sw, sh], 8, fill=255)
        over.paste(card, (x, y), m)
    fade_in = fx.ease_out(min(1.0, lt / 1.1))
    a = fade_in
    over.putalpha(over.split()[3].point(lambda v: int(v * a)))
    frame.alpha_composite(over)
    return frame

def sc_device_slide(ctx, sc, lt):
    """桌面主画面 + 手机设备模型滑入（设备完整在画布内，右侧留安全边距）"""
    w, h = ctx["w"], ctx["h"]
    img = load_shot(ctx, sc["asset"])
    enter = sc.get("mobile_enter_t", 0.3)
    u = fx.ease_io(max(0.0, (lt / sc["dur"] - enter) / 0.22)) if lt / sc["dur"] > enter else 0.0
    frame = ctx["bg"].copy().convert("RGBA")
    # 桌面卡片：手机进入后略缩左移，为设备让位
    bx = list(card_box(ctx))
    shrink = int(300 * u)
    bx[0] += shrink // 2
    bx[2] -= shrink
    shot = img.resize((bx[2] - bx[0], bx[3] - bx[1]), Image.LANCZOS)
    fx.rounded_shadow(frame, tuple(bx))
    fx.paste_card(frame, shot, tuple(bx))
    if u > 0:
        phone = fx.phone_bezel(load_shot(ctx, sc["asset_mobile"]), 600)
        px_end = w - phone.size[0] - 170   # 右侧安全边距 170px
        px = int(bx[2] + 80 + (px_end - bx[2] - 80) * fx.ease_out_back(min(1.0, u)))
        px = min(px, w - phone.size[0] - 60)
        py = (h - 190 - phone.size[1]) // 2 + 26
        shadow = Image.new("RGBA", (phone.size[0] + 60, phone.size[1] + 60), (0, 0, 0, 0))
        ImageDraw.Draw(shadow).rounded_rectangle([20, 24, phone.size[0] + 24, phone.size[1] + 20], 40, fill=(0, 0, 0, 150))
        shadow = shadow.filter(ImageFilter.GaussianBlur(20))
        frame.alpha_composite(shadow, (px - 30, py - 24))
        frame.alpha_composite(phone, (px, py))
        glow = Image.new("RGBA", (phone.size[0] + 40, phone.size[1] + 40), (0, 0, 0, 0))
        ImageDraw.Draw(glow).rounded_rectangle([10, 10, phone.size[0] + 10, phone.size[1] + 10], 40,
                                               outline=(110, 160, 220, 55), width=3)
        frame.alpha_composite(glow, (px - 10, py - 10))
    return frame

def sc_fed_story(ctx, sc, lt):
    """v3.8 两段式：完整宏观页 → 真实点击联邦基金卡片后的图表抽屉（FOMC 事件层）"""
    frac = lt / sc["dur"]
    img_page = load_shot(ctx, sc["asset"])
    img_drawer = load_shot(ctx, sc["asset2"])
    switch = 0.42
    T = 0.9
    if frac < switch - T / sc["dur"] / 2:
        z = 1.0 + 0.28 * fx.ease_io(min(1.0, frac / (switch - T / sc["dur"])))
        return _content(ctx, img_page, z, (0.5, 0.3))
    if frac > switch + T / sc["dur"] / 2:
        u = (frac - switch - T / sc["dur"] / 2) / max(1e-6, 1 - switch - T / sc["dur"] / 2)
        z = 1.0 + 0.10 * fx.ease_io(u)
        return _content(ctx, img_drawer, z, (0.5, 0.42))
    fa = _content(ctx, img_page, 1.28, (0.5, 0.3)).convert("RGB")
    fb = _content(ctx, img_drawer, 1.0, (0.5, 0.42)).convert("RGB")
    p = (frac - switch + T / sc["dur"] / 2) / (T / sc["dur"])
    return fx.unfold_transition(fa, fb, max(0.05, min(0.95, p)), ctx["bg"], cols=8, rows=5)

def sc_split_rebuild(ctx, sc, lt):
    """旧归档平铺 → 瓦片分解 → 新归档时间轴重组"""
    frac = lt / sc["dur"]
    split = sc.get("split_t", 0.42)
    imgA = load_shot(ctx, sc["asset"])
    imgB = load_shot(ctx, sc["asset2"])
    T = 1.6
    ts = split * sc["dur"]
    if lt < ts - T / 2:
        z = 1.0 + 0.08 * (lt / max(1e-6, ts - T / 2))
        return _content(ctx, imgA, z, (0.5, 0.55))
    if lt > ts + T / 2:
        u = (lt - ts - T / 2) / max(1e-6, sc["dur"] - ts - T / 2)
        return _content(ctx, imgB, 1.08 - 0.08 * fx.ease_io(u), (0.5, 0.5))
    p = (lt - (ts - T / 2)) / T
    fa = _content(ctx, imgA, 1.08, (0.5, 0.55)).convert("RGB")
    fb = _content(ctx, imgB, 1.08, (0.5, 0.5)).convert("RGB")
    p = (lt - (ts - T / 2)) / T
    return fx.unfold_transition(fa, fb, max(0.05, min(0.95, p)), ctx["bg"], cols=10, rows=6)

def sc_story(ctx, sc, lt):
    """通用两段式：asset（第一版状态）→ asset2（演进后状态），中间 unfold 过渡。
    镜头路径 path1/path2 各自插值。"""
    frac = lt / sc["dur"]
    img_page = load_shot(ctx, sc["asset"])
    img_drawer = load_shot(ctx, sc["asset2"])
    switch = sc.get("switch", 0.42)
    T = sc.get("tw", 0.9)
    p1 = sc.get("path1", [{"t": 0, "z": 1.0, "f": [0.5, 0.5]}, {"t": 1, "z": 1.1, "f": [0.5, 0.5]}])
    p2 = sc.get("path2", [{"t": 0, "z": 1.0, "f": [0.5, 0.5]}, {"t": 1, "z": 1.08, "f": [0.5, 0.5]}])
    half = T / sc["dur"]
    if frac < switch - half / 2:
        z, f0, f1 = fx.path_at(p1, frac / max(1e-6, switch - half / 2))
        return _content(ctx, img_page, z, (f0, f1))
    if frac > switch + half / 2:
        u = (frac - switch - half / 2) / max(1e-6, 1 - switch - half / 2)
        z, f0, f1 = fx.path_at(p2, u)
        return _content(ctx, img_drawer, z, (f0, f1))
    fa = _content(ctx, img_page, p1[-1]["z"], tuple(p1[-1]["f"])).convert("RGB")
    fb = _content(ctx, img_drawer, p2[0]["z"], tuple(p2[0]["f"])).convert("RGB")
    p = (frac - switch + half / 2) / (T / sc["dur"])
    return fx.unfold_transition(fa, fb, max(0.05, min(0.95, p)), ctx["bg"], cols=8, rows=5)

def sc_responsive(ctx, sc, lt):
    """视口逐渐收窄：多档真实宽度截图交叉过渡，卡片宽度随档位收缩"""
    w, h = ctx["w"], ctx["h"]
    names = sc["assets"]
    hold, fade = sc["step_hold"], sc["step_fade"]
    step = hold + fade
    total = hold * len(names) + fade * (len(names) - 1)
    frame = ctx["bg"].copy().convert("RGBA")
    bx = list(card_box(ctx))
    full_w = bx[2] - bx[0]
    t_acc = 0.0
    cur_idx, nxt_idx, mix = len(names) - 1, len(names) - 1, 0.0
    for i in range(len(names)):
        if lt < t_acc + hold or i == len(names) - 1:
            cur_idx = i; nxt_idx = i; mix = 0.0
            break
        if lt < t_acc + hold + fade:
            cur_idx = i; nxt_idx = i + 1; mix = (lt - t_acc - hold) / fade
            break
        t_acc += hold + fade
    imgA = load_shot(ctx, names[cur_idx])
    imgB = load_shot(ctx, names[nxt_idx]) if nxt_idx != cur_idx else None
    wa = imgA.size[0]
    wb = imgB.size[0] if imgB else wa
    cw = int(full_w * (wa / 1440.0) * (1 - mix) + full_w * (wb / 1440.0) * mix)
    cw = max(int(full_w * (430 / 1440.0)), min(full_w, cw))
    bx[0] = (w - cw) // 2
    bx[2] = bx[0] + cw
    # 高度按宽度比例调整（保持截图纵横比）
    ih = imgA.size[1]
    ch = int((bx[3] - bx[1]) * (1 - mix) + (bx[3] - bx[1]) * (ih / 900.0) * (wb / max(1, wb)) * mix)
    ch = min(bx[3] - bx[1], max(560, ch))
    bx[3] = bx[1] + ch
    shot = imgA.resize((cw, ch), Image.LANCZOS)
    if imgB is not None and mix > 0:
        shot = Image.blend(shot, imgB.resize((cw, ch), Image.LANCZOS), fx.ease_io(mix))
    fx.rounded_shadow(frame, tuple(bx))
    fx.paste_card(frame, shot, tuple(bx))
    # 视口宽度标签
    over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(over)
    width_now = int(wa * (1 - mix) + wb * mix)
    label = f"{width_now}px"
    dr.rounded_rectangle([w // 2 - 70, 18, w // 2 + 70, 56], 19, fill=(10, 14, 20, 170), outline=(70, 86, 106, 180), width=1)
    dr.text((w // 2, 36), label, font=fx.font(24, True), fill=(190, 204, 222, 255), anchor="mm")
    frame.alpha_composite(over)
    return frame

def sc_dual_device(ctx, sc, lt):
    """桌面 + 移动端双端并排"""
    w, h = ctx["w"], ctx["h"]
    img = load_shot(ctx, sc["asset"])
    frame = ctx["bg"].copy().convert("RGBA")
    u = fx.ease_out(min(1.0, lt / 0.8))
    bx = list(card_box(ctx))
    bx[0] = 110
    bx[2] = 110 + int((w - 420) * 0.78)
    shot = img.resize((bx[2] - bx[0], bx[3] - bx[1]), Image.LANCZOS)
    fx.rounded_shadow(frame, tuple(bx))
    fx.paste_card(frame, shot, tuple(bx))
    if u > 0.05:
        phone = fx.phone_bezel(load_shot(ctx, sc["asset_mobile"]), int((bx[3] - bx[1]) * 0.94))
        px = int(bx[2] + 60 + 40 * (1 - u))
        py = bx[1] + ((bx[3] - bx[1]) - phone.size[1]) // 2
        shadow = Image.new("RGBA", (phone.size[0] + 50, phone.size[1] + 50), (0, 0, 0, 0))
        ImageDraw.Draw(shadow).rounded_rectangle([18, 22, phone.size[0] + 20, phone.size[1] + 18], 40, fill=(0, 0, 0, 140))
        shadow = shadow.filter(ImageFilter.GaussianBlur(18))
        frame.alpha_composite(shadow, (px - 25, py - 22))
        frame.alpha_composite(phone, (px, py))
    return frame

def sc_commit_timeline(ctx, sc, lt):
    """GitHub 提交历史动态时间轴（真实每日提交数）
    版本标签动画：中版本按时间依次露出，非重点短暂停留后淡去，重点保留；
    标签三档错层避免重叠，计数块上移。"""
    w, h = ctx["w"], ctx["h"]
    data = ctx["commits_per_day"]
    cum = ctx["commits_cum"]
    frame = ctx["bg"].copy().convert("RGBA")
    over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(over)
    x0, x1 = 140, w - 140
    y_base, y_top = h - 260, h - 560
    maxc = max(c for _, c in data)
    reveal_dur = sc["dur"] * 0.72
    reveal = fx.ease_io(min(1.0, lt / reveal_dur))
    n = len(data)
    upto = max(1, int(n * reveal))
    bw = (x1 - x0) / n
    for i in range(upto):
        c = data[i][1]
        bh = int((c / maxc) ** 0.72 * (y_base - y_top))
        hue = fx.ACCENT_BRIGHT if c > maxc * 0.6 else fx.ACCENT
        grow = fx.ease_out(min(1.0, max(0.0, (reveal * n - i)) * 2.2))
        bh2 = max(2, int(bh * grow))
        dr.rectangle([x0 + i * bw + 1, y_base - bh2, x0 + (i + 1) * bw - 1, y_base], fill=hue + (215,))
    dr.line([(x0, y_base), (x1, y_base)], fill=(70, 84, 102, 255), width=2)

    # 版本里程碑：依次露出，非重点淡去，重点保留。
    # 逐帧贪心布位：按标签实际宽度检查三档占用，放不下的非重点跳过（重点优先），确保不重叠。
    marks = ctx.get("version_marks") or []
    dates = [d for d, _ in data]
    F_T = fx.font(20)
    F_K = fx.font(24, True)
    vis = []
    for mk in marks:
        if mk["date"] not in dates:
            continue
        di = dates.index(mk["date"])
        if di > upto:
            continue
        ta = lt - (di / n) * reveal_dur
        if ta < 0:
            continue
        if mk["key"]:
            a = fx.ease_out(min(1.0, ta / 0.3))
        else:  # 非重点：露出 0.7s 后 0.3s 淡去
            a = fx.ease_out(min(1.0, ta / 0.25)) * (1.0 - fx.ease_io(max(0.0, (ta - 0.7) / 0.3)))
        if a > 0.05:
            vis.append((x0 + di * bw + bw / 2, mk, a))
    vis.sort(key=lambda it: (0 if it[1]["key"] else 1, it[0]))
    occupied = [[], [], []]
    placed = []
    for mx, mk, a in vis:
        font_ = F_K if mk["key"] else F_T
        hw = dr.textlength(mk["label"], font=font_) / 2 + 8
        lv = -1
        for L in range(3):
            if all(mx + hw < s or mx - hw > e for (s, e) in occupied[L]):
                lv = L
                break
        if lv < 0:
            continue
        occupied[lv].append((mx - hw, mx + hw))
        placed.append((mx, mk, a, lv, font_))
    for mx, mk, a, lv, font_ in placed:
        ly = y_top - 56 - lv * 46
        if mk["key"]:
            dr.line([(mx, ly + 16), (mx, y_base)], fill=(96, 176, 240, int(110 * a)), width=1)
            dr.text((mx, ly), mk["label"], font=font_, fill=(168, 210, 248, int(255 * a)), anchor="mm")
        else:
            dr.line([(mx, ly + 14), (mx, ly + 34)], fill=(110, 140, 178, int(130 * a)), width=1)
            dr.text((mx, ly), mk["label"], font=font_, fill=(142, 168, 198, int(230 * a)), anchor="mm")
    shown = cum[upto - 1] if upto > 0 else 0
    dr.text((w // 2, y_top - 268), f"{shown:,}", font=fx.font(96, True), fill=WHITE_TXT + (255,), anchor="mm")
    dr.text((w // 2, y_top - 196), "次提交 · 91 天 · 没有一天停更", font=fx.font(26), fill=(150, 176, 205, 255), anchor="mm")
    for idx in (0, n // 3, 2 * n // 3, n - 1):
        dr.text((x0 + idx * bw, y_base + 16), data[idx][0][5:], font=fx.font(18), fill=(110, 122, 140, 255), anchor="mm")
    frame.alpha_composite(over)
    return frame

def sc_stats(ctx, sc, lt):
    """年度数据 + 研究定位 + 收束"""
    w, h = ctx["w"], ctx["h"]
    frame = ctx["bg"].copy().convert("RGBA")
    over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(over)
    stats = sc["stats"]
    cw, ch, gap = 380, 210, 60
    x0 = w // 2 - (cw * 4 + gap * 3) // 2
    y0 = h // 2 - 170
    for i, st in enumerate(stats):
        appear = fx.ease_out_back(max(0.0, min(1.0, (lt - 0.35 - i * 0.55) / 0.7)))
        if appear <= 0.02:
            continue
        x = x0 + i * (cw + gap)
        card = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        dc = ImageDraw.Draw(card)
        dc.rounded_rectangle([0, 0, cw - 1, ch - 1], 16, fill=(16, 22, 32, 215), outline=(58, 72, 90, 220), width=1)
        dc.text((cw // 2, 76), st["num"], font=fx.font(58, True), fill=(240, 246, 252, 255), anchor="mm")
        dc.text((cw // 2, 148), st["label"], font=fx.font(24), fill=(150, 163, 180, 255), anchor="mm")
        card = card.resize((max(2, int(cw * min(1.0, 0.6 + 0.4 * appear))), max(2, int(ch * min(1.0, 0.6 + 0.4 * appear)))), Image.LANCZOS)
        card.putalpha(card.split()[3].point(lambda v: int(v * min(1.0, appear))))
        over.alpha_composite(card, (x + (cw - card.size[0]) // 2, y0 + (ch - card.size[1]) // 2))
    qa = fx.ease_out(max(0.0, (lt - 2.6) / 0.9))
    if qa > 0:
        dr.text((w // 2, h // 2 + 150), sc["quote"], font=fx.font(44, True),
                fill=tuple(int(c * qa) for c in (226, 236, 246)), anchor="mm")
    ca = fx.ease_out(max(0.0, (lt - 3.6) / 0.9))
    if ca > 0:
        logo = Image.open(fx.LOGO_DARK).convert("RGBA").resize((86, 86), Image.LANCZOS)
        logo.putalpha(logo.split()[3].point(lambda v: int(v * ca)))
        frame.alpha_composite(logo, (w // 2 - 43, h // 2 + 190))
        dr.text((w // 2, h // 2 + 310), sc["closing"], font=fx.font(24),
                fill=tuple(int(c * ca) for c in (120, 150, 186)), anchor="mm")
    frame.alpha_composite(over)
    return frame

RENDERERS = {
    "title": sc_title,
    "showcase": sc_showcase,
    "cards_flow": sc_cards_flow,
    "device_slide": sc_device_slide,
    "split_rebuild": sc_split_rebuild,
    "fed_story": sc_fed_story,
    "story": sc_story,
    "responsive": sc_responsive,
    "dual_device": sc_dual_device,
    "commit_timeline": sc_commit_timeline,
    "stats": sc_stats,
}

def render_scene(ctx, sc, lt):
    return RENDERERS[sc["type"]](ctx, sc, lt)
