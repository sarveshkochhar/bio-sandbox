# BIO — Biological Intelligence Sandbox

A digital-organism laboratory: load a structural connectome, instantiate it as a
spiking network, give it a body and a world, switch on plasticity, and observe
what behaviour follows.

**It does not simulate a fly.** It simulates a model you configure, on the data
you choose, and it labels which is which everywhere.

## What is real and what is not

| Layer | Status |
| --- | --- |
| Connectome structure (neurons, connections, synapse counts, cell types) | `MEASURED` when a real dataset is imported, `SYNTHETIC` for the demo |
| Neuron dynamics (LIF / Izhikevich parameters) | `MODEL` — not fitted to Drosophila electrophysiology |
| Excitatory/inhibitory sign | `MODEL` — inferred from predicted transmitter; receptor identity is unknown |
| Conduction delays | `MODEL` — not present in connectome data |
| Homeostatic input scaling | `MODEL` — see `normaliseInputWeights()` |
| Plasticity rules | `MODEL` — simplified forms of described phenomena |
| Sensors, motors, body, world | `MODEL` — a testbed, not fly anatomy or physiology |
| Everything the simulation outputs | `SIMULATED` |

The type system carries a `Provenance` record on every dataset, and exports
carry it too.

## Screenshots

![Lab view — neural viewport, live telemetry, and the lab assistant chat](docs/screenshots/lab-view.png)

*The LAB view: neural viewport (left), the arena with the organism, sensors and
food/obstacle/light/hazard objects (center), live biological telemetry, and the
environment-only lab assistant (right).*

## Running

```bash
npm install
npm run dev
```

The synthetic demo boots immediately; press **RUN** in the LAB view.

## Real connectome data

The **BIO DATA** page is the connectome library. Two real sources are wired up:

* **FlyWire FAFB v783** — neuron annotations download directly in the browser
  from the authors' repository (Schlegel et al. 2024, CC BY 4.0). The
  connectivity table is an ~850 MB Arrow file on Zenodo
  (doi:10.5281/zenodo.10676866, CC BY 4.0) — too large and in the wrong format
  for a browser tab, so it is converted offline:

  ```bash
  # after downloading both files into datasets/flywire/
  pip install pyarrow
  python scripts/prepare_flywire.py --min-syn 5
  ```

  This writes `public/datasets/flywire-fafb-783/` — the prepared copy (~37 MB,
  neurons + connections, min. 5 synapses) ships in this repo so the whole-brain
  connectome is available without re-running the pipeline. The library page
  detects it automatically and offers **IMPORT INTO SANDBOX**.

* **FlyWire BANC** — manual route only. This project does not automate a login
  and does not assert counts or a citation it has not verified.

No dataset is bundled with the application. Attribution requirements travel with
the data into every view and every export; see SETTINGS for the citations.

## Lab assistant (side chat)

A chat panel in the LAB view drives the **environment** through an LLM with function
calling. Configure it under SETTINGS → Lab assistant:

* **Google Gemini** — native `generateContent` API, browser-callable.
* **AIcredits** (`https://aicredits.in/v1`) or any other OpenAI-compatible
  `/chat/completions` endpoint — paste the base URL and model name.

The key is stored in this browser's localStorage, sent only to the endpoint you
configure, and never written to `data/` or to an export. No key ships with the code.

The assistant can observe the arena and the live per-region firing rates, place and
remove objects, invent new element kinds, and set the allowed environment variables.
Ask for fire and it creates fire: a zone that drains energy, emits light into the
visual field and spreads over time.

It cannot touch the connectome, the neuron model, synaptic weights, plasticity or the
recorded data. That is enforced by the dispatcher in `src/core/ai/tools.ts` — any call
outside the environment table is refused, not merely discouraged by the prompt. Every
tool call is printed in the transcript and mirrored into the event stream.

## Brain atlas

A panel listing every region of the loaded connectome with its neuron count, live
firing rate and the sensory channel its rate currently correlates with (rolling
Pearson over ~6 s). Selecting a region lists its cell types and isolates it in the
network view. The correlation column is co-occurrence, not a causal or anatomical
claim.

## The data folder

While the dev server runs, the app writes to a real `./data` folder through a narrow
middleware (`scripts/dataServer.ts`, paths sandboxed to that directory):

```
data/sessions/<timestamp>/meta.json                    what was loaded, when
data/activation-log/<timestamp>.jsonl.gz               one record per simulated second, gzipped
data/sessions/synaptic/<connectome>.weights.f16.gz     learned synaptic state, float16 + gzip
data/sessions/synaptic/<connectome>.json               its metadata
```

Each activation record holds the per-region firing rates, every sensory channel value,
the motor command, the behaviour label, reward, energy, and what was in the world at
that moment. Without the dev server (static build) the same records go to IndexedDB.

Everything above is compressed before it touches disk or IndexedDB: activation logs are
gzipped, and synaptic weights are packed to float16 before gzip (the wire protocol between
the UI and the simulation worker stays full-precision Float32 throughout — only the saved
copy is narrower). A session's directory and log file are created lazily, on the first real
record, so opening the app without ever running the simulation leaves nothing behind, and
only the newest 20 sessions are kept — older ones are pruned automatically. SETTINGS →
Session & recording shows total bytes on disk and a "clear recordings" action that removes
every session and activation log while leaving saved synaptic weights untouched.

## Session continuity

Synaptic weights are autosaved every 30 s and on demand. When a connectome is opened
again, the saved state is restored and learning continues from where it stopped —
reported in the event stream, and switchable under SETTINGS → Session & recording.

## Architecture

```
src/core/types.ts            provenance-carrying data model
src/core/connectome/         sources, download, parse, normalise, validate,
                             compile (typed arrays + CSR), IndexedDB store
src/core/sim/                RNG, neuron models, synapse models, plasticity,
                             sensory encoding, motor decoding, body, environment,
                             SimulationEngine
src/worker/                  the engine runs here; the UI only sends commands
                             and receives snapshots
src/state/                   worker bridge + zustand app state
src/ui/                      canvas views, telemetry, pages
src/core/ai/                 provider adapters + the environment-only tool table
src/core/data/               data-folder client, session recorder, continuity
src/worker/import.worker.ts  streaming CSV -> typed arrays, no row objects
scripts/dataServer.ts        dev-server middleware backing ./data
scripts/prepare_flywire.py   official-release -> importable CSV
scripts/tune.ts              headless parameter sweeps
```

The engine has no React dependency and no DOM dependency. High-frequency data
never enters React state: canvases subscribe to worker snapshots directly.
Neurons are typed arrays with CSR adjacency; the brain view splats points above
12k neurons and samples edges above 24k.

Replacing the simulator (a GPU backend, NEST, Brian) means honouring the message
protocol in `src/worker/protocol.ts` — nothing in the UI assumes a neuron model.

## Measured performance

On the development machine, single-threaded in one worker at a 1 ms step:

| Network | Steps/s | Notes |
| --- | --- | --- |
| Synthetic demo, 972 neurons / 13k connections | ~980 | ~1x realtime |
| FlyWire subnetwork, 25k neurons / 90k connections | ~220 | comfortable for interactive work |
| FlyWire whole brain, 139,248 neurons / 2.7M connections | ~31 | loads and runs; ~0.03x realtime |

The whole brain fits and runs, but interactive work belongs on a subnetwork selected
in the dataset inspector. The default homeostatic drive is tuned for the synthetic
network and is lowered automatically for a measured connectome, with a note in the
event stream saying so.

## Deliberately not implemented

Multi-compartment neurons, synaptic kinetics, neuromodulator diffusion,
development, neurogenesis, neuron death, structural pruning, multi-organism
worlds, 3D bodies, mammalian datasets. The module boundaries exist so these can
be added; faking them would defeat the purpose of the project.

## License

Code is MIT-licensed — see [LICENSE](LICENSE).

The bundled connectome dataset (`public/datasets/flywire-fafb-783/`) is derived
from the FlyWire FAFB v783 release and is CC BY 4.0. If you use it, cite:

> Dorkenwald S. et al. Neuronal wiring diagram of an adult brain. *Nature* 634,
> 124–138 (2024). Schlegel P. et al. Whole-brain annotation and multi-connectome
> cell typing of *Drosophila*. *Nature* 634, 139–152 (2024). Zheng Z. et al.
> *Cell* 174, 730–743 (2018). Connectivity release: Zenodo
> doi:10.5281/zenodo.10676866 (v783).
