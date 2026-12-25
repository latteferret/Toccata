"""把乐谱或 MIDI 渲染成 WAV（离线，不占用声卡）。

用途：你 Fedora 上没装 MIDI 播放器也没关系——同一套 FluidSynth 引擎、
同一个 SoundFont，把「原始 MIDI」和「生成的乐谱」分别渲染成 WAV，
直接 A/B 对比就能听出到底丢了什么。

用法：
    # 原始 MIDI
    python render.py --midi "midis/Call of Silence [钢琴].mid" -o /tmp/source.wav

    # 生成的乐谱（按乐谱里记录的原始时间轴摆放）
    python render.py --score "scores/Call of Silence [钢琴].json" -o /tmp/score.wav

两者用同一个 SF2、同一个音色的对比才有意义。
"""
from __future__ import annotations

import argparse
import json
import wave

import numpy as np

import config


def _load_score_events(path: str, release: float = 1.0):
    """乐谱 JSON → [(start_sec, end_sec, pitch, velocity)]"""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    score = data["score"] if isinstance(data, dict) else data
    bpm = float(data.get("bpm", 120.0)) if isinstance(data, dict) else 120.0
    spb = 60.0 / bpm

    from toccata import note_to_midi
    events = []
    for item in score:
        if item.get("type") == "phrase_break":
            continue
        start = float(item.get("start", 0.0)) * spb
        base_dur = float(item.get("duration", 1.0)) * spb * release
        base_vel = int(item.get("velocity", 100))
        vels = item.get("velocities") or []
        durs = item.get("durations") or []
        for i, name in enumerate(item.get("notes", [])):
            if name == "R":
                continue
            pitch = note_to_midi(name)
            if pitch is None:
                continue
            # 优先用每个音自己的力度/时值（新格式），否则退回整组的值
            vel = int(vels[i]) if i < len(vels) else base_vel
            dur = float(durs[i]) * spb * release if i < len(durs) else base_dur
            events.append((start, start + dur, pitch, vel))
    return events, bpm


def _load_midi_events(path: str):
    """MIDI → [(start_sec, end_sec, pitch, velocity)]"""
    import pretty_midi
    midi = pretty_midi.PrettyMIDI(path)
    _times, tempos = midi.get_tempo_changes()
    bpm = float(tempos[0]) if len(tempos) else 120.0
    events = []
    for inst in midi.instruments:
        if inst.is_drum:
            continue
        for n in inst.notes:
            events.append((float(n.start), float(n.end), int(n.pitch), int(n.velocity)))
    return events, bpm


def render(events, sf2_path: str, sr: int = 44100, gain: float = 0.8,
           tail_sec: float = 2.0):
    import fluidsynth

    fs = fluidsynth.Synth(gain=gain, samplerate=sr)      # 不 start()：纯离线
    sfid = fs.sfload(sf2_path)
    if sfid == -1:
        raise FileNotFoundError(f"SF2 加载失败: {sf2_path}")
    fs.program_select(0, sfid, 0, 0)

    # 合并时间轴：每个事件产生 noteon / noteoff 两个动作
    actions = []
    for start, end, pitch, vel in events:
        actions.append((start, 0, pitch, vel))          # 0 = on
        actions.append((max(end, start + 0.02), 1, pitch, vel))  # 1 = off
    actions.sort(key=lambda a: (a[0], a[1]))

    total = (max(a[0] for a in actions) if actions else 0.0) + tail_sec
    out = []
    now = 0.0
    idx = 0
    while now < total:
        next_t = actions[idx][0] if idx < len(actions) else total
        step = min(0.05, max(0.0, next_t - now))
        if step > 0:
            out.append(fs.get_samples(int(round(step * sr))))
            now += step
        while idx < len(actions) and actions[idx][0] <= now + 1e-9:
            _, kind, pitch, vel = actions[idx]
            if kind == 0:
                fs.noteon(0, pitch, vel)
            else:
                fs.noteoff(0, pitch)
            idx += 1
        if idx >= len(actions) and now >= total - 1e-9:
            break

    fs.delete()
    if not out:
        return np.zeros(0, dtype=np.int16)
    return np.concatenate(out)


def write_wav(path: str, samples: np.ndarray, sr: int = 44100):
    with wave.open(path, "wb") as w:
        w.setnchannels(2)          # pyfluidsynth 输出交错立体声
        w.setsampwidth(2)          # int16
        w.setframerate(sr)
        w.writeframes(samples.astype(np.int16).tobytes())


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--midi", help="原始 MIDI 文件")
    src.add_argument("--score", help="乐谱 JSON 文件")
    ap.add_argument("-o", "--output", required=True)
    ap.add_argument("--sf2", default=None)
    ap.add_argument("--release", type=float, default=1.0,
                    help="时值倍率（1.0 = 按乐谱时值；播放器默认 1.8）")
    a = ap.parse_args()

    cfg = config.get()["player"]
    sf2 = a.sf2 or cfg["sf2_path"]

    if a.midi:
        events, bpm = _load_midi_events(a.midi)
        label = a.midi
    else:
        events, bpm = _load_score_events(a.score, release=a.release)
        label = a.score

    print(f"[渲染] {label}  bpm={bpm:g}  事件 {len(events)}  sf2={sf2}")
    samples = render(events, sf2, gain=float(cfg.get("gain", 0.8)))
    write_wav(a.output, samples)
    print(f"[写出] {a.output}  {len(samples)//2/44100:.1f}s")
