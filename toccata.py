import os
import threading
import pathlib
import json
import config
from audio_policy import resolve_audio_periods
import platform
import time
import input_backend
from ctypes import c_float, c_void_p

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

# pyfluidsynth 没有封装 synth.gain 的运行时修改；前端保存 Gain 后直接调 C API。
_fluid_synth_set_gain = fluidsynth.cfunc(
    "fluid_synth_set_gain", None,
    ("synth", c_void_p, 1), ("gain", c_float, 1),
)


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


def resolve_timbre(timbre, sf2_path: str) -> str:
    if timbre in (None, "", "auto"):
        low = str(sf2_path).lower()
        return "strings" if any(
            k in low for k in ("violin", "string", "cello", "viola", "提琴")
        ) else "piano"
    return timbre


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
    mode = "step"
    _listening_banner = "[Toccata] Listening • Any key to Play • ESC to Exit"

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
        self.gain = float(gain)

        # 音色编配：钢琴按踏板自然重叠，弦乐要限声部、换弓断句
        self._timbre_setting = timbre
        timbre = resolve_timbre(timbre, sf2_path)
        self.timbre = timbre
        self.string_max_voices = string_max_voices
        self.string_articulation = string_articulation
        self.sf2_path = sf2_path
        self.sf2_bank = bank
        self.sf2_preset = preset
        print(f"[Toccata] 音色类型: {timbre}"
              + (f"（最多 {string_max_voices} 声部，断弓 {string_articulation}）"
                 if timbre == "strings" else ""))

        self.roll_ramp_ms = roll_ramp_ms
        self.input_backend = input_backend
        self.cursor = 0
        self.lock = threading.Lock()

        # loading scores
        self.score_path = str(score_path)
        self.score, detected_bpm = self._load_score(score_path)
        self.detected_bpm = detected_bpm
        self.bpm_override = bpm
        resolved_bpm = self._refresh_beat_duration()
        print(f"[Toccata] BPM = {resolved_bpm:1f}  "
              f"一拍 = {self.beat_duration:.4f}s  "
              f"release x {release_multiplier}")

        self.current_beat = 0.0
        print(f"[Toccata] scores total:{len(self.score)} ✓")

        self._active_timers: dict[int, threading.Timer] = {}
        self._timer_lock = threading.Lock()

        # initialize FluidSynth Engine
        # Windows 的默认输出设备通常是 48kHz；用 48kHz 与系统混音器直连，
        # 避免 44.1kHz → 48kHz 重采样。Linux 保持原来的 44.1kHz。
        sample_rate = 48000 if system == "Windows" else 44100
        self.fs = fluidsynth.Synth(
            gain = gain,
            samplerate = sample_rate
        )

        # ★ 缓冲大小必须在 start() 之前设定。
        # Linux：经 ALSA 插件接入 PipeWire 时，过小的 period 会把音频图形的
        # quantum 拉低；继续保持 512×3，避免 CPU 抖动、省电唤醒造成 xrun。
        # Windows：WASAPI 共享模式会忽略 period-size，按设备周期×periods 分配
        # 缓冲。配置里的 3 个周期在本机只有约 30 ms，容易 underrun；Windows
        # 至少用 8 个周期（本机约 80 ms），更大的显式配置值仍然有效。
        # period-size 仍保留给 WASAPI 打不开时的 dsound 回退路径。
        effective_periods = resolve_audio_periods(system, periods)
        self.fs.setting("audio.period-size", int(period_size))
        self.fs.setting("audio.periods", effective_periods)

        # self.fs.cc(0, 7, 120)

        # 选择音频驱动。Windows 优先 WASAPI 共享模式：实测 dsound 会在每个
        # 缓冲周期产生不连续（听感沙哑/爆音），而 WASAPI 输出干净；
        # WASAPI 打不开时才退回 dsound。Linux 上 alsa 最稳；PipeWire /
        # PulseAudio 桌面常见，依次尝试，全失败时给出明确报错。
        if system == "Windows":
            drivers = ("wasapi", "dsound")
        elif system == "Darwin":
            drivers = ("coreaudio",)
        else:
            drivers = ("alsa", "pipewire", "pulseaudio", "jack")

        last_error = None
        used_driver = None
        for drv in drivers:
            try:
                self.fs.start(driver=drv, midi_driver="")
                used_driver = drv
                break
            except Exception as e:
                last_error = e
        else:
            raise RuntimeError(
                f"FluidSynth 无法打开音频设备（尝试过 {drivers}），"
                f"最后一次错误: {last_error}"
            )
        print(f"[Toccata] 音频驱动: {used_driver}  采样率: {sample_rate} Hz")
        if system == "Windows" and used_driver == "wasapi":
            print(f"[Toccata] 音频缓冲: WASAPI 共享模式，periods={effective_periods} "
                  f"（周期由输出设备决定，period-size={period_size} 不生效）")
        else:
            print(f"[Toccata] 音频缓冲 period={period_size}×{effective_periods} "
                  f"({period_size/sample_rate*1000:.1f}ms/块，共 {period_size*effective_periods/sample_rate*1000:.0f}ms)")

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
        self.reverb_roomsize = float(reverb_roomsize)
        self.reverb_damping = float(reverb_damping)
        self.reverb_width = float(reverb_width)
        if self.reverb_level > 0:
            try:
                self.fs.set_reverb(self.reverb_roomsize, self.reverb_damping,
                                   self.reverb_width, self.reverb_level)
                print(f"[Toccata] 混响: room={self.reverb_roomsize} damp={self.reverb_damping} "
                      f"width={self.reverb_width} level={self.reverb_level}")
            except Exception as e:
                print(f"[Toccata] 混响设置失败（忽略）: {type(e).__name__}: {e}")

        # note delay persec
        self.fs.cc(self.channel, 64, 0)
        # self.note_duration = 1.8

        print(f"[Toccata] scores total: {len(self.score)} ✓")

        self.playback_path = base / ".toccata_playback.json"
        self.runtime_path = base / ".toccata_backend.json"
        self.control_path = base / ".toccata_control.json"
        self._playback_seq = 0
        self._playback_history = []
        self._playback_lock = threading.Lock()
        self._playback_session_id = f"{os.getpid()}-{time.time_ns()}"
        self._running = False
        self._config_watcher_thread = None
        self._config_watcher_stop = None
        self._last_config_signature = None
        self._last_config = None
        self._runtime_thread = None
        self._runtime_stop = threading.Event()
        self._runtime_started_at = None
        self._source_finished = threading.Event()
        self._source_error = None

    def _refresh_beat_duration(self) -> float:
        resolved_bpm = self.bpm_override if self.bpm_override is not None else self.detected_bpm
        resolved_bpm = float(resolved_bpm)
        if resolved_bpm <= 0:
            raise ValueError("BPM 必须大于 0")
        self.beat_duration = 60.0 / resolved_bpm
        return resolved_bpm

    def _find_preset(self, sfid=None):
        """在加载的 SoundFont 里找一个可用预设。

        很多 SF2 并不把乐器放在 bank 0 / preset 0——例如 Arianna's Violin
        全部在 bank 0~8 / preset 40（GM 的小提琴编号是 41，从 0 数就是 40）。
        写死 (0, 0) 会让通道没有音色，表现为"程序能跑但完全没声音"。
        """
        sfid = self.sfid if sfid is None else sfid
        for b in range(0, 129):
            for p in range(0, 129):
                try:
                    name = self.fs.sfpreset_name(sfid, b, p)
                except Exception:
                    continue
                if name:
                    return (b, p, name)
        return None

    # ------------------------------------------------------------------
    # 配置热更新：监听 config.toml，将前端保存的参数应用到正在运行的实例
    # ------------------------------------------------------------------
    def _start_config_watcher(self):
        if self._config_watcher_thread is not None and self._config_watcher_thread.is_alive():
            return
        self._config_watcher_stop = threading.Event()
        try:
            signature = config.revision()
            self._last_config = config.get()
        except Exception as error:
            self._last_config_signature = None
            self._last_config = None
            print(f"[Toccata] 配置热更新未启用: {type(error).__name__}: {error}")
            return
        self._last_config_signature = signature
        thread = threading.Thread(
            target=self._watch_config, name="toccata-config-watcher", daemon=True
        )
        self._config_watcher_thread = thread
        thread.start()
        print("[Toccata] 配置热更新已启用（保存 config.toml 后自动应用）")

    def _stop_config_watcher(self):
        if self._config_watcher_stop is not None:
            self._config_watcher_stop.set()
        thread = self._config_watcher_thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=1.0)
        self._config_watcher_thread = None

    # ------------------------------------------------------------------
    # 前后端播放互斥：后端写运行心跳，并接收编辑器的停止请求。
    # 心跳和配置监听相互独立，即使配置文件暂时不可读也能正常停止。
    # ------------------------------------------------------------------
    def _write_runtime_state(self, running: bool):
        payload = {
            "running": bool(running),
            "time": time.time(),
            "pid": os.getpid(),
            "started_at": self._runtime_started_at or time.time(),
            "mode": self.mode,
            "score_path": str(self.score_path).replace("\\", "/"),
        }
        temporary = self.runtime_path.with_name(
            f"{self.runtime_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            with open(temporary, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(temporary, self.runtime_path)
        except OSError:
            try:
                temporary.unlink()
            except OSError:
                pass
            print(f"[Toccata] 无法写入运行状态: {self.runtime_path}")

    def _start_runtime_watcher(self):
        if self._runtime_thread is not None and self._runtime_thread.is_alive():
            return
        self._runtime_started_at = time.time()
        self._runtime_stop.clear()
        self._write_runtime_state(True)
        self._runtime_thread = threading.Thread(
            target=self._watch_runtime, name="toccata-runtime-bridge", daemon=True
        )
        self._runtime_thread.start()

    def _stop_runtime_watcher(self):
        self._runtime_stop.set()
        thread = self._runtime_thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=1.0)
        self._runtime_thread = None
        if self._runtime_started_at is not None:
            self._write_runtime_state(False)

    def _watch_runtime(self):
        while not self._runtime_stop.is_set():
            try:
                with open(self.control_path, "r", encoding="utf-8") as f:
                    control = json.load(f)
                requested_at = float(control.get("requested_at", 0))
                if (control.get("action") == "stop"
                        and requested_at >= self._runtime_started_at - 0.01):
                    print("[Toccata] 收到前端停止请求，正在退出")
                    self._runtime_stop.set()
                    break
            except (OSError, ValueError, TypeError):
                # 控制文件不存在、刚被替换或内容不完整时继续等待下一次请求。
                pass
            # 心跳用于前端展示后端是否仍在监听；线程异常退出后靠超时判定。
            self._write_runtime_state(True)
            self._runtime_stop.wait(0.12)

    def _watch_config(self):
        stop = self._config_watcher_stop
        while not stop.wait(0.15):
            try:
                signature = config.revision()
            except OSError:
                continue
            if signature == self._last_config_signature:
                continue
            try:
                new_config = config.get()
            except Exception:
                # 编辑器可能正处于写入过程中；保留旧配置，下一轮重试。
                continue
            self._last_config_signature = signature
            if new_config == self._last_config:
                continue
            old_config = self._last_config or {}
            self._last_config = new_config
            if stop.is_set():
                return
            try:
                self._apply_config_change(old_config, new_config)
            except Exception as error:
                print(f"[Toccata] 配置热更新失败: {type(error).__name__}: {error}")

    def _apply_config_change(self, old_config: dict, new_config: dict):
        new_player = new_config.get("player")
        if not isinstance(new_player, dict):
            raise ValueError("配置缺少 [player] 段")
        old_player = old_config.get("player") or {}
        old_performance = old_config.get("performance") or {}
        new_performance = new_config.get("performance") or {}
        raw_mode = str(new_performance.get("mode", "step")).lower()
        new_mode = "points" if raw_mode == "points" else "step"
        mode_changed = new_mode != self.mode

        self._apply_player_config(old_player, new_player)

        active_score_key = "score_path_points" if new_mode == "points" else "score_path"
        score_path = new_player.get(active_score_key)
        if mode_changed or old_player.get(active_score_key) != score_path:
            if score_path:
                self._reload_score(score_path)
            else:
                print(f"[Toccata] 配置中的 {active_score_key} 为空，保留当前乐谱")

        if mode_changed:
            self._change_mode(new_mode, new_performance)
        elif self.mode == "points":
            self._apply_performance_config(old_performance, new_performance)

    def _apply_player_config(self, old_player: dict, new_player: dict):
        changed = lambda key: old_player.get(key) != new_player.get(key)

        if changed("release_multiplier"):
            value = new_player.get("release_multiplier")
            if value is not None:
                self.release_multiplier = float(value)
                print(f"[Toccata] 尾音倍率已更新: x{self.release_multiplier}")

        if changed("gain"):
            value = new_player.get("gain")
            if value is not None:
                gain = float(value)
                if _fluid_synth_set_gain is None:
                    raise RuntimeError("当前 FluidSynth 不支持运行时调整 Gain")
                _fluid_synth_set_gain(self.fs.synth, gain)
                self.gain = gain
                print(f"[Toccata] 增益已更新: {gain:.3f}")

        if changed("bpm_override"):
            new_override = new_player.get("bpm_override")
            if new_override is not None and float(new_override) <= 0:
                raise ValueError("bpm_override 必须大于 0")
            self.bpm_override = new_override
            resolved_bpm = self._refresh_beat_duration()
            print(f"[Toccata] BPM 已更新: {resolved_bpm:g}（一拍 {self.beat_duration:.4f}s）")

        if changed("roll_ramp_ms"):
            value = new_player.get("roll_ramp_ms")
            if value is not None:
                self.roll_ramp_ms = int(value)
                print(f"[Toccata] 琶音铺开时长已更新: {self.roll_ramp_ms}ms")

        if changed("string_max_voices"):
            value = new_player.get("string_max_voices")
            if value is not None:
                self.string_max_voices = max(1, int(value))
                print(f"[Toccata] 弦乐最大声部已更新: {self.string_max_voices}")

        if changed("string_articulation"):
            value = new_player.get("string_articulation")
            if value is not None:
                self.string_articulation = max(0.0, min(1.0, float(value)))
                print(f"[Toccata] 弦乐断弓比例已更新: {self.string_articulation}")

        reverb_keys = ("reverb_level", "reverb_roomsize", "reverb_damping", "reverb_width")
        if any(changed(key) for key in reverb_keys):
            self.reverb_level = max(0.0, min(1.0, float(
                new_player.get("reverb_level", self.reverb_level)
            )))
            self.reverb_roomsize = float(
                new_player.get("reverb_roomsize", self.reverb_roomsize)
            )
            self.reverb_damping = float(
                new_player.get("reverb_damping", self.reverb_damping)
            )
            self.reverb_width = float(
                new_player.get("reverb_width", self.reverb_width)
            )
            self._apply_reverb_config()

        instrument_keys = ("sf2_path", "sf2_bank", "sf2_preset", "timbre")
        if any(changed(key) for key in instrument_keys):
            self._apply_instrument_config(new_player)

        for key in ("audio_period_size", "audio_periods", "input_backend"):
            if changed(key):
                print(f"[Toccata] {key} 的修改需要重启程序后生效")

    def _apply_performance_config(self, old_performance: dict, new_performance: dict):
        """步进制没有额外运行参数；积分制由 PointsToccata 覆盖。"""

    def _apply_reverb_config(self):
        try:
            self.fs.set_reverb(
                self.reverb_roomsize, self.reverb_damping,
                self.reverb_width, self.reverb_level,
            )
            print(
                f"[Toccata] 混响已更新: room={self.reverb_roomsize} "
                f"damp={self.reverb_damping} width={self.reverb_width} "
                f"level={self.reverb_level}"
            )
        except Exception as error:
            print(f"[Toccata] 混响热更新失败（忽略）: {type(error).__name__}: {error}")

    def _apply_instrument_config(self, new_player: dict):
        path = str(new_player.get("sf2_path", self.sf2_path))
        bank = int(new_player.get("sf2_bank", self.sf2_bank))
        preset = int(new_player.get("sf2_preset", self.sf2_preset))
        timbre_setting = new_player.get("timbre", self._timbre_setting)

        old_sfid = self.sfid
        new_sfid = old_sfid
        old_path = pathlib.Path(self.sf2_path)
        try:
            same_file = old_path.resolve() == pathlib.Path(path).resolve()
        except OSError:
            same_file = str(old_path) == path

        # 先收尾旧音色上的活动音符，避免换音色后旧音继续残留。
        self._release_all()
        try:
            self.fs.all_notes_off(self.channel)
        except Exception:
            pass

        loaded_new = False
        if not same_file:
            new_sfid = self.fs.sfload(path)
            if new_sfid == -1:
                raise FileNotFoundError(f"SF2 load failed:{path}")
            loaded_new = True

        try:
            if bank >= 0 and preset >= 0:
                chosen = (bank, preset, self.fs.sfpreset_name(new_sfid, bank, preset) or "")
            else:
                chosen = self._find_preset(new_sfid)
                if chosen is None:
                    raise RuntimeError(f"SoundFont 里找不到任何预设，无法发声: {path}")
            b, p, name = chosen
            if self.fs.program_select(self.channel, new_sfid, b, p) == -1:
                raise RuntimeError(
                    f"program_select 失败: bank={b} preset={p} ({path})"
                )
        except Exception:
            if loaded_new:
                try:
                    self.fs.sfunload(new_sfid, 0)
                except Exception:
                    pass
            raise

        if loaded_new:
            try:
                self.fs.sfunload(old_sfid, 0)
            except Exception as error:
                print(f"[Toccata] 卸载旧 SoundFont 失败（忽略）: {error}")

        self.sfid = new_sfid
        self.sf2_path = path
        self.sf2_bank = bank
        self.sf2_preset = preset
        self._timbre_setting = timbre_setting
        self.timbre = resolve_timbre(timbre_setting, path)
        print(
            f"[Toccata] 音色已更新: {path} bank={b} preset={p} {name} "
            f"({self.timbre})"
        )

    def _reload_score(self, score_path: str) -> bool:
        try:
            score, detected_bpm = self._load_score(score_path)
        except Exception as error:
            print(f"[Toccata] 乐谱热更新失败: {type(error).__name__}: {error}")
            return False
        with self.lock:
            self.score = score
            self.score_path = str(score_path)
            self.detected_bpm = detected_bpm
            self.cursor = 0
            self.current_beat = 0.0
        resolved_bpm = self._refresh_beat_duration()
        self._on_score_reloaded()
        print(
            f"[Toccata] 乐谱已更新: {score_path} "
            f"({len(score)} 个事件, BPM {resolved_bpm:g})"
        )
        return True

    def _on_score_reloaded(self):
        """积分制覆盖此钩子，在热更新乐谱后重建小节并回到开头。"""

    def _change_mode(self, new_mode: str, performance: dict):
        if new_mode == self.mode:
            return
        if new_mode == "points":
            from toccata_points import PointsToccata
            PointsToccata._setup_points(
                self,
                points_per_press=performance.get("points_per_press", 1),
                points_per_bar=performance.get("points_per_bar", 4),
                beats_per_bar=performance.get("beats_per_bar", 4.0),
            )
            previous_mode = self.mode
            self.__class__ = PointsToccata
            print(f"[Toccata] 演奏模式已切换: {previous_mode} -> points")
            if self._running:
                self._start_mode_runtime()
        elif self.mode == "points":
            self._stop_mode_runtime()
            with self._points_cond:
                self.__class__ = Toccata
                self.cursor = 0
                self.current_beat = 0.0
            print("[Toccata] 演奏模式已切换: points -> step")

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

    def _write_playback(self, payload: dict):
        """原子写快照，避免编辑器轮询时读到写了一半的 JSON。"""
        temporary = self.playback_path.with_name(
            f"{self.playback_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            with open(temporary, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(temporary, self.playback_path)
        except OSError:
            try:
                temporary.unlink()
            except OSError:
                pass
            try:
                with open(self.playback_path, "w", encoding="utf-8") as f:
                    json.dump(payload, f, ensure_ascii=False)
            except OSError:
                pass

    def _build_playback_payload(self, item: dict, beat_pos: float) -> dict:
        now = time.time()
        notes = [n for n in item.get("notes", []) if n != "R"]
        duration = float(item.get("duration", 1.0))
        # 实际延音由谱面时值 × release_multiplier 决定；视觉上至少保留一小段，
        # 让短促音符也能被前端轮询到并完成一次完整动效。
        sound_seconds = max(0.0, duration * self.beat_duration * self.release_multiplier)
        display_until = now + max(sound_seconds, 0.3)
        with self._playback_lock:
            self._playback_seq += 1
            event = {
                "seq": self._playback_seq,
                "beat": round(float(beat_pos), 3),
                "notes": notes,
                "duration": duration,
                "time": now,
                "until": display_until,
                "sound_until": now + sound_seconds,
            }
            # 保留至少最近两秒及仍在延音的事件，避免轮询/后台标签页一时卡顿丢音。
            history = [
                old for old in self._playback_history
                if old.get("until", 0) > now - 0.25 or now - old.get("time", 0) < 2.0
            ]
            history.append(event)
            self._playback_history = history
            events = [dict(entry) for entry in history]
        return {
            "beat": round(float(beat_pos), 3),
            "notes": notes,
            "duration": duration,
            "time": now,
            "mode": self.mode,
            "score_path": str(self.score_path).replace("\\", "/"),
            "seq": event["seq"],
            "session_id": self._playback_session_id,
            "events": events,
        }

    def _publish_playback(self, item: dict, beat_pos: float):
        payload = self._build_playback_payload(item, beat_pos)
        self._write_playback(payload)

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

    def _start_mode_runtime(self):
        """步进制无需后台调度器；积分制覆盖此钩子。"""

    def _stop_mode_runtime(self):
        """步进制无需后台调度器；积分制覆盖此钩子。"""

    def run(self):
        source = input_backend.get_source(self.input_backend)
        print(f"[Toccata] 输入后端: {type(source).__name__}")
        # 通过闭包动态分派，模式热切换后键盘事件立即交给新的模式实现。
        source.hook(lambda event: self._on_keypress(event))
        self._running = True
        self._start_mode_runtime()
        self._start_config_watcher()
        self._start_runtime_watcher()
        self._source_finished.clear()
        self._source_error = None
        source_ref = source

        def wait_for_source():
            try:
                source_ref.wait("esc")
            except BaseException as error:
                self._source_error = error
            finally:
                self._source_finished.set()

        # keyboard.wait("esc") 会一直阻塞且无法被 stop() 可靠唤醒，放到后台线程；
        # 主线程同时等待 ESC 或前端发出的停止请求。
        threading.Thread(
            target=wait_for_source, name="toccata-source-wait", daemon=True
        ).start()
        print(self._listening_banner)
        try:
            while not self._runtime_stop.is_set() and not self._source_finished.is_set():
                self._runtime_stop.wait(0.05)
            if not self._runtime_stop.is_set() and self._source_error is not None:
                raise self._source_error
        except KeyboardInterrupt:
            print("\n[Toccata] 收到中断，正在退出")
        finally:
            self._running = False
            self._stop_config_watcher()
            self._stop_mode_runtime()
            # ★ 无论怎么退出都要释放合成器。
            # 崩溃/Ctrl-C 时若不 delete()，ALSA 节点可能残留在 PipeWire 里，
            # 继续以很小的 quantum 拉着整个系统的音频图形，导致后续播放爆音。
            source.stop()
            self._stop_runtime_watcher()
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
