# Development tools (WaveformTigo)

- `material-sim.js`: runs the Material script in a fake Material page (fake DOM and canvas) and draws every
  combination of form, color, layers, scale and height, the DR menu, the DR badges in queue and browse pages, and the
  signal chain dialog (with `chain-fixture.json`, or `CHAIN_JSON=<file>`). It fails on any error.
  `node tools/dev/material-sim.js src/Waveform/HTML/EN/plugins/Waveform/material/waveform-material.js`
- `chain-preview.html`: the signal chain dialog with Material's real CSS and icon font, for a look before building.
  Hashes: `#active` (an active warning), `#airplay`, `#native` (no bridge), `#menu` (the DR menu), `#line` (only the
  format line), `#material` (Material's own info box); they can be combined, as `#line-active`.
  Run `tools/dev/fetch-material-assets.sh` once, then open it in a browser, or take a screenshot:
  `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --window-size=1000,960 --virtual-time-budget=4000 --screenshot=out.png "file://$PWD/tools/dev/chain-preview.html#active"`
