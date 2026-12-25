"""全局键盘输入后端（跨平台，Linux 免 root）。

背景
----
`keyboard` 库在 Linux 上读 `/dev/input`，但它写死了"必须是 root"：

    keyboard/_nixcommon.py:174  raise ImportError('You must be root ...')

这在 PyCharm / 普通终端里都很麻烦。其实读 `/dev/input/event*` 只需要文件读权限，
Fedora 上那批设备的权限是 `root:input 660`，所以把用户加进 `input` 组就够了，
不需要 sudo。这里就直接读 evdev 设备节点，零额外依赖。

两个后端
--------
  keyboard : 兼容老行为，需要 root
  evdev    : 直接读 /dev/input/event*，需要 input 组权限

`get_source()` 自动选择：root 就用 keyboard，否则试 evdev，都不行给出可执行的提示。
"""
from __future__ import annotations

import glob
import os
import select
import struct
import sys
import threading

EV_KEY = 0x01
KEY_ESC = 1
BTN_MOUSE_FIRST = 0x100          # BTN_* 从这里开始，鼠标按键要排除

# struct input_event（64 位 x86）：time.tv_sec, time.tv_usec, type, code, value
_EVENT_FMT = "llHHi"
_EVENT_SIZE = struct.calcsize(_EVENT_FMT)


class KeyEvent:
    """与 keyboard 库的事件对象保持同样的字段，方便回调复用。"""

    __slots__ = ("event_type", "name")

    def __init__(self, event_type: str, name: str):
        self.event_type = event_type
        self.name = name

    def __repr__(self):
        return f"KeyEvent({self.event_type}, {self.name})"


def parse_event(data: bytes):
    """解析一条 input_event。返回 (type, code, value)；长度不足时返回 None。"""
    if len(data) < _EVENT_SIZE:
        return None
    _sec, _usec, etype, code, value = struct.unpack(_EVENT_FMT, data[:_EVENT_SIZE])
    return etype, code, value


class EvdevSource:
    """直接读 /dev/input/event*，不需要 root。"""

    def __init__(self, devices: list[str] | None = None):
        self.devices = devices or sorted(glob.glob("/dev/input/event*"))
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []
        self._callback = None

    @staticmethod
    def available() -> bool:
        if sys.platform != "linux":
            return False
        for path in glob.glob("/dev/input/event*"):
            try:
                with open(path, "rb", buffering=0):
                    return True
            except OSError:
                continue
        return False

    def hook(self, callback):
        self._callback = callback
        for path in self.devices:
            try:
                f = open(path, "rb", buffering=0)
            except OSError:
                continue                      # 没权限的设备直接跳过
            t = threading.Thread(target=self._loop, args=(f,), daemon=True)
            t.start()
            self._threads.append(t)

    def _loop(self, fh):
        while not self._stop.is_set():
            try:
                ready, _, _ = select.select([fh], [], [], 0.2)
            except (OSError, ValueError):
                break
            if not ready:
                continue
            data = fh.read(_EVENT_SIZE)
            if not data:
                break                         # 设备断开
            parsed = parse_event(data)
            if parsed is None:
                continue
            etype, code, value = parsed
            if etype != EV_KEY:
                continue
            if value != 1:                    # 只取按下（0=松开, 2=自动重复）
                continue
            if code >= BTN_MOUSE_FIRST:       # 鼠标按键不是键盘
                continue
            if self._callback:
                self._callback(KeyEvent("down", f"KEY_{code}"))
            if code == KEY_ESC:
                self._stop.set()
                break

    def wait(self, key: str = "esc"):
        self._stop.wait()

    def stop(self):
        self._stop.set()


class KeyboardSource:
    """老的 keyboard 库后端，需要 root。"""

    def __init__(self):
        import keyboard as _kb
        self._kb = _kb

    @staticmethod
    def available() -> bool:
        if not sys.platform.startswith("linux"):
            return True
        return os.geteuid() == 0

    def hook(self, callback):
        self._kb.hook(callback)

    def wait(self, key: str = "esc"):
        self._kb.wait(key)

    def stop(self):
        try:
            self._kb.unhook_all()
        except Exception:
            pass


_HELP = """\
无法监听全局键盘：没有权限读取 /dev/input 设备。

两种解决办法，选一个：

  A. 授权当前用户（推荐，只需要做一次）
       sudo usermod -aG input $USER
     然后 **注销重新登录**（组权限要重新登录才生效），再正常运行即可。

  B. 直接用 root 跑
       sudo .venv/bin/python toccata.py

排查用：
  ls -l /dev/input/event*      # 应看到 root:input 且组可读
  id -nG                       # 确认 input 在组列表里
"""


def get_source(prefer: str | None = None):
    """按配置文件的选择返回输入后端；prefer 为 auto/None 时自动挑。"""
    prefer = (prefer or "auto").lower()

    if prefer == "keyboard":
        if not KeyboardSource.available():
            raise RuntimeError("input_backend=keyboard 需要 root 运行。\n\n" + _HELP)
        return KeyboardSource()

    if prefer == "evdev":
        if not EvdevSource.available():
            raise RuntimeError(_HELP)
        return EvdevSource()

    # auto：root 优先用 keyboard（行为最接近原版），否则用 evdev
    if sys.platform.startswith("linux") and os.geteuid() == 0:
        try:
            return KeyboardSource()
        except Exception:
            pass
    if EvdevSource.available():
        return EvdevSource()
    if KeyboardSource.available():          # Windows / macOS
        try:
            return KeyboardSource()
        except Exception:
            pass
    raise RuntimeError(_HELP)
