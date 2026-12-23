# Third-Party Notices

Edge Agent includes code and fonts made by others. Each keeps its own license. This file lists them and where each license text is. Models are listed separately in `THIRD_PARTY_MODELS.md`.

## Code

| Component | Where | License | License text |
|---|---|---|---|
| [NanoLLM](https://github.com/dusty-nv/NanoLLM), the base Edge Agent grew from | `nano_llm/` | MIT, Copyright (c) 2024 NVIDIA Corporation | `LICENSE.md` |
| [NanoOWL](https://github.com/NVIDIA-AI-IOT/nanoowl) | `nanoowl/` | Apache-2.0, Copyright (c) 2023 NVIDIA Corporation & Affiliates | `nanoowl/LICENSE.md` |
| [DETR](https://github.com/facebookresearch/detr): the Hungarian matcher, box utilities and set loss, adapted for the OWLv2 fine-tuning tool | `nano_llm/plugins/tools/owlv2_finetune.py` | Apache-2.0, Copyright (c) Facebook, Inc. and its affiliates | The same Apache-2.0 text as `nanoowl/LICENSE.md` |

Advantech changed two NanoOWL files, `nanoowl/nanoowl/owl_predictor.py` and `nanoowl/nanoowl/build_image_encoder_engine.py`. Each one states what was changed at its top.

## Web page libraries (`nano_llm/web/static/`)

| Component | License |
|---|---|
| jQuery 3.6.3 | MIT, (c) OpenJS Foundation and other contributors |
| Bootstrap 5.3.1 | MIT, Copyright 2011-2023 The Bootstrap Authors |
| Bootswatch 5.3.1 (the theme in `bootstrap.css`) | MIT, Copyright 2012-2023 Thomas Park |
| Bootstrap Icons | MIT, Copyright (c) 2019-2024 The Bootstrap Authors |
| Select2 4.0.13 | MIT, Copyright (c) 2012-2017 Kevin Brown, Igor Vaynberg, and Select2 contributors |
| Drawflow | MIT, Copyright (c) 2020 Jero Soler |
| gridstack.js | MIT, Copyright (c) 2019-2026 Alain Dumesny. v0.4.0 and older (c) 2014-2018 Pavel Reznikov, Dylan Weiss |
| Font Awesome 4.7.0 | Font: SIL OFL 1.1. CSS: MIT. By Dave Gandy |

The MIT license text for all of the libraries above:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Fonts

| Font | Used for | License | License text |
|---|---|---|---|
| Lato | Studio web pages | SIL OFL 1.1 | `nano_llm/web/static/fonts/lato/OFL.txt` |
| GenJyuu Gothic L Bold (based on Source Han Sans and M+ OUTLINE FONTS) | Text drawn on video | SIL OFL 1.1 | `nano_llm/fonts/OFL.txt` |
| IBM Plex Sans SC Bold | Text drawn on video | SIL OFL 1.1 | `nano_llm/fonts/OFL.txt` |
| Font Awesome 4.7.0 | Studio icons | SIL OFL 1.1 | http://scripts.sil.org/OFL (the same text as the files above) |
