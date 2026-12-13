# Bass Tube Studio editor behavior

Bass Tube Studio helps musicians and 3D-printing enthusiasts design a compact wind instrument with a folded channel. The workflow runs from a musical target through geometry, tuning, and STL export to a printed prototype and a measurement-based revision.

## Musical targets and instrument types

A project uses either a membrane or a whistle as its sound source. The target can be a fundamental note with an octave or a channel length. A melody design supports 0–8 finger holes and can use a scale preset or custom intervals. [Design and validation](../../src/design.js)

A drone adds an independent channel on the same base. A slider uses an extending end or movable U-bends to vary pitch across a specified range. The slider starts from a note and uses a dedicated layout without melody holes or a drone. A whistle can use a side-mounted or axial head and an open or closed far end. Its melody layout can include finger holes. [Whistle](../../src/whistle.js) · [Slider](../../src/slider.js)

## Geometry and printer limits

The core plans the route using the printer volume, channel diameter, wall thickness, and fit clearances. The user can set straight-section count, select an FDM profile, change bend heights, and move or lock finger holes. The solver can optimize hole position and diameter together against tuning and finger-span targets while respecting locks. [Finger holes](../../src/holes.js) · [Editing and tuning](../../src/ergonomics.js)

The workbench provides a 3D model, unfolded layout, cross-section, and exploded assembly. Invalid geometry produces an explanation. When an alternative is available, the app shows the affected parameters before applying it. [Mesh](../../src/mesh.js) · [Alternatives](../../src/adjust.js)

## Tuning, sound, and pressure waves

Each calculated fingering or slider position has a target frequency, a predicted resonance, a signed error in cents, and a synthetic preview. The WAV exporter uses the same synthesizer as browser playback. The acoustics workspace identifies the source of each frequency, including synthesized pitch and printed measurements where available. It also exposes the synthesis models, calibration, resonance diagnostics, impedance or admittance, and acoustic-field data. [Playback](../../src/playback.js) · [Physical audio](../../src/physical-audio.js) · [Acoustic field](../../src/acoustic-field.js)

## Project data and printing

The editor reads and writes version 1 project JSON with `params` and `audio`. Existing files retain defaults, manual overrides, accepted coordinates, and calibration data. Import validates the file before replacing the active project. [Project format](../../src/project.js)

The app exports the body and applicable companion parts as individual STL files in millimeters. The exact parts depend on the configuration and can include a membrane mouthpiece and cap, a whistle head and cap, or a movable slider piece. Geometry, audio, preview, and export track the same project revision. Workers can produce intermediate previews, and the app checks requests against the current revision before accepting results. [STL serialization](../../src/mesh.js) · [Worker protocol](../../src/worker.js)

## Measurements and repeat printing

Before printing, the user can freeze a forecast with geometry, calibration, fingerings, print conditions, and slider position. A separate log stores the original forecast and repeated measurements. Users can enter frequencies manually or extract them from a local recording and verify the assignment of notes. The comparison reports absolute error, intervals from the closed note, adjacent intervals, and variation between takes. [Forecast and comparison](../../src/print-check.js) · [Pitch extraction](../../src/recording-pitch.js)

The core can propose a new calibration profile or hole adjustments for the next print. When reusing journal measurements for hole refinement, the app checks that the current geometry and slider position match the recorded forecast. The user reviews and accepts adjustments before the project changes. [Profile fitting](../../src/fit-profile.js) · [Hole refinement](../../src/physical-tuning.js)

## Verification projects

- Start from the default C2 membrane instrument. Check five fingerings, the 3D preview, synthetic sound, and STL export. Change one parameter and confirm that the geometry, pitch, sound, and export reflect the new revision. Save and reopen the project to check manual overrides, bend offsets, and calibration.
- Open [`C1-19-4-fdm.json`](../../examples/C1-19-4-fdm.json), [`C2-U-auto-6.json`](../../examples/C2-U-auto-6.json), [`whistle-side-open.json`](../../examples/whistle-side-open.json), and [`C2-G2-interleaved.json`](../../examples/C2-G2-interleaved.json). Check the available settings, fingerings or pitch range, and parts for each configuration. Exercise invalid settings and a printer volume that cannot fit the design.
- Freeze a forecast, add two measured scales, and reopen the saved log. Change the project and confirm that the forecast remains available. Check that incompatible geometry or slider travel prevents applying measurements to hole refinement.

Core calculations are local, including recording analysis. Model checks cover calculated tuning, dimensions, and clearances. Printed instruments are needed to confirm response, register, playable finger span, fit, and sealing.
