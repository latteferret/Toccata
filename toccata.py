import os
import threading
import pathlib
import json
import config
import platform
import time
import input_backend

base = pathlib.Path(__file__).resolve().parent
system = platform.system()

# 随仓库分发的 fluidsynth 原生库（目前只有 Windows 版）。
# Linux / macOS 不依赖这个目录：直接用系统安装的 libfluidsynth。
if system == "Windows":
    dll_dir = base / "native" / "windows" / "fluidsynth" / "bin"
elif system in ("Linux", "Darwin"):
    dll_dir = None
else:
    raise RuntimeError(f"Unsupported platform: {system}")

# 让 pyfluidsynth 的 find_library 和 Windows 依赖搜索都能看到它
if dll_dir is not None and dll_dir.is_dir():
    os.environ["PATH"] = str(dll_dir) + os.pathsep + os.environ["PATH"]
    if hasattr(os, "add_dll_directory"):
        os.add_dll_directory(str(dll_dir))

try:
    import fluidsynth
except ImportError as e:  # 给出可执行的修复提示，而不是裸 ImportError
    import sys
    venv_py = base / ".venv" / "bin" / "python"
    lines = [
        "找不到 fluidsynth 的 Python 绑定。",
        "",
        f"当前解释器: {sys.executable}",
    ]
    if venv_py.exists():
        lines += [
            "",
            "本项目依赖装在项目自己的虚拟环境里，用这个解释器就能跑：",
            f"  {venv_py} {base / 'toccata.py'}",
            "",
            "PyCharm：Settings → Project → Python Interpreter → 选择",
            f"  {venv_py}",
        ]
    else:
        lines += [
            "",
            "修复步骤（Linux）：",
            "  1) sudo dnf install fluidsynth",
            "  2) uv sync          （在项目根目录执行，会创建 .venv）",
        ]
    raise ImportError("\n".join(lines)) from e

NATURAL_TO_SEMITONE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def note_to_midi(name: str) -> int | None:
    if not name or name == "R":
        return None
    letter = name[0].upper()
    if letter not in NATURAL_TO_SEMITONE:
        return None

    index = 1
    accidental = 0
    while index < len(name) and name[index] in ("#", "b"):
        accidental += 1 if name[index] == "#" else -1
        index += 1

    try:
        octave = int(name[index:])
    except ValueError:
        return None

    return 12 * (octave + 1) + NATURAL_TO_SEMITONE[letter] + accidental


NOTE_TO_MIDI = {}

for octave in range(0, 9):
    for name in ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B", "B#"):
        midi_num = note_to_midi(f"{name}{octave}")
        if midi_num is not None:
            NOTE_TO_MIDI[f"{name}{octave}"] = midi_num

MIDI_TO_NOTE = {v: k for k, v in NOTE_TO_MIDI.items()}

extra = {61:"C#4",63:"D#4",66:"F#4",68:"G#4",70:"A#4",
         73:"C#5",75:"D#5",78:"F#5",80:"G#5",82:"A#5",
         85:"C#6",87:"D#6",90:"F#6",92:"G#6",94:"A#6"}
MIDI_TO_NOTE.update(extra)

class Toccata():
    def __init__(self, score_path:str,
                 sf2_path:str,
                 bpm = 120,
                 gain = 0.8,
                 release_multiplier: float = 1.5,
                 roll_ramp_ms: int = 30,
                 input_backend: str = "auto",
                 period_size: int = 512,
                 periods: int = 3,
                 bank: int = -1,
                 preset: int = -1,
                 timbre: str = "auto",
                 string_max_voices: int = 4,
                 string_articulation: float = 0.9,
                 reverb_level: float = 0.35,
                 reverb_roomsize: float = 0.65,
                 reverb_damping: float = 0.35,
                 reverb_width: float = 0.8):

        # release_multiplier
        # 1.0 严格按照谱面时长，尾音被截断
        # 1.5 延长50%，给SF2 Release 包络留出时间 适合钢琴
        # 2.0 更长尾音，适合弦乐/pad 音色

        self.release_multiplier = release_multiplier

        # 音色编配：钢琴按踏板自然重叠，弦乐要限声部、换弓断句
        if timbre in (None, "", "auto"):
            low = str(sf2_path).lower()
            timbre = "strings" if any(k in low for k in
                                      ("violin", "string", "cello", "viola", "提琴")) else "piano"
        self.timbre = timbre
        self.string_max_voices = string_max_voices
        self.string_articulation = string_articulation
        print(f"[Toccata] 音色类型: {timbre}"
              + (f"（最多 {string_max_voices} 声部，断弓 {string_articulation}）"
                 if timbre == "strings" else ""))

        self.roll_ramp_ms = roll_ramp_ms
        self.input_backend = input_backend
        self.cursor = 0
        self.lock = threading.Lock()

        # loading scores
        self.score, detected_bpm = self._load_score(score_path)
        resolved_bpm = bpm if bpm is not None else detected_bpm
        self.beat_duration = 60.0 / resolved_bpm
        print(f"[Toccata] BPM = {resolved_bpm:1f}  "
              f"一拍 = {self.beat_duration:.4f}s  "
              f"release x {release_multiplier}")

        self.current_beat = 0.0
        print(f"[Toccata] scores total:{len(self.score)} ✓")

        self._active_timers: dict[int, threading.Timer] = {}
        self._timer_lock = threading.Lock()

        # initialize FluidSynth Engine
        self.fs = fluidsynth.Synth(
            gain = gain,
            samplerate = 44100
        )

        # ★ 缓冲大小必须在 start() 之前设定。
        # FluidSynth 默认 period-size=64（1.45ms）、periods=16：对合成器本身够用，
        # 但经 ALSA 插件接入 PipeWire 时会把音频图形的 quantum 拉低到 64 帧，
        # 整个系统的缓冲都变小，CPU 稍有抖动（powersave 调度、HDA 省电唤醒）
        # 就产生 xrun —— 听感就是沙哑、爆音、拖尾。
        self.fs.setting("audio.period-size", int(period_size))
        self.fs.setting("audio.periods", int(periods))

        # self.fs.cc(0, 7, 120)

        # 选择音频驱动。Linux 上 alsa 最稳；PipeWire / PulseAudio 桌面常见，
        # 依次尝试，全失败时给出明确报错而不是崩在 ctypes 里。
        if system == "Windows":
            drivers = ("dsound",)
        elif system == "Darwin":
            drivers = ("coreaudio",)
        else:
            drivers = ("alsa", "pipewire", "pulseaudio", "jack")

        last_error = None
        for drv in drivers:
            try:
                self.fs.start(driver=drv, midi_driver="")
                break
            except Exception as e:
                last_error = e
        else:
            raise RuntimeError(
                f"FluidSynth 无法打开音频设备（尝试过 {drivers}），"
                f"最后一次错误: {last_error}"
            )
        print(f"[Toccata] 音频缓冲 period={period_size}×{periods} "
              f"({period_size/44100*1000:.1f}ms/块，共 {period_size*periods/44100*1000:.0f}ms)")

        # loading SF2 timbre font
        self.sfid = self.fs.sfload(sf2_path)
        if self.sfid == -1:
            raise FileNotFoundError(f"SF2 load failed:{sf2_path}")

        # choose Timbre
        self.channel = 0
        if bank >= 0 and preset >= 0:
            chosen = (bank, preset, "")
        else:
            chosen = self._find_preset()
            if chosen is None:
                raise RuntimeError(
                    f"SoundFont 里找不到任何预设，无法发声: {sf2_path}"
                )
        b, p, name = chosen
        res = self.fs.program_select(self.channel, self.sfid, b, p)
        if res == -1:
            raise RuntimeError(
                f"program_select 失败: bank={b} preset={p} ({sf2_path})"
            )
        print(f"[Toccata] 音色: bank={b} preset={p} {name}")

        # 内置混响：回音碎片在解析层剥离后，由效果层补回空间感
        self.reverb_level = max(0.0, min(1.0, float(reverb_level)))
        if self.reverb_level > 0:
            try:
                self.fs.set_reverb(float(reverb_roomsize), float(reverb_damping),
                                   float(reverb_width), self.reverb_level)
                print(f"[Toccata] 混响: room={reverb_roomsize} damp={reverb_damping} "
                      f"width={reverb_width} level={self.reverb_level}")
            except Exception as e:
                print(f"[Toccata] 混响设置失败（忽略）: {type(e).__name__}: {e}")

        # note delay persec
        self.fs.cc(self.channel, 64, 0)
        # self.note_duration = 1.8

        print(f"[Toccata] scores total: {len(self.score)} ✓")

        self.playback_path = base / ".toccata_playback.json"

    def _find_preset(self):
        """在加载的 SoundFont 里找一个可用预设。

        很多 SF2 并不把乐器放在 bank 0 / preset 0——例如 Arianna's Violin
        全部在 bank 0~8 / preset 40（GM 的小提琴编号是 41，从 0 数就是 40）。
        写死 (0, 0) 会让通道没有音色，表现为"程序能跑但完全没声音"。
        """
        for b in range(0, 129):
            for p in range(0, 129):
                try:
                    name = self.fs.sfpreset_name(self.sfid, b, p)
                except Exception:
                    continue
                if name:
                    return (b, p, name)
        return None

    def _load_score(self, score_path:str) -> tuple[list, float]:
        with open(score_path, 'r', encoding="utf-8") as f:
            data = json.load(f)

        if isinstance(data, dict):
            bpm = float(data.get('bpm', 120.0))
            score = data['score']
        else:
            bpm = 120.0
            score = data
            print("[Toccata]  ⚠ 旧格式 JSON，使用默认 BPM=120")
        return score, bpm

    def _play_note(self, midi_pitch: int, duration_beats: float, velocity: int = 100):
        duration_sec = duration_beats * self.beat_duration
        # tail duration = note duration * magnification
        release_sec  = duration_sec * self.release_multiplier

        with self._timer_lock:
            if midi_pitch in self._active_timers:
                self._active_timers[midi_pitch].cancel()
                # tail note persists, preventing new notes from taking over.

            # sounding
            self.fs.noteon(self.channel, midi_pitch, velocity)

            # extension noteoff
            def do_noteoff(pitch):
                self.fs.noteoff(self.channel, pitch)
                with self._timer_lock:
                    self._active_timers.pop(pitch, None)

            t = threading.Timer(release_sec, do_noteoff, args=[midi_pitch])
            t.daemon = True
            t.start()
            self._active_timers[midi_pitch] = t

    def _publish_playback(self, item: dict, beat_pos: float):
        payload = {
            "beat": round(float(beat_pos), 3),
            "notes": [n for n in item.get("notes", []) if n != "R"],
            "duration": float(item.get("duration", 1.0)),
            "time": time.time(),
        }
        try:
            with open(self.playback_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
        except OSError:
            pass

    def _on_keypress(self, event):
        if getattr(event, "event_type", None) != "down":
            return

        with self.lock:
            # auto skip all phrase_break
            while self.cursor < len(self.score):
                if self.score[self.cursor].get("type") == "phrase_break":
                    self.current_beat += self.score[self.cursor].get("duration", 0)
                    self.cursor += 1
                else:
                    break

            if self.cursor >= len(self.score):
                self.cursor = 0
                self.current_beat = 0.0   # 循环时重置

            item = self.score[self.cursor]
            beat_pos = item.get("start", self.current_beat)  # ★ 当前事件的起始拍
            self.current_beat = max(
                self.current_beat,
                beat_pos + item.get("duration", 1.0)
            )  # ★ 新格式按绝对位置推进，旧格式按时值推进
            self.cursor = (self.cursor + 1) % len(self.score)

        duration = item.get("duration", 1.0)

        # reload velocity, default: 90
        velocity = min(127, max(1,item.get("velocity", 100)))
        # print(f"[Playing] {item}")
        # ★ 同时显示拍数和秒数
        sec_pos = beat_pos * self.beat_duration
        print(f"[Playing] beat={beat_pos:7.3f}  sec={sec_pos:7.3f}s  {item}")
        self._publish_playback(item, beat_pos)

        self._play_item(item, duration, velocity)

    def _shape_for_timbre(self, names, vels, durs):
        """按音色做"可演奏性"编配。

        钢琴：10 个手指，保留原样（踏板重叠是自然的）。
        提琴：最多 4 根弦，且不能一边拉着旧和弦一边起新和弦。
              所以要 ① 去八度重复 ② 限声部数 ③ 新和弦前收掉旧的 ④ 稍作断弓。
        """
        if self.timbre != "strings":
            return names, vels, durs, False

        items = []
        for i, name in enumerate(names):
            pitch = note_to_midi(name)
            if pitch is None:
                continue
            v = int(vels[i]) if i < len(vels) else 80
            d = float(durs[i]) if i < len(durs) else 1.0
            items.append((pitch, name, v, d))

        # ① 八度重复：同一个音级只留一个。
        #    弦乐是持续音色，八度叠置会让低频糊成一片；保留较高的那个（旋律更清），
        #    但如果这一组里包含全曲最低音，则保留最低音（低音骨架不能丢）。
        lowest = min(items, key=lambda x: x[0]) if items else None
        by_pc = {}
        for it in items:
            by_pc.setdefault(it[0] % 12, []).append(it)
        kept = []
        for group in by_pc.values():
            group.sort(key=lambda x: x[0])
            if lowest is not None and lowest in group:
                kept.append(group[0])
            else:
                kept.append(group[-1])

        # ② 声部上限：优先保留旋律（最高音）与低音（最低音），再按力度补
        limit = max(1, int(self.string_max_voices))
        if len(kept) > limit:
            kept.sort(key=lambda x: x[0])
            low, high = kept[0], kept[-1]
            middle = sorted(kept[1:-1], key=lambda x: -x[2])
            kept = [low] + middle[: max(0, limit - 2)] + [high]
            kept = kept[:limit]

        kept.sort(key=lambda x: x[0])
        n = len(kept)
        names2 = [x[1] for x in kept]
        vels2 = [x[2] for x in kept]
        # ③ 断弓：每个音缩短一点，给下一个和弦留出空间
        durs2 = [x[3] * self.string_articulation for x in kept]
        return names2, vels2, durs2, True

    def _release_all(self):
        """收掉所有仍在发声的音（弦乐换弓时用）。"""
        with self._timer_lock:
            for pitch in list(self._active_timers):
                self._active_timers[pitch].cancel()
                self._active_timers.pop(pitch, None)
                try:
                    self.fs.noteoff(self.channel, pitch)
                except Exception:
                    pass

    def _play_item(self, item: dict, duration: float, velocity: int):
        """播放一次按键。roll=True 时按乐谱里的顺序依次触发（琶音/滚奏）。"""
        names = [n for n in item.get("notes", []) if n != "R"]
        vels = item.get("velocities") or []
        durs = item.get("durations") or []

        names, vels, durs, cut = self._shape_for_timbre(
            names,
            vels or [velocity] * len(names),
            durs or [duration] * len(names),
        )
        if cut:
            self._release_all()

        def vel_of(i):
            return int(vels[i]) if i < len(vels) else velocity

        def dur_of(i):
            return float(durs[i]) if i < len(durs) else duration

        if not item.get("roll") or len(names) < 2:
            for i, name in enumerate(names):
                pitch = note_to_midi(name)
                if pitch:
                    self._play_note(pitch, dur_of(i), vel_of(i))
            return

        ramp = max(1, int(self.roll_ramp_ms)) / 1000.0

        def worker():
            for i, name in enumerate(names):
                if i:
                    time.sleep(ramp)
                pitch = note_to_midi(name)
                if pitch:
                    self._play_note(pitch, dur_of(i), vel_of(i))

        threading.Thread(target=worker, daemon=True).start()

    def run(self):
        source = input_backend.get_source(self.input_backend)
        print(f"[Toccata] 输入后端: {type(source).__name__}")
        source.hook(self._on_keypress)
        print("[Toccata] Listening • Any key to Play • ESC to Exit")
        try:
            source.wait("esc")
        except KeyboardInterrupt:
            print("\n[Toccata] 收到中断，正在退出")
        finally:
            # ★ 无论怎么退出都要释放合成器。
            # 崩溃/Ctrl-C 时若不 delete()，ALSA 节点可能残留在 PipeWire 里，
            # 继续以很小的 quantum 拉着整个系统的音频图形，导致后续播放爆音。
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

def group_notes_into_chords(notes: list, tolerance: float = 0.05) -> list:
    if not notes:
        return []

    sorted_notes = sorted(notes, key=lambda n: n.start)

    groups = []
    current_group = [sorted_notes[0]]
    for note in sorted_notes[1:]:
        if note.start - current_group[0].start <= tolerance:
            current_group.append(note)
        else:
            groups.append(current_group)
            current_group = [note]
    groups.append(current_group)

    return groups

def insert_rests(groups: list, rest_threshold: float = 0.1) -> list:
    result = []
    for i,group in enumerate(groups):
        result.append(group)
        if i < len(groups) - 1:
            gap = groups[i+1][0].start - max(n.end for n in group)
            if gap > rest_threshold:
                result.append({"rest":True, "duration":round(gap, 3)})

    return result

if __name__ == "__main__":
    cfg = config.get()
    p   = cfg["player"]
    pf  = cfg.get("performance", {})
    mode = str(pf.get("mode", "step")).lower()
    active_score_path = p.get("score_path_points", p["score_path"]) if mode == "points" else p["score_path"]
    player_kwargs = dict(
        score_path          =active_score_path,
        sf2_path            =p["sf2_path"],
        release_multiplier  =p.get("release_multiplier"),
        gain                =p.get("gain"),
        bpm                 =p.get("bpm_override"),
        roll_ramp_ms        =p.get("roll_ramp_ms", 30),
        input_backend       =p.get("input_backend", "auto"),
        period_size         =p.get("audio_period_size", 512),
        periods             =p.get("audio_periods", 3),
        bank                =p.get("sf2_bank", -1),
        preset              =p.get("sf2_preset", -1),
        timbre              =p.get("timbre", "auto"),
        string_max_voices   =p.get("string_max_voices", 4),
        string_articulation =p.get("string_articulation", 0.9),
        reverb_level       =p.get("reverb_level", 0.35),
        reverb_roomsize    =p.get("reverb_roomsize", 0.65),
        reverb_damping     =p.get("reverb_damping", 0.35),
        reverb_width       =p.get("reverb_width", 0.8),
    )

    if mode == "points":
        from toccata_points import PointsToccata
        toccata = PointsToccata(
            **player_kwargs,
            points_per_press = pf.get("points_per_press", 1),
            points_per_bar   = pf.get("points_per_bar", 4),
            beats_per_bar    = pf.get("beats_per_bar", 4),
        )
    else:
        toccata = Toccata(**player_kwargs)

    # toccata = Toccata(
    #     # score_path ="scores/score-moli.json",
    #     score_path ="scores/Lacie.json",
    #     # score_path ="scores/Call of Silence [钢琴].json",
    #     sf2_path = "fonts/Acoustic Guitar.sf2",
    #     # sf2_path = "fonts/Violin_LDK1609.sf2",
    #     # sf2_path = "fonts/Full Grand Piano.sf2",
    #     # Piano tail extension by 80%
    #     # release_multiplier = 1.8
    #     # sf2_path = "scores/aaviolin.sf2"
    # )
    toccata.run()
