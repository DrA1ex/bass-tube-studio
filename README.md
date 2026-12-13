# Bass Tube Studio

Design a compact 3D-printable wind instrument around a folded air channel. Set a target note or channel length, tune the finger holes, inspect the model, and hear a synthesized preview before exporting the printable parts.

[Open Bass Tube Studio](https://dra1ex.github.io/bass-tube-studio/) · [Open the legacy editor](https://dra1ex.github.io/bass-tube-studio/legacy/)

![Bass Tube Studio showing a folded channel in the 3D workbench](docs/images/editor.png)

## Design your first instrument

1. Start with the default C2 membrane instrument, or open a sample or a version 1 JSON project from **Open**. Samples cover a low membrane instrument, a drone, a slider, and a whistle.
2. Set the musical target and printer dimensions. Switch between **3D Model**, **2D Layout**, **Section**, and **Assembly** to inspect the design.
3. Drag finger holes in the 2D layout. Use the tuning-aware mode to preserve the target notes, or edit holes individually and tune them afterward. Apply the draft to rebuild the 3D model.
4. Play a fingering or a scale, export a WAV, or open **Acoustics** to compare targets, resonances, and the synthesized pitch. **Waves** shows pressure or airflow along the channel.
5. Save your project JSON and export the body and its separate parts as STL files in millimeters. **Measurements** lets you save a forecast before printing and compare it with repeated measurements afterward.

All design, synthesis, and recording analysis run in the browser. Forecasts and print estimates are based on the model. Confirm pitch, fit, and sealing on a printed instrument.

Choose English or Russian from the **EN / RU** control in the header. The editor remembers your choice in the browser. On the first visit, a Russian browser locale selects Russian. Other locales start in English.

[Mobile workbench](docs/images/editor-mobile.png) · [Russian interface](docs/images/editor-russian.png) · [User guide](docs/guide.md)

## Run locally

Use Node.js 18 or newer and a browser with WebGL 2, Web Audio, and module workers.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5374/](http://127.0.0.1:5374/). Set `PORT` to use a different local port. Serve the app over HTTP so that the browser can load modules and workers.

To build and serve the static site locally, run the following commands after `npm ci`.

```sh
npm run build
npm start
```

The build outputs `dist/`. GitHub Pages serves the current editor at the project site root and the editor built from the `legacy` branch at `/legacy/`.

## Development checks

| Command | Coverage |
| --- | --- |
| `npm test` | Design calculations, acoustic and audio signals, meshes, project imports, and measurement comparisons |
| `npm run test:browser` | Browser workflows, including Web Audio, project and file downloads, and responsive layouts |
| `npm run test:interaction` | Camera, cross-sections, 2D layout and tuning, editing drafts, and the wave view |
| `npm run test:live` | Live tuning previews, rapid changes, drag stability, and applying edits while a calculation finishes |

Run the browser checks with Google Chrome installed and the development server listening on port 5374. They save screenshots and sample downloads in `test-output/`.

## Translations

Interface messages live in the `ui/*-messages.js` catalogs and use the helpers in [`ui/i18n.js`](ui/i18n.js). The core keeps its diagnostic strings in [`core/src/messages.js`](core/src/messages.js). Keep message keys and `{placeholders}` consistent between languages. A new locale needs a catalog entry, a language-control option, and translated interface and diagnostic messages. Leave project JSON keys and values independent of the display language.

See the [core API and formats](core/docs/new-interface/CORE.md) and [editor behavior](core/docs/new-interface/RFC.md) for implementation details.
