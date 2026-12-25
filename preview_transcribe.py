"""解析预览：用指定参数跑一遍完整流程，把结果写到 JSON。

由编辑器的 /api/preview/transcribe 调用（详见 editor/vite.config.js）。

用法：
    python preview_transcribe.py params.json
    params.json: {"midi": "midis/xxx.mid", "out": "/tmp/x.json", "overrides": {...}}
"""
import json
import sys

import transcription as T


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        params = json.load(f)

    result = T.build_final_score(
        params["midi"],
        debug=False,
        **params.get("overrides", {}),
    )
    with open(params["out"], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    print(f"OK {len(result['score'])}")


if __name__ == "__main__":
    main()
