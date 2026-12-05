# 食譜：文字或語音的對話助理（可看相機）

## 適用的需求

- 「做一個可以問問題的 AI 助理」「讓它能看相機回答畫面上有什麼」。
- 「我想用講的問它，它用講的回答」（語音版）。
- 「讓 AI 幫我讀寫檔案、執行指令」（檔案工具版，見陷阱）。

## 文字版：節點與接線

```
UserPrompt.0     → AgentLoop.0
AgentLoop.4      → Tools_Hub.0
AgentLoop.4      → Skills_Hub.0
AgentLoop.4      → SafetyReview.0
AgentLoop.5      → vLLM.0
```

要看相機再加：`VideoSource.0 → FrameCache.0`、`VideoSource.0 → VideoOutput.0`，以及 `Tools_Hub.3 → vLLM.0`（依特徵追蹤用）。

範例 preset：`presets/Harness-Chat-Vision-USB_Qwen3.8-27B-NVFP4.json`（看相機）、`presets/Dev_Harness_FileTools_Test_Qwen3.8-27B-NVFP4.json`（沒有相機，開了檔案工具）。

## 語音版：在文字版上加

```
WebAudioIn.0       → VADFilter.0
VADFilter.0        → WhisperASR.0
WhisperASR.0       → WakeWord.0
WakeWord.0         → AgentLoop.0       （問題）
WakeWord.1         → KokoroTTS.0       （招呼語）
WakeWord.2         → WebAudioOut.0     （提示音）
AgentLoop.2        → KokoroTTS.0       （回答念出來）
KokoroTTS.0        → RateLimit.0
RateLimit.0        → WebAudioOut.0
AgentLoop.2        → WakeWordFeedback.0
RateLimit.0        → WakeWordFeedback.0
```

範例 preset：`presets/Harness-Chat-Vision-Voice-USB_Qwen3.8-27B-NVFP4.json`（`UserPrompt` 也保留，可以打字也可以說話）。

## 要改的參數

- `AgentLoop.system_prompt`：角色、語氣、規則（用使用者的語言寫）。
- `vLLM.model`：`nvidia/Qwen3.8-27B-NVFP4`；看相機時 `vLLM.extra_engine_args` 設 `{"max_num_seqs": 2}`。
- `Tools_Hub.enabled_tools`：只開需要的工具。
- 語音：`WhisperASR.language_code`（中文 `zh`）、`KokoroTTS.voice`（範例 `zf_001`）、`WakeWord.require_wake_word`（關掉就每句話都送出，不用喚醒詞）。

## 陷阱

- **開了 `write_file()`、`edit_file()` 或 `run_command()` 就一定要接 `SafetyReview`**，執行前會在 Studio 問使用者（`presets/Dev_Harness_FileTools_Test_Qwen3.8-27B-NVFP4.json`；CLAUDE.md 驗收 preset 說明）。這些工具等於讓 AI 操作這台機器，預設請關掉，使用者明確要求才開，並提醒風險。
- **`WakeWordFeedback` 不要往回接到 `WakeWord`**，它會自動轉交（CLAUDE.md；`WakeWordFeedback` 說明「不往回接線」）。
- **語音版要用 `KokoroTTS`**：`PiperTTS` 的中文聲音念不了英文（CLAUDE.md「語音改用 `KokoroTTS`」）。
- **TTS 後面要接 `RateLimit`（`RateLimit.rate` 1.0、`RateLimit.chunk` 4800）再接喇叭**，`WakeWordFeedback` 也接這個 `RateLimit` 的輸出（範例 preset）。
- 瀏覽器麥克風只收得到「開著 Studio 網頁那台電腦」的聲音（`WebAudioIn` 說明）。
- 相機名稱不要寫進 `AgentLoop.system_prompt`（CLAUDE.md）。
