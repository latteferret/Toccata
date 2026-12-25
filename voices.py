"""声部分离（voice separation）。

为什么不能按音高切
------------------
旧做法是 `pitch >= 60 算高音声部`。这在乐理上不成立，因为声部是按
**线条的连续性**分的，不是按音高分的：

  · 声部允许交叉（voice crossing）：低音可以临时走到旋律上方，
    旋律也可以下探到中音区；
  · 同一个音高可以同时属于两个声部（齐奏/加厚）；
  · 伴奏常写成跨三个八度的分解和弦，音高上"到处都是"，但它是一条线。

按音高切的两个典型错误：
  1. 把低音声部的上方音误判成旋律（→ 旋律被伴奏污染）
  2. 把旋律的低音区音误判成伴奏（→ 旋律断句、丢音）

这里用「天空线 + 中值滤波」（skyline + median filter）：

  1. 每个起音组取最高音 → 得到一条"候选旋律"
  2. 对候选旋律做滑动中值滤波，偏离局部中值太远的点判为"伴奏的穿插"
  3. 剩下的即旋律；再从每组的低音里用同样办法拉出低音线；其余为内声部

为什么中值滤波有效：旋律是**局部连续**的，伴奏低音是**孤立穿插**的。
一个突然低下去十几度的点，几乎不可能是旋律的下一个音，而是左手在旋律
空隙里弹了一下。这个判据只依赖局部邻域，不依赖全局统计。

已知局限
--------
这是启发式，不是真正的多声部跟踪算法（如 Temperley 规则或 HMM）。
对钢琴改编曲（旋律与伴奏同处一个键盘、频繁交叉）只能做到"大致正确"，
所以它只用来给分段提供线索，最终仍由分段器决定哪一音占一次按键。
"""
from __future__ import annotations

import numpy as np

__all__ = ["split_voices", "merge_groups"]

MEDIAN_WINDOW = 5      # 中值滤波半窗（以起音组为单位）
GATE = 7.0             # 偏离局部中值超过这么多半音 → 判为穿插


def _onset_groups(notes):
    from collections import defaultdict
    g = defaultdict(list)
    for n in notes:
        g[round(n.start, 4)].append(n)
    return [(t, g[t]) for t in sorted(g)]


def _median_filter(seq, window=MEDIAN_WINDOW, gate=GATE):
    """保留与局部中值相差不超过 gate 半音的元素。"""
    if not seq:
        return []
    p = np.array([n.pitch for n in seq], float)
    keep = []
    for i, n in enumerate(seq):
        lo, hi = max(0, i - window), min(len(p), i + window + 1)
        if abs(n.pitch - np.median(p[lo:hi])) <= gate:
            keep.append(n)
    return keep


def split_voices(notes, beat_duration,
                 median_window: int = MEDIAN_WINDOW,
                 gate: float = GATE):
    """返回 {"melody": [...], "bass": [...], "inner": [...]}，三者互斥且并集=全部。"""
    if not notes:
        return {"melody": [], "bass": [], "inner": []}

    groups = _onset_groups(notes)

    # 1) 旋律候选：每组最高音（同高取更长者）
    tops = [max(cands, key=lambda n: (n.pitch, n.end - n.start))
            for _, cands in groups]
    melody = _median_filter(tops, median_window, gate)

    # 2) 低音候选：每组最低音（排掉已是旋律的音）
    mel_ids = {id(n) for n in melody}
    lows = []
    for _, cands in groups:
        pool = [n for n in cands if id(n) not in mel_ids]
        if pool:
            lows.append(min(pool, key=lambda n: (n.pitch, -(n.end - n.start))))
    bass = _median_filter(lows, median_window, gate)

    # 3) 其余
    bass_ids = {id(n) for n in bass}
    inner = [n for n in notes if id(n) not in mel_ids and id(n) not in bass_ids]

    return {"melody": melody, "bass": bass, "inner": inner}


def merge_groups(groups, window_beats, max_voices=6, roll_threshold_beats=0.06):
    """把不同声部在同一时刻附近的触发合成一次按键。

    groups: [{"notes": [...], "order": [...], "roll": bool, "span_beats": float}]
    窗口内的组合并成一个事件：一次按下（或滚奏）同时发出多个声部。
    """
    if not groups:
        return []

    groups = sorted(groups, key=lambda g: min(n.start for n in g["notes"]))
    out = []

    for g in groups:
        t0 = min(n.start for n in g["notes"])
        if out and (t0 - out[-1]["t0"]) <= window_beats:
            target = out[-1]
            seen = {(round(n.start, 4), n.pitch) for n in target["notes"]}
            for n in g["notes"]:
                if (round(n.start, 4), n.pitch) not in seen:
                    target["notes"].append(n)
                    seen.add((round(n.start, 4), n.pitch))
            target["roll"] = target["roll"] or g["roll"]
        else:
            out.append({
                "notes": list(g["notes"]),
                "roll": bool(g["roll"]),
                "t0": t0,
            })

    for item in out:
        notes = item["notes"]
        if len(notes) > max_voices:
            notes = sorted(notes, key=lambda n: (n.velocity, n.end - n.start),
                           reverse=True)[:max_voices]
        notes = sorted(notes, key=lambda n: (n.start, n.pitch))
        span = max(n.start for n in notes) - min(n.start for n in notes)
        item["notes"] = notes
        item["order"] = notes
        item["span_beats"] = round(float(span), 4)
        item["roll"] = bool(item["roll"] or span >= roll_threshold_beats)
        item.pop("t0", None)

    return out
