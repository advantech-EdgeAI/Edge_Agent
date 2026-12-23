# Advantech Edge Agent

📢 **Edge Agent v4.3: vLLM 0.35 and the Qwen4 model, on Jetson AGX Thor and Jetson AGX Orin (JetPack 7.2)!**

**Looking for an earlier version?**
- Still on the previous Docker image (`ispsae/nano_llm:4.0.0-jp7`): switch to the [tag v4.2.0](https://github.com/advantech-EdgeAI/Edge_Agent/tree/v4.2.0); this version needs the 4.3.0 image.
- Jetson Thor with JetPack 7.0: switch to the [tag v3.0.0](https://github.com/advantech-EdgeAI/Edge_Agent/tree/v3.0.0).
- MIC-733 with JetPack 6.0: switch to the [tag v2.0.0](https://github.com/advantech-EdgeAI/Edge_Agent/tree/v2.0.0).

Advantech Edge Agent is an interactive sandbox for quickly designing and testing automation agents, personal assistants and edge AI systems. It connects these to live cameras, sensors and I/O:
- multimodal Large Language Models (LLMs) and Vision Language Models (VLMs);
- speech and vision transformers;
- vector databases;
- prompt templates and agent tool calling.

It runs entirely on Jetson devices: on-device computing, low-latency streaming and unified memory, and fully offline once the models are installed.

<a href="https://youtu.be/bKSFZuh24Yc"><img src="./images/media/sample_case.gif"></a>

## Key Features

- **Interactive Environment**: Design and test automation agents and personal assistants in a browser-based node editor.
- **Multimodal Integration**: Combine LLMs and VLMs with speech and vision transformers for comprehensive AI solutions.
- **Agents that See and Act**: A VLM-driven agent calls tools to read live camera frames, track objects and answer questions about the scene. Risky actions wait for your confirmation in the browser. Add your own tools and skills from a [template](https://github.com/advantech-EdgeAI/edge_agent/wiki/02-functional-node-descriptions#adding-your-own-tools-and-skills).
- **Your Own Models**: Besides the tested models, add any HuggingFace model to a vLLM node from its model list, then verify it with five short questions in the node's settings.
- **AI Support**: Describe what the system should do, and a local model builds and checks a draft pipeline for you.
- **Voice Interaction**: Wake word, speech recognition and spoken replies in Chinese and English.
- **Event Recording**: Alerts save a video clip, and a VLM writes a summary of each event.
- **Real-Time Sensor Integration**: Connect and interact with live sensors and I/O for real-world applications.
- **Optimized for Jetson Devices**: One Docker image for Jetson AGX Thor and AGX Orin, with on-device computing and low-latency streaming.

> 💡Learn more about [Preset Projects](https://github.com/advantech-EdgeAI/edge_agent/wiki/03-preset-projects) of using Edge Agent in wiki.

> 💡Watch a quick intro video [here](https://www.youtube.com/watch?v=P6T5xecStjk).

## System Architecture

Advantech Edge Agent is built on Agent Studio from Jetson AI Lab, enhanced with additional custom features. Users may find these helpful:
- the [official tutorial](https://www.jetson-ai-lab.com/archive/agent_studio.html);
- the [Jetson Forums](https://forums.developer.nvidia.com/c/agx-autonomous-machines/jetson-embedded-systems/jetson-projects/78);
- [GitHub Issues](https://github.com/dusty-nv/NanoLLM) from NVIDIA.

## Installation Guide

### System Requirements

| Name            | Description                                           |
|-----------------|-------------------------------------------------------|
| Product         | MIC-741-AT / MIC-742-AT / MIC-743-AT (Jetson AGX Thor), MIC-733AO (Jetson AGX Orin 64GB) |
| JetPack Version | V7.2 (Thor and Orin)                                  |
| Storage         | NVMe SSD with at least 256 GB, and at least 150 GB free for Edge Agent (see below) |
| USB Camera      | Logitech c270 HD webcam or any V4L2 compatible camera (for a depth camera such as Intel RealSense, see [Cameras](#cameras)) |
| Internet        | Required during installation, and the first time each preset loads (see [First Run Needs Internet](#first-run-needs-internet)) |

### 1. Clone this Repository

Clone this repository to your JetPack 7.2 device:

```sh
git clone https://github.com/advantech-EdgeAI/edge_agent.git
cd edge_agent
```

### 2. Docker Service Installation

Check the Docker version to ensure that the Docker service is installed and running properly on your system:

```bash
docker --version
```

If Docker is not available, follow [the guide](https://github.com/advantech-EdgeAI/VSS/issues/2) to install Docker.

Edge Agent needs GPU access in Docker. If `docker info | grep Runtimes` does not list `nvidia`, run once:

```bash
sudo apt install -y nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
```

### 3. Pull the Docker Image

The image is ~22 GB to download and ~71 GB once extracted (~93 GB in all when Docker uses the containerd image store, which keeps the download as well). It provides the runtime only: the Edge Agent code is this repository, so the image tag changes only when the runtime does (4.3.0 moved to vLLM 0.35).

Disk space used, roughly:

| Item | Size |
|---|---|
| Docker image | ~71 GB (~93 GB with the containerd image store) |
| Data package (`data/`) | ~13 GB |
| vLLM models, downloaded on first use | Qwen4-35B-A3B ~34 GB, Qwen3.8-27B ~21 GB, Qwen3-VL-8B ~10 GB, Cosmos-Reason2-2B ~4.6 GB |

Keep at least 150 GB free before pulling.

```bash
docker pull ispsae/nano_llm:4.3.0-jp7
docker tag  ispsae/nano_llm:4.3.0-jp7 edge_agent_jp7:latest
docker rmi ispsae/nano_llm:4.3.0-jp7
```

### 4. Extract the Data Package

The data package contains the pre-compiled VILA models (MLC, for Thor and Orin), YOLO-World / YOLOE weights and the CLIP text encoder YOLO-World uses, Piper voices, demo videos, sample images and the RAG demo database (~10 GB to download, ~13 GB extracted). Run it **inside the `edge_agent` folder**: it extracts into `data/` of the current folder, which is the only place Edge Agent reads (`start.sh` warns if it finds the package in `~/data`). Once extracted, remove the image to free its space.

```bash
# Ensure you are still in the Edge_Agent directory
mkdir -p data
docker run --rm -v $(pwd)/data:/data ispsae/edge_agent_data:4.0.0-jp7
docker rmi ispsae/edge_agent_data:4.0.0-jp7
```

Other models are downloaded or built the first time a preset uses them: the vLLM models (Qwen4, Qwen3.8, Cosmos, Qwen3-VL, …) and the Whisper and Kokoro speech models are downloaded, and the TensorRT engines (CLIP, OwlV2, Whisper) are built for your device (a few minutes, once).

After extraction, your project structure will look like:

```
edge_agent/
├── data/
│   ├── models/
│   │   ├── mlc/dist/      ← pre-compiled VILA models (MLC, Thor and Orin)
│   │   ├── YoloWorld/     ← YOLO-World weights (detection, tracking, auto-labeling)
│   │   ├── clip/          ← CLIP text encoder for YOLO-World
│   │   ├── YOLOE/         ← YOLOE weights (tracking by a drawn box)
│   │   ├── whisper/       ← voice activity detection model
│   │   └── piper/         ← Piper TTS voices
│   ├── nanodb/            ← database for the RAG demo
│   ├── videos/demo/       ← demo video files
│   ├── images/            ← sample images
│   └── ...
├── start.sh
└── .env
```

### 5. Configure Hugging Face Access Token

Please go to Hugging Face official website to [generate your personal access token](https://huggingface.co/settings/tokens) for pulling models from Hugging Face. You will only need to generate the one with ***read*** permission. A *fine-grained* token also needs **Read access to contents of all public gated repos you can access**, for the gated models below.

![](./images/media/create_access_token.png)

Copy `.env` file:

```bash
cp .env.example .env
```

Edit `.env` and set your token:

```bash
HUGGINGFACE_TOKEN=hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Please keep your token safely. Do not share it with others.

Some models are gated (for example `nvidia/Cosmos-Reason2-2B`, and `nvidia/Cosmos-1.0-Guardrail`, which the video generator downloads for its safety check): open the model page on Hugging Face once and accept its terms with the same account, or the download fails.

Each model is downloaded the first time a preset uses it. Without a token, public models still download and only gated models fail; a token that Hugging Face refuses is ignored with a notice. When huggingface.co cannot be reached, Edge Agent starts offline and uses only the models already in `data/models`.

### First Run Needs Internet

The first time you load a preset, connect the device to the internet and set up `.env` first: the preset downloads the models it needs that are not in the data package. This includes the vLLM models, and the VILA vision encoder (~0.9 GB) for VILA presets. Without internet, such a preset fails to load the first time; gated models also need `.env`.

Once every preset you use has loaded once, Edge Agent runs offline.

## Usage / Quick Start

### 1. Start Edge Agent

Start the Edge Agent, and the backend will listen on port 8050 on localhost (if another program already uses 8050, Edge Agent moves to 8052 and the log says so):

```bash
bash start.sh
```

After ~20 seconds, open a browser and go to:

```
https://<YOUR_DEVICE_IP>:8050
```

The browser warns that the connection is not private: on its first start Edge Agent makes a self-signed certificate for this device (in `certs/`). Choose **Advanced** → **Proceed** (or **Accept the Risk and Continue**) once.

The first time a vLLM preset loads, it downloads the model and prepares it for your device: about 10 minutes for Cosmos-Reason2-2B, 20 minutes for Qwen3-VL-8B and 40 minutes for Qwen3.8-27B (depending on your network). Later loads take a few minutes. The log and Studio show the download progress every minute; if Edge Agent restarts during a download, the unfinished files are removed and the download starts again.

Presets that show video on the device's own screen need a desktop session: log in on the device first. Without one, the video is shown in the browser instead.

### Cameras

The USB camera presets use `/dev/video0`. A camera with several sensors, such as an Intel RealSense, has one video device per sensor (depth, infrared, colour); Edge Agent switches to the colour one of the same camera and shows a notice. To choose another camera, pick it in the `VideoSource` node's `video_input` menu and save the preset. To see what each device sends, run `v4l2-ctl -d /dev/videoN --list-formats` on the device: a colour camera lists `YUYV` or `MJPG`.

### 2. Check the Log

```bash
docker logs -f edge_agent_run
```

### 3. Start a Quick Demo Project

In Studio, open **Agent → Load** in the toolbar and pick a preset project for a quick demo.

### 4. Show the Display Page

Click **Display Mode** in the Studio toolbar, or open `https://<YOUR_DEVICE_IP>:8050/kiosk?screen=auto`, for a full-screen demo page of the current preset. Press **L** to switch between Chinese and English.

### 5. Use Another vLLM Model

A vLLM node's **model** list holds the models we have tested (its search box searches this list). To use another Hugging Face model, choose **+ Add a HuggingFace model…** at the bottom of the list, enter its name (for example `Qwen/Qwen3-VL-4B-Instruct`) and press **Add**, then **Okay**:

1. Edge Agent reads the model's settings from its files (tool-call format, thinking mode, images), downloads it the first time the node starts and lists it as *(unverified)*.
2. In the node's settings, **Verify this model** asks the loaded model five short questions (English, Chinese, an image, a tool call, thinking: only what the model supports) and marks it *(verified)* or *(failed verification)*.
3. **My models** in the same settings lists the models you added, each with **Delete**. *Also delete downloaded files* frees the disk space (if a node is still using the model, its files are deleted once no node uses it). The tested models cannot be deleted.

A model whose repository ships its own Python code asks before it loads: allow it only if you trust the source. Your models are kept in `data/models/vllm_models.json`. The model must be supported by vLLM 0.35, and a large unquantized model needs disk space for all of its weights.

Every field in a node's window shows its unit and range and an ⓘ with a full description; where the best value depends on this device or on the model, the window suggests one (**Apply recommended**). The vLLM node's **GPU Memory (GB)** takes the same number on Jetson AGX Thor and Jetson AGX Orin.

To adapt Cosmos-Reason2-2B to your own scenes (for example a Yes/No alarm that fires on the wrong things), train a LoRA adapter with the `vLLM_FineTune` node: see [vLLM FineTune](https://github.com/advantech-EdgeAI/edge_agent/wiki/03.15-preset-projects) in the wiki.

### 6. Build a Preset with AI Support

Press **AI Support** in the Studio toolbar and describe what the system should do (in Chinese or English). A local model reads the node documentation, builds a **draft** pipeline and checks it; the draft is shown in the node editor under **Draft (AI Support)**, and nothing runs until you say so.

- Opening the sidebar loads nothing; **Start** loads AI Support's own model (Qwen4-35B-A3B with thinking, about 5 minutes on Jetson AGX Thor, 38.4 GB of memory; the menu next to **Start** switches to Qwen3.8-27B). It stops when you press **Close AI Support** or after 15 minutes without use.
- **Checks**: check 1 (nodes and settings) and check 2 (connections) run after every change. For check 3 AI Support asks your permission, then runs a copy of the draft for a few minutes; the preset running in Studio is replaced during the test and loaded again afterwards.
- **Save as preset** writes `presets/<name>.json` (it asks before replacing one); **Run it** saves the draft and loads it.
- Loading a preset while AI Support is idle first asks whether to close it: a second model loading next to it can take many minutes.

### 7. Stop Edge Agent

```bash
docker stop edge_agent_run
```

## Third-Party Models

Edge Agent runs models made by other organizations, and each keeps its own license. See [THIRD_PARTY_MODELS.md](./THIRD_PARTY_MODELS.md) before using a model in a product. VILA1.5 is for non-commercial use only, and YOLO-World and YOLOE are under AGPL-3.0.

## Troubleshooting

We maintain frequently asked questions as GitHub Issues. This allows for better tracking, discussions, and updates.

How to Find Answers:
- Check the [FAQ label](https://github.com/advantech-EdgeAI/edge_agent/issues?q=is%3Aissue%20state%3Aclosed%20label%3AFAQ) in Issues to see if your question has already been answered.
- Use the search bar in the Issues tab to find relevant discussions.
- If you can’t find what you need, feel free to open a new issue with your question!

Looking for tech support or have a business inquiry? Let’s talk: [Contact Form](https://www.advantech.com/en/form/2bcb7004-44e9-4e70-9ef0-520f326e6141?callback=f51f1493-33ae-43e5-8172-cb8055499ec1)
