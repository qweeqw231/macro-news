# scripts/sep-dots.py
# SEP 点阵图（Figure 2）矢量点提取（3.8.0，试点最近 8 期）。
#
# 为什么能稳定提取：点阵图不是位图 —— 每个参与者是一个「4 段贝塞尔 + 填充」的圆，
# 圆心坐标在 PDF 对象层可读；纵轴刻度是文本对象，可拟合 y → 利率的线性映射；
# 同一列中重复取值的点被**横向错开**绘制（不叠加），所以点数 = 参与者数。
#
# 精度上限：拟合残差实测 <0.01pp，远小于图注声明的 1/8pp 取整格（半格 0.0625pp），
# 因此按 1/8pp 取整无损，不需要每期人工校准。
#
# 用法：
#   python scripts/sep-dots.py                 # 读 data/fed/events.json，取最近 8 期
#   python scripts/sep-dots.py --limit 4 --verbose
# 失败策略：单期失败只跳过该期；全部失败则**不覆盖**已有 dots.json。

import argparse
import json
import math
import os
import re
import statistics
import sys
import tempfile
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EVENTS = os.path.join(ROOT, 'data', 'fed', 'events.json')
OUT = os.path.join(ROOT, 'data', 'fed', 'dots.json')
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36')
PRECISION = 0.125


def round8(v):
    """按 1/8pp 取整（不用 Python 的银行家舍入）"""
    return math.floor(v * 8 + 0.5) / 8 if v >= 0 else -(math.floor(-v * 8 + 0.5) / 8)


def norm(v):
    """保留 1/8pp 的真实值（3.0625 不能被压成 3.062）"""
    return round(v, 4) + 0.0


def is_dot(d):
    if d.get('type') not in ('f', 'fs'):
        return False
    items = d.get('items', [])
    r = d['rect']
    return (len(items) == 4 and all(it[0] == 'c' for it in items)
            and 1.5 < r.width < 9 and 1.5 < r.height < 9)


def fit(ticks):
    n = len(ticks)
    if n < 3:
        return None
    sy = sum(t[1] for t in ticks)
    sr = sum(t[0] for t in ticks)
    syy = sum(t[1] ** 2 for t in ticks)
    syr = sum(t[0] * t[1] for t in ticks)
    den = n * syy - sy * sy
    if abs(den) < 1e-9:
        return None
    a = (n * syr - sy * sr) / den
    b = (sr - a * sy) / n
    err = max(abs(a * y + b - v) for v, y in ticks)
    return a, b, err


def download(url, path):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=60) as r, open(path, 'wb') as f:
        f.write(r.read())
    return os.path.getsize(path)


def extract(pdf_path):
    """返回 (page_no, columns[(label, values)], fit_err)

    版面要点（2025–2026 版式，2022+ 均同）：
      · Figure 2 独占一页，纵轴刻度在**右侧** x≈511，间隔 0.5pp；
      · 页面左上还有一个年份文字（x≈498, y≈67），不能当刻度；
      · 横轴年份标签在图下方（y≈519），'Longer run' 拆成两个词。
    """
    import pymupdf

    doc = pymupdf.open(pdf_path)
    best = None
    for pno in range(doc.page_count):
        text = doc[pno].get_text()
        if 'Figure 2' not in text or 'Accessible version of Figures' in text:
            continue
        page = doc[pno]
        words = page.get_text('words')

        # 纵轴刻度：按 x 聚组，取「成员最多、取值在 -1~25 之间」的那一组
        groups = {}
        for w in words:
            s = w[4]
            if not re.fullmatch(r'-?\d+(\.\d+)?', s) or len(s) > 5:
                continue
            v = float(s)
            if not (-1 <= v <= 25):
                continue
            key = round(w[0], 1)
            groups.setdefault(key, []).append((v, (w[1] + w[3]) / 2))
        ticks = max(groups.values(), key=len) if groups else []
        if len(ticks) < 5:
            continue
        ticks = sorted(ticks, key=lambda t: t[1])
        f = fit(ticks)
        if not f:
            continue
        a, b, err = f
        if best is not None and err >= best[3]:
            continue

        # 横轴列：图下方（y 大于最底部刻度）的年份文字 / Longer
        ymax_tick = max(y for _, y in ticks)
        cols = []
        for w in words:
            s = w[4]
            is_year = len(s) == 4 and s.isdigit() and 2010 <= int(s) <= 2035
            if not (is_year or s == 'Longer') or w[1] <= ymax_tick:
                continue
            cols.append((((w[0] + w[2]) / 2) + (9 if s == 'Longer' else 0), s))
        cols.sort()
        if len(cols) < 3:
            continue

        y_lo, y_hi = min(y for _, y in ticks) - 6, ymax_tick + 6
        x_lo, x_hi = cols[0][0] - 40, cols[-1][0] + 40
        dots = []
        for d in page.get_drawings():
            if not is_dot(d):
                continue
            r = d['rect']
            cx, cy = (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2
            if y_lo <= cy <= y_hi and x_lo <= cx <= x_hi:
                dots.append((cx, cy))

        out = []
        for i, (cx, label) in enumerate(cols):
            left = (cols[i - 1][0] + cx) / 2 if i > 0 else x_lo
            right = (cx + cols[i + 1][0]) / 2 if i + 1 < len(cols) else x_hi
            vals = sorted(norm(round8(a * y + b)) for x, y in dots if left <= x < right)
            out.append((label, vals))
        if sum(len(v) for _, v in out) < 30:
            continue
        best = (pno + 1, out, err, err)
    doc.close()
    if best is None:
        raise RuntimeError('未找到可解析的 Figure 2')
    return best[0], best[1], best[2]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=8)
    ap.add_argument('--verbose', action='store_true')
    args = ap.parse_args()

    if not os.path.exists(EVENTS):
        print('缺少 data/fed/events.json，先跑 scripts/update-fed.mjs', file=sys.stderr)
        return 1
    with open(EVENTS, encoding='utf-8') as f:
        ev = json.load(f)
    sep_events = [e for e in ev.get('events', []) if e.get('sepUrl') and e.get('sep')]
    sep_events = sep_events[-args.limit:]
    if not sep_events:
        print('events.json 里没有 SEP 会议', file=sys.stderr)
        return 1

    medians_html = ev.get('sepMedians') or {}
    periods = []
    with tempfile.TemporaryDirectory() as tmp:
        for e in sep_events:
            date = e['date']
            pdf_url = ('https://www.federalreserve.gov/monetarypolicy/files/'
                       f'fomcprojtabl{date.replace("-", "")}.pdf')
            pdf_path = os.path.join(tmp, f'sep-{date}.pdf')
            try:
                size = download(pdf_url, pdf_path)
                page_no, cols, err = extract(pdf_path)
            except Exception as exc:                      # 单期失败不拖垮整批
                print(f'{date}: 失败 {exc}', file=sys.stderr)
                continue
            horizons = []
            for label, vals in cols:
                if not vals:
                    continue
                bins = {}
                for v in vals:
                    k = '%g' % v
                    bins[k] = bins.get(k, 0) + 1
                horizons.append({
                    'key': label,
                    'label': label,
                    'n': len(vals),
                    'median': norm(statistics.median(vals)),
                    'bins': bins,
                })
            html = medians_html.get(date)
            # 官网表只给 1 位小数，判定标准是「差值不超过 1/8pp 的一半」（0.0625）
            errs = ([abs(h - hz['median']) for h, hz in zip(html, horizons)] if html and len(html) == len(horizons) else [])
            periods.append({
                'date': date,
                'pdf': pdf_url,
                'page': page_no,
                'pdfBytes': size,
                'fitError': round(err, 4),
                'horizons': horizons,
                'htmlMedians': html,
                'matchesHtml': (None if not errs else max(errs) <= PRECISION / 2 + 1e-9),
                'medianError': (None if not errs else round(max(errs), 4)),
            })
            if args.verbose:
                med = [hz['median'] for hz in horizons]
                print(f'{date}: p{page_no} 残差={err:.4f} 中位数={med} 官网={html} '
                      f'一致={periods[-1]["matchesHtml"]}')

    if not periods:
        print('全部期次提取失败，保留旧 dots.json', file=sys.stderr)
        return 1

    doc = {
        'generatedAt': __import__('datetime').datetime.now(
            __import__('datetime').timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'precision': PRECISION,
        'method': ('SEP PDF Figure 2 矢量点提取：圆心 y → 利率线性拟合（残差 <0.01pp），'
                   '按 1/8pp 取整；同列重复值横向错开，点数 = 参与者数'),
        'matchCount': sum(1 for p in periods if p['matchesHtml']),
        'periods': periods,
    }
    tmp_out = OUT + '.tmp'
    with open(tmp_out, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp_out, OUT)

    ok = doc['matchCount']
    print(f'dots.json 已写：{len(periods)} 期，官网中位数逐格一致 {ok}/{len(periods)}')
    for p in periods:
        if p['matchesHtml'] is False:
            print(f"  不一致：{p['date']} 点阵={[h['median'] for h in p['horizons']]} "
                  f"官网={p['htmlMedians']}", file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
