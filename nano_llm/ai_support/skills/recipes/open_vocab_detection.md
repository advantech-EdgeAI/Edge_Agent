# 食譜：開放詞彙物件偵測（找出並框住指定的東西）

## 適用的需求

- 「檢查工人有沒有戴安全帽、穿反光背心、戴手套」。
- 「畫面上出現某種東西就念出來」「把偵測結果送到我們的系統（MQTT）」。

用文字指定要找的東西，直接框在畫面上；不用寫提示詞問模型。

## 節點與接線

```
VideoSource.0        → RateLimit_1.0
RateLimit_1.0        → OpenWord_detector.0
OpenWord_detector.1  → VideoOutput.0      （畫好框的影像）
OpenWord_detector.0  → PiperTTS.0         （偵測訊息念出來）
PiperTTS.0           → RateLimit.0
RateLimit.0          → WebAudioOut.0
OpenWord_detector.2  → MQTT_Publisher.0   （可選：JSON 結果送 MQTT）
```

範例 preset：`presets/Attire_det_advan.json`、`presets/Attire_det_camera_webrtc_advan.json`（相機）、`presets/Attire_det_webrtc_MQTT_advan.json`（加 MQTT）。

## 要改的參數

- 要找的類別：每個類別是 `OpenWord_detector` 的一個開關參數，名稱就是類別名（範例 `helmet`、`mask`、`safety vest`、`white glove`），由 `OpenWord_detector.json_path` 指向的設定決定；開關名稱不在抽取資料裡，照範例 preset 的寫法。
- `OpenWord_detector.model`、`OpenWord_detector.use_finetune_model`、`OpenWord_detector.project_name`：偵測模型與微調版本。
- `MQTT_Publisher.MQTT_BROKER`、`MQTT_Publisher.MQTT_PORT`、`MQTT_Publisher.MQTT_TOPIC`：使用者的 MQTT 伺服器（要問使用者，不能猜）。

## 陷阱

- **類別開關是動態參數**：抽取資料讀不到它們的名稱（`OpenWord_detector` 依偵測類別 `add_parameter(attribute=obj)` 產生），要照範例 preset 寫（`presets/Attire_det_advan.json`）。
- TTS 後面要接 `RateLimit` 再接 `WebAudioOut`（範例 preset）。
- 只想知道「有沒有某種狀況」而不需要框，用 `detect_alert_voice_record.md` 比較直接。
