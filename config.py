import sys
import pathlib


if sys.version_info >= (3, 11):
    import tomli
else:
    try:
        import tomli
    except ImportError:
        raise ImportError("You need toml installed to run this script.")

_ROOT = pathlib.Path(__file__).resolve().parent
_CONFIG_PATH = _ROOT / "config.toml"

def load() -> dict:
    if not _CONFIG_PATH.exists():
        raise FileNotFoundError(
            f"Config file not found at {_CONFIG_PATH}."
        )
    with open(_CONFIG_PATH, "rb") as f:
        return tomli.load(f)

_config = None

def get() -> dict:
    global _config
    if _config is None:
        _config = load()
    return _config