# 食譜：用參考圖片輔助判斷（RAG）的偵測警報

## 適用的需求

- 「門關著跟開著看起來很像，模型常判斷錯。」
- 「我有一些正常／異常的照片，想讓模型對照著判斷。」

和 `detect_alert_voice_record.md` 一樣是偵測加警報，差別是多一個 `NanoDB_Fashion`：每一張畫面先找出資料庫裡最像的參考圖，跟畫面一起交給模型。

## 節點與接線

```
VideoSource.0       → RateLimit.0
RateLimit.0         → AutoPrompt_ICL.0
RateLimit.0         → NanoDB_Fashion.0      （拿同一張畫面去找參考圖）
NanoDB_Fashion.1    → AutoPrompt_ICL.0      （輸出 1 = RAG 參考圖）
AutoPrompt_ICL.0    → vLLM.0
vLLM.2              → VideoOverlay.0
VideoSource.0       → VideoOverlay.0
VideoOverlay.0      → VideoOutput.0
vLLM.2              → Two_Steps_Alert.0
Two_Steps_Alert.0   → PiperTTS.0 → RateLimit_1.0 → WebAudioOut.0
```

範例 preset：`presets/MachineCell_door_RAG_alert_advan_Cosmos3-Nano.json`、`presets/MachineCellDoor_EventLog_Qwen3-VL-8B.json`（再加事件錄影）；舊的 MLC 版 `presets/Door_RAG_advan.json`（`NanoDB_Fashion.1` 也接 `TextStream` 顯示找到的結果）。

## 要改的參數

- `AutoPrompt_ICL.template`：用 `<text>` 放參考圖、`<image>` 放目前畫面，例如範例的 `<reset><text><image>Look at the front door panel ... Is the door open or closed? Answer with only ...`。
- `NanoDB_Fashion.path` 與 `NanoDB_Fashion.search_time`：參考圖資料庫的位置（範例 `/data/nanodb/images` 底下的 `machine_door_rag`）。資料夾不存在會自動建立，但裡面沒有照片就找不到參考圖，要請使用者在 Studio 上傳並加上標籤。
- `NanoDB_Fashion.rag_threshold`：相似度門檻（0～100，範例 90），太低會拿到不相關的圖。`NanoDB_Fashion.rag_sample_size`：每次附幾張（範例 1）。

## 陷阱

- **參考圖資料庫要先有照片**，空的資料庫等於沒有 RAG（`nanodb_fashion.py`：資料夾不存在只會建立空資料夾）。告訴使用者要先上傳正常／異常的照片。
- 其他陷阱同 `detect_alert_voice_record.md`（警報接模型輸出 2、TTS 後要 `RateLimit`）。
