"""乐谱的小节切分（measure parsing）。

当前 step 模式（按一次键推进一个事件）不需要小节；积分制需要按小节整体自动演奏。
这里把扁平的 score 事件列表按 `beats_per_bar` 切分，保留每个事件在曲中的绝对 start，
并标记哪些小节有可演奏的音符。

兼容两种 score 格式：
  · 新格式：事件带 `start`（拍）
  · 旧格式：事件不带 `start`，按 cursor 顺序累加
"""
from __future__ import annotations

import math

__all__ = ["parse_measures", "event_is_playable"]


def event_is_playable(event: dict) -> bool:
    if not isinstance(event, dict):
        return False
    if event.get("type") == "phrase_break":
        return False
    notes = event.get("notes")
    return bool(notes) and notes != ["R"]


def parse_measures(score: list, beats_per_bar: float = 4.0) -> list[dict]:
    """把 score 事件按小节分组。

    返回：
      [
        {"index": 0, "start": 0.0, "end": 4.0, "playable": True,
         "events": [{"event": 原始事件, "offset": 该事件在小节内的拍数}, ...]},
        ...
      ]
    `events` 按原始 start 排序；空小节（或只有休止符/句间停顿）也会保留，
    `playable` 为 False，由积分制演奏器负责跳过。
    """
    if beats_per_bar <= 0:
        raise ValueError("beats_per_bar must be positive")
    if not score:
        return []

    events = []
    cursor = 0.0
    for event in score:
        if not isinstance(event, dict):
            continue
        start = event.get("start")
        start = float(start) if start is not None else cursor
        duration = float(event.get("duration", 1.0))
        cursor = max(cursor, start + duration)
        events.append({
            "event": event,
            "start": start,
            "duration": duration,
        })

    if not events:
        return []

    total_end = max(item["start"] + item["duration"] for item in events)
    count = max(1, int(math.ceil(total_end / beats_per_bar - 1e-9)))
    measures = []
    for index in range(count):
        m_start = index * beats_per_bar
        m_end = (index + 1) * beats_per_bar
        bucket = []
        for item in events:
            if m_start - 1e-9 <= item["start"] < m_end - 1e-9:
                bucket.append({
                    "event": item["event"],
                    "offset": round(item["start"] - m_start, 6),
                    "start": item["start"],
                })
        bucket.sort(key=lambda x: x["start"])
        measures.append({
            "index": index,
            "start": m_start,
            "end": m_end,
            "events": bucket,
            "playable": any(event_is_playable(x["event"]) for x in bucket),
        })
    return measures
