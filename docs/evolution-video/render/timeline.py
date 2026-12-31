# -*- coding: utf-8 -*-
"""timeline.py · 时间轴管理与全局合成（内容 → 全局特效 → 字幕 → 转场）"""
import math
from PIL import Image, ImageDraw

from . import fx
from . import scenes as SC

class Timeline:
    def __init__(self, ctx, sb):
        self.ctx = ctx
        self.scenes = sb["scenes"]
        self.bar = sb["video"]["bar_sec"]
        # 幕标签映射
        act_map = {}
        for act in sb["acts"]:
            for sid in act["scenes"]:
                act_map[sid] = act["label"]
        self.act_map = act_map
        self.act_ids = {sid: act["id"] for act in sb["acts"] for sid in act["scenes"]}
        # 幕起始场景（用于大字卡）
        self.act_opens = []
        seen = set()
        for sc in self.scenes:
            aid = self.act_ids.get(sc["id"])
            if aid is not None and aid not in seen:
                seen.add(aid)
                self.act_opens.append((sc["id"], self.act_map.get(sc["id"], "")))
        # 起始时间
        t = 0.0
        for sc in self.scenes:
            sc["_start"] = t
            t += sc["dur"]
        self.total = t
        self._end_cache = {}
        self._cap_cache = {}
        self._act_label_cache = {}

    def frame_at(self, tsec):
        ctx = self.ctx
        # 定位场景
        sc = self.scenes[-1]
        for s in self.scenes:
            if tsec < s["_start"] + s["dur"]:
                sc = s
                break
        lt = tsec - sc["_start"]
        trans = sc.get("transition_in")
        if trans and lt < trans["dur"] and sc is not self.scenes[0]:
            idx = self.scenes.index(sc)
            prev = self.scenes[idx - 1]
            fa = self._end_content(prev)
            fb = SC.render_scene(ctx, sc, lt)
            p = lt / trans["dur"]
            if trans["type"] == "unfold":
                content = fx.unfold_transition(fa, fb, p, ctx["bg"], cols=8, rows=5)
            else:
                content = Image.blend(fa, fb, fx.ease_io(p)).convert("RGB")
        else:
            content = SC.render_scene(ctx, sc, lt)
        return self._compose(content, sc, lt, tsec)

    def _end_content(self, sc):
        key = sc["id"]
        if key not in self._end_cache:
            self._end_cache[key] = SC.render_scene(self.ctx, sc, sc["dur"] - 1e-4)
        return self._end_cache[key]

    def _caption(self, sc, lt):
        if not sc.get("caption", {}).get("desc"):
            return None
        key = sc["id"]
        prog = fx.ease_out_back(min(1.0, lt / 0.55))
        # 弹入动画期间不缓存
        if prog < 0.999:
            return fx.make_caption(self.ctx["w"], self.ctx["h"], sc["caption"].get("ver", ""),
                                   sc["caption"].get("date", ""), sc["caption"]["desc"], chip_progress=prog)
        if key not in self._cap_cache:
            self._cap_cache[key] = fx.make_caption(self.ctx["w"], self.ctx["h"],
                                                   sc["caption"].get("ver", ""), sc["caption"].get("date", ""),
                                                   sc["caption"]["desc"])
        return self._cap_cache[key]

    def _compose(self, content, sc, lt, tsec):
        ctx = self.ctx
        w, h = ctx["w"], ctx["h"]
        frame = content.convert("RGBA")
        # 全局氛围层：冷色光斑 → 数据流 → 粒子 → 扫描线
        ctx["glows"].draw(frame, tsec)
        over = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        dr = ImageDraw.Draw(over)
        fx.data_streaks(dr, w, h, tsec)
        frame.alpha_composite(over)
        fx.PARTICLES.draw(frame, tsec)
        frame.alpha_composite(ctx["scanlines"])
        # 幕大字卡：每幕开场 2.2 秒（带衬底）
        act_label = self.act_map.get(sc["id"], "")
        if sc["id"] in dict(self.act_opens):
            ttl = dict(self.act_opens)[sc["id"]]
            if ttl and lt < 2.2:
                a = fx.ease_out(min(1.0, lt / 0.45)) * (1.0 - fx.ease_io(max(0.0, (lt - 1.7) / 0.5)))
                if a > 0.01:
                    key = "ttl_" + ttl
                    if key not in self._act_label_cache:
                        self._act_label_cache[key] = fx.make_act_title(ttl)
                    ov = self._act_label_cache[key].copy()
                    ov.putalpha(ov.split()[3].point(lambda v: int(v * a)))
                    frame.alpha_composite(ov, (150, 88))
        # 幕标签（常驻小徽章）
        if act_label:
            if act_label not in self._act_label_cache:
                self._act_label_cache[act_label] = fx.make_act_label(act_label)
            ov = self._act_label_cache[act_label]
            a = fx.ease_out(min(1.0, lt / 0.5))
            ov2 = ov.copy()
            ov2.putalpha(ov2.split()[3].point(lambda v: int(v * a)))
            frame.alpha_composite(ov2, (44, 40))
        # 水印
        frame.alpha_composite(ctx["watermark"], (w - 300, 42))
        # 字幕
        cap = self._caption(sc, lt)
        if cap is not None:
            frame.alpha_composite(cap)
        # 进度条
        dr2 = ImageDraw.Draw(frame)
        p = min(1.0, tsec / self.total)
        dr2.rectangle([0, h - 5, int(w * p), h], fill=fx.ACCENT_BRIGHT)
        return frame.convert("RGB")

def load_commits(ctx, path):
    data = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or ":" not in line:
                continue
            d, c = line.rsplit(":", 1)
            data.append((d, int(c)))
    ctx["commits_per_day"] = data
    cum = []
    s = 0
    for _, c in data:
        s += c
        cum.append(s)
    ctx["commits_cum"] = cum
    return data
