# Readme media

Captures the clips and stills in `docs/images/` from the browser preview at `http://localhost:5273`. The preview must already be running. The tool opens headless Microsoft Edge, drives the page, and writes PNGs and looping GIFs.

Clips are captured at 1280 by 720 and written at 640 by 360, the largest size the README shows them at. Each frame after the first stores only the pixels that changed, which keeps a clip of a mostly still view well under 1 MB.

Set `EDGE` if Edge is not at `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`.

Run every scene:

```sh
node tools/readme-media/capture.mjs
```

Run one scene (`hero`, `search`, `chat`, `helpers`, `stills`, or `build`):

```sh
node tools/readme-media/capture.mjs hero
```
