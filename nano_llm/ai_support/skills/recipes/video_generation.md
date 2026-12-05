# 食譜：用文字生成圖片，或用圖片＋文字生成影片

## 適用的需求

- 「輸入一段描述，生成一張圖片」：只接文字，`Cosmos3Generator` 生成一張圖片（約 26 秒）。
- 「用這張圖片當開頭生成影片」：另外接 `Image_Input`，同一段文字改成生成短影片。
- 文字可以來自打字（`UserPrompt`）或語音辨識的文字（`WhisperASR` 的輸出），接到 `Cosmos3Generator` 輸入 0 就好。

## 節點與接線

```
UserPrompt.0         → Cosmos3Generator.0    （文字描述）
Image_Input.0        → Cosmos3Generator.1    （可選：接了且上傳圖片時改生成影片）
Cosmos3Generator.0   → VideoOutput.0
```

範例 preset：`presets/Cosmos3-Nano-Generator-Demo.json`。

## 要改的參數

- `Cosmos3Generator.width`、`Cosmos3Generator.height`：圖片／影片大小，越大越慢、越吃記憶體。
- `Cosmos3Generator.num_frames`：只用在影片（有起始圖片時）；只有文字時固定生成一張圖片，這個值不用管。

## 陷阱

- 生成很慢：只用文字生成一張約 26 秒；從圖片生成 24 格影片約 2.7 分鐘、48 格約 7.4 分鐘（docs/superpowers/specs/2026-08-12-cosmos3-image-to-video-design.md 的實測表）。要先告訴使用者等待時間，`Cosmos3Generator.num_frames` 不要開太大。
- 它會佔用大量 GPU 記憶體，不要跟其他大模型放在同一個 preset（`Cosmos3Generator` 用 diffusers 的 Cosmos3 生成管線）。
- 沒有接 `Image_Input`（或沒有上傳圖片）時，輸出是**一張圖片**，不是影片（`Cosmos3Generator` 說明）。使用者要的是「產生圖片」時，這就是正確的用法，不要說做不到。
