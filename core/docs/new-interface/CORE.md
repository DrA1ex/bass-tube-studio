# Bass Tube Studio core

The core is an ES module library for geometry, acoustic modeling, audio, and project data. Geometry uses millimeters and frequencies use hertz. The calculation modules run in Node.js 18 or newer without third-party runtime dependencies. The interface uses browser APIs for Web Audio, file access, and workers.

## Source map

Paths in this table are relative to `core/`.

| Area | Modules |
| --- | --- |
| Geometry and routing | `src/design.js`, `src/layout.js`, `src/fdm.js`, `src/drone-layout.js`, `src/instrument-mode.js`, `src/slider.js`, `src/return-slider-path.js`, `src/whistle.js` |
| Finger holes and editing | `src/holes.js`, `src/tonehole.js`, `src/ergonomics.js`, `src/adjust.js` |
| Meshes and printable parts | `src/mesh.js`, `src/mouthpiece.js`, `src/whistle-head.js`, `src/return-slider-mesh.js`, `src/worker.js`, `src/print-estimate.js` |
| Acoustics and calibration | `src/physics.js`, `src/physical-audio.js`, `src/physical-radiators.js`, `src/acoustic-returns.js`, `src/bend-acoustics.js`, `src/film-modes.js`, `src/film-radiation.js`, `src/whistle-audio.js`, `src/physical-calibration.js`, `src/reference-profile.js`, `src/radiator-worker.js` |
| Playback and field visualization | `src/playback.js`, `src/audio.js`, `src/held-player.js`, `src/listening-pair.js`, `src/wave-preview.js`, `src/instrument-wave.js`, `src/acoustic-field.js`, `src/field-volume.js`, `src/field-worker.js` |
| Projects, measurements, and tuning | `src/project.js`, `src/print-check.js`, `src/recording-pitch.js`, `src/fit-profile.js`, `src/fit-worker.js`, `src/physical-tuning.js`, `src/tuning-worker.js` |
| Diagnostic messages | `src/messages.js` |

The four built-in examples are version 1 projects. Each includes design parameters and can include audio settings.

- [`examples/C1-19-4-fdm.json`](../../examples/C1-19-4-fdm.json)
- [`examples/C2-U-auto-6.json`](../../examples/C2-U-auto-6.json)
- [`examples/C2-G2-interleaved.json`](../../examples/C2-G2-interleaved.json)
- [`examples/whistle-side-open.json`](../../examples/whistle-side-open.json)

## Geometry and exports

`design.js` exposes `defaults`, `limits`, `normalize(raw)`, `design(raw)`, `noteFrequency(note, a4)`, and `noteName(f, a4)`. It validates the parameters and reports conditions such as a `TonicRangeError`. The calculated design supplies `p`, `cols`, `segments`, `bounds`, `holes`, `fingerings`, `modes`, and any applicable drone or slider data. `ergonomics.js` exposes operations such as `rotateHole`, `resizeHole`, `solvePlacement`, `replanCount`, `replanFoldHeight`, and `finishDraft` for editing the instrument.

`mesh(d, step, { smooth: true })` returns vertices and normals, bounds, volume, and triangle count. `stl(positions)` encodes a binary STL in an `ArrayBuffer`. In a browser, the module worker in `worker.js` exposes these operations.

| Request | Result |
| --- | --- |
| `{ params, planOnly: true }` | `{ phase: 'plan', design }` |
| `{ design, progressive: true, includeHead: true }` | An optional `preview` phase followed by the `mesh` phase |
| `{ design, exporting: true }` | Body STL in `buffer` |
| `{ design, exportPart: 'mouthpiece' }` | Mouthpiece or whistle head for the build |
| `{ design, exportPart: 'cap' }` | Cap for applicable configurations |
| `{ design, exportPart: 'slider' }` | Movable U-bend slider part |

For an extending-end slider, generate the part with `sliderMesh(d.slider)` from `slider.js` and pass it to `stl()`. `print-estimate.js` estimates body mass and print time. Associate worker responses with the design revision that requested them so the app exports the current geometry.

## Playback and acoustics

`playableNotes(d)` returns the playable notes with their calculated frequencies, targets, and fingering or slider travel. `sliderNote(d, travel)` calculates the note at a specific position. `noteSound(d, n, settings)` synthesizes PCM, and `makeSequence(d, notes, settings, { sequence, bpm, sampleRate })` returns `{ data, cues, sampleRate }`.

`Player` and `wav(data, sampleRate)` from `audio.js` provide playback and WAV encoding. `createHeldPlayer(player)` from `held-player.js` exposes `start(d, n, audio)`, `update(d, n, audio)`, and `stop()` for continuous sound. Browser playback begins after a user action.

`analyzePhysicalImpedance` and `analyzePhysicalRadiators` from `physical-audio.js` provide acoustic diagnostics. Use `prepareField(d, trace)` and `sampleField(field, time)` from `acoustic-field.js` for field visualization. The browser can delegate field preparation to `field-worker.js`.

## Diagnostic messages

`messages.js` contains the localized core diagnostics. The core defaults to English. `setCoreLanguage(locale)` configures the locale for a module instance, and `formatCoreMessage(detail)` renders a structured message in that locale. Structured details contain a translation key and its values, so they can be transferred across worker boundaries and rendered in the interface's current language.

## Projects and measurement logs

`projectJSON(params, audio)` and `readProject(JSON.parse(text))` write and read version 1 project files with `{ version: 1, params, audio }`. `project.js` also exports `audioDefaults` and `readAudio`.

The measurement log uses a separate format. `print-check.js` exports `freezePrintForecast({ design, audio, conditions, travel })`, `matchPrintForecast(forecast, { design, audio, travel })`, `comparePrintCheck(forecast, takes)`, `parsePrintCheck(text)`, and `printCheckJSON(forecast, takes)`. `analyzeRecording(samples, sampleRate, options)` extracts pitches from a recording. `fitProfile(d, audio, measuredHz, spectra, options)` and `refinePhysicalHoles(d, audio, options)` compute proposals, which the user can review and apply. These operations have dedicated module workers.

Target pitch, predicted resonance, synthesized pitch, and measured pitch describe different quantities. Keep the pre-print revision, fingering, slider position, calibration profile, and conditions with measurement data. The reference thin polyethylene membrane profile and its fit reflect one recording and its reference geometry. Printed prototypes and repeat measurements are needed to verify model predictions and physical fit.

## Node.js example

Run this from the repository root.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { design, defaults } from './core/src/design.js'
import { mesh, stl } from './core/src/mesh.js'
import { playableNotes, makeSequence } from './core/src/playback.js'
import { wav } from './core/src/audio.js'
import { projectJSON, readProject, audioDefaults } from './core/src/project.js'

const project = readProject(JSON.parse(projectJSON({ ...defaults, note: 'C2' }, audioDefaults)))
const model = design(project.params)
const geometry = mesh(model, 0.8, { refine: false, smooth: true })
const [note] = playableNotes(model)
const { data, sampleRate } = makeSequence(model, [note], { ...project.audio, duration: 0.25 })
assert(geometry.triangles > 0 && geometry.positions.length === geometry.normals.length)
assert.equal(stl(geometry.positions).byteLength, 84 + 50 * geometry.triangles)
assert(data.some(sample => Number.isFinite(sample) && sample !== 0))
assert(wav(data, sampleRate).byteLength > 44)
JS
```
