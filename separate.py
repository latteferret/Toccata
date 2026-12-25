"""音轨分离（Demucs 包装）。

把完整混音拆成 vocals / drums / bass / other 四轨（或只分人声）。

    python separate.py "audios/xxx.mp3"                 # 四轨
    python separate.py "audios/xxx.mp3" --two-stems vocals
    python separate.py "audios/xxx.mp3" -o build/stems

注意：
  · 分离是**估计**，不是无损拆解；人声轨里会有伴奏残留和相位伪影。
  · 模型缓存放 ./.torch（不写 $HOME，避免只读环境报错）。
  · CPU 上大约 4 倍速（3 分钟歌 ≈ 1 分钟），首次会下载约 80MB 模型。

依赖（装在 .venv-transcribe，不进主依赖）：
    torch, torchaudio（版本必须一致）, demucs
"""
from __future__ import annotations

import argparse
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("-o", "--output", default="build/stems")
    ap.add_argument("--two-stems", default=None,
                    help="只分离出某一轨，例如 vocals")
    ap.add_argument("--model", default="htdemucs")
    ap.add_argument("--device", default="cpu")
    a = ap.parse_args()

    out = (ROOT / a.output).resolve()
    out.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    env.setdefault("TORCH_HOME", str(ROOT / ".torch"))
    env.setdefault("MPLCONFIGDIR", "/tmp/mpl")

    cmd = [sys.executable, "-m", "demucs", "-d", a.device, "-n", a.model, "-o", str(out)]
    if a.two_stems:
        cmd += ["--two-stems", a.two_stems]
    cmd.append(str(pathlib.Path(a.audio).resolve()))

    print("[分离]", " ".join(cmd[:8]), "...")
    subprocess.run(cmd, check=True, env=env)

    stem_dir = out / a.model / pathlib.Path(a.audio).stem
    print(f"[输出] {stem_dir}")
    for f in sorted(stem_dir.glob("*.wav")):
        print(f"  {f.name}")


if __name__ == "__main__":
    main()
