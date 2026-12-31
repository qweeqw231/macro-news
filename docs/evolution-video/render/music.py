# -*- coding: utf-8 -*-
"""music.py · 程序化配乐（BPM 96，A 小调，逐层增强结构，与分镜节拍锁定）"""
import math
import struct
import wave

SR = 44100
BPM = 96
BEAT = 60.0 / BPM          # 0.625s
BAR = BEAT * 4             # 2.5s

# Am – F – C – G，每和弦 2 小节（5s）
CHORDS = [
    [110.0, 130.81, 164.81, 220.0],          # A2 C3 E3 A3
    [87.31, 130.81, 174.61, 220.0],          # F2 C3 F3 A3
    [130.81, 164.81, 196.0, 261.63],         # C3 E3 G3 C4
    [98.0, 146.83, 196.0, 246.94],           # G2 D3 G3 B3
]
ARP_NOTES = [220.0, 261.63, 329.63, 440.0, 523.25, 440.0, 329.63, 261.63]

def _env(t, a=0.01, d=0.25):
    if t < 0:
        return 0.0
    return math.exp(-t / d) * min(1.0, t / max(1e-6, a))

def _pad(freqs, dur, bright=0.35):
    n = int(dur * SR)
    out = [0.0] * n
    for f in freqs:
        for h, g in ((1, 1.0), (2, bright * 0.5), (3, bright * 0.22)):
            fr = f * h
            ph = (f * h * 0.37) % 1.0
            for i in range(n):
                tt = i / SR
                out[i] += g * 0.24 * math.sin(2 * math.pi * fr * tt + ph) * (0.75 + 0.25 * math.sin(2 * math.pi * 0.8 * tt + f))
    return out

def _kick(t0, dur, out, gain):
    i0 = int(t0 * SR); n = int(dur * SR)
    for i in range(n):
        idx = i0 + i
        if idx >= len(out):
            break
        tt = i / SR
        f = 92 * math.exp(-tt * 18) + 44
        out[idx] += gain * math.sin(2 * math.pi * f * tt) * math.exp(-tt / 0.13)

def _hat(t0, dur, out, gain):
    i0 = int(t0 * SR); n = int(dur * SR)
    rnd = 12345
    for i in range(n):
        idx = i0 + i
        if idx >= len(out):
            break
        rnd = (rnd * 1103515245 + 12345) & 0x7FFFFFFF
        noise = (rnd / 0x3FFFFFFF - 1.0)
        out[idx] += gain * noise * math.exp(-(i / SR) / 0.02)

def _pluck(t0, f, out, gain, decay=0.09):
    i0 = int(t0 * SR); n = int(0.5 * SR)
    for i in range(n):
        idx = i0 + i
        if idx >= len(out):
            break
        tt = i / SR
        v = (math.sin(2 * math.pi * f * tt) + 0.4 * math.sin(2 * math.pi * f * 2 * tt)) * math.exp(-tt / decay)
        out[idx] += gain * v * 0.5

def _bell(t0, out, gain=0.30):
    for f, g in ((880.0, 1.0), (1318.5, 0.55), (1760.0, 0.3)):
        i0 = int(t0 * SR); n = int(1.1 * SR)
        for i in range(n):
            idx = i0 + i
            if idx >= len(out):
                break
            tt = i / SR
            out[idx] += gain * g * math.sin(2 * math.pi * f * tt) * math.exp(-tt / 0.28)

def build(total_sec, scene_starts, act_of_scene):
    """渲染配乐。scene_starts: 各场景起始秒（=里程碑节拍）；act_of_scene: 对应幕号。"""
    n = int(total_sec * SR)
    out = [0.0] * n
    nbars = int(math.ceil(total_sec / BAR))

    def act_at(t):
        a = 0
        for s, act in zip(scene_starts, act_of_scene):
            if t >= s - 1e-6:
                a = act
        return a

    for bar in range(nbars):
        t0 = bar * BAR
        act = act_at(t0)
        chord = CHORDS[(bar // 2) % 4]
        # Pad：全程
        seg = _pad(chord, min(BAR, total_sec - t0), bright=0.25 + 0.10 * act)
        for i, v in enumerate(seg):
            idx = int(t0 * SR) + i
            if idx < n:
                out[idx] += v * (0.5 + 0.1 * act)
        # 贝斯脉冲：第二幕起
        if act >= 1:
            for b in range(4):
                f = chord[0] / 2
                _kick(t0 + b * BEAT, 0.4, out, 0.30 if act >= 3 else 0.20)
        # 军鼓式噪声打点（2、4 拍）：第三幕起
        if act >= 3:
            for b in (1, 3):
                _hat(t0 + b * BEAT, 0.25, out, 0.10)
        # Hi-hat：第三幕起，反拍 8 分
        if act >= 2:
            for e in range(8):
                _hat(t0 + e * BEAT / 2, 0.06, out, 0.05 if e % 2 else 0.08)
        # 琶音：第二幕起，16 分
        if act >= 2:
            for e in range(16):
                f = ARP_NOTES[e % 8] * (2 if act >= 4 else 1)
                _pluck(t0 + e * BEAT / 4, f, out, 0.10 + 0.025 * act)
    # 里程碑钟声：每个场景起点（版本号上屏的瞬间）
    for s in scene_starts:
        if s < total_sec - 1.2:
            _bell(s, out, 0.26)
    # 总体动态包络：从头到尾渐强，结尾 3s 收束
    for i in range(n):
        t = i / SR
        g = 0.55 + 0.45 * min(1.0, t / (total_sec * 0.75))
        if t > total_sec - 3.0:
            g *= max(0.0, (total_sec - t) / 3.0) ** 0.8
        out[i] *= g
    peak = max(1e-6, max(abs(v) for v in out))
    g = 0.82 / peak
    # 立体声：琶音分量右声道略延迟
    left = [int(max(-32767, min(32767, v * g * 32767))) for v in out]
    right = []
    d = int(0.0008 * SR)
    for i in range(n):
        v = out[i - d] if i >= d else out[i]
        right.append(int(max(-32767, min(32767, v * g * 0.92 * 32767))))
    return left, right

def write_wav(path, left, right):
    with wave.open(path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        frames = bytearray()
        for l, r in zip(left, right):
            frames += struct.pack("<hh", l, r)
        w.writeframes(bytes(frames))
