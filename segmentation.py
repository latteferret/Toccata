"""乐谱分段（segmentation）：把量化后的音符事件切成"一次按键一击"。

为什么不用固定窗口
------------------
原来的 `group_into_chords` 是「以组首音为锚 + 容差窗口」：

    note.start - current[0].start <= tolerance

窗口从**组首音**算起，`chord_tolerance_beats=0.12` 在 120 BPM 下只有 60ms。
于是：

  · 跨度超过 60ms 的琶音被切成好几次触发  → 演奏拖沓
  · 容差内的音一律并入，不看它重不重要    → 重音被伴奏吞掉
  · 结果随起音分布抖动，参数一改输出全变  → 不稳定

这里改成全局最优：

  1) 每个起音点算「重要度 salience」
  2) 动态规划把起音序列切成若干段，每段 = 一次按键
  3) 段内起音分散的（琶音）标记 roll，播放层按原顺序滚奏

代价函数
--------
把起音 t_a..t_b 合成一击：

    reward = beta * (b - a)                     # 少按了几次，收益
    loss   = Σ s_k * (t_k - t_a) / span_max      # 各自失去独立起音，按距离加权
    净收益 = reward - loss

s_k 越大（重音、长音、强拍、旋律顶音、孤立音），越不肯被合；
距离越远，越不肯被合；跨度超过 span_max 直接不允许合成一段。
全局 DP 保证不会出现"贪心链式吞并"。
"""
from collections import defaultdict

import numpy as np

__all__ = ["segment_notes", "salience_of"]


def _metric_weight(onset_beats: float) -> float:
    """拍位权重：强拍 > 次强拍 > 弱拍。没有小节线的信息，用拍内位置近似。"""
    frac = onset_beats % 1.0
    to_beat = min(frac, 1.0 - frac)
    if to_beat < 0.06:
        return 1.0
    if abs(frac - 0.5) < 0.06:
        return 0.6
    return 0.3


def salience_of(velocity: float,
                dur_beats: float,
                onset_beats: float,
                is_top_voice: bool,
                isolated: bool) -> float:
    """重要度：决定这一击"值不值得独立存在"。

    各项的乐理依据：
      velocity   演奏力度，重音通常承载旋律/和声变化
      dur_beats  长音是结构音，短音多是装饰
      metric     强拍的音是骨架，弱拍的是经过
      top_voice  旋律通常在最上方，不能被伴奏挤掉
      isolated   孤立音没有可归并的对象，删了就是少一个乐思
    """
    return (1.0
            + 2.0 * min(velocity / 127.0, 1.0)
            + 1.5 * min(dur_beats / 4.0, 1.0)
            + 1.2 * _metric_weight(onset_beats)
            + 1.0 * (1.0 if is_top_voice else 0.0)
            + 0.8 * (1.0 if isolated else 0.0))


def _pitch_classes(notes) -> set:
    return {n.pitch % 12 for n in notes}


def _build_units(onsets, by_onset, salience,
                 harmonic_span_beats: float,
                 max_pitch_classes: int,
                 max_voices: int,
                 note_max_sec: float = 0.0):
    """把起音点合成"单元"：一个单元 = 一次手势的最小单位。

    两种合并条件：
      1) 同一瞬间的多个音（本来就同时发声）→ 一个单元
      2) 分解和弦 / 琶音：在 harmonic_span_beats 内、音级集合不超过 max_pitch_classes
         个音级的连续起音 → 一个单元

    第 2 条是琶音的关键。判断依据是「音级集合」而不是「音程」：
    分解和弦rearrange 的是同一个和弦音，所以整段只用到 3~4 个音级；
    而旋律跑动会不断引入新的音级，很快就会超出阈值，从而不会被吞。
    """
    units = []
    i = 0
    m = len(onsets)
    while i < m:
        pcs = _pitch_classes(by_onset[onsets[i]])
        count = len(by_onset[onsets[i]])
        idx = [i]
        j = i + 1
        while j < m:
            if onsets[j] - onsets[i] > harmonic_span_beats:
                break
            add = _pitch_classes(by_onset[onsets[j]])
            if len(pcs | add) > max_pitch_classes:
                break
            # 分解和弦的每个音都是"短促、均匀"的；出现长音说明这是旋律/结构音，
            # 不能被吸进和弦单元（这正是主调音乐里旋律被吞掉的原因）
            if note_max_sec > 0 and any(
                    (x.end - x.start) > note_max_sec for x in by_onset[onsets[j]]):
                break
            if count + len(by_onset[onsets[j]]) > max_voices:
                break
            pcs |= add
            count += len(by_onset[onsets[j]])
            idx.append(j)
            j += 1
        units.append({
            "t": onsets[i],
            "notes": [n for k in idx for n in by_onset[onsets[k]]],
            "s": max(salience[k] for k in idx),
        })
        i = j
    return units


def segment_notes(notes: list,
                  beat_duration: float,
                  span_max_beats: float = 0.25,
                  beta: float = 1.5,
                  max_voices: int = 6,
                  roll_threshold_beats: float = 0.06,
                  top_voice_percentile: float = 75.0,
                  harmonic_span_beats: float = 0.0,
                  max_pitch_classes: int = 4,
                  harmonic_note_max_sec: float = 0.0) -> list:
    """返回 [{"notes": [...], "order": [...], "roll": bool, "span_beats": float}]

    notes 需已量化（同一和弦的起音已对齐到同一格）。
    harmonic_span_beats > 0 时启用「分解和弦单元」合并。
    """
    if not notes:
        return []

    notes = sorted(notes, key=lambda n: (n.start, n.pitch))

    # 1) 按起音点聚合：同一时刻的音属于同一个"起音点"
    by_onset = defaultdict(list)
    for n in notes:
        by_onset[round(n.start, 4)].append(n)
    onsets = sorted(by_onset)
    m = len(onsets)

    # 2) 每个起音点的统计量
    pitches = np.array([n.pitch for n in notes], dtype=float)
    pitch_cut = float(np.percentile(pitches, top_voice_percentile))

    vel = np.zeros(m)
    dur = np.zeros(m)
    top = np.zeros(m, dtype=bool)
    iso = np.zeros(m, dtype=bool)
    for i, t in enumerate(onsets):
        nts = by_onset[t]
        vel[i] = max(n.velocity for n in nts)
        dur[i] = max((n.end - n.start) / beat_duration for n in nts)   # 拍
        top[i] = max(n.pitch for n in nts) >= pitch_cut
        gap_prev = t - onsets[i - 1] if i > 0 else 999.0
        gap_next = onsets[i + 1] - t if i + 1 < m else 999.0
        iso[i] = min(gap_prev, gap_next) > 0.5

    s = np.array([salience_of(vel[i], dur[i], onsets[i], top[i], iso[i])
                  for i in range(m)])

    # 3) 合成"单元"：琶音/分解和弦在这里被收拢成一次手势
    units = _build_units(onsets, by_onset, s,
                         harmonic_span_beats, max_pitch_classes, max_voices,
                         harmonic_note_max_sec)
    u = len(units)
    tu = np.array([x["t"] for x in units], dtype=float)
    su = np.array([x["s"] for x in units], dtype=float)

    # 4) 前缀和，O(1) 计算任意段的损失
    ps = np.concatenate([[0.0], np.cumsum(su)])
    pst = np.concatenate([[0.0], np.cumsum(su * tu)])

    def loss(a: int, b: int) -> float:
        """把单元 a..b（含）合成一击的听感损失。a 为 0 起的下标。"""
        if b <= a:
            return 0.0
        sum_s = ps[b + 1] - ps[a]
        sum_st = pst[b + 1] - pst[a]
        return (sum_st - tu[a] * sum_s) / span_max_beats

    # 5) DP：dp[j] = 前 j 个单元的最优净收益，cut[j] = 最后一段的起点
    NEG = -1e18
    dp = [NEG] * (u + 1)
    cut = [0] * (u + 1)
    dp[0] = 0.0
    for j in range(1, u + 1):
        count = 0
        for a in range(j - 1, -1, -1):          # 段 = 单元 a .. j-1
            span = tu[j - 1] - tu[a]
            if span > span_max_beats:
                break
            count += len(units[a]["notes"])
            if count > max_voices:
                break
            val = dp[a] + beta * (j - 1 - a) - loss(a, j - 1)
            if val > dp[j]:
                dp[j] = val
                cut[j] = a
        if dp[j] == NEG:                        # 单个单元就超限，硬切
            dp[j] = dp[j - 1]
            cut[j] = j - 1

    # 6) 回溯出分段
    groups = []
    j = u
    while j > 0:
        a = cut[j]
        gnotes = [n for x in units[a:j] for n in x["notes"]]
        span = tu[j - 1] - tu[a]
        groups.append({
            "notes": gnotes,
            "order": sorted(gnotes, key=lambda n: (n.start, n.pitch)),
            "span_beats": round(float(span), 4),
            "roll": bool(span >= roll_threshold_beats and len(gnotes) > 1),
        })
        j = a
    groups.reverse()

    # 7) 和弦音数上限：超出时保留重要度最高的几个
    for g in groups:
        if len(g["notes"]) > max_voices:
            keep = sorted(g["notes"],
                          key=lambda n: (n.velocity, n.end - n.start),
                          reverse=True)[:max_voices]
            g["notes"] = keep
            g["order"] = sorted(keep, key=lambda n: (n.start, n.pitch))

    return groups
