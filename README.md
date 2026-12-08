# Bass Tube Studio

Design and 3D-print a bass wind instrument from a note or an air-path length. Bass Tube Studio folds the air path to fit your printer, lays out tone holes, previews the sounding notes, and exports the body and matching parts as STL. You can design a membrane instrument, a fipple whistle, a melody with an independent drone, or a continuous-pitch slide instrument.

[Open Bass Tube Studio](https://dra1ex.github.io/bass-tube-studio/). The 3D preview uses WebGL 2. Geometry, audio synthesis, and recording analysis run in your browser. The app saves the current settings locally. Use **Save** for a portable project JSON.

Use the **EN / RU** selector in the header to change the interface language. On the first visit, Studio uses Russian when your browser reports Russian and English otherwise. Your selection is saved in this browser and takes precedence on future visits. Switching languages keeps the current project and design step.

![Notes stage and compact folded bass tube](docs/images/notes-preview.png)

## Design your first instrument

1. Open **Examples** and select **C2 · compact (5 tubes)**. This membrane project lets you inspect the body and hear the tonic immediately.
2. On **Notes**, set the tonic, **Sound source**, and **Mode**. **Melody with drone** adds a second independent bore. **Slider** uses a membrane source in note mode. Whistle mode supports tone holes with either far-end option.
3. On **Holes**, set the scale and count, or choose the individual intervals. The first target note uses the first open hole. Each following fingering opens one more. Try **Straight sections → Auto** when a fixed route cannot fit a hole at the target pitch.
4. On **Sound**, select a note, choose **Hold** to keep it playing, or use **▶ All notes** to hear the sequence. Keys **1–9** and **0** select playable notes when focus is outside an input. **Esc** stops playback.
5. On **Body** and **Layout**, set the outer diameter, wall thickness, and your printer's actual X, Y, and Z limits. Check the calculated body height and air-path length in the **Design report**. For example, an A3 membrane layout can keep a 385.12 mm air path in a body about 140.33 mm high by using three straight sections.
6. On **Finishing**, set the fitting or head dimensions. In **Acoustics & Export → Export**, check the tuning summary and download the STLs for your instrument.

## Place and tune tone holes

![Tone-hole editor with selectable holes and tube heights](docs/images/holes-editor.png)

The **Holes** editor shows usable exterior surfaces, hole positions, and predicted tuning errors. Move a hole on the 2D map or enter its tube, Z height, angle, and diameter under **Exact hole settings**. When you fix a height and leave the diameter automatic, Studio can vary the diameter to reach the note. **Tune to 0 ¢** searches for a better calculated fit. A fixed route or locked geometry can limit the result. Check the error and finger spacing before export.

With one B3 hole on the standard A3 membrane design, the nearest tested position on seven straight sections is about 60.6 cents off. The checked automatic alternative uses three sections and gives about 0.12 cents of calculated error. The app offers this recovery only when it can keep the locked hole settings and bend offsets.

## Choose a whistle head

![Side whistle head and its separate windway cover](docs/images/side-whistle.png)

Choose **Whistle**, then **Head** and **Far end** on **Notes**. An open bore behaves approximately as a half-wave resonator. A stopped bore behaves approximately as a quarter-wave resonator, and its plug prints as part of the body. The far end describes the end of the bore. Both head types receive air at the top assembly and have a labium and sound window.

- **Side head.** Start with [Side head, open outlet](examples/whistle-side-open.json). Blow into the narrow horizontal inlet slot and leave the sound window clear. Use **Whistle inlet** to find the slot in 3D. Under **Finishing → Side whistle head**, **Separate cover** gives three STLs: body, head, and cover. Seat the cover with its insert facing the windway. **Integrated cover** combines the windway roof with the head, leaving two STLs. Keep the integrated head's exported print orientation and inspect the inlet bridges and supports in your slicer.
- **Axial head.** [Axial head, stopped outlet](examples/whistle-axial-stopped.json) exports the body and the axial head. The top annulus mates with the upstream double mouthpiece, which feeds the two sockets from one inlet. For one head, seal the second socket during a bench test. The center opening of that mouthpiece is a vent. Keep the side window clear. The double mouthpiece is available as a separate upstream STEP file. Its fit and reliable onset need to be verified on a printed assembly. [Upstream axial head design](https://github.com/usuqmadiq/Bass_Tube_Generator/blob/97192420b79f3ae6829ad879a56b8fd1547a8b3d/bass_tube/whistle/axial_head.py#L1-L24) · [Double mouthpiece STEP](https://github.com/usuqmadiq/Bass_Tube_Generator/blob/97192420b79f3ae6829ad879a56b8fd1547a8b3d/parts/%D0%B4%D0%B2%D0%BE%D0%B9%D0%BD%D0%BE%D0%B9%20%D0%BC%D1%83%D0%BD%D0%B4%D1%88%D1%82%D1%83%D0%BA.step).

## Choose a slider

![U-auto slider assembly and note controls](docs/images/return-slide.png)

Choose **Mode → Slider** on **Notes** and set the travel target in semitones. **Extending end** moves a straight insert at the outlet. **U** moves a lower return, **UU** moves two lower returns, and **U-auto** chooses the moving returns for an automatic route that satisfies the sizing and travel checks. The U mechanisms keep the outlet on the main body. Use the slider positions on **Sound** to compare pitches.

Try [C2 · U-auto (6 semitones)](examples/C2-U-auto-6.json). Export the body and slider insert as separate STLs. Verify the moving joints, physical clearance, seal, and full travel on a test print.

## Check the simulation against a print

![Sound settings and membrane calibration workflow](docs/images/sound-calibration.png)

- **Simplified** plays a fast modal approximation. **Geometry-based** uses a one-dimensional transmission model of the bore, including changes in diameter, tone holes, and the head or slider geometry. Its predicted frequency can differ from the design tuning calculation. **3D field** shows relative pressure along the bore.
- For a membrane instrument, record sustained notes with pauses, starting with all holes closed. In **Sound → After printing**, upload the recording or enter tuner measurements. Use **Fit profile**, listen to the before and after results, and choose **Accept profile** to use the fit. Follow with **Calculate proposal** to compare proposed hole adjustments. **Apply to holes** changes the project geometry.
- Before printing, open the tuning log and select **Capture current prediction**. Save the JSON with the print project. After printing, add measurements taken with the same fingering sequence and comparable breath. Check both the absolute pitches and the intervals from the all-closed note.
- Whistle playback includes the modeled windway, window, labium, pressure setting, and fingering. A recording from a real print is needed to assess starting pressure, stable register, pitch, and relative loudness.

For a reproducible example, open the [original-CAD PE example](examples/PE-original-cad.json) or the [PE acoustic analogue](examples/PE-acoustic-analogue.json). Both use a measured six-note reference made with polyethylene film. The numeric regression helper can be run with `node validation/printed-audio.mjs`.

## Export and print

Use **Acoustics & Export → Export**. For a membrane instrument, download the **Body STL**, **Mouthpiece STL**, and **Cap STL**, then fit the film between the mouthpiece and cap. The export pane names the matching parts for whistle and slider projects. Save the project JSON with the STLs so you can regenerate the same set. A tuning deviation warning can accompany a valid STL for a test print.

Use the exported orientation when slicing the head, cover, or insert. Preview walls, bridges, support access, and socket or slider clearances in your slicer before printing. FDM mode reshapes the bore roof through the bends while keeping straight sections and fittings round.

## Run locally

Use Node.js 22 for the same test and build steps as the release workflow.

```sh
npm ci
npm test
npm run build
npm run preview
```

Open the URL printed by `npm run preview`. For source development use `npm run dev`. GitHub Pages serves the static `dist/` build. The documentation, tests, and validation helper live in the repository.

## Credits and license

Bass Tube Studio is a browser adaptation of [Bass_Tube_Generator](https://github.com/usuqmadiq/Bass_Tube_Generator) by [usuqmadiq](https://github.com/usuqmadiq) and its contributors. The upstream project and Bass Tube Studio carry the [MIT license](LICENSE).

The bundled membrane reference meshes [head.stl](src/head.stl) and [ring.stl](src/ring.stl) are reoriented copies of the upstream [membrane head](https://github.com/usuqmadiq/Bass_Tube_Generator/blob/97192420b79f3ae6829ad879a56b8fd1547a8b3d/parts/head.stl) and [retaining ring](https://github.com/usuqmadiq/Bass_Tube_Generator/blob/97192420b79f3ae6829ad879a56b8fd1547a8b3d/parts/ring.stl). Studio generates the printable mouthpiece and cap from the current project's dimensions.
