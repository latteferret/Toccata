"""音频起音强度辅助的回音幻影过滤。

背景：原音频里的混响/回声尾巴会被 AMT（piano_transcription 等）误识别成同音高的
反复短音符。只靠 MIDI 的力度/时值/间隔判断容易误伤真实重复音，所以这里读取原始
音频，计算**分音高频带**的谱通量作为「起音强度」，再验证那些同音高候选：

  · 候选音与前一音同音高、间隔很近 / 首尾相接
  · 候选音自己的频带（基频+泛音）没有明显起音峰值
  · 力度更低（或紧接在前音结束处）

满足条件的候选并入前一音（延长时值），而不是直接丢掉，避免长音被截短。
主环境只有 numpy，音频解码用系统 ffmpeg；找不到 ffmpeg 或音频时安全跳过。
"""
from __future__ import annotations

import shutil
import subprocess
from collections import defaultdict

import numpy as np

SR = 22050
HOP = 512
N_FFT = 1024


def load_audio_mono(path: str, sr: int = SR) -> np.ndarray:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found")
    cmd = [
        ffmpeg, "-v", "error", "-i", path,
        "-ac", "1", "-ar", str(sr), "-f", "f32le", "-",
    ]
    result = subprocess.run(cmd, capture_output=True, check=True)
    return np.frombuffer(result.stdout, dtype=np.float32).copy()


def analyze_audio(audio: np.ndarray, sr: int = SR,
                  hop: int = HOP, n_fft: int = N_FFT):
    """返回 (times, positive_spectral_flux)。预测每帧频谱正增量。"""
    if len(audio) < n_fft:
        return np.zeros(1), np.zeros((1, n_fft // 2 + 1), dtype=np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(audio, n_fft)[::hop]
    window = np.hanning(n_fft).astype(np.float32)
    spectrum = np.abs(np.fft.rfft(frames * window, axis=1))
    diff = np.diff(spectrum, axis=0, prepend=spectrum[:1])
    pos_flux = np.maximum(diff, 0).astype(np.float32)
    times = np.arange(len(pos_flux)) * hop / sr
    return times, pos_flux


def pitch_onset_at(times: np.ndarray, pos_flux: np.ndarray, t: float,
                   midi: int, n_harmonics: int = 4,
                   bins_halfwidth: int = 2, window: float = 0.04) -> float:
    """某个音高在时刻 t 附近的频带起音强度（基频+泛音的谱通量最大帧）。"""
    if len(times) == 0:
        return 0.0
    sr = SR
    n_fft = N_FFT
    f0 = 440.0 * 2 ** ((midi - 69) / 12.0)
    bins = []
    for h in range(1, n_harmonics + 1):
        k = int(round(f0 * h * n_fft / sr))
        bins.extend(range(max(0, k - bins_halfwidth),
                          min(pos_flux.shape[1], k + bins_halfwidth + 1)))
    if not bins:
        return 0.0
    lo = max(0, int(np.searchsorted(times, t - window)))
    hi = min(len(times), int(np.searchsorted(times, t + window)) + 1)
    if hi <= lo:
        return 0.0
    return float(pos_flux[lo:hi][:, bins].sum(axis=1).max())


def filter_reverb_notes(notes: list,
                        audio_path: str,
                        window_sec: float = 1.5,
                        onset_ratio: float = 0.35,
                        velocity_ratio: float = 0.85,
                        contiguous_gap_sec: float = 0.05,
                        fragment_max_sec: float = 0.5,
                        fragment_velocity_ratio: float = 0.9,
                        debug: bool = False) -> list:
    """按音高分组，合并疑似回音/碎片进前一个音。

    返回过滤后的 note 对象列表（会修改前一个音对象的 end）。
    """
    if not notes or not audio_path:
        return notes

    try:
        audio = load_audio_mono(audio_path)
        times, pos_flux = analyze_audio(audio)
    except Exception as exc:
        if debug:
            print(f"[回音过滤] 跳过（无法读取音频）: {exc}")
        return notes

    by_pitch = defaultdict(list)
    for n in notes:
        by_pitch[n.pitch].append(n)

    result = []
    removed = 0
    for pitch, arr in by_pitch.items():
        arr.sort(key=lambda n: n.start)
        anchor = arr[0]
        anchor_onset = pitch_onset_at(times, pos_flux, anchor.start, pitch)
        kept = [anchor]
        for note in arr[1:]:
            cand_onset = pitch_onset_at(times, pos_flux, note.start, pitch)
            gap = note.start - anchor.end
            close = gap <= window_sec
            weak_onset = cand_onset <= anchor_onset * onset_ratio
            weaker = note.velocity <= anchor.velocity * velocity_ratio
            contiguous = gap <= contiguous_gap_sec
            short_fragment = (note.end - note.start) <= fragment_max_sec
            softer = note.velocity <= anchor.velocity * fragment_velocity_ratio

            # 首尾相接且没有明显起音 / 很短 / 力度更低 → 同一长音被拆碎，直接并入
            if contiguous and (weak_onset or short_fragment or softer):
                anchor.end = max(anchor.end, note.end)
                removed += 1
                continue
            # 断开一小段但力度明显下降且起音很弱 → 回音尾巴
            if close and weaker and weak_onset:
                anchor.end = max(anchor.end, note.end)
                removed += 1
                continue

            kept.append(note)
            anchor = note
            anchor_onset = cand_onset

        result.extend(kept)

    if debug:
        print(f"[回音过滤] {len(notes)} → {len(result)}（合并 {removed} 个回音/碎片）")
    return result
