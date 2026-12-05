# 食譜：描述畫面內容

## 適用的需求

- 「讓 AI 一直描述相機看到什麼」「檢查電路板有沒有缺件，把結果寫在畫面上」。

沒有警報，只把模型的回答持續寫在畫面上。

## 節點與接線

```
VideoSource.0      → RateLimit.0
RateLimit.0        → AutoPrompt_ICL.0
AutoPrompt_ICL.0   → vLLM.0
vLLM.1             → VideoOverlay.0       （輸出 1：邊生成邊更新的文字）
VideoSource.0      → VideoOverlay.0
VideoOverlay.0     → VideoOutput.0
```

範例 preset：`presets/SceneDescription_PCBInspection_Qwen3-VL-8B.json`、`presets/Arrest_webrtc_advan.json`。

## 要改的參數

- `AutoPrompt_ICL.template`：例如 `<reset><image>Describe the image concisely.`（`AutoPrompt_ICL` 的預設）。
- `vLLM.model`、`vLLM.max_output_tokens`：描述越長越慢。
- `VideoOverlay.font_size`：文字大小。

## 陷阱

- 描述畫面用 `vLLM` 輸出 1（累積的文字）讓畫面上的字逐步出現；要接警報時改用輸出 2（完整答案）（兩份範例 preset 用輸出 1；警報範例都用輸出 2）。
- `presets/Arrest_webrtc_advan.json` 的 `vLLM` 帶著第一代節點留下的舊欄位（`max_tool_calls`、`max_history_turns`），現在的 `vLLM` 沒有這兩個參數，照抄範例時拿掉（tests/test_ai_support_pack.py 記錄的舊欄位）。
