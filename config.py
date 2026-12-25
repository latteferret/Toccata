import sys
import pathlib

# Python 3.11+ 自带 tomllib；更老的版本回退到 tomli
if sys.version_info >= (3, 11):
    import tomllib as _toml
else:
    try:
        import tomli as _toml
    except ImportError:
        raise ImportError(
            "Python < 3.11 读取 config.toml 需要 tomli：pip install tomli"
        )

_ROOT = pathlib.Path(__file__).resolve().parent
_CONFIG_PATH = _ROOT / "config.toml"


def load() -> dict:
    if not _CONFIG_PATH.exists():
        raise FileNotFoundError(
            f"Config file not found at {_CONFIG_PATH}."
        )
    with open(_CONFIG_PATH, "rb") as f:
        return _toml.load(f)


_config = None
_config_revision = None


def revision() -> tuple[int, int]:
    """返回当前配置文件的变更标识，供热更新逻辑检测保存操作。"""
    stat = _CONFIG_PATH.stat()
    return stat.st_mtime_ns, stat.st_size


def get() -> dict:
    global _config, _config_revision
    try:
        current_revision = revision()
    except OSError:
        current_revision = None
    if _config is None or current_revision != _config_revision:
        _config = load()
        _config_revision = current_revision
    return _config
