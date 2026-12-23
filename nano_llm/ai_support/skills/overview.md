# Plugin 總覽（AI Support 技能文件）

這份文件告訴你每個 plugin 做什麼、什麼時候用、通常跟誰接。用法：

1. 先找符合需求的**食譜**（本文最後的清單），照它的節點與接線起步，再依需求改。
2. 要精確的參數名稱、預設值、選項、輸入輸出通道，查抽取資料（`plugin_detail`）。**精確的名稱與值以抽取資料為準；什麼時候用、怎麼組以技能文件為準。**
3. 需求在食譜和本文都找不到能做的 plugin，看 `limits.md`，老實告訴使用者做不到什麼、最接近的做法是什麼。
4. 寫 preset 時，同一個參數的**頂層值會蓋過 `init_kwargs`**（Studio 先用 `init_kwargs` 建 plugin，再用頂層值設參數），兩邊都寫同一個值（CLAUDE.md「preset JSON 裡同一個參數有兩份值」）。

其他版本自己的 plugin 寫在同一個資料夾的 `overview_<版本>.md`（例如展場版的感測器），讀法相同。

接線寫法：`來源.輸出通道 → 目標.輸入通道`，通道從 0 開始。「沒有範例 preset」表示這個 plugin 沒有出現在任何現成 preset 裡，接法沒有驗證過，使用前要特別提醒使用者。

## 影像來源與顯示（video）

- `VideoSource` — 讀 USB／CSI 相機、影片檔或網路串流（`VideoSource.video_input`，例如 `/dev/video0`、`/data/videos/demo/xxx.mp4`、`rtsp://...`）。幾乎每個影像 preset 的起點。輸出 0 是影像。
- `WebVideoIn` — 用瀏覽器那台電腦的相機當影像來源（網頁每次送一張 JPEG）。輸出 0 是影像。沒有範例 preset。
- `Image_Input` — 在 Studio 上傳一張靜態圖片當輸入；目前只用在 `Cosmos3Generator` 的輸入 1（有起始圖片時它改生成影片）。程式裡沒有說明文字。
- `VideoOutput` — 把影像顯示在 Studio 網頁上（也可存檔）。接在最後看結果；幾乎每個影像 preset 都有。可畫 ROI 框（`VideoOutput.ROI`）。
- `VideoOverlay` — 把文字疊在影像上（例如把模型的回答寫在畫面上）。輸入 0 同時接影像與文字：影像來自 `VideoSource`，文字來自模型輸出 2，輸出 0 再接 `VideoOutput`。
- `RateLimit` — 限制每秒通過的數量。兩種用途：(1) 影像接進模型前限速（`RateLimit.rate` 例如 15），避免慢的模型累積一堆舊影像；(2) TTS 的聲音接到喇叭前，用 `RateLimit.rate` 1.0、`RateLimit.chunk` 4800 照實際速度播放。
- `FrameCache` — 把一台相機的最新畫面留給 harness 工具（`read_camera_frame()`、`start_tracking()`）使用。每台要讓 AI 看的相機接一個，名稱就是工具裡的相機名稱。`FrameCache.description` 寫裝置本身（種類、有沒有深度、裝在哪），不要寫它現在看到什麼。
- `Cosmos3Generator` — 只有文字（輸入 0）時生成**一張圖片**；另外有起始圖片（輸入 1，`Image_Input`）時生成一段短影片。輸出 0 是生成的圖片或影片畫面。模型 `nvidia/Cosmos3-Nano`。

## 用模型看圖、判斷、對話（llm）

- `AutoPrompt_ICL` — 把影像和文字組成給模型的提示詞。`AutoPrompt_ICL.template` 用標籤 `<image>`（插入最新影像）、`<text>`（插入收到的文字）、`<reset>`（每次清掉對話歷史）、`<video><image>…<image></video>`（最近的多張影像當成一段影片；只有能看影片的模型接受：`nvidia/Cosmos3-Nano`、`nvidia/Cosmos-Reason2-2B`、`nvidia/Cosmos-Reason2-8B`、`Qwen/Qwen3-VL-8B-Instruct-FP8`、MiniCPM-o，其他模型會拒絕這個提示詞；`<image>` 的張數 ÷ 前面 `RateLimit.rate` 就是影片秒數，`vLLM.video_fps` 設成跟 `RateLimit.rate` 一樣）。可只看畫面的一部分（`AutoPrompt_ICL.ROI`、`AutoPrompt_ICL.ROI_Coordinates`，0～1 的 x1,y1,x2,y2）。輸出 0 接模型輸入 0。
- `vLLM` — 目前主要的模型節點（vLLM 引擎），所有內建模型都能看圖。兩種用法：(1) 偵測：`AutoPrompt_ICL` → `vLLM` 輸入 0，回答從輸出 2（完整答案）拿；(2) 對話：當 `AgentLoop` 的後端（`AgentLoop` 輸出 5 → `vLLM` 輸入 0）。偵測常用 `nvidia/Cosmos3-Nano`、`nvidia/Cosmos-Reason2-2B`、`Qwen/Qwen3-VL-8B-Instruct-FP8`；對話與工具用 `nvidia/Qwen3.8-27B-NVFP4`；`nvidia/Qwen4-35B-A3B-FP4-Local` 回答快約 3 倍，記憶體用預設的 38.4 GB 時要開 `vLLM.ngram_table_on_disk`（關掉要設 64）。`vLLM.gpu_memory_gb` 是給這個引擎的記憶體（GB），在 Thor、Orin 上都是同一個數字；舊的 `vLLM.gpu_memory_utilization`（以 128 GB Thor 為準的比例）已棄用，舊 preset 照樣能載入。內建模型都有實測過的 GB 數，節點設得比它低、或這台機器給不起，都只會警告、照樣載入；超過這台記憶體的 60% 也會提醒，因為 Jetson 的 GPU 記憶體就是系統記憶體。偵測用法要設 `vLLM.answer_choices`（例如 `Yes,No`）：回答只能是這幾個字，選項的寫法（大小寫）必須跟 `AutoPrompt_ICL.template` 要求的一模一樣，至少兩個（只填一個會被忽略、改回自由回答並警告）；只套用在偵測的單次判斷，不影響對話。
- `NanoLLM_ICL` — 舊的 MLC 模型節點（VILA 等量化模型）。偵測型 preset 的舊版本用它，接法與 `vLLM` 相同（輸出 2 是完整答案）。新做的 preset 優先用 `vLLM`。
- `UserPrompt` — 使用者在 Studio 打字輸入的文字。輸出 0 是文字；對話 preset 接 `AgentLoop` 輸入 0，圖片／影片生成接 `Cosmos3Generator` 輸入 0。
- `TextStream` — 把文字顯示在 Studio 的文字視窗（例如模型每次的回答）。只有輸入。

## 對話 agent（harness）

- `AgentLoop` — 對話 agent 的核心：管理對話、呼叫工具、多輪推理。輸入 0 是問題（`UserPrompt` 或 `WakeWord`）；輸出 2 是最終答案（可接 TTS）；輸出 4 接 `Tools_Hub`、`Skills_Hub`、`SafetyReview`；輸出 5 接 `vLLM`。`AgentLoop.system_prompt` 寫角色與規則（不要寫相機名稱，相機清單由工具自動加進去）。`AgentLoop.save_conversation`（預設關）打開時，Studio 重啟、換回同一個 preset 後對話會接回來；展場與展示用 preset 不要開。
- `Tools_Hub` — 提供工具給 `AgentLoop`：看相機畫面、物件追蹤、量距離、讀寫檔案、執行指令。用 `Tools_Hub.enabled_tools` 關掉不需要的工具（沒列出的預設開啟）；追蹤的偵測模型在 `Tools_Hub.module_settings`。輸出 3 是「依特徵追蹤」的判斷，接到一個 `vLLM` 的輸入 0；`Tools_Hub.judge_answer_format`（預設開）讓判斷只能回答號碼，維持開啟，只有判斷用的模型伺服器不是 vLLM 時才關。
- `Skills_Hub` — 給 `AgentLoop` 的技能說明庫（`load_skill`）。`Skills_Hub.enabled_skills` 選哪些技能。
- `SafetyReview` — 高風險工具（寫檔、執行指令）執行前先在 Studio 問使用者。開了 `write_file()` 或 `run_command()` 就要接。

## 警報與記錄（tools、events）

- `One_Step_Alert` — 讀模型的回答（輸入 0 接模型輸出 2），回答含 `One_Step_Alert.alert_keyword` 持續 `One_Step_Alert.check_time` 秒就觸發警報。輸出 0 是警告文字（接 TTS 念出來），輸出 1 是警報狀態（接 `EventRecorder` 輸入 1）。警告文字只來自參數 `One_Step_Alert.warning_message_text`（`Two_Steps_Alert` 同理）：輸入 0 只接模型的回答，接別的文字會被當成回答、干擾判斷。
- `Two_Steps_Alert` — 兩段確認的警報：先持續 `Two_Steps_Alert.first_check` 秒，再確認 `Two_Steps_Alert.second_check` 秒才觸發，誤報比 `One_Step_Alert` 少。接法相同。
- `Save_Pics` — 回答含關鍵字時存下畫面（每天有張數上限 `Save_Pics.max_images_per_day`）。輸入 0 接一個 `AutoPrompt_ICL` 的輸出 0。
- `EventRecorder` — 警報觸發時錄下前後的影片片段（`EventRecorder.pre_seconds`、`EventRecorder.post_seconds`）。輸入 0 接影像（直接從 `VideoSource`），輸入 1 接警報的輸出 1。輸出 0 接 `EventSummarizer`。
- `EventSummarizer` — 用模型為每段事件片段寫中文摘要。輸入 0 接 `EventRecorder`；輸出 0 接 `EventLog`；輸出 1 接一個 `vLLM` 的輸入 0（可以是偵測用的同一顆，也可以另開一顆）。
- `EventLog` — 在 Studio 列出事件、播放片段與摘要。輸入 0 接 `EventSummarizer` 輸出 0。
- `MQTT_Publisher` — 把結果送到 MQTT broker，給其他系統接收。範例接在 `OpenWord_detector` 輸出 2（JSON）。
- `PerformanceMonitor` — 在 Studio 顯示效能（首字延遲、生成速度、GPU、功耗）。不用接線。

## 物件偵測與資料集（tools）

- `OpenWord_detector` — 開放詞彙物件偵測（用文字指定要找的東西，例如安全帽、手套）。輸入 0 接影像；輸出 0 是訊息文字（範例接 TTS），輸出 1 是畫好框的影像（接 `VideoOutput`），輸出 2 是 JSON（範例接 `MQTT_Publisher`）。每個偵測類別會變成一個可開關的參數。
- `OpenWord_FineTune` — 用標註資料微調 OpenWord 偵測模型。沒有範例 preset。
- `vLLM_FineTune` — 用 Label Studio 標註（一張圖一個答案，至少 20 筆）訓練 vLLM 模型的 LoRA；答案是名為 answer 的文字或選項（Yes／No），問題是名為 question 的文字，或節點的 `vLLM_FineTune.question`（Yes／No 標註用這個，要跟使用的 preset 問法一字不差：偵測 preset 是 `AutoPrompt_ICL` template 去掉 `<reset>` 和 `<image>`）。vLLM 節點開 `vLLM.use_finetune_model` 並填同一個 `vLLM.project_name` 載入。目前支援 nvidia/Cosmos-Reason2-2B。新增就開始訓練、不會留在圖上（進度與結果用 Studio 通知），一次只能跑一個；不要放進 preset 草稿。範例：資料在專案的 examples/vllm_finetune/fire_demo（複製到 data/datasets/），用訓練結果的 preset 是 `presets/Fire_alert_advan_Cosmos-Reason2-2B_FineTune.json`（project_name fire_demo）；步驟在 Wiki 3.15。
- `RecDetRes` — 接收並印出 OpenWord 偵測結果的自訂範例 plugin（從自訂 plugin 資料夾載入）。沒有範例 preset。
- `AutoLabeler` — 用 YOLO-World 依類別名稱（`AutoLabeler.class_names`）自動標註影像。輸出 0 是畫框影像，輸出 1 是 JSON（接 `DatasetCollector`）。
- `PromptBuilder` — 為 VLM 自動標註準備影像與要找的類別（`PromptBuilder.class_names`），接在 `AutoPrompt_ICL` 前面。
- `VLMLabelParser` — 把 VLM 回答裡的框解析成標註。輸入 0 接 `vLLM` 輸出 2；輸出 0 是畫框影像，輸出 1 是 JSON（接 `DatasetCollector`）。程式裡沒有說明文字。
- `DatasetLoader` — 把 Studio 上傳的一整個資料夾的圖片逐張送出，用來批次標註。輸出 0 是影像。
- `DatasetCollector` — 收集標註結果並打包成 COCO／YOLO／VOC 資料集（`DatasetCollector.export_format`）。

## 向量資料庫（database）

- `NanoDB_Fashion` — 圖片向量資料庫（CLIP）。用途：(1) RAG：輸入 0 接影像，找出資料庫裡最像的參考圖，輸出 1 接 `AutoPrompt_ICL` 的輸入 0，讓模型對照參考圖判斷（範本裡用 `<text>` 插入）；(2) 以文字或圖片搜尋。資料放在 `NanoDB_Fashion.path` 底下的 `NanoDB_Fashion.search_time` 子資料夾。

## 語音（speech、audio）

- `WebAudioIn` — 用瀏覽器那台電腦的麥克風收音。輸出 0 是聲音，接 `VADFilter`。
- `VADFilter` — 偵測有沒有人在說話，只把說話的片段送出（輸出 0 接 `WhisperASR`）。
- `WhisperASR` — 語音轉文字（`WhisperASR.language_code`，中文填 `zh`）。輸出 0 是一句話的完整文字。
- `WakeWord` — 喚醒詞「嘿，小研」：只有叫到它之後的問題才送給 `AgentLoop`。輸入 0 接 `WhisperASR` 輸出 0；輸出 0 是問題（接 `AgentLoop`），輸出 1 是招呼語（接 TTS），輸出 2 是提示音（接 `WebAudioOut`）。要搭配 `WakeWordFeedback`。
- `WakeWordFeedback` — `WakeWord` 的另一半，放在尾端：接 `AgentLoop` 輸出 2（回答文字）和 TTS 後面的 `RateLimit`（播放的聲音），讓 `WakeWord` 知道何時在說話、避免把自己的聲音當成問題。不用往回接線。
- `PiperTTS` — 文字轉語音（英文聲音品質好；中文聲音念不了英文）。輸出 0 是聲音，接 `RateLimit` 再接 `WebAudioOut`。
- `KokoroTTS` — 文字轉語音（中文、可念夾雜的英文；`voice` 選 `af_`／`bf_` 開頭的就是英文聲音，數字也照英文念）。中文語音 preset 用它；接法同 `PiperTTS`。
- `WebAudioOut` — 從瀏覽器那台電腦的喇叭播放聲音。
- `AudioRecorder` — 把聲音存成 WAV 檔。沒有範例 preset。

## 食譜清單

| 需求 | 檔案 |
|---|---|
| 即時偵測某種狀況、觸發時語音警報、錄下片段並寫摘要 | `recipes/detect_alert_voice_record.md` |
| 用參考圖片輔助判斷（RAG）的偵測警報 | `recipes/detect_with_reference_images.md` |
| 依特徵追蹤人或物品（例如戴帽子的人） | `recipes/track_by_attribute.md` |
| 文字或語音的對話助理（可看相機） | `recipes/chat_assistant.md` |
| 開放詞彙物件偵測（安全帽、手套…），可送 MQTT | `recipes/open_vocab_detection.md` |
| 自動標註並打包資料集 | `recipes/auto_label.md` |
| 描述畫面內容（場景描述、檢查） | `recipes/scene_description.md` |
| 用文字生成圖片，或用圖片＋文字生成影片 | `recipes/video_generation.md` |
| 目前做不到的需求 | `limits.md` |
