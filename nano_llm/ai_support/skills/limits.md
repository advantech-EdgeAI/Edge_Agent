# 目前做不到的事

需求碰到下面這些，**老實告訴使用者現有的 plugin 做不到哪一部分**，說明缺的是哪種能力，再提最接近的現有做法。不要硬湊一個看起來能跑、其實做不到需求的 preset。

| 需求 | 為什麼做不到 | 最接近的做法 |
|---|---|---|
| 辨識車牌並查詢資料庫 | 沒有文字辨識（OCR）plugin；也沒有查詢一般資料庫（SQL、Excel）的 plugin。`NanoDB_Fashion` 是圖片相似度搜尋，不是資料表查詢 | 用 `vLLM` 看圖讀出車牌文字並寫在畫面上（`scene_description.md`），但準確度沒有驗證過，也無法自動查資料庫；結果可用 `MQTT_Publisher` 送給使用者自己的系統查詢（範例只接過 `OpenWord_detector` 的 JSON，接 `vLLM` 文字沒有驗證過） |
| 人臉辨識、認出特定的人是誰 | 沒有人臉辨識或身分比對的 plugin | 依外觀特徵追蹤（`track_by_attribute.md`），例如「穿紅衣服的人」，但不能認出身分 |
| 發 Email、LINE、簡訊、打電話通知 | 沒有這些通知 plugin | 語音警報（`detect_alert_voice_record.md`）、事件紀錄（`EventLog`），或用 `MQTT_Publisher` 交給使用者自己的系統轉發 |
| 控制機器手臂、PLC、GPIO、開關燈 | 沒有控制硬體的 plugin | `MQTT_Publisher` 把結果送出，由使用者的控制系統接收 |
| 統計人數、畫趨勢圖、產生報表 | 沒有計數統計或圖表的 plugin；追蹤工具只回報目前畫面 | 對話助理用 `get_tracked_objects()` 回答「現在有幾個人」（`chat_assistant.md`） |
| 聲音事件偵測（玻璃破裂、警報聲、異音） | 語音 plugin 只做說話偵測（`VADFilter`）與語音轉文字（`WhisperASR`），不分類聲音 | 無 |
| 深度相機量距離、3D、IMU、麥克風陣列聲源方向 | 只有在抽取資料裡有對應的感測器類型（ZED、ToF、IMU、麥克風陣列的 plugin，只在展場版）時才做得到；沒有就是這台機器沒有這些感測器的 plugin | USB 相機加 `track_by_attribute.md`（只能追蹤，不能量距離） |
| 在 Studio 裡訓練新的偵測模型 | `OpenWord_FineTune` 存在但沒有範例 preset，接法沒有驗證過 | 用 `auto_label.md` 收集並打包資料集，再在 Studio 外訓練；若使用者堅持在 Studio 裡做，說明 `OpenWord_FineTune` 沒有驗證過 |
| 同時跑兩顆以上的大模型（例如偵測＋摘要各一顆）在 Orin | 64 GB 記憶體放不下（CLAUDE.md） | 偵測與摘要用同一顆 `vLLM`（`vLLM.extra_engine_args` 設 `{"max_num_seqs": 2}`） |

## 怎麼回報

1. 先說能做到的部分（例如「我可以讓 AI 看畫面讀出車牌文字」）。
2. 再說做不到的部分與原因（「目前沒有查詢資料庫的 plugin」）。
3. 給替代做法，或建議需要開發新的 plugin。
4. 做得到的部分直接組起來、跑檢查；做不到的部分不要用替代做法偷偷頂替，替代做法要使用者同意才加進去。最後逐項回報需求：做到、部分做到（缺什麼）、做不到（原因與替代做法）。
