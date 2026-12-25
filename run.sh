#!/usr/bin/env bash
# 用项目自带的虚拟环境启动 Toccata，避免用系统 Python 跑而缺依赖。
#
# 用法：
#   ./run.sh                 # 演奏（config.toml 里配的乐谱）
#   ./run.sh --check         # 只检查环境，不启动
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="$DIR/.venv/bin/python"

if [ ! -x "$PY" ]; then
  echo "找不到项目虚拟环境: $PY" >&2
  echo "先在项目根目录执行: uv sync" >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  "$PY" - <<'PYEOF'
import sys
print("解释器 :", sys.executable)
import fluidsynth, pretty_midi, keyboard
print("依赖   : fluidsynth / pretty_midi / keyboard 就绪")
import ctypes.util
print("libfluidsynth:", ctypes.util.find_library("fluidsynth"))
PYEOF
  exit 0
fi

exec "$PY" "$DIR/toccata.py" "$@"
