"""覆盖率检查：原始 MIDI 的音，有多少真正进了乐谱？

做法：
  原始音符（source sidecar，未经降噪）
      ↕ 逐音比对（同音高 + 时间窗重叠）
  最终乐谱

判据为什么是"时间窗重叠"而不是"起点相等"：
  乐谱里的音会被量化、合并、重新分段，起点会位移；用起点比对会把
  "被合并进和弦"的音误判成"丢失"，得出虚高的缺失率（实测 36% vs 真实的 4.5%）。

用法：
    python coverage.py scores/xxx.json
    python coverage.py scores/xxx.json --csv build/missing.csv
"""
from __future__ import annotations

import argparse
import json
import pathlib


def load_pairs(score_path: str):
    score_path = pathlib.Path(score_path)
    side_path = score_path.with_suffix(".source.json")
    if not side_path.exists():
        raise SystemExit(f"缺少旁挂文件 {side_path}，请先运行 transcription.py")

    source = json.loads(side_path.read_text(encoding="utf-8"))
    score = json.loads(score_path.read_text(encoding="utf-8"))
    return source, score


def missing_notes(source, score, tolerance: float = 0.25):
    events = [e for e in score.get("score", []) if e.get("notes") != ["R"]]
    missing = []
    for n in source["notes"]:
        hit = False
        for e in events:
            if n["pitch"] not in e["notes"]:
                continue
            start = float(e.get("start", 0.0))
            dur = float(e.get("duration", 0.0))
            if start - tolerance <= n["start"] <= start + dur + tolerance:
                hit = True
                break
        if not hit:
            missing.append(n)
    return events, missing


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("score")
    ap.add_argument("--tolerance", type=float, default=0.25, help="拍")
    ap.add_argument("--csv", default=None)
    a = ap.parse_args()

    source, score = load_pairs(a.score)
    events, missing = missing_notes(source, score, a.tolerance)
    total = len(source["notes"])

    print(f"[源]   {total} 个原始音符")
    print(f"[谱]   {len(events)} 个事件，"
          f"{sum(len(e['notes']) for e in events)} 个音")
    print(f"[缺失] {len(missing)} 个（{len(missing)/total*100:.1f}%）")

    if missing:
        print("\n未进入乐谱的音：")
        for n in missing[:20]:
            print(f'  {n["pitch"]:4s} @ {n["start"]:7.2f} 拍  '
                  f'时值 {n["duration"]:5.2f}  力度 {n["velocity"]:3d}')
        if len(missing) > 20:
            print(f"  ... 其余 {len(missing)-20} 个见 CSV")

    if a.csv:
        import csv as csvmod
        with open(a.csv, "w", newline="", encoding="utf-8") as f:
            w = csvmod.DictWriter(f, fieldnames=list(missing[0].keys()) if missing else ["pitch"])
            w.writeheader()
            w.writerows(missing)
        print(f"\n[写出] {a.csv}")


if __name__ == "__main__":
    main()
