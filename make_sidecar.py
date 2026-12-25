"""为已有乐谱批量生成"原始 MIDI 旁挂数据"（scores/xxx.source.json）。

编辑器里的「解析对照」依赖这个文件；它记录的是**未经降噪的原始音符**。

用法：
    python make_sidecar.py --all                       # 按文件名匹配 midis/
    python make_sidecar.py --score scores/a.json --midi midis/a.mid
"""
from __future__ import annotations

import argparse
import json
import pathlib

import transcription as T

ROOT = pathlib.Path(__file__).resolve().parent


def guess_midi(score_path: pathlib.Path):
    stem = score_path.stem
    for midi in sorted((ROOT / "midis").glob("*.mid*")):
        if midi.stem == stem:
            return midi
    # 退一步：文件名互相包含也算（例如 "Call of Silence [钢琴]"）
    for midi in sorted((ROOT / "midis").glob("*.mid*")):
        if midi.stem in stem or stem in midi.stem:
            return midi
    return None


def build(score_path: pathlib.Path, midi_path: pathlib.Path):
    data = json.loads(score_path.read_text(encoding="utf-8"))
    bpm = float(data.get("bpm", 120.0))
    beat = 60.0 / bpm
    out = T.write_source_sidecar(str(midi_path), str(score_path), bpm, beat)
    n = len(json.loads(pathlib.Path(out).read_text(encoding="utf-8"))["notes"])
    print(f"[写出] {out}  ({n} 个原始音符)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--score")
    ap.add_argument("--midi")
    a = ap.parse_args()

    if a.score:
        midi = pathlib.Path(a.midi) if a.midi else guess_midi(pathlib.Path(a.score))
        if not midi or not midi.exists():
            raise SystemExit(f"找不到对应的 MIDI：{a.score}")
        build(pathlib.Path(a.score), midi)
        return

    if not a.all:
        raise SystemExit("需要 --all 或 --score")

    scores = sorted((ROOT / "scores").glob("*.json"))
    for score in scores:
        if score.name.endswith((".source.json", ".edits.json")):
            continue
        if (ROOT / "scores" / (score.stem + ".source.json")).exists():
            print(f"[跳过] {score.name}（已有旁挂）")
            continue
        midi = guess_midi(score)
        if not midi:
            print(f"[跳过] {score.name}（没有匹配的 MIDI，可用 --score/--midi 手动指定）")
            continue
        build(score, midi)


if __name__ == "__main__":
    main()
