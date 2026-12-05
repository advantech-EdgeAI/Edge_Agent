# 食譜：自動標註並打包資料集

## 適用的需求

- 「幫我把這些照片自動標註成 YOLO 格式」「從相機收集訓練資料」。

兩種做法：YOLO-World（快、依類別名稱）或 VLM（慢、能理解比較複雜的描述）。來源可以是即時相機或上傳的資料夾。

## YOLO-World 版

```
VideoSource.0    → AutoLabeler.0        （或 DatasetLoader.0 → AutoLabeler.0，批次處理上傳的資料夾）
AutoLabeler.0    → VideoOutput.0
AutoLabeler.1    → DatasetCollector.0
```

範例 preset：`presets/AutoLabel_YoloWorld_LiveCamera.json`、`presets/AutoLabel_YoloWorld_FolderUpload.json`。

## VLM 版

```
VideoSource.0      → RateLimit.0          （或 DatasetLoader.0 → PromptBuilder.0）
RateLimit.0        → PromptBuilder.0
PromptBuilder.0    → AutoPrompt_ICL.0
AutoPrompt_ICL.0   → vLLM.0
vLLM.2             → VLMLabelParser.0
VLMLabelParser.0   → VideoOutput.0
VLMLabelParser.1   → DatasetCollector.0
```

範例 preset：`presets/AutoLabel_VLM_LiveCamera.json`、`presets/AutoLabel_VLM_FolderUpload.json`。

## 要改的參數

- 類別：`AutoLabeler.class_names` 或 `PromptBuilder.class_names`（逗號分隔，例如 `cup, bottle, person`）。
- `DatasetCollector.export_format`：`coco`、`yolo` 或 `voc`。`DatasetCollector.min_confidence`：低於這個信心的不收。
- `AutoLabeler.conf_threshold`：偵測門檻。

## 陷阱

- VLM 版的 `AutoPrompt_ICL.template` 要照範例 preset 的格式，`VLMLabelParser` 才解析得出框（`presets/AutoLabel_VLM_LiveCamera.json`）；改提示詞時保留範例要求的輸出格式。
- 資料夾版的圖片由使用者在 Studio 上傳（`DatasetLoader` 說明）。
