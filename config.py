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


def get() -> dict:
    global _config
    if _config is None:
        _config = load()
    return _config
