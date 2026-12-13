# Bass Tube Studio user guide

[Open the editor](https://dra1ex.github.io/bass-tube-studio/) · [Back to the README](../README.md)

## Set a musical target

The default project uses a membrane, a C2 tonic, a major scale, and four finger holes. The sample targets a 120 mm finger span. Use **Open** to start a new project, import a version 1 project JSON, or open a sample. The four built-in samples also live in [`core/examples/`](../core/examples/).

Use the selector beside the fundamental note to specify channel length instead of pitch. The configuration controls offer a second channel for a drone or a slider. Custom intervals are measured in semitones from the tonic. Adjust the outside diameter, wall thickness, straight sections, bend heights, and printer volume. Press Enter or leave a numeric field to apply it. The finger-hole settings can lock values, optimize placement and diameters, and refine tuning. On narrow screens, open the parameters panel from the workbench.

## Inspect the model

Drag to rotate. Enable the hand tool, hold Shift, or drag with the right mouse button to pan. Scroll to zoom around the pointer. On a touch screen, drag with one finger to rotate, or use two fingers to pan and zoom. Double-click to return to the overall view. The crosshair tool marks the finger holes for editing.

Use the cross-section view to choose the depth, direction, or angle of the cut. In its toolbar, the crosshair points the camera straight at the cutting plane. The flip control changes which half is visible. The assembly view separates the parts.

## Lay out and tune finger holes

The 2D view unfolds the channel in airflow order. The vertical scale shows height in millimeters, and the pipe numbers appear along the bottom. On a narrow screen, use the eye button to switch between the layout and the model.

In the default C2 project, the **2 + 2** control places the four playing notes across two neighboring pipes. In the reference layout, D2 and E2 are on pipe 6 and F2 and G2 are on pipe 5, with seven pipes in total. The suggested split changes with the number of holes. The search considers finger span, printer height, and proximity to the current layout. Open [the saved 2 + 2 project](../C2-2-plus-2.json) to reproduce the reference.

- In tuning-aware mode, drag a hole to a different pipe or across the end of a bend. The solver searches for a playable layout while you drag. The last solved layout stays visible, with a dashed marker at the requested position. When you release the pointer, the search finishes for that position. The solver can move other holes, resize unlocked holes, and change bend heights. It can also adjust the requested height on the selected pipe. If that pipe has no valid solution, the current layout stays in place.
- In free mode, each hole can be moved independently, including to a position that overlaps another hole or shifts its pitch off target. Hold Shift for finer placement. The Up and Down arrow keys move the selected hole by 1 mm, or 0.1 mm with Shift. If markers overlap, select the note from the list. Unlock a value in the finger-hole settings before editing it.
- Drag an upper bend handle or enter a height to adjust both legs of a bend while preserving channel length. In tuning-aware mode, the solver can move holes in response to the new heights. Symmetric and drone layouts use fixed bends. The pipe controls change the outside diameter and wall thickness for the channel.
- The minus and plus controls remove or add a pair of straight sections. The solver accepts odd pipe counts from 1 to 37 and attempts a new layout for the same notes. The draft stays available if no valid solution is found.

The tuning readout shows signed pitch error in cents. A positive value is sharp and a negative value is flat. The green zone covers ±5 cents. The gauge stops at ±25 cents, while the numbers show the full error. A large deviation can show the nearest note to the resonance. On wide screens, the layout also reports the largest interval error between playing notes above the closed tonic.

The tube-fitting action keeps hole positions and fits available bend heights and unlocked diameters. The note-tuning action can also move holes. It first tries the current pipes, then searches other positions when necessary to resolve conflicts or larger errors. Achievable tuning depends on the geometry and locks.

The schematic shows finger span and required printer height, including clearance. Designs above the project's configured height can still be applied, auditioned, and exported within the core's 400 mm vertical limit, including clearance. The project keeps its original printer height. Width, depth, clearance, and access checks still apply.

The draft has its own undo and redo controls. Apply it to update the project and rebuild its mesh, or reset it to return to the committed design. Reloading the page discards an unapplied draft.

## Preview sound and airflow

Select a card to choose a fingering. Filled dots indicate closed holes. Play one note or the full scale. Press Escape or the stop button to stop. Outside input fields, the number keys 1–9 select a fingering and Space starts or stops playback. The sound settings switch synthesis models and adjust their parameters. The WAV exporter uses the same synthesizer as playback.

The acoustics workspace distinguishes the target pitch, the calculated resonance, the synthesized pitch, and a comparable measurement when available. It also shows input impedance or admittance, passive resonance peaks, and calibration. You can calculate the acoustic field separately and inspect pressure and airflow at a chosen time.

Open the wave view from the workbench or the acoustics workspace. You can switch views during playback. Use the triangle by the timeline to animate the field silently, or pause and scrub the time manually. Blue indicates negative values and red indicates positive values. Color intensity shows relative amplitude. The 3D view displays a one-dimensional acoustic model along the channel. The default 50× slowdown makes oscillations visible. The 1× setting follows playback time. Slow playback shows a section after the attack for sustained notes and the beginning for impulses. Visual playback speed has no effect on audio or WAV files.

## Print, measure, and revise

1. Save the project JSON. In the measurements workspace, freeze a forecast with the geometry, calibration profile, fingerings, print conditions, and slider position. Save the separate measurement log.
2. Export binary STL files in millimeters. The body exports as one piece, and the app provides separate printable parts for the selected configuration. The PLA mass and print time are estimates for the body. A finer mesh takes more memory and time to generate.
3. After printing, open the project and its measurement log. Add repeated scales by entering frequencies or importing a local audio recording. Leave silence between the notes. For a multichannel file, the app analyzes the first channel. Verify the correspondence between detected notes and fingerings, then save the log again.
4. Fit a calibration profile or refine the holes when the relevant measurements match the forecast geometry and slider position. Review and accept a proposal to apply it. The log retains the original forecast for comparison.

Project files, calibration profiles, and measurement logs are saved separately. Unsaved changes live in the active tab. The log stores frequencies and conditions. Spectra extracted from the most recent recording are available to the calibration tools for the current session.

When a project changes, the app recalculates the model and waits for the current mesh before exporting. A failed calculation gives you the option to restore the previous valid project. Use a printed prototype to check pitch, response, register stability, finger span, fit, and air leaks. The supported geometry export is STL.
