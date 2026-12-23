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

- `AutoPrompt_ICL.template`：看一張畫面用 `<reset><image>Describe the image concisely.`（`AutoPrompt_ICL` 的預設）。兩份範例 preset 都看一段影片：`<reset><video>` 加 32 或 64 個 `<image>` 再加 `</video>` 和問題，模型要能看影片（見 `overview.md` 的 `AutoPrompt_ICL`），`vLLM.video_fps` 要等於 `RateLimit.rate`（範例都是 8）。
- `vLLM.model`、`vLLM.max_output_tokens`：描述越長越慢。
- `VideoOverlay.font_size`：文字大小。

## 陷阱

- 疊字的畫面從 `VideoSource` 拿（`VideoSource.0 → VideoOverlay.0`，原本的流暢度）；`presets/Arrest_webrtc_advan.json` 改從 `RateLimit` 拿（`RateLimit.0 → VideoOverlay.0`），顯示的畫面就只有 `RateLimit.rate` 的張數（8 fps）。兩種都能用，要畫面流暢就照上面的接法。
- 描述畫面用 `vLLM` 輸出 1（累積的文字）讓畫面上的字逐步出現；要接警報時改用輸出 2（完整答案）（兩份範例 preset 用輸出 1；警報範例都用輸出 2）。
