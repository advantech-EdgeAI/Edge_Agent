# vLLM FineTune example: fire detection

`fire_demo/` is a small labeled dataset for trying `vLLM_FineTune`: 54 frames of the demo video
`Fire_advan.mp4` (in the data package), every 0.5 s, labeled `Yes` (22, fire visible) or `No` (32). It is laid out
the way a Label Studio project exports it: the images and one JSON export, with the answer as a Choices control
named `answer`. The step-by-step guide, from installing Label Studio to loading the result, is chapter 3.15 of the
Wiki.

## Train

1. Copy the folder into the data folder, where the node reads datasets (`/data/datasets` in the container):

   ```bash
   sudo mkdir -p data/datasets && sudo cp -r examples/vllm_finetune/fire_demo data/datasets/
   ```

   (Run it in the project folder. `data/` belongs to root after the README install; if it is yours, leave out
   both `sudo`.)

   Training uses GPU memory next to the models Studio has loaded. If a large model is loaded, choose
   **Agent > Clear-Pipeline** first.

2. In Studio, add a `vLLM_FineTune` node:
   * **Model**: `nvidia/Cosmos-Reason2-2B`
   * **Dataset Path**: `fire_demo`
   * **Project Name**: `fire_demo`
   * **Question**: the fire preset's question, exactly:
     `Does the image show any fire ?Return "Yes" if you see any, or "No" if there is no visible fire .`
   * **Epochs**: `5` (the default 40 takes about 14 minutes on Jetson AGX Thor and gave the same results)

   Training starts when you add the node; with 5 epochs it takes about 2 minutes on Jetson AGX Thor. An alert
   reports each epoch; the last one says it finished. The adapter
   is saved in `data/models/vLLM_ft/nvidia_Cosmos-Reason2-2B/fire_demo/`.

## Use

Load the preset `Fire_alert_advan_Cosmos-Reason2-2B_FineTune`. It is `Fire_alert_advan_Cosmos-Reason2-2B` with
`use_finetune_model` on and `project_name` `fire_demo`. Loaded before training, it stops with a message that says
to train `fire_demo` first.

## Your own data

Label your images in Label Studio with this labeling interface, then export the project as **JSON** and put the
export file and the images in one folder under `data/datasets/`:

```xml
<View>
  <Image name="image" value="$image"/>
  <Choices name="answer" toName="image" choice="single" showInline="true">
    <Choice value="Yes"/>
    <Choice value="No"/>
  </Choices>
</View>
```

The Choice values must be the exact words the preset's prompt asks for and its vLLM node's **Answer Choices**
lists, capitals included (`Yes`/`No` for the fire preset). Export the project as **JSON** (not JSON-MIN), with the
images uploaded to Label Studio.

The images can be your original files or the copies Label Studio keeps (their names start with 8 characters and
`-`). Write **Question** the way the preset that will use the adapter asks: for a detection preset, the
`AutoPrompt_ICL` template without `<reset>` and `<image>`. For answers that are not the same question every time,
add a text area named `question` to the labeling interface; an item's own question is used instead of the node's.
