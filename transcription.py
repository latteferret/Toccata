import pretty_midi
import json
import pathlib
from copy import deepcopy
from toccata import  MIDI_TO_NOTE
import config
import segmentation
import voices

def quantize_to_grid(value_sec: float,
                     beat_duration: float,
                     subdivisions: int = 16,
                     minimum: bool = True) -> float:
    grid = beat_duration / subdivisions
    quatized = round(value_sec / grid) * grid
    return max(grid, quatized) if minimum else max(0.0, quatized)

def filter_noise(notes: list,
                 min_duration: float = 0.05,
                 min_velocity: int = 50,
                 use_pitch_weighted_floor: bool = True,
                 long_note_sec: float = 0.5,
                 long_note_velocity_ratio: float = 0.6,
                 long_note_min_velocity: float = 18.0,
                 long_note_hard_sec: float = 1.0) -> list:
    """噪声的特征是"短且弱"，不是"弱"。

    AI 转谱产生的伪音符几乎都很短（几毫秒到几十毫秒）；
    而钢琴的弱奏旋律可以又长又轻（力度 45、持续 2 拍）。
    只按力度判决会把整条 pp 旋律线删掉，所以这里给长音一个豁免：
    长音只要不是弱到离谱（默认低于下限的 60%），就保留。
    """
    def pitch_floor(pitch: int) -> int:
        if not use_pitch_weighted_floor:
            return min_velocity
        if pitch < 48:  # C1~B2
            return 60
        elif pitch < 60:  # C3~B3
            return 55
        elif pitch < 84:  # C4~B5
            return min_velocity  # 使用传入值（默认50）
        else:  # C6+
            return 40

    kept = []
    for n in notes:
        dur = n.end - n.start
        if dur < min_duration:
            continue
        floor = pitch_floor(n.pitch)
        if n.velocity >= floor:
            kept.append(n)
        elif dur >= long_note_hard_sec and n.velocity >= long_note_min_velocity:
            # 超长音（默认 ≥1 秒）：持续这么久只能是真音符，弱到也能保留
            kept.append(n)
        elif dur >= long_note_sec and n.velocity >= floor * long_note_velocity_ratio:
            # 长而轻：弱奏/延音，是真音符。
            # 注意下限取 min()：低音区的 floor 是 60，按比例算要 36，
            # 但真实的弱奏低音可以低到 22~30（延音踏板下的低音持续音）。
            # 长音本身已经是"不是噪声"的强证据，不该再被音区门槛二次惩罚。
            kept.append(n)
    return kept

def remove_decay_ghosts(
        notes: list,
        decay_window_sec: float = 2.0,
        velocity_drop_ratio: float = 0.60,
        min_velocity_abs: int = 40,
        extend_duration: bool = False,
        ghost_max_gap_sec: float = 0.05,
) -> list:
    # decay_window_sec:     attenuation window: piano bass range be adjusted to 3.0 for a slower decay.
    # velocity_drop_ratio:  relative  attenuation ratio: 0.75 means that it is considered a phantom only when it drops below 75%.
    # min_velocity_abs:     absolute minimum effort: uncondition delete if below this value.
    # extend_duration:      幻影是否把锚点音的时值拖到幻影结束。默认关闭：
    #                       开启会把长音拉成几十拍（实测最长 35 拍），时值失真。
    #                       尾音长度交给播放层的 release_multiplier 处理更合适。
    # ghost_max_gap_sec:    判定幻影的时间连续性阈值。
    #                       幻影是同一个键的衰减尾巴，必然紧接前音；
    #                       与前音结束处断开超过这个值（默认 50ms）就是重新触键，不能删。
    #
    # 乐理依据：
    #   同一音高的两次发声只有两种可能——「同一个音在衰减」或「重新弹了一次」。
    #   区分它们最可靠的信号不是力度，而是**时间连续性**：
    #   衰减尾巴与前音首尾相接（甚至重叠），重复触键必然有一个可听见的间隙。

    from collections import defaultdict

    by_pitch = defaultdict(list)
    for note in notes:
        by_pitch[note.pitch].append(note)

    keep = set()

    for pitch, pitch_notes in by_pitch.items():
        pitch_notes.sort(key=lambda n: n.start)
        cluster_anchor = None

        for note in pitch_notes:
            if cluster_anchor is None:
                keep.add(id(note))
                cluster_anchor = note
                continue

            time_gap = note.start - cluster_anchor.start

            if time_gap > decay_window_sec:
                # exceeding the decay window:treated as a brand new keystroke.

                keep.add(id(note))
                cluster_anchor = note
                continue

            # 时间上断开了 → 这是一次重新触键，不是衰减尾巴
            overlap_gap = note.start - cluster_anchor.end
            if overlap_gap > ghost_max_gap_sec:
                keep.add(id(note))
                cluster_anchor = note
                continue

            # 与锚点相连：再看力度。必须满足相对衰减（或极弱），才算幻影。
            # 绝对下限只用于"短音"：短而弱的才可能是模型噪声；
            # 长音即使很轻也可能是弱奏真音符，只按相对衰减判断。
            note_dur = note.end - note.start
            is_ghost = note.velocity < cluster_anchor.velocity * velocity_drop_ratio
            if not is_ghost and note_dur < 0.25 and note.velocity < min_velocity_abs:
                is_ghost = True

            if is_ghost:
                # 幻影：默认直接丢弃，不改变锚点音的时值。
                # 打开 extend_duration 时保留旧行为（把锚点拉到幻影结束）。
                if extend_duration and note.end > cluster_anchor.end:
                    cluster_anchor.end = note.end
                # cluster_anchor dunot update, continue to use the first real keystroke as the benchmark.
            else:
                # sufficient intensity, considered as real note, initiate new cluster.
                keep.add(id(note))
                cluster_anchor = note

    return [n for n in notes if id(n) in keep]

def merge_same_pitch_clusters(notes: list,
                               max_gap_sec: float = 0.25,
                               max_total_sec: float | None = None) -> list:
    """粘合同音高的碎片（Basic Pitch 会把一个持续音拆成多段）。

    max_total_sec: 粘合后的总时长上限（秒）。不设上限时会链式延伸：
    十几个碎片能串成一个二十多拍的"音"，时值严重失真。
    """
    from collections import defaultdict

    by_pitch = defaultdict(list)
    for note in notes:
        by_pitch[note.pitch].append(note)

    result = []
    for pitch, pitch_notes in by_pitch.items():
        pitch_notes.sort(key=lambda n: n.start)
        merged = [pitch_notes[0]]

        for note in pitch_notes[1:]:
            prev = merged[-1]
            gap = note.start - prev.end  # 上一个结束到这个开始的间隙
            merged_end = max(prev.end, note.end)
            too_long = (max_total_sec is not None
                        and (merged_end - prev.start) > max_total_sec)

            if gap <= max_gap_sec and not too_long:
                # 间隙极小：粘合，取较大 velocity，end 延伸到最晚
                prev.end = merged_end
                prev.velocity = max(prev.velocity, note.velocity)
            else:
                merged.append(note)

        result.extend(merged)

    return result

def separate_voices(notes:list,
                   split_pitch: int = 60,
                   mode: str = "both") -> list:
    if mode == "treble":
        return [n for n in notes if n.pitch >= split_pitch]
    elif mode == "bass":
        return [n for n in notes if n.pitch < split_pitch]
    return notes

def group_into_chords(notes: list, tolerance_beats: float = 0.1) -> list:
    if not notes:
        return []
    sorted_notes = sorted(notes, key=lambda n: n.start)
    group, current = [], [sorted_notes[0]]
    for note in sorted_notes[1:]:
        if note.start - current[0].start <= tolerance_beats:
            current.append(note)
        else:
            group.append(current)
            current = [note]
    group.append(current)
    return group

def _group_notes(item):
    """兼容两种分组表示：旧的是 list[note]，新的是 {"notes": list[note], ...}"""
    return item["notes"] if isinstance(item, dict) else item


def insert_rests_quantized(chord_groups: list,
                           beats_duration: float,
                           subdivisions: int = 16,
                           rest_threshold_beats: float = 0.25) -> list:
    result = []
    for i, group in enumerate(chord_groups):
        result.append(group)
        if i < len(chord_groups) - 1:
            group_end  = max(n.end for n in _group_notes(group))
            next_start = min(n.start for n in _group_notes(chord_groups[i + 1]))
            gap_sec    = next_start - group_end
            if gap_sec > rest_threshold_beats * beats_duration:
                q_gap = quantize_to_grid(gap_sec, beats_duration, subdivisions)
                result.append({"rest":True,
                               "start_sec": group_end,
                               "duration_beats": round(q_gap / beats_duration, 3)})
    return result

def midi_to_score_quantized(
        midi_path: str,
        output_path: str,

        voice_mode:str = "both",
        split_pitch: int = 60,

        subdivisions: int = 16,
        chord_tolerance_beats: float = 0.12,
        rest_threshold_beats: float = 0.25,

        min_duration_sec: float = 0.05,
        min_velocity: int = 50,
        use_pitch_weighted_floor: bool = True,
        velocity_normalize: bool = True,
        velocity_normalize_target: float = 80.0,
        noise_long_note_sec: float = 0.5,
        noise_long_note_velocity_ratio: float = 0.6,
        noise_long_note_min_velocity: float = 18.0,
        noise_long_note_hard_sec: float = 1.0,

        remove_ghosts: bool = True,
        decay_window_sec: float = 2.0,
        velocity_drop_ratio: float = 0.6,
        min_velocity_abs = 40,
        merge_same_pitch: bool = True,
        audio_path: str = "",
        remove_reverb_ghosts: bool = False,
        reverb_window_sec: float = 1.5,
        reverb_onset_ratio: float = 0.35,
        reverb_velocity_ratio: float = 0.85,
        reverb_contiguous_gap_sec: float = 0.05,
        reverb_fragment_max_sec: float = 0.5,
        reverb_fragment_velocity_ratio: float = 0.9,
        max_gap_sec: float = 0.25,
        ghost_extends_duration: bool = False,
        ghost_max_gap_sec: float = 0.05,
        max_merged_duration_beats: float = 8.0,

        use_tracks: bool = True,
        use_voice_split: bool = False,
        melody_beta: float = 0.6,
        melody_span_beats: float = 0.125,
        merge_window_beats: float = 0.125,

        use_dp_segment: bool = True,
        span_max_beats: float = 0.25,
        segment_beta: float = 1.5,
        max_voices: int = 6,
        roll_threshold_beats: float = 0.06,
        span_max_sec: float = 0.0,
        harmonic_span_beats: float = 0.0,
        max_pitch_classes: int = 4,
        harmonic_note_max_sec: float = 0.6,

        debug: bool = True
):
    midi = pretty_midi.PrettyMIDI(midi_path)

    # 1. get the bpm
    tempo_change_times, tempos = midi.get_tempo_changes()
    bpm = float(tempos[0]) if len(tempos) > 0 else 120.0
    beat_duration = 60.0 / bpm

    if debug:
        print(f"[量化] 检测 BPM: {bpm:.1f}  →  一拍 = {beat_duration:.4f}s")
        print(f"[量化] 十六分音符网格 = {beat_duration / subdivisions * 1000:.1f}ms")

    # 2. combine the percussion
    # 顺便给每个音打上"轨号"：多轨 MIDI（例如钢琴谱的右手/左手、四声部合唱）
    # 的轨信息本身就是可靠的声部划分，比任何推断算法都准。
    all_notes = []
    n_tracks = 0
    for ti, inst in enumerate(midi.instruments):
        if inst.is_drum:
            continue
        for n in inst.notes:
            n.track = ti
            all_notes.append(n)
        if inst.notes:
            n_tracks += 1

    if debug:
        print(f"[过滤前] 总音符数: {len(all_notes)}")

    # ★ 力度归一化：不同 AMT 模型的力度标尺不同（ai-midi 中位 ~74，
    # piano_transcription 中位 ~57），而过滤阈值是绝对值。
    # 按"全曲力度中位数 → target"缩放，让阈值跨模型可比。
    if velocity_normalize and all_notes:
        import numpy as _np
        vs = _np.array([n.velocity for n in all_notes], dtype=float)
        med = float(_np.median(vs))
        if med > 0:
            scale = velocity_normalize_target / med
            for n in all_notes:
                n.velocity = int(max(1, min(127, round(n.velocity * scale))))
            if debug:
                print(f"[力度归一化] 中位 {med:.0f} → {velocity_normalize_target:.0f} (×{scale:.2f})")

    # 3. filter out noise
    all_notes = filter_noise(all_notes,
                             min_duration_sec,
                             min_velocity,
                             use_pitch_weighted_floor=use_pitch_weighted_floor,
                             long_note_sec=noise_long_note_sec,
                             long_note_velocity_ratio=noise_long_note_velocity_ratio,
                             long_note_min_velocity=noise_long_note_min_velocity,
                             long_note_hard_sec=noise_long_note_hard_sec)

    if debug:
        print(f"[过滤后] 总音符数: {len(all_notes)}")

    if remove_ghosts:
        before = len(all_notes)
        all_notes = remove_decay_ghosts(
            all_notes,
            decay_window_sec,
            velocity_drop_ratio,
            min_velocity_abs,
            extend_duration=ghost_extends_duration,
            ghost_max_gap_sec=ghost_max_gap_sec,
        )
        if debug:
            print(f"[幻影清除] {before} → {len(all_notes)} 个音符 "
                  f"(删除 {before - len(all_notes)} 个衰减幻影)")
    elif debug:
        print(f"[幻影清除] 已关闭，保留 {len(all_notes)} 个音符")

    if merge_same_pitch:
        before = len(all_notes)
        all_notes = merge_same_pitch_clusters(
            all_notes, max_gap_sec,
            max_total_sec=max_merged_duration_beats * beat_duration,
        )
        if debug:
            print(f"[同音高粘合] {before} → {len(all_notes)}（合并 {before - len(all_notes)} 个碎片，"
                  f"单音上限 {max_merged_duration_beats:g} 拍）")
    elif debug:
        print(f"[同音高粘合] 已关闭，保留 {len(all_notes)} 个音符")

    # 回音幻影过滤：需要原始音频，按音高频带起音强度验证。
    # 放在同音粘合之后、声部拆分/量化之前，此时 note.start/end 仍是秒，能直接对音频。
    if remove_reverb_ghosts and audio_path:
        try:
            import audio_onsets
            before = len(all_notes)
            all_notes = audio_onsets.filter_reverb_notes(
                all_notes, audio_path,
                window_sec=reverb_window_sec,
                onset_ratio=reverb_onset_ratio,
                velocity_ratio=reverb_velocity_ratio,
                contiguous_gap_sec=reverb_contiguous_gap_sec,
                fragment_max_sec=reverb_fragment_max_sec,
                fragment_velocity_ratio=reverb_fragment_velocity_ratio,
                debug=debug,
            )
            if debug:
                print(f"[回音过滤] {before} → {len(all_notes)} 个音符")
        except Exception as e:
            if debug:
                print(f"[回音过滤] 跳过（出错）: {type(e).__name__}: {e}")

    # 4. vocal separation
    all_notes = separate_voices(all_notes, split_pitch, voice_mode)

    if debug:
        print(f"[声部({voice_mode})] 音符数: {len(all_notes)}")

    # 5. quantitative alignment
    grid = beat_duration / subdivisions
    for note in all_notes:
        # ★ 先取原始时值，再改写 start；否则吸附位移会被算进时值里
        raw_dur = note.end - note.start
        note.start = quantize_to_grid(note.start, beat_duration, subdivisions, minimum=False)
        # at least one grid length should be retained
        q_dur = max(grid, round(raw_dur / grid) * grid)
        note.end = note.start + q_dur

    # span 表达的是"多近的两个起音听成同一个动作"，本质是时间量（约 100~200ms），
    # 不应该用拍——60 BPM 时 0.25 拍是 250ms，120 BPM 时只有 125ms，同一份配置含义不同。
    if span_max_sec > 0:
        span_max_beats = span_max_sec / beat_duration

    # 6. group into one-press events
    tol_sec = chord_tolerance_beats * beat_duration

    def _segment(ns, span_b, beta_v):
        return segmentation.segment_notes(
            ns, beat_duration,
            span_max_beats=span_b,
            beta=beta_v,
            max_voices=max_voices,
            roll_threshold_beats=roll_threshold_beats,
            harmonic_span_beats=harmonic_span_beats,
            max_pitch_classes=max_pitch_classes,
            harmonic_note_max_sec=harmonic_note_max_sec,
        )

    if use_tracks and n_tracks > 1:
        # 多轨 MIDI：轨 = 声部，这是最可靠的划分，不用推断
        per_track = {}
        for n in all_notes:
            per_track.setdefault(getattr(n, "track", 0), []).append(n)
        segs = []
        for ti, ns in sorted(per_track.items()):
            seg = _segment(ns, span_max_beats, segment_beta)
            segs.extend(seg)
        chord_groups = voices.merge_groups(
            segs, window_beats=merge_window_beats,
            max_voices=max_voices, roll_threshold_beats=roll_threshold_beats,
        )
        if debug:
            chords = sum(1 for g in chord_groups if len(g["notes"]) > 1)
            rolls = sum(1 for g in chord_groups if g["roll"])
            print(f"[多轨] {n_tracks} 条轨 → {len(chord_groups)} 击 "
                  f"(和弦 {chords}，滚奏 {rolls})")
    elif use_voice_split:
        parts = voices.split_voices(all_notes, beat_duration)
        seg_melody = segmentation.segment_notes(
            parts["melody"], beat_duration,
            span_max_beats=melody_span_beats,
            beta=melody_beta,
            max_voices=max_voices,
            roll_threshold_beats=roll_threshold_beats,
            harmonic_span_beats=harmonic_span_beats,
            max_pitch_classes=max_pitch_classes,
            harmonic_note_max_sec=harmonic_note_max_sec,
        )
        accomp = parts["bass"] + parts["inner"]
        seg_accomp = segmentation.segment_notes(
            accomp, beat_duration,
            span_max_beats=span_max_beats,
            beta=segment_beta,
            max_voices=max_voices,
            roll_threshold_beats=roll_threshold_beats,
            harmonic_span_beats=harmonic_span_beats,
            max_pitch_classes=max_pitch_classes,
            harmonic_note_max_sec=harmonic_note_max_sec,
        )
        chord_groups = voices.merge_groups(
            seg_melody + seg_accomp,
            window_beats=merge_window_beats,
            max_voices=max_voices,
            roll_threshold_beats=roll_threshold_beats,
        )
        if debug:
            chords = sum(1 for g in chord_groups if len(g["notes"]) > 1)
            rolls = sum(1 for g in chord_groups if g["roll"])
            print(f"[声部] 旋律 {len(parts['melody'])} / 低音 {len(parts['bass'])} / "
                  f"内声部 {len(parts['inner'])}")
            print(f"[分段 DP] {len(all_notes)} 音 → {len(chord_groups)} 击 "
                  f"(和弦 {chords}，滚奏 {rolls}；旋律 {len(seg_melody)} 击 / "
                  f"伴奏 {len(seg_accomp)} 击)")
    elif use_dp_segment:
        chord_groups = segmentation.segment_notes(
            all_notes, beat_duration,
            span_max_beats=span_max_beats,
            beta=segment_beta,
            max_voices=max_voices,
            roll_threshold_beats=roll_threshold_beats,
            harmonic_span_beats=harmonic_span_beats,
            max_pitch_classes=max_pitch_classes,
            harmonic_note_max_sec=harmonic_note_max_sec,
        )
        if debug:
            chords = sum(1 for g in chord_groups if len(g["notes"]) > 1)
            rolls = sum(1 for g in chord_groups if g["roll"])
            print(f"[分段 DP] {len(all_notes)} 音 → {len(chord_groups)} 击 "
                  f"(和弦 {chords}，滚奏 {rolls}，"
                  f"span≤{span_max_beats:g}拍 beta={segment_beta:g})")
    else:
        chord_groups = [{"notes": g, "order": g, "roll": False, "span_beats": 0.0}
                        for g in group_into_chords(all_notes, tol_sec)]

    # 7. insert quantitative rest
    events = insert_rests_quantized(
        chord_groups, beat_duration, subdivisions, rest_threshold_beats
    )

    # 8. build score list
    score = []
    unknown = set()

    for item in events:
        if isinstance(item, dict) and item.get("rest"):
            score.append({
                "notes": ["R"],
                "start": round(item.get("start_sec", 0.0) / beat_duration, 3),
                "duration": item["duration_beats"]
            })
            continue

        group = _group_notes(item)
        ordered = item.get("order", group) if isinstance(item, dict) else group
        is_roll = bool(item.get("roll")) if isinstance(item, dict) else False

        start_beats = round(min(n.start for n in group) / beat_duration, 3)
        names = []
        for note in ordered:                      # 滚奏要保留起音顺序
            name = MIDI_TO_NOTE.get(note.pitch, f"UNK{note.pitch}")
            if name.startswith("UNK"):
                unknown.add(note.pitch)
            names.append(name)

        raw_dur = max(n.end - n.start for n in group)
        dur_beats = round(raw_dur / beat_duration, 3)

        # ★ velocity：取组内最大值，映射到 1~127
        velocity = min(127, max(1, max(n.velocity for n in group)))

        entry = {
            "notes": names,
            "start": start_beats,
            "duration": dur_beats,
            "velocity": velocity
        }

        # ★ 保留每个音自己的力度与时值。
        # 一个和弦里各声部的力度可以差 40 以上（弱奏的旋律 vs 强奏的伴奏），
        # 时值也能差一两秒；只存一个"最大值"会把表现力抹平，听起来就没"灵魂"。
        # 为了兼容旧播放器，只在确实有差异时才写这两个数组。
        vels = [min(127, max(1, int(n.velocity))) for n in ordered]
        durs = [round((n.end - n.start) / beat_duration, 3) for n in ordered]
        if len(set(vels)) > 1:
            entry["velocities"] = vels
        if len(set(durs)) > 1:
            entry["durations"] = durs

        if is_roll:
            entry["roll"] = True
        score.append(entry)

    # 9. output
    output = {"bpm": round(bpm, 2), "score": score}
    with open(output_path, "w", encoding="utf-8") as f:
        # 元数据单独一行，score 数组每条一行（便于阅读）
        f.write('{\n')
        f.write(f'  "bpm": {round(bpm, 2)},\n')
        f.write('  "score": [\n')
        for i, item in enumerate(score):
            comma = "," if i < len(score) - 1 else ""
            f.write(f'    {json.dumps(item, ensure_ascii=False)}{comma}\n')
        f.write('  ]\n}\n')

    if debug:
        chords = sum(1 for s in score if len(s["notes"]) > 1)
        rests = sum(1 for s in score if s["notes"] == ["R"])
        print(f"\n[完成] {len(score)} 个事件 → {output_path}")
        print(f"  单音:{len(score) - chords - rests}  和弦:{chords}  休止:{rests}")
        if unknown:
            print(f"  未识别音高:{sorted(unknown)}")

    return bpm

def merge_consecutive_same_notes(score: list, short_rest_threshold: float = 0.25) -> list:
    if not score:
        return score

    result = [deepcopy(score[0])]

    for curr in score[1:]:
        prev = result[-1]

        # 情况1：穿透短休止
        if (prev["notes"] == ["R"]
                and prev.get("type") != "phrase_break"
                and prev["duration"] < short_rest_threshold
                and len(result) >= 2):
            anchor = result[-2]
            if anchor["notes"] != ["R"]:
                anchor_set = set(anchor["notes"])
                curr_set = set(curr["notes"])
                if anchor_set == curr_set:
                    anchor["duration"] = round(
                        anchor["duration"] + prev["duration"] + curr["duration"], 3)
                    # velocity 取较大值
                    anchor["velocity"] = max(
                        anchor.get("velocity", 80), curr.get("velocity", 80))
                    result.pop()
                    continue
                if anchor_set.issubset(curr_set) and len(curr_set - anchor_set) <= 2:
                    anchor["notes"] = sorted(curr_set)
                    anchor["duration"] = round(max(anchor["duration"], curr["duration"]), 3)
                    anchor["velocity"] = max(anchor.get("velocity", 80), curr.get("velocity", 80))
                    result.pop()
                    continue
                if curr_set.issubset(anchor_set) and len(anchor_set - curr_set) <= 2:
                    anchor["duration"] = round(
                        anchor["duration"] + prev["duration"] + curr["duration"], 3)
                    result.pop()
                    continue

        # 情况2：直接相邻音符
        if prev["notes"] != ["R"] and curr["notes"] != ["R"]:
            prev_set = set(prev["notes"])
            curr_set = set(curr["notes"])
            if prev_set == curr_set:
                prev["duration"] = round(prev["duration"] + curr["duration"], 3)
                prev["velocity"] = max(prev.get("velocity", 80), curr.get("velocity", 80))
                continue
            if prev_set.issubset(curr_set) and len(curr_set - prev_set) <= 2:
                prev["notes"] = sorted(curr_set)
                prev["duration"] = round(max(prev["duration"], curr["duration"]), 3)
                prev["velocity"] = max(prev.get("velocity", 80), curr.get("velocity", 80))
                continue
            if curr_set.issubset(prev_set) and len(prev_set - curr_set) <= 2:
                prev["duration"] = round(prev["duration"] + curr["duration"], 3)
                continue

        result.append(deepcopy(curr))
    return result

def classify_and_clean_rests(
    score: list,
    short_rest_threshold: float = 0.5,
    long_rest_threshold: float = 2.0,
) -> list:
    result = []
    for item in score:
        if item["notes"] != ["R"]:
            result.append(item)
            continue
        dur = item["duration"]
        if dur < short_rest_threshold:
            if result and result[-1]["notes"] != ["R"]:
                result[-1]["duration"] = round(
                    result[-1]["duration"] + dur, 3
                )
            continue
        elif dur > long_rest_threshold:
            result.append({
                "notes": ["R"],
                "duration": dur,
                "type": "phrase_break"
            })
        else:
            result.append(item)
    return result

def normalize_score(
        score: list,
        merge_duplicates: bool = True,
        short_rest_threshold: float = 0.5,
        long_rest_threshold: float = 2.0,
        min_note_duration: float = 0.2,
        debug: bool = True
) -> list:
    original_len = len(score)
    positional = any("start" in s for s in score)

    # 1. filter the short notes
    score = [
        s for s in score
        if s["notes"] == ["R"] or s["duration"] >= min_note_duration
    ]

    if positional:
        result = []
        for item in sorted(score, key=lambda s: s.get("start", 0)):
            if item["notes"] == ["R"]:
                if item["duration"] > long_rest_threshold:
                    rest = deepcopy(item)
                    rest["type"] = "phrase_break"
                    result.append(rest)
                continue
            result.append(deepcopy(item))
        if debug:
            pb = sum(1 for s in result if s.get("type") == "phrase_break")
            notes = sum(1 for s in result if s["notes"] != ["R"])
            print(f"[normalize] {original_len} -> {len(result)}")
            print(f"notes/chord:{notes} phrase:{pb} positional:start preserved")
        return result

    # 2. classify and clean rests
    score = classify_and_clean_rests(score, short_rest_threshold, long_rest_threshold)

    # 3. merge the same notes
    if merge_duplicates:
        score = merge_consecutive_same_notes(score, short_rest_threshold)

    # 4. clean rest again
    score = classify_and_clean_rests(score, short_rest_threshold, long_rest_threshold)

    if debug:
        pb = sum(1 for s in score if s.get("type") == "phrase_break")
        rests = sum(1 for s in score if s["notes"] != ["R"] and s.get("type") != "phrase_break")
        notes = sum(1 for s in score if s["notes"] != ["R"])
        print(f"[normalize] {original_len} -> {len(score)}")
        print(f"notes/chord:{notes} rest:{rests} phrase:{pb}")
    return score

def write_source_sidecar(midi_path: str, score_path: str, bpm: float,
                         beat_duration: float) -> str:
    """把「原始 MIDI 的全部音符」写成旁挂文件，供编辑器对照。

    为什么要单独一份：乐谱是**降噪、合并、分段之后**的结果，编辑器里看不到
    被过滤掉的音。把原始音符按拍对齐后放到 score 旁边，前端就能在播放线附近
    显示"原曲这里其实有这些音"，用户点一下就补回来。

    输出：scores/xxx.source.json
    """
    import os
    import pretty_midi

    midi = pretty_midi.PrettyMIDI(midi_path)
    notes = []
    for ti, inst in enumerate(midi.instruments):
        if inst.is_drum:
            continue
        for n in inst.notes:
            notes.append({
                "start": round(n.start / beat_duration, 3),
                "duration": round((n.end - n.start) / beat_duration, 3),
                "pitch": MIDI_TO_NOTE.get(n.pitch, str(n.pitch)),
                "midi": int(n.pitch),
                "velocity": int(n.velocity),
                "track": ti,
            })
    notes.sort(key=lambda x: (x["start"], x["midi"]))

    payload = {"bpm": round(float(bpm), 2), "midi": str(midi_path), "notes": notes}
    side = os.path.splitext(score_path)[0] + ".source.json"
    with open(side, "w", encoding="utf-8") as f:
        f.write('{\n')
        f.write(f'  "bpm": {payload["bpm"]},\n')
        f.write(f'  "midi": {json.dumps(payload["midi"], ensure_ascii=False)},\n')
        f.write('  "notes": [\n')
        for i, n in enumerate(notes):
            comma = "," if i < len(notes) - 1 else ""
            f.write("    " + json.dumps(n, ensure_ascii=False) + comma + "\n")
        f.write('  ]\n}\n')
    return side


def guess_sidecar_midi(score_path, midi_dir=None):
    """按文件名为一首乐谱寻找原始 MIDI；先精确匹配，再尝试互相包含。"""
    score_path = pathlib.Path(score_path)
    midi_dir = pathlib.Path(midi_dir) if midi_dir is not None else (
        pathlib.Path(__file__).resolve().parent / "midis"
    )
    midis = sorted(midi_dir.glob("*.mid*")) if midi_dir.is_dir() else []
    for midi in midis:
        if midi.stem == score_path.stem:
            return midi
    for midi in midis:
        if midi.stem in score_path.stem or score_path.stem in midi.stem:
            return midi
    return None


def generate_missing_source_sidecars(root=None, quiet_existing=True):
    """补齐 scores/ 下所有缺失的原始 MIDI 旁挂，返回本次写出的文件路径。"""
    root_path = pathlib.Path(root) if root is not None else pathlib.Path(__file__).resolve().parent
    scores_dir = root_path / "scores"
    if not scores_dir.is_dir():
        return []
    midi_dir = root_path / "midis"
    written = []
    for score in sorted(scores_dir.glob("*.json")):
        if score.name.endswith((".source.json", ".edits.json")):
            continue
        side = scores_dir / (score.stem + ".source.json")
        if side.exists():
            if not quiet_existing:
                print(f"[跳过] {score.name}（已有旁挂）")
            continue
        midi = guess_sidecar_midi(score, midi_dir)
        if not midi:
            print(f"[跳过] {score.name}（没有匹配的 MIDI，可用 --score/--midi 手动指定）")
            continue
        try:
            data = json.loads(score.read_text(encoding="utf-8"))
            bpm = float(data.get("bpm", 120.0))
            if bpm <= 0:
                raise ValueError("BPM 必须大于 0")
            out = write_source_sidecar(str(midi), str(score), bpm, 60.0 / bpm)
            count = len(json.loads(pathlib.Path(out).read_text(encoding="utf-8"))["notes"])
            print(f"[写出] {out}  ({count} 个原始音符)")
            written.append(out)
        except Exception as error:
            print(f"[跳过] {score.name}（旁挂生成失败: {type(error).__name__}: {error}）")
    return written


def apply_edits(score: list, edits: dict) -> list:
    """把用户手工补的音合并进乐谱。

    为什么要有这一层：transcription.py 每次重跑都会重新生成乐谱，
    如果用户直接改 scores/xxx.json，下次解析就白改了。
    所以把手工修改存成 sidecar（scores/xxx.edits.json），每次生成后重新套用。

    edits 结构：
        {"add": [{"start": 12.25, "pitch": "E4", "duration": 1.0, "velocity": 88}]}
    """
    added = 0
    for e in edits.get("add", []):
        start = float(e.get("start", 0.0))
        names = e.get("notes") or ([e["pitch"]] if e.get("pitch") else [])
        names = [n for n in names if n and n != "R"]
        if not names:
            continue
        dur = float(e.get("duration", 1.0))
        vel = int(e.get("velocity", 80))

        target = None
        for item in score:
            if item.get("notes") == ["R"]:
                continue
            if abs(float(item.get("start", 0.0)) - start) <= 0.01:
                target = item
                break

        if target is not None:
            for i, nm in enumerate(names):
                if nm in target["notes"]:
                    continue
                target["notes"].append(nm)
                if "velocities" in target:
                    target["velocities"].append(vel)
                if "durations" in target:
                    target["durations"].append(dur)
                target.setdefault("added", True)
                added += 1
        else:
            item = {"notes": list(names), "start": round(start, 3),
                    "duration": round(dur, 3), "velocity": vel, "added": True}
            if len(names) > 1:
                item["velocities"] = [vel] * len(names)
                item["durations"] = [dur] * len(names)
            score.append(item)
            added += len(names)

    score.sort(key=lambda x: (float(x.get("start", 0.0)), x.get("notes") != ["R"]))
    if added:
        print(f"[手工补音] 应用 {added} 个音（来自 edits sidecar）")
    return score


def resolve_rule_sections(cfg=None):
    """根据 performance.mode 选择两套解析规则段。

    step 模式使用 [transcription]/[filter]/[segment]/[normalize]
    points 模式使用 [transcription_points]/[filter_points]/[segment_points]/[normalize_points]
    缺失的段回退到基础段。
    """
    cfg = cfg or config.get()
    mode = str(cfg.get("performance", {}).get("mode", "step")).lower()
    suffix = "_points" if mode == "points" else ""
    def pick(name):
        return cfg.get(name + suffix) or cfg.get(name, {})
    return pick("transcription"), pick("filter"), pick("normalize"), pick("segment")


def build_final_score(midi_path: str, debug: bool = False, **overrides) -> dict:
    """跑完整流程（量化 → 归一化 → 套用手工补音），返回乐谱 dict。

    供"解析预览"使用：传不同的过滤/分段参数，立刻拿到对应结果，
    不写 scores/ 下的正式文件。
    """
    import tempfile
    import os

    t, f, n, s = resolve_rule_sections()
    cfg = config.get()

    kw = dict(
        voice_mode=t["voice_mode"],
        split_pitch=t["split_pitch"],
        subdivisions=t["subdivisions"],
        chord_tolerance_beats=t["chord_tolerance_beats"],
        rest_threshold_beats=t["rest_threshold_beats"],
        min_velocity=f["min_velocity"],
        use_pitch_weighted_floor=f.get("use_pitch_weighted_floor", True),
        min_duration_sec=f.get("min_duration_sec", 0.05),
        velocity_normalize=f.get("velocity_normalize", True),
        velocity_normalize_target=f.get("velocity_normalize_target", 80.0),
        noise_long_note_sec=f.get("noise_long_note_sec", 0.5),
        noise_long_note_velocity_ratio=f.get("noise_long_note_velocity_ratio", 0.6),
        noise_long_note_min_velocity=f.get("noise_long_note_min_velocity", 18.0),
        noise_long_note_hard_sec=f.get("noise_long_note_hard_sec", 1.0),
        remove_ghosts=f.get("remove_ghosts", True),
        merge_same_pitch=f.get("merge_same_pitch", True),
        audio_path=f.get("audio_path", ""),
        remove_reverb_ghosts=f.get("remove_reverb_ghosts", False),
        reverb_window_sec=f.get("reverb_window_sec", 1.5),
        reverb_onset_ratio=f.get("reverb_onset_ratio", 0.35),
        reverb_velocity_ratio=f.get("reverb_velocity_ratio", 0.85),
        reverb_contiguous_gap_sec=f.get("reverb_contiguous_gap_sec", 0.05),
        reverb_fragment_max_sec=f.get("reverb_fragment_max_sec", 0.5),
        reverb_fragment_velocity_ratio=f.get("reverb_fragment_velocity_ratio", 0.9),
        decay_window_sec=f.get("decay_window_sec", 0.8),
        velocity_drop_ratio=f.get("velocity_drop_ratio", 0.72),
        min_velocity_abs=f.get("min_velocity_abs", 65),
        max_gap_sec=f.get("max_gap_sec", 0.05),
        ghost_max_gap_sec=f.get("ghost_max_gap_sec", 0.05),
        max_merged_duration_beats=f.get("max_merged_duration_beats", 8.0),
        use_tracks=s.get("use_tracks", True),
        use_voice_split=s.get("voice_split", False),
        melody_beta=s.get("melody_beta", 0.6),
        melody_span_beats=s.get("melody_span_beats", 0.125),
        merge_window_beats=s.get("merge_window_beats", 0.125),
        span_max_beats=s.get("span_max_beats", 0.25),
        use_dp_segment=s.get("enable", True),
        span_max_sec=s.get("span_max_sec", 0.12),
        segment_beta=s.get("beta", 1.5),
        max_voices=s.get("max_voices", 6),
        roll_threshold_beats=s.get("roll_threshold_beats", 0.06),
        harmonic_span_beats=s.get("harmonic_span_beats", 1.0),
        max_pitch_classes=s.get("max_pitch_classes", 4),
        harmonic_note_max_sec=s.get("harmonic_note_max_sec", 0.6),
        debug=debug,
    )
    kw.update(overrides)

    tmp = tempfile.mktemp(suffix=".json")
    try:
        bpm = midi_to_score_quantized(midi_path=midi_path, output_path=tmp, **kw)
        with open(tmp, "r", encoding="utf-8") as fh:
            raw = json.load(fh)["score"]
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass

    cleaned = normalize_score(
        raw,
        short_rest_threshold=n["short_rest_threshold"],
        long_rest_threshold=n["long_rest_threshold"],
        min_note_duration=n["min_note_duration"],
        debug=False,
    )
    cleaned = remove_rests_keep_phrase(cleaned)

    return {"bpm": round(float(bpm), 2), "score": cleaned}


def remove_rests_keep_phrase(score: list) -> list:
    return [s for s in score
            if not (s["notes"] == ["R"] and s.get("type") != "phrase_break")]

if __name__ == "__main__":
    # bpm = midi_to_score_quantized(
    #     midi_path="midis/Lacie.mid",
    #     output_path="scores_raw/Lacie.json",
    #     voice_mode="treble",       # 只要高音区
    #     split_pitch=60,            # C4 以上
    #     subdivisions=16,
    #     debug=True
    # )

    cfg = config.get()
    t, f, n, s = resolve_rule_sections(cfg)
    fcfg = f

    bpm = midi_to_score_quantized(
        midi_path=              t["midi_path"],
        output_path=            t["output_raw_path"],
        voice_mode=             t["voice_mode"],
        split_pitch=            t["split_pitch"],
        subdivisions=           t["subdivisions"],
        chord_tolerance_beats=  t["chord_tolerance_beats"],
        rest_threshold_beats=   t["rest_threshold_beats"],
        min_velocity=           f["min_velocity"],
        use_pitch_weighted_floor=f.get("use_pitch_weighted_floor", True),
        min_duration_sec=       f.get("min_duration_sec", 0.05),
        velocity_normalize=       f.get("velocity_normalize", True),
        velocity_normalize_target=f.get("velocity_normalize_target", 80.0),
        noise_long_note_sec=      f.get("noise_long_note_sec", 0.5),
        noise_long_note_velocity_ratio=f.get("noise_long_note_velocity_ratio", 0.6),
        noise_long_note_min_velocity=f.get("noise_long_note_min_velocity", 18.0),
        noise_long_note_hard_sec=f.get("noise_long_note_hard_sec", 1.0),
        remove_ghosts=          f.get("remove_ghosts", True),
        merge_same_pitch=       f.get("merge_same_pitch", True),
        audio_path=             f.get("audio_path", ""),
        remove_reverb_ghosts=   f.get("remove_reverb_ghosts", False),
        reverb_window_sec=      f.get("reverb_window_sec", 1.5),
        reverb_onset_ratio=     f.get("reverb_onset_ratio", 0.35),
        reverb_velocity_ratio=  f.get("reverb_velocity_ratio", 0.85),
        reverb_contiguous_gap_sec=f.get("reverb_contiguous_gap_sec", 0.05),
        reverb_fragment_max_sec=f.get("reverb_fragment_max_sec", 0.5),
        reverb_fragment_velocity_ratio=f.get("reverb_fragment_velocity_ratio", 0.9),
        decay_window_sec=       f.get("decay_window_sec", 0.8),
        velocity_drop_ratio=    f.get("velocity_drop_ratio", 0.72),
        min_velocity_abs=       f.get("min_velocity_abs", 65),
        max_merged_duration_beats=f.get("max_merged_duration_beats", 8.0),
        use_tracks=             s.get("use_tracks", True),
        use_voice_split=        s.get("voice_split", False),
        melody_beta=            s.get("melody_beta", 0.6),
        melody_span_beats=      s.get("melody_span_beats", 0.125),
        merge_window_beats=     s.get("merge_window_beats", 0.125),
        span_max_sec=           s.get("span_max_sec", 0.0),
        harmonic_span_beats=    s.get("harmonic_span_beats", 0.0),
        max_pitch_classes=      s.get("max_pitch_classes", 4),
        harmonic_note_max_sec=  s.get("harmonic_note_max_sec", 0.6),
        use_dp_segment=         s.get("enable", True),
        span_max_beats=         s.get("span_max_beats", 0.25),
        segment_beta=           s.get("beta", 1.5),
        max_voices=             s.get("max_voices", 6),
        roll_threshold_beats=   s.get("roll_threshold_beats", 0.06),
        max_gap_sec=            f.get("max_gap_sec", 0.05),
        ghost_extends_duration= f.get("ghost_extends_duration", False),
        ghost_max_gap_sec=      f.get("ghost_max_gap_sec", 0.05),
    )

    # bpm = midi_to_score_quantized(
    #     midi_path="midis/Lacie.mid",
    #     # midi_path="midis/Call of Silence [钢琴].mid",
    #     output_path="scores_raw/Lacie.json",
    #     # output_path="scores_raw/Call of Silence [钢琴].json",
    #     voice_mode="both",
    #     split_pitch=60,
    #     subdivisions=16,
    #     debug=True
    # )

    with open(t["output_raw_path"], "r", encoding="utf-8") as f:
        wrapper = json.load(f)

    raw     = wrapper["score"]

    cleaned = normalize_score(
        raw,
        short_rest_threshold=n["short_rest_threshold"],
        long_rest_threshold=n["long_rest_threshold"],
        min_note_duration=n["min_note_duration"],
    )

    # cleaned = normalize_score(
    #     raw,
    #     merge_duplicates=True,
    #     short_rest_threshold=0.5,
    #     long_rest_threshold=2.0,
    #     min_note_duration=0.2
    # )

    # cleaned = [s for s in cleaned if s["notes"] != ["R"]]
    cleaned = remove_rests_keep_phrase(cleaned)
    output  = {"bpm": round(bpm, 2), "score": cleaned}

    with open(t["output_path"], "w", encoding="utf-8") as f:
        f.write('{\n')
        f.write(f'  "bpm": {round(bpm, 2)},\n')
        f.write('  "score": [\n')
        for i, item in enumerate(cleaned):
            comma = "," if i < len(cleaned) - 1 else ""
            f.write(f'    {json.dumps(item, ensure_ascii=False)}{comma}\n')
        f.write('  ]\n}\n')
    # 套用用户手工补的音（若有）
    edits_path = pathlib.Path(t["output_path"]).with_suffix(".edits.json")
    if edits_path.exists():
        try:
            edits = json.loads(edits_path.read_text(encoding="utf-8"))
            cleaned = apply_edits(cleaned, edits)
            output = {"bpm": round(bpm, 2), "score": cleaned}
            with open(t["output_path"], "w", encoding="utf-8") as f:
                f.write('{\n')
                f.write(f'  "bpm": {round(bpm, 2)},\n')
                f.write('  "score": [\n')
                for i, item in enumerate(cleaned):
                    comma = "," if i < len(cleaned) - 1 else ""
                    f.write(f'    {json.dumps(item, ensure_ascii=False)}{comma}\n')
                f.write('  ]\n}\n')
        except Exception as e:
            print(f"[手工补音] 读取失败: {type(e).__name__}: {e}")

    print(f"[写出] {t['output_path']}  BPM={bpm:.1f}")

    # 积分制保真模式额外保留一份"未做音频回音过滤"的最终谐子供对比
    unfiltered_path = t.get("output_unfiltered_path")
    if unfiltered_path and fcfg.get("remove_reverb_ghosts"):
        try:
            raw_full = build_final_score(t["midi_path"], debug=False, remove_reverb_ghosts=False)
            raw_score = raw_full["score"]
            raw_bpm = raw_full["bpm"]
            with open(unfiltered_path, "w", encoding="utf-8") as fh:
                fh.write('{\n')
                fh.write(f'  "bpm": {raw_bpm},\n')
                fh.write('  "score": [\n')
                for i, item in enumerate(raw_score):
                    comma = "," if i < len(raw_score) - 1 else ""
                    fh.write(f'    {json.dumps(item, ensure_ascii=False)}{comma}\n')
                fh.write('  ]\n}\n')
            print(f"[写出] {unfiltered_path}（未过滤回音，供对比）")
            try:
                write_source_sidecar(t["midi_path"], unfiltered_path, raw_bpm, 60.0 / max(1e-9, float(raw_bpm)))
            except Exception:
                pass
        except Exception as e:
            print(f"[未过滤副本] 生成失败（不影响主乐谱）: {type(e).__name__}: {e}")

    # 旁挂原始 MIDI 音符，供编辑器做"对照补音"
    try:
        side = write_source_sidecar(t["midi_path"], t["output_path"], bpm, 60.0 / bpm)
        print(f"[旁挂] {side}")
    except Exception as e:
        print(f"[旁挂] 生成失败（不影响乐谱）: {type(e).__name__}: {e}")
    # 同时补齐 scores/ 下其它缺失的原始 MIDI 旁挂，避免用户再手动 --all。
    try:
        written = generate_missing_source_sidecars(quiet_existing=True)
        if written:
            print(f"[旁挂] 已自动补齐 {len(written)} 个缺失的原始 MIDI 旁挂")
    except Exception as e:
        print(f"[旁挂] 自动补齐失败（不影响乐谱）: {type(e).__name__}: {e}")
    # print(f"[写出] scores/Call of Silence [钢琴].json  BPM={bpm:.1f}")
