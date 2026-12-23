# 食譜：即時偵測 → 語音警報 → 錄下事件片段並寫摘要

## 適用的需求

- 「幫我建一個即時偵測系統，觸發時要有語音警報，並把觸發當下的片段錄下來給我看。」
- 「燈柱亮紅燈／機台門打開／有煙／有人進入禁區時提醒我。」
- 只要「警報」不要錄影：照本食譜拿掉 `EventRecorder`、`EventSummarizer`、`EventLog`（例如 `presets/Fire_alert_advan_Cosmos3-Nano.json`）。

判斷的是「畫面上某個狀況是不是發生了」（是／否、開／關）。要找出並框住特定物件（安全帽、手套），看 `open_vocab_detection.md`；要追蹤特定的人，看 `track_by_attribute.md`。

## 節點與接線

```
VideoSource.0      → RateLimit.0            （影像限速再給模型）
RateLimit.0        → AutoPrompt_ICL.0
AutoPrompt_ICL.0   → vLLM.0
vLLM.2             → VideoOverlay.0         （回答寫在畫面上）
VideoSource.0      → VideoOverlay.0
VideoOverlay.0     → VideoOutput.0
vLLM.2             → One_Step_Alert.0       （或 Two_Steps_Alert）
One_Step_Alert.0   → PiperTTS.0             （警告文字念出來）
PiperTTS.0         → RateLimit_1.0          （RateLimit：聲音照實際速度）
RateLimit_1.0      → WebAudioOut.0
One_Step_Alert.1   → EventRecorder.1        （警報狀態觸發錄影）
VideoSource.0      → EventRecorder.0        （錄影用原始影像，不經過限速）
EventRecorder.0    → EventSummarizer.0
EventSummarizer.0  → EventLog.0
EventSummarizer.1  → vLLM.0                 （摘要用同一顆模型）
```

範例 preset：`presets/SignalTower_EventLog_Qwen3-VL-8B.json`（單一模型）、`presets/SignalTower_EventLog_Cosmos3-Nano+Qwen3.8.json`（偵測與摘要各一顆模型）、`presets/MachineCellDoor_EventLog_Qwen3-VL-8B.json`（`Two_Steps_Alert` 加 RAG）。

## 要改的參數

- `AutoPrompt_ICL.template`：用英文問一個只能回答固定字的問題，例如 `<reset><image>Is anyone lying on the floor? Answer "Yes" or "No".`。需要的話用 `AutoPrompt_ICL.ROI` 與 `AutoPrompt_ICL.ROI_Coordinates` 只看畫面一部分（範例只看燈柱的紅燈）。
- `One_Step_Alert.alert_keyword`／`One_Step_Alert.normal_keyword`：必須是提示詞要求模型回答的字（範例：`yes`／`no`；機台門：`open`／`closed`）。`One_Step_Alert.check_time` 是持續幾秒才算數（範例 3）。
- `One_Step_Alert.warning_message_text`：念出來的警告文字（`PiperTTS` 的英文聲音請寫英文）。
- `EventRecorder.event_type`：事件名稱（例如 燈柱紅燈），會進摘要。`EventRecorder.pre_seconds`／`EventRecorder.post_seconds`：觸發前後各錄幾秒（範例 5／3）。
- `EventSummarizer.scene_context`：一句話說明畫面是什麼場景，幫助摘要。
- `vLLM.answer_choices`：設成 template 要求的字，例如 `Yes,No`（逗號分隔，至少兩個；只填一個會被忽略），回答就只會是這幾個字，不會出現 `No, I can't say yes` 這種同時含兩個關鍵字、被判成警報的回答。**寫法要跟 template 一模一樣**（template 寫 "Yes" 就填 "Yes"，不要填 "yes"：2026-12-16 實測寫法不一致時誤判變多）；`One_Step_Alert` 比對不分大小寫，所以關鍵字照樣填 `yes`／`no`（範例 `presets/Fire_alert_advan_Cosmos3-Nano.json`）。
- `vLLM.model`：偵測模型（範例 `Qwen/Qwen3-VL-8B-Instruct-FP8`、`nvidia/Cosmos3-Nano`）。
- `VideoSource.video_input`：相機或影片。

## 陷阱

- **同一顆 `vLLM` 同時偵測和寫摘要，要設 `vLLM.extra_engine_args` 為 `{"max_num_seqs": 2}`**，否則寫摘要時偵測會停住（`presets/SignalTower_EventLog_Qwen3-VL-8B.json`；CLAUDE.md「2026-10-08 事件紀錄」）。兩顆模型版（摘要另一顆 `vLLM`）不需要。
- **警報接的是模型的輸出 2（完整答案）**，不是輸出 0／1（逐字片段）（所有 alert 範例 preset）。
- **TTS 的聲音要先經過 `RateLimit`（`RateLimit.rate` 1.0、`RateLimit.chunk` 4800）再接 `WebAudioOut`**（所有語音警報範例 preset 都是 `PiperTTS.0 → RateLimit → WebAudioOut`）。
- **`EventRecorder` 的輸入 0 直接接 `VideoSource`**，不要接限速後的影像：錄影有自己的 `EventRecorder.record_fps`（範例 10），接在限速後面片段的畫面會跟著變少（所有事件紀錄範例 preset 都這樣接）。
- 同一個 preset 放兩顆 `vLLM` 時，引擎會**依序載入**，大模型要 10 分鐘以上，不是當掉（CLAUDE.md「同一個 preset 放兩個 vLLM 節點」）。
- 兩顆模型放不進 64 GB 的 Orin（CLAUDE.md：雙模型 `*_EventLog_Cosmos3-Nano+Qwen3.8` 在 64 GB 放不下）。

## 變化

- 誤報多：`One_Step_Alert` 換成 `Two_Steps_Alert`（`Two_Steps_Alert.first_check`、`Two_Steps_Alert.second_check`；範例 3／5 秒）。
- 中文語音：`PiperTTS` 換 `KokoroTTS`，警告文字寫中文。
- 不要聲音：拿掉 `PiperTTS`、它後面的 `RateLimit` 和 `WebAudioOut`。
- 只要存圖不要錄影：用 `Save_Pics`。接法見 `presets/Door_alert_advan_Cosmos3-Nano-vLLM.json`：另一組 `RateLimit` 接影像、模型輸出 2 接文字，一起進第二個 `AutoPrompt_ICL`，再接 `Save_Pics`。
- 想讓模型對照正常／異常的參考照片：看 `detect_with_reference_images.md`。
