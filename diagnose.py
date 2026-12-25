"""逐音点诊断：原始 MIDI 的每个音，最后去了哪里？

输出每一阶段的存活数，并把"没进最终乐谱"的音逐个列出来（含音高/时间/时值/力度），
方便直接定位"丢的是哪一类音"，而不是靠参数试错。

用法：
    python diagnose.py                      # 用 config.toml 里配的 MIDI
    python diagnose.py --midi midis/xxx.mid --csv /tmp/lost.csv
"""
from __future__ import annotations

import argparse
import csv

import config
import transcription as T


def load_midi(path):
    import pretty_midi
    midi = pretty_midi.PrettyMIDI(path)
    _times, tempos = midi.get_tempo_changes()
    bpm = float(tempos[0]) if len(tempos) else 120.0
    notes = []
    for inst in midi.instruments:
        if inst.is_drum:
            continue
        notes.extend(inst.notes)
    notes.sort(key=lambda n: n.start)
    return notes, bpm


def run(path, csv_path=None):
    cfg = config.get()
    t, f, n, s = T.resolve_rule_sections(cfg)
    notes, bpm = load_midi(path)
    beat = 60.0 / bpm
    grid = beat / t["subdivisions"]

    print(f"[输入] {path}  bpm={bpm:g}  音符 {len(notes)}")
    stages = []

    def snap(tag, ns):
        stages.append((tag, list(ns)))
        return ns

    with_bpm = notes
    a = T.filter_noise(with_bpm, 0.05, f["min_velocity"], True,
                       f.get("noise_long_note_sec", 0.5),
                       f.get("noise_long_note_velocity_ratio", 0.6))
    snap("filter_noise", a)
    b = T.remove_decay_ghosts(a, f["decay_window_sec"], f["velocity_drop_ratio"],
                              f["min_velocity_abs"])
    snap("decay_ghosts", b)
    c = T.merge_same_pitch_clusters(b, f["max_gap_sec"],
                                    max_total_sec=f.get("max_merged_duration_beats", 8.0) * beat)
    snap("merge_same_pitch", c)
    d = T.separate_voices(c, t["split_pitch"], t["voice_mode"])
    for n in d:
        raw = n.end - n.start
        n.start = T.quantize_to_grid(n.start, beat, t["subdivisions"], minimum=False)
        n.end = n.start + max(grid, round(raw / grid) * grid)
    snap("quantize", d)

    groups = T.segmentation.segment_notes(
        d, beat, span_max_beats=s.get("span_max_beats", 0.25),
        beta=s.get("beta", 1.5), max_voices=s.get("max_voices", 6),
        roll_threshold_beats=s.get("roll_threshold_beats", 0.06))
    used = {id(n) for g in groups for n in g["notes"]}
    snap("segment", [n for n in d if id(n) in used])

    print("\n阶段存活：")
    prev = len(notes)
    for tag, ns in stages:
        print(f"  {tag:20s} {prev:5d} → {len(ns):5d}   (-{prev - len(ns)})")
        prev = len(ns)

    # 逐音追踪：每个原始音最后属于哪个阶段
    alive = {id(n) for n in notes}
    lost_at = {}
    for tag, ns in stages:
        now = {id(n) for n in ns}
        for n in notes:
            if id(n) in alive and id(n) not in now:
                lost_at[id(n)] = tag
        alive = now

    rows = []
    for n in notes:
        if id(n) in alive:
            continue
        rows.append({
            "stage": lost_at.get(id(n), "merge_same_pitch"),
            "pitch": n.pitch,
            "start_beat": round(n.start / beat, 3),
            "dur_beat": round((n.end - n.start) / beat, 3),
            "velocity": n.velocity,
        })

    by_stage = {}
    for r in rows:
        by_stage.setdefault(r["stage"], []).append(r)
    print("\n未进入最终乐谱的音（按阶段）：")
    for stage, items in sorted(by_stage.items(), key=lambda kv: -len(kv[1])):
        hi = sum(1 for i in items if i["pitch"] >= 69)
        print(f"  {stage:20s} {len(items):4d} 个  （其中 pitch>=69 的 {hi} 个）")

    hi_lost = [r for r in rows if r["pitch"] >= 69]
    print(f"\n高声部(>=69)未保留 {len(hi_lost)} 个，前 15 个：")
    for r in sorted(hi_lost, key=lambda r: r["start_beat"])[:15]:
        name = T.MIDI_TO_NOTE.get(r["pitch"], r["pitch"])
        print(f'  {r["stage"]:20s} {str(name):5s} @ {r["start_beat"]:7.2f} 拍  '
              f'时值 {r["dur_beat"]:5.2f} 拍  力度 {r["velocity"]}')

    if csv_path:
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=["stage", "pitch", "start_beat", "dur_beat", "velocity"])
            w.writeheader()
            w.writerows(sorted(rows, key=lambda r: (r["stage"], r["start_beat"])))
        print(f"\n[写出] {csv_path}")

    return rows


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--midi", default=None)
    ap.add_argument("--csv", default=None)
    a = ap.parse_args()
    path = a.midi or config.get()["transcription"]["midi_path"]
    run(path, a.csv)
