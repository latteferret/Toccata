"""积分制演奏模式（独立于按一次键推进一个事件的默认模式）。

玩法：
  · 每按一次键盘，积分 +points_per_press
  · 积分达到 points_per_bar 时自动扣除，并按原始节拍自动演奏下一小节（一小节 = beats_per_bar 拍）
  · 一小节内的音符按乐谱中的 `start` 相对位置自动依次/和弦触发，节奏不由按键连续速度决定
  · 演奏期间仍可继续按键积攒下一小节的积分

实现方式：
  继承主播放器 Toccata（复用 FluidSynth 初始化、音色编配、逐音力度/时值、滚奏），
  只覆盖按键处理与运行循环——默认模式的 `Toccata` 类完全不改动。
"""
from __future__ import annotations

import threading
import time

import input_backend
from measures import parse_measures
from toccata import Toccata


class PointsToccata(Toccata):
    def __init__(self, *args,
                 points_per_press: int = 1,
                 points_per_bar: int = 4,
                 beats_per_bar: float = 4.0,
                 **kwargs):
        super().__init__(*args, **kwargs)
        self.points_per_press = max(1, int(points_per_press))
        self.points_per_bar = max(1, int(points_per_bar))
        self.beats_per_bar = float(beats_per_bar)

        self.measures = parse_measures(self.score, self.beats_per_bar)
        self.measure_cursor = 0
        self.points = 0
        self._points_cond = threading.Condition()
        self._stop_event = threading.Event()
        self._scheduler_thread = None
        print(f"[积分制] 小节 {len(self.measures)} 个，每按一次 +{self.points_per_press} 分，"
              f"满 {self.points_per_bar} 分自动演奏一小节（{self.beats_per_bar:g} 拍）")

    def _publish_playback(self, item: dict, beat_pos: float):
        payload = {
            "beat": round(float(beat_pos), 3),
            "notes": [n for n in item.get("notes", []) if n != "R"],
            "duration": float(item.get("duration", 1.0)),
            "time": time.time(),
            "mode": "points",
            "points": int(self.points),
            "points_per_bar": int(self.points_per_bar),
        }
        try:
            with open(self.playback_path, "w", encoding="utf-8") as f:
                import json
                json.dump(payload, f, ensure_ascii=False)
        except OSError:
            pass

    def _next_playable_measure(self):
        if not self.measures:
            return None
        for _ in range(len(self.measures)):
            measure = self.measures[self.measure_cursor]
            self.measure_cursor = (self.measure_cursor + 1) % len(self.measures)
            if measure["playable"]:
                return measure
        return None

    def _on_keypress(self, event):
        if getattr(event, "event_type", None) != "down":
            return
        with self._points_cond:
            self.points += self.points_per_press
            print(f"[积分] +{self.points_per_press} → {self.points}/{self.points_per_bar}")
            self._points_cond.notify_all()

    def _play_measure(self, measure):
        bar_start = float(measure["start"])
        bar_end = float(measure["end"])
        started = time.monotonic()
        busy_until = started

        for entry in measure["events"]:
            item = entry["event"]
            if not item.get("notes") or item.get("notes") == ["R"] or item.get("type") == "phrase_break":
                continue
            if self._stop_event.is_set():
                return

            offset_sec = float(entry["offset"]) * self.beat_duration
            wait_sec = offset_sec - (time.monotonic() - started)
            if wait_sec > 0 and self._stop_event.wait(wait_sec):
                return

            duration = float(item.get("duration", 1.0))
            velocity = min(127, max(1, int(item.get("velocity", 100))))
            beat_pos = float(entry["start"])
            print(f"[积分制] 演奏 beat={beat_pos:7.3f}  {item.get('notes')}")
            self._publish_playback(item, beat_pos)
            self._play_item(item, duration, velocity)
            busy_until = max(busy_until, time.monotonic())

        # 保持小节长度，等这一小节结束后再允许下一小节开始
        remain = (bar_end - bar_start) * self.beat_duration - (time.monotonic() - started)
        if remain > 0:
            self._stop_event.wait(remain)

    def _scheduler(self):
        while not self._stop_event.is_set():
            with self._points_cond:
                while not self._stop_event.is_set() and self.points < self.points_per_bar:
                    self._points_cond.wait(timeout=0.2)
                if self._stop_event.is_set():
                    return
                measure = self._next_playable_measure()
                if measure is None:
                    self._points_cond.wait(timeout=0.2)
                    continue
                self.points -= self.points_per_bar
                print(f"[积分制] 扣除 {self.points_per_bar} 分，自动演奏第 {measure['index'] + 1} 小节"
                      f"（剩余 {self.points} 分）")
            self._play_measure(measure)

    def run(self):
        self._scheduler_thread = threading.Thread(target=self._scheduler, daemon=True)
        self._scheduler_thread.start()

        source = input_backend.get_source(self.input_backend)
        print(f"[Toccata] 输入后端: {type(source).__name__}")
        source.hook(self._on_keypress)
        print("[Toccata] 积分制 Listening • Any key to earn points • ESC to Exit")
        try:
            source.wait("esc")
        except KeyboardInterrupt:
            print("\n[Toccata] 收到中断，正在退出")
        finally:
            self._stop_event.set()
            with self._points_cond:
                self._points_cond.notify_all()
            source.stop()
            with self._timer_lock:
                for t in self._active_timers.values():
                    t.cancel()
                self._active_timers.clear()
            try:
                self.fs.delete()
            except Exception:
                pass
            print("[Toccata] FluidSynth release and quit")
