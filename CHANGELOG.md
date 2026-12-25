# Toccata Windows 11 迁移与演奏体验升级（2026-12-26）

本次迁移在保留原有 Linux 支持的基础上，补齐了 Windows 11 的音频、前后端联动和编辑器演奏体验。

### 1. Windows 音频与 FluidSynth

- Windows 主播放器与编辑器试听统一使用 48 kHz 采样率，优先尝试 WASAPI 共享模式，失败时回退 DSOUND；Linux 仍使用原来的 44.1 kHz / ALSA 路径。
- 新增 `audio_policy.py`：WASAPI 共享模式忽略 `audio.period-size`，Windows 至少使用 8 个音频周期，避免原先 3 个周期造成的缓冲不足和间歇性爆音；启动日志会显示实际驱动、采样率与周期策略。
- 编辑器的琴键试听改为复用常驻合成器进程：通过标准输入发送 `down` / `move` / `up` / `panic` 指令，按音高统计重叠指针，拖动演奏时不再为每个音重启 FluidSynth。
- 后端播放快照改为原子写入，并记录事件序号、会话 ID、音色路径及最近的有效事件；前端可完整接收短音符和连续演奏反馈。

### 2. 前后端联动与运行时热更新

- Toccata 运行时写入带心跳的 `.toccata_backend.json` 并监听 `.toccata_control.json`；编辑器显示“PyCharm 演奏中”，可以从停止按钮结束后端进程。
- PyCharm 后端和前端试听互斥：后端正在演奏时，编辑器试听、单音和琴键试听会被拒绝，避免两套合成器同时发声。
- 保存 `config.toml` 后，正在运行的后端会自动应用可热更新的设置：音量、延音倍率、BPM、混响、音色、琶音铺开时长、弦乐声部/断奏、积分参数、乐谱以及 step / points 模式；音频缓冲设置会提示需重启。
- 前端修改 SoundFont 后会切换并保存，运行中的后端随之重新加载音色和预设；写入配置和运行快照均采用临时文件替换，避免读到半份文件。

### 3. 转录与原始 MIDI 旁挂

- 运行 `transcription.py` 转谱后，会自动为 `scores/` 下缺少原始对照的乐谱补齐 `.source.json` 旁挂，不再需要手动运行 `make_sidecar.py --all`；旁挂失败不会中断主转谱流程。
- `make_sidecar.py --all` 复用同一套 MIDI 匹配与补齐逻辑。

### 4. 编辑器演奏反馈与操作

- 新增四种可选演奏动效：柔光脉冲、涟漪扩散、流光描边、极光渐变；可自定义光色或恢复跟随主题，选择会保存在浏览器中。
- 修复复数音符块同时经过播放线时漏触发的问题：后端保留短时事件历史，前端按序号合并并在每帧解析各音高命中状态。
- 固定播放线改为独立的可拖动停靠线：演奏时它不随音乐移动，音符向它靠近；仍可随时拖动以移动到新的观察位置，演奏不中断、也不会因拖动而跳转。
- 顶部“旋转 0°”文字按钮替换为逆时针/顺时针两个图标按钮；旋转时播放线、琴键、网格和播放滚动方向保持一致。
- 新增播放模式按钮，可在顺序播放、列表循环、单曲循环间切换并记住选择；手动切换曲目时仍自动加载对应乐谱。

### 5. 琴键、音高布局与自适应视图

- 新增音高布局选择：真实感的钢琴黑白键与原有半音轨道，可在界面切换并记住。
- 钢琴键盘支持鼠标/触控按住、滑过切音与松开，带按下高亮；横向和旋转布局下均能正常演奏。
- 编辑器高度随横向布局自适应，旋转布局按视口宽度缩放；缩放范围 0.1×–3×，修复滚轮缩放闪烁、跳动和 3× 白屏问题。
- 中英文界面补齐新增控件、状态与播放提示。

### 6. 仓库与可移植性

- 默认配置指向随仓库提供的 `fonts/Full Grand Piano.sf2`，避免克隆后引用本机独占音色。
- `.gitignore` 明确只跟踪 `fonts/Full Grand Piano.sf2` 与 `fonts/Chinese Guqin Piano-v1.5.sf2`；其余 SF2（含大写扩展名）、Windows 重复解压的 `native/fluidsynth/` 运行时均保持本地。
- MIDI 只跟踪 `midis/Call of Silence [钢琴].mid`；`scores/` 与 `scores_raw/` 只保留目录占位，JSON 作为过程产物由转谱重新生成。

# Toccata v0.2.0 版本更新通告（待发布）

> 状态：待审阅 / 待发布
> 日期：2026-12-17
> 版本号：v0.2.0（当前 `pyproject.toml` 仍为 0.1.0，待确认后再统一）

这一版把 Toccata 从“按一次键推进一个音/和弦”的键盘演奏器，扩展成了一个支持**双演奏模式、双解析规则、音频回音幻影清理、空间混响回补、可视化对照编辑、前端一键转谱和中英双语界面**的完整本地演奏/编辑工作台。

### 版本亮点

- **音频解析优化**：基于原始音频起音强度的回音/混响幻影过滤，保留旋律力度与密度，并额外保留未过滤对比谱；
- **演奏优化**：积分制按小节自动演奏、独立解析规则、FluidSynth 混响参数、SF2 预设自动探测、低延迟音频缓冲；
- **编辑器增强**：逐音时值与力度、音高配色、幽灵对照层、应用/一键转录、图标播放控制、结尾自动回到开头；
- **双语界面**：全页面中英文切换（含配置参数、悬浮说明、对照面板、按钮和状态提示）。

---

## 1. 新增积分制演奏模式

保留原有 **step 模式**不变，同时新增独立的 **points 模式**：

- 每按一次键获得积分；
- 积分达到阈值后自动扣除，并按乐谱 BPM 自动演奏下一小节；
- 小节内按原谱 `start` 时间依次/和弦触发，节奏不再由按键间隔决定；
- 演奏期间可以继续按键积攒下一小节；
- 空小节、`phrase_break`、休止符自动跳过；
- 播到结尾后回到第一小节循环；
- ESC 退出，退出时停止调度线程并释放 FluidSynth。

配置示例：

```toml
[performance]
mode = "points"        # step / points
points_per_press = 1   # 每按一次键获得多少积分
points_per_bar = 4     # 每按 4 次键自动演奏 1 小节（前端叫“演奏频率”）
beats_per_bar = 4      # 一小节拍数
```

- 前端顶栏增加 `Step / Points` 滑动开关，切换后自动写回 `config.toml`；
- 顶栏新增“演奏频率”输入框，可直接调整“每按多少次键演奏一小节”；
- Home 的 Performance 区也提供同样的配置项；
- 积分制播放器为独立实现 `toccata_points.py`，原有 `Toccata` 类逻辑保持不变；
- 此外新增 `measures.py` 做乐谱小节切分，积分制按固定时长（默认 4 拍）而非固定音符数量演奏。

## 2. 两套解析规则，两份独立输出

新增按演奏模式选择解析参数的机制：

- `step` 模式使用原有 `[transcription]` / `[segment]` / `[filter]` / `[normalize]`；
- `points` 模式使用独立规则段：

```toml
[transcription_points]
[segment_points]
[filter_points]
[normalize_points]
```

`transcription.py` 新增统一规则解析函数 `resolve_rule_sections()`；读取器、播放器和前端配置页都会跟随当前 `[performance] mode` 选择对应配置。

两份乐谱路径完全分开：

```toml
[player]
score_path = "scores/Call of Silence [钢琴].json"              # step
score_path_points = "scores/Call of Silence [钢琴].points.json"  # points
```

- 切换模式时前端自动加载对应乐谱；
- Home 新增 `Score` 与 `Score (Points)` 两个独立选择项；
- 两种模式的解析输出路径也分别配置，互不覆盖。

points 模式默认参数以“尽可能保留原 MIDI 的旋律、力度和密度”为目标：

- 量化网格 48 分（120 BPM 下约 10.4ms）；
- 关闭力度归一化，保留原绝对力度；
- 关闭音区力度门槛和最短音符激进过滤；
- 关闭普通幻影清除与同音高粘合；
- DP 分段 `beta = 0`、关闭和声合并、最大声部数提升到 16；
- 归一化保留最短 0.01 拍。

同时保留一份未做回音过滤的对比谱：

```toml
[transcription_points]
output_unfiltered_path = "scores/Call of Silence [钢琴].points.raw.json"
```

## 3. 音频起音验证的回音幻影过滤

AI 转谱会把原音频中的混响/回声尾巴识别成大量同音高碎片。本版新增 `audio_onsets.py`：

- 通过系统 `ffmpeg` 解码原始音频，不需要在主环境额外安装 librosa/soundfile；
- 计算**按音高的频带起音强度**（基频 + 泛音的谱通量），避免只依赖全频带起音而被其他和弦音干扰；
- 对同音高候选做联合判断：
  - 与前一音首尾相接 / 间隔很近；
  - 自身频带没有明显起音峰值；
  - 力度下降、时值很短；
- 命中的碎片**并入前一个音并延长其 duration**，而不是简单删除，避免长音被截短；
- 保护真正的长音重复（例如和弦换句时重新触发的长音）。

相关配置在 `[filter_points]`：

```toml
audio_path = "audios/Call of Silence [钢琴].mp3"
remove_reverb_ghosts = true
reverb_window_sec = 1.5
reverb_onset_ratio = 0.35
reverb_velocity_ratio = 0.85
reverb_contiguous_gap_sec = 0.05
reverb_fragment_max_sec = 0.5
reverb_fragment_velocity_ratio = 0.9
```

《Call of Silence》当前实测：

| 版本 | 事件 | 音符 |
|---|---:|---:|
| step 模式 | 285 | 619 |
| points 未过滤对比版 | 737 | 1119 |
| points 回音过滤版 | 357 | 559 |

## 4. 播放器混响与前端效果参数

在剥离回音碎片后，通过 FluidSynth 内置混响补回空间感：

```toml
[player]
reverb_level = 0.35
reverb_roomsize = 0.65
reverb_damping = 0.35
reverb_width = 0.8
```

- `Toccata` 初始化时调用 `set_reverb(...)`，`PointsToccata` 继承同一套设置；
- 编辑器预览播放器 `preview_player.py` 同步读取混响配置；
- Home 的 Player 区新增 Reverb Level / Room / Damp / Width 四个滑块；
- 把 `reverb_level` 设为 0 可听干声对比。

## 5. 编辑器与解析对照增强

- **逐音时值/力度**：读取时使用 `durations` / `velocities` 数组，保存/导出时如果同组各音不同会重新写回数组，不再把和弦内所有音都拉成同一个最长时值；
- **按音高配色**：12 音级对应 12 种颜色，重叠音符不再全部是同一种黄色；
- **“对照”面板**：
  - 原始音幽灵层，区分过滤掉 / 通过但缺失 / 已进入乐谱；
  - 缺失/异常音列表，点击可跳转到对应音高行并高亮；
  - 滑块实时预览参数变化；
  - 新增 **应用** 按钮：把面板参数写入当前模式的 Filter 配置并同步 Home；
  - 新增 **一键转录** 按钮：应用参数并立即运行 `transcription.py`；
- 工具栏新增 **Transcribe** 按钮（Home 和 Editor 都有），无需离开前端运行转谱；
- 工具栏播放控制改为图标按钮：
  - `▶` / `■` 播放 / 停止；
  - `⏮` 回到开头；
  - `⏭` 下一首旋律（自动跳过 `.points` / `.points.raw` 变体）；
- 修复播放线越过最后一个音后继续向空音区移动的问题：最后一个音结束时停止后端预览、暂停、播放线归零并滚回开头；
- 修复“对照”滑块与实际配置不一致：打开面板时从当前模式的 Filter 段同步参数，预览请求包含全部过滤参数；
- 修复配置保存会丢掉 `[performance]`、`[segment]`、`*_points` 等段的问题，并会从磁盘补齐旧标签页缺失的新字段。

## 6. 转谱流水线与工具链

- 解析预览接口 `/api/preview/transcribe` 与前端 JS 过滤镜像 `editor/src/sourceModel.js`；
- 侧挂原始 MIDI 音符供对照：`scores/xxx.source.json`、`make_sidecar.py`、`/api/source`；
- 覆盖统计与诊断：`coverage.py`、`diagnose.py`；
- 手工补音：`/api/edits` + `apply_edits()`；
- 离线渲染：`render.py`；
- 键盘输入后端：新增 `input_backend.py`（Linux evdev 免 root / 需 input 组），保留 `keyboard` 后端；
- 实验性工具：`separate.py`（Demucs 分轨）、`vocal_to_midi.py`（torchcrepe 人声转 MIDI）；
- 其他修复：SF2 预设自动探测（如 Arianna's Violin 的 bank 0 / preset 40）、FluidSynth 音频缓冲 512×3 降低 PipeWire xrun、长音低力度保护、衰减幻影判定避免误删真实重复音、量化时保留原始时值。

## 7. 全页面中英双语切换

- 右上角新增语言切换按钮：中文界面显示 `English`，英文界面显示 `中文`；
- 选择保存在浏览器 `localStorage`，刷新后保持；
- 新增 `editor/src/i18n.js` 双向词典：英文界面翻译所有中文文案，中文界面同时翻译原有英文配置项/按钮/面板标题；
- 覆盖范围包括：Home 配置页全部参数名与悬浮解释、Section 标题、顶栏工具栏、播放控制、对照面板、图例、异常音列表、右键菜单、状态提示、错误提示和页脚；
- 技术术语（BPM、SF2、MIDI、JSON、SoundFont、Note 名称等）保留通用英文缩写，其余界面文案均随语言切换。

## 8. 音频解析与演奏优化汇总

本版在听感/解析质量方向的主要工作：

- 音频起音验证的回音幻影过滤（`audio_onsets.py`）：分音高频带谱通量 + MIDI 力度/间隔联合判据，比只看 MIDI 更不容易误伤真实重复音；
- 同音短碎片按“同一长音”合并：优先合并首尾相接、短时值或力度下降的碎片，保护真正重新触发的长音；
- points 解析保真规则：48 分网格、关闭力度归一化与激进过滤、DP 不合并、提高单事件音数上限；
- 保留 `points.raw.json` 未过滤版本，方便 A/B 对比回音过滤效果；
- 播放层内置混响（Level / Room / Damp / Width）及编辑器预览同步，用效果层补回被剥离的空间感；
- SF2 预设自动探测（解决 Arianna's Violin 等非 bank 0/preset 0 音色无声）、FluidSynth 音频缓冲 512×3 降低 PipeWire xrun、`release_multiplier` 可调。

## 9. 升级/使用提示

1. 重新运行一次转谱，分别生成 step 与 points 的乐谱文件；
2. 确认 `[player] score_path` 与 `score_path_points` 指向正确的两份文件；
3. 对比回音过滤效果时，在编辑器中选择 `.points.raw.json` 与 `.points.json`；
4. 回音过滤需要 `[filter_points] audio_path` 指向原始音频，并确保系统有 `ffmpeg`；缺失时会自动跳过，不影响主流程；
5. 如果切换到 points 模式，记得点一次 Transcribe 重新生成本模式的乐谱；
6. 转谱模型环境仍单独放在 `.venv-transcribe`，主运行环境按 `uv sync` 安装即可。

## 10. 已知限制

- 回音过滤基于音频起音强度与 MIDI 特征的启发式规则，不能保证 100% 区分所有真实重复音与混响尾巴；
- 尚未接入基于深度模型的音频去混响，当前方案是“清理幻影 + 播放层加混响”；
- `separate.py` / `vocal_to_midi.py` 为实验性原型，尚未在真实人声素材上验证并接入主流程；
- 编辑器暂时不支持逐音力度/时值手动编辑（只保留与写回）。
