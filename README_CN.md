# 🎹 Toccata

[English](README.md) | [简体中文](README_CN.md)

**Toccata** 是一个交互式音乐播放与可视化工具，将乐谱转换为可演奏、可编辑的交互式体验。

Toccata 不采用传统的固定时间轴播放方式，而是允许用户通过键盘输入，**每按下一次按键，就推进乐谱中的一个音符或和弦**。项目将 MIDI 转谱、乐谱处理、实时音频合成以及可视化乐谱编辑整合到了一套工作流中。

---

## ✨ 功能特性

### 🎹 交互式演奏

* 通过键盘输入逐个推进音符或和弦。
* 支持全局键盘钩子，即使程序没有获得焦点也可以进行演奏。
* 使用 **FluidSynth** 实时进行 MIDI 音频合成。
* 自动处理休止符和乐句间隔。
* 保留源演奏中的力度与节奏信息。
* 演奏过程中实时同步前端编辑器中的音符状态。

### 🎼 可视化乐谱编辑器

Toccata 提供可视化乐谱编辑器，用于查看和编辑生成的乐谱。

* 基于钢琴卷帘窗（Piano Roll）的可视化乐谱编辑。
* 支持选择和移动单个音符。
* 支持在时间轴和音高范围内进行滚动。
* 支持撤销 / 重做：

  * `Ctrl + Z` — 撤销
  * `Ctrl + Shift + Z` — 重做
* 点击音高轴可以直接试听当前乐器对应的音高。
* 演奏过程中正在播放的音符会实时高亮。

### 🔄 灵活的播放方向

乐谱可以旋转，以适应不同的演奏方向。

* 左键点击旋转按钮：逆时针旋转 90°。
* 右键点击旋转按钮：顺时针旋转 90°。
* 支持横向和纵向两种演奏方向。
* 旋转后时间轴与音高轴会自动适配当前方向。
* 无论当前采用何种方向，缩放操作始终以时间轴为基准。

### 📍 播放线与视图跟随

编辑器提供两种播放线模式：

**自由播放线**

播放线随着乐谱正常移动。当播放位置即将离开当前可视区域时，编辑器会自动滚动，使播放线保持在可视范围内。

**固定播放线**

播放线固定在视图起始位置，音符随着演奏方向向播放线移动。

这种设计允许用户在传统的滚动时间轴模式与固定阅读位置模式之间进行选择。

### 🎨 主题系统

编辑器提供可自定义的主题系统，并支持多种视觉主题。

主题系统旨在提供：

* 更丰富的配色组合。
* 高对比度界面。
* 专业音乐制作软件风格的视觉设计。
* 相较默认主题更加灵动、鲜明的界面方案。

---

## 🧩 环境要求

### Python

需要 Python 3.10 以上（转谱模型需要 3.12）。

安装运行时依赖（推荐用项目自带的 `uv` 环境）：

```bash
uv sync          # 按 uv.lock 创建 .venv
./run.sh         # 用 .venv 启动，避免误用系统 Python
```

等价的手动安装：

```bash
pip install keyboard pyfluidsynth pretty_midi tomli
```

> **注意：** Python 软件包名称是 `pyfluidsynth`，而不是 `fluidsynth`。
> 两者名称相似，但实际上是不同的软件包。

**关于转谱模型（PyTorch）**：`piano_transcription_inference` 与 `basic-pitch`
只在"音频 → MIDI"这一步用到，而且体积很大（PyTorch 约 1GB），所以**不作为项目依赖**，
单独建环境安装即可，详见下文「将音频转换为 MIDI」。

### SoundFont

Toccata 使用的 SoundFont 资源来自：

[RadialSynth](https://github.com/draconian9908/RadialSynth?utm_source=chatgpt.com)

当然你也可以使用其他 SoundFont 资源来自：

[musical-artifacts](https://musical-artifacts.com/)

---

## 🚀 使用方法

### 1. 播放已有乐谱

如果已经拥有生成好的乐谱 JSON 文件：

```bash
python toccata.py
```

按下任意键即可推进至下一个音符或和弦。

按下：

```text
ESC
```

退出程序。

---

### 2. 将新的音乐作品转换为乐谱

#### 第一步 — 将音频转换为 MIDI

有两种来源可选，效果差别很大：

**方案 A：ai-midi（在线服务，最省事）**

[ai-midi](https://ai-midi.com/) 把音频转成 MIDI，把生成的 `.mid` 放进 `midis/`。
优点是无需本地环境，缺点是识别精度一般，会产生较多幻影音和碎片。

**方案 B：piano_transcription_inference（本地，推荐）**

基于 PyTorch、用 MAESTRO 钢琴数据集训练的转谱模型，对钢琴录音明显更准
（在《Call of Silence》上，检测到的音符是 ai-midi 的近两倍）。

它依赖 PyTorch，体积较大，所以**不放进项目主依赖**，单独建一个环境：

```bash
uv venv --python 3.12 .venv-transcribe
uv pip install --python .venv-transcribe/bin/python \
    torch --index-url https://download.pytorch.org/whl/cpu
uv pip install --python .venv-transcribe/bin/python \
    piano_transcription_inference audioread

# 关键：模型要求 16kHz 单声道，采样率不对会让整条时间轴被拉长
ffmpeg -y -i "audios/xxx.mp3" -ac 1 -ar 16000 build/xxx_16k.wav

MPLCONFIGDIR=/tmp/mpl HOME="$PWD" .venv-transcribe/bin/python - <<'PY'
import soundfile as sf
from piano_transcription_inference import PianoTranscription
audio, sr = sf.read("build/xxx_16k.wav", dtype="float32")
assert sr == 16000, "模型只接受 16kHz"
PianoTranscription(device="cpu").transcribe(audio, "midis/xxx.mid")
PY
```

> 注意：`piano_transcription_inference` 自带的 `load_audio()` 与新版 librosa 不兼容，
> 上例直接用 `soundfile` 读取，绕开这个函数。

#### 第二步 — 运行转谱处理流程

```bash
python transcription.py
```

最终生成的乐谱文件将保存至：

```text
scores/your_piece.json
```

其中包含 BPM 信息。

#### 辅助工具

| 工具 | 用途 |
|---|---|
| `diagnose.py` | 逐个音追踪它在哪个阶段被丢弃，输出 CSV 清单 |
| `render.py` | 把乐谱或 MIDI 离线渲染成 WAV，用于 A/B 对比 |
| `run.sh` | 用项目虚拟环境启动，避免误用系统 Python |

```bash
# 对比"原曲"和"生成的乐谱"
python render.py --midi  "midis/xxx.mid"             -o build/原曲.wav
python render.py --score "scores/xxx.json"           -o build/乐谱.wav

# 看丢音发生在哪一步
python diagnose.py --midi midis/xxx.mid --csv build/lost.csv
```

---

## 📝 乐谱数据格式

Toccata 使用轻量化 JSON 格式保存乐谱。

```json
{
  "bpm": 95.0,
  "score": [
    {
      "notes": ["F#4"],
      "duration": 2.0,
      "velocity": 85
    },
    {
      "notes": ["A4"],
      "duration": 0.938,
      "velocity": 82
    },
    {
      "notes": ["C#5", "F#4"],
      "duration": 4.25,
      "velocity": 79
    },
    {
      "notes": ["R"],
      "duration": 4.25,
      "type": "phrase_break"
    },
    {
      "notes": ["E4"],
      "duration": 1.5,
      "velocity": 88
    }
  ]
}
```

### 字段说明

| 字段         | 说明                        |
| ---------- | ------------------------- |
| `bpm`      | 乐谱速度                      |
| `notes`    | 音符名称列表，`["R"]` 表示休止符      |
| `duration` | 音符持续时间，单位为拍               |
| `velocity` | MIDI 力度，范围为 1–127         |
| `type`     | 可选的结构信息，例如 `phrase_break` |
| `velocities` | 可选。每个音各自的力度，与 `notes` 一一对应 |
| `durations`  | 可选。每个音各自的时值（拍），与 `notes` 一一对应 |
| `roll`       | 可选。为 `true` 时按顺序"滚奏"而不是同时按下（琶音） |

其中 `duration: 1.0` 表示在当前 BPM 下的一个四分音符。

**关于表现力**：一个和弦里各声部的力度可以差 40 以上、时值可以差一两秒。
如果只存一个 `velocity` / `duration`，这些差异会被抹平，听起来会"没有灵魂"。
所以当一个事件内部的力度或时值不一致时，会额外写出 `velocities` / `durations` 数组：

```json
{
  "notes": ["E2", "B2", "E3", "E4", "B4"],
  "start": 12.25,
  "duration": 4.0,
  "velocity": 92,
  "velocities": [68, 70, 76, 92, 82],
  "durations": [4.0, 4.0, 4.0, 4.0, 2.06],
  "roll": true
}
```

旧播放器会忽略这两个字段（向后兼容）；新播放器按每个音自己的力度与时值发声。

`phrase_break` 用于表示乐句之间的结构性停顿，播放时会自动跳过。

---

## 🏗️ 项目架构

Toccata 当前的整体工作流程如下：

```text
                    音频文件
                 WAV / MP3 / 等
                        │
                        ▼
              ┌───────────────────┐
              │    	  AI-MIDI     │
              │     神经网络 AMT    │
              └─────────┬─────────┘
                        │
                        ▼
                       MIDI
                        │
                        ▼
              ┌───────────────────┐
              │     乐谱分析      	│
              │                   │
              │ • 噪声过滤        	│
              │ • 残响音符清理   	   │
              │ • 音符合并       	│
              │ • 声部划分       	│
              │ • 节奏量化        	│
              │ • 和弦分组        	│
              │ • 休止符检测        │
              │ • 乐谱标准化        │
              └─────────┬─────────┘
                        │
                        ▼
                    score.json
                        │
             ┌──────────┴──────────┐
             │                     │
             ▼                     ▼
      ┌──────────────┐      ┌──────────────┐
      │   Toccata    │      │   乐谱编辑器   │
      │   播放后端     │◄────►│    前端     	│
      └──────┬───────┘      └──────────────┘
             │
             ▼
          全局键盘
             │
             ▼
        FluidSynth / SF2
             │
             ▼
            🎹 音频
```

### 乐谱处理

转谱流程包含多个阶段：

```text
MIDI
 │
 ├─ filter_noise          # 噪声过滤
 ├─ remove_decay_ghosts   # 残响伪音符清理
 ├─ merge_same_pitch      # 相同音高音符合并
 ├─ separate_voices      # 高低声部划分
 ├─ quantize_to_grid      # 节奏网格量化
 ├─ group_into_chords     # 和弦聚类
 ├─ insert_rests          # 休止符检测
 └─ normalize_score       # 乐谱标准化
 │
 ▼
score.json
```

该流程的目标是将自动转谱产生的 MIDI 数据进行清理和标准化，使其转换为适合交互式演奏的紧凑乐谱格式。

### 播放系统

播放引擎主要负责：

* 全局键盘输入。
* 乐谱进度控制。
* 自动跳过乐句间隔。
* MIDI `noteon` / `noteoff` 事件。
* 音符释放尾音。
* 活跃音符定时器管理。
* FluidSynth SoundFont 音频合成。

---

## 🖥️ 可视化编辑器

可视化编辑器目前位于：

```text
editor/
```

开发阶段可以使用：

```bash
npm run dev
```

启动前端开发服务器。

目前编辑器仍然通过本地浏览器运行，独立桌面应用版本尚在开发规划中。

### 桌面应用

项目目前正在评估使用 **Tauri** 将前端编辑器打包为独立桌面应用。

选择 Tauri 主要考虑：

* 提供独立的桌面应用窗口。
* 更轻量的运行环境。
* 原生桌面集成能力。
* 相较 Electron 通常具有更小的应用体积。
* 为未来发布 Linux 版本提供基础。

桌面应用打包属于当前项目的后续开发方向，并非目前的默认运行方式。

---

## 🛠️ 开发状态

Toccata 目前仍处于持续开发阶段。

### 已实现

* [x] 音频 → MIDI 转谱流程
* [x] MIDI → 标准化乐谱转换
* [x] JSON 乐谱格式
* [x] 交互式键盘演奏
* [x] FluidSynth 音频合成
* [x] 可视化乐谱编辑器
* [x] 音符选择与编辑
* [x] 撤销 / 重做
* [x] 演奏状态实时高亮
* [x] 点击音高轴试听
* [x] 横向 / 纵向乐谱方向
* [x] 播放线自动跟随
* [x] 固定播放线模式
* [x] 播放位置自动滚动
* [x] 可自定义编辑器主题

### 计划中

* [ ] Tauri 桌面应用
* [ ] Windows 原生打包
* [ ] Linux 原生打包
* [ ] 更完善的乐谱编辑工具
* [ ] 扩展主题系统
* [ ] 更完善的 MIDI / 乐谱导入与导出
* [ ] 更多可配置乐器与音频合成选项

---

## 📁 项目结构

```text
Toccata/
├── toccata.py              # 交互式播放引擎
├── transcription.py        # MIDI 转谱处理流程
├── editor/                 # 可视化乐谱编辑器
│   └── src/
│       └── editor.jsx
├── midis/                  # 原始 MIDI 文件
├── scores/                 # 生成的 JSON 乐谱
└── ...
```

---

## 📄 开源协议

项目目前尚未确定最终开源协议，计划在首次正式公开发布前补充。
