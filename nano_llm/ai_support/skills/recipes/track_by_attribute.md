# 食譜：依特徵追蹤人或物品

## 適用的需求

- 「追蹤戴帽子的人」「幫我盯著穿紅衣服的人」「追蹤桌上那個藍色杯子」。
- 「那個東西離相機多遠？」（追蹤工具順便量距離，需要有深度的相機）

一般偵測 preset（`AutoPrompt_ICL` → `vLLM` → 警報）只能回答「有沒有」，**不能持續框住特定的人或物品**。這類需求走 harness：使用者用對話下指令，`AgentLoop` 呼叫 `Tools_Hub` 的追蹤工具：

- `start_tracking()`：用名稱追蹤（人、常見物品），加 `matching` 描述特徵（例如 `objects="person", matching="wearing a hat"`），只框符合描述的。
- `track_object_in_frame()`：叫不出名字的東西，在畫面上框一次，追蹤器跟著它的外觀。
- `get_tracked_objects()`、`stop_tracking()`：查詢、停止。

## 節點與接線

```
UserPrompt.0     → AgentLoop.0
AgentLoop.4      → Tools_Hub.0
AgentLoop.4      → Skills_Hub.0
AgentLoop.4      → SafetyReview.0
AgentLoop.5      → vLLM.0
Tools_Hub.3      → vLLM.0          （依特徵追蹤：判斷哪些候選符合描述）
VideoSource.0    → camera1.0       （camera1 是 FrameCache，工具用這個名稱找相機）
VideoSource.0    → VideoOutput.0   （追蹤框由網頁畫在這個畫面上）
```

範例 preset：`presets/Harness-Chat-Vision-USB_Qwen3.8-27B-NVFP4.json`（USB 相機，文字對話）、`presets/Harness-Chat-Vision-Voice-USB_Qwen3.8-27B-NVFP4.json`（加語音）。

## 要改的參數

- `vLLM.model`：`nvidia/Qwen3.8-27B-NVFP4`（框選與工具呼叫最穩定的內建模型）。
- `vLLM.extra_engine_args`：`{"max_num_seqs": 2}`（見陷阱）。
- `Tools_Hub.enabled_tools`：關掉用不到的高風險工具，範例 `{"edit_file": false, "read_file": false, "run_command": false, "write_file": false}`。
- `Tools_Hub.module_settings`：追蹤的偵測模型與門檻，範例 `{"tracking": {"model": "yolov8x-worldv2.pt", "confidence": 0.08, "max_fps": 10.0}}`。
- `FrameCache.description`：寫相機本身，例如「USB 彩色相機，沒有深度」。
- `AgentLoop.thinking` 與 `vLLM.thinking`：範例都是 `off`（相機回答比較快）。

## 陷阱

- **依特徵追蹤需要 `Tools_Hub` 輸出 3 接到 `vLLM`，而且那顆 `vLLM` 的 `vLLM.extra_engine_args` 要有 `{"max_num_seqs": 2}`**，對話和判斷才能同時進行（CLAUDE.md「依特徵追蹤（2026-11-18）」；範例 preset）。
- **相機名稱不要寫進 `AgentLoop.system_prompt`**，相機清單由工具依 `FrameCache` 自動加進提示詞（CLAUDE.md「system prompt 裡的相機清單不是手寫的」）。
- **用框選追蹤（`track_object_in_frame()`）找「所有的人」會找不到**，人和常見物品要用名稱（`start_tracking()`）（CLAUDE.md「人和常見物品用名稱，框選只跟著那個東西的外觀」）。
- 量距離要有深度的相機；USB 相機沒有深度，只能追蹤不能量距離（`FrameCache.description` 的範例「沒有深度」；深度相機 ZED、ToF 只在展場版）。
- 追蹤不是自動開始的：preset 載入後，使用者要用對話說「追蹤戴帽子的人」，agent 才會呼叫工具。要在回覆裡告訴使用者這一點。
- 依特徵追蹤看的是候選人的編號格子圖，新出現的人約 0.3 秒後才判斷、未判斷的不顯示（CLAUDE.md「依特徵追蹤」）；回報給使用者時不要承諾即時。

## 變化

- 語音下指令：改用語音版（見 `chat_assistant.md` 的語音接法）。
- 多台相機：每台 `VideoSource` 各接一個 `FrameCache`（名稱不同），`start_tracking()` 的 `cameras` 可一次設定多台。
