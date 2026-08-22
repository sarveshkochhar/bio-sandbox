import type { CompiledConnectome } from '../core/types';
import type { IOBinding } from '../core/sim/io';
import type { EngineConfig, Snapshot } from '../core/sim/engine';
import type { EnvConfig, EnvState } from '../core/sim/environment';
import type { BodyState } from '../core/sim/body';

export interface SeriesPoint {
  t: number;
  fitness: number;
  energy: number;
  spikeRate: number;
  reward: number;
  weightDelta: number;
  activeFraction: number;
  food: number;
  productivity: number;
  starvation: number;
  erraticness: number;
  explorationCoverage: number;
}

export interface RunSummary {
  duration: number;
  fitness: number;
  food: number;
  distance: number;
  collisions: number;
  hazardTime: number;
  finalEnergy: number;
  meanSpikeRate: number;
  weightDeltaTotal: number;
  weightChangedFrac: number;
  survived: boolean;
  /** fitness slope over the second half minus the first half */
  learningIndex: number;
  finalProductivity: number;
  finalStarvation: number;
  finalExplorationCoverage: number;
  meanErraticness: number;
}

export type ToWorker =
  | { type: 'init'; connectome: CompiledConnectome; binding: IOBinding; config: EngineConfig }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'stepOnce'; steps: number }
  | { type: 'setSpeed'; speed: number }
  | { type: 'reset'; resetWeights: boolean }
  | { type: 'config'; patch: Partial<EngineConfig> }
  | { type: 'rebuild'; patch: Partial<EngineConfig> }
  | { type: 'neuronParams'; params: Record<string, number> }
  | { type: 'plasticityRule'; id: string }
  | { type: 'plasticityParams'; params: Record<string, number> }
  | { type: 'plasticInhibitory'; on: boolean }
  | { type: 'envConfig'; cfg: Partial<EnvConfig>; regenerate: boolean }
  | { type: 'envEdit'; op: 'addFood' | 'addObstacle' | 'addLight' | 'addHazard' | 'remove'; x: number; y: number }
  | { type: 'envZone'; op: 'add' | 'removeKind' | 'clear'; kind?: string; x?: number; y?: number; r?: number; params?: Record<string, number | boolean | string>; requestId?: string }
  | {
      type: 'creature';
      op: 'add' | 'removeKind' | 'clear' | 'setBehavior';
      kind?: string; x?: number; y?: number;
      params?: Record<string, number | string | boolean>;
      requestId: string;
    }
  | { type: 'envQuery'; requestId: string }
  | {
      type: 'bodyState';
      patch: Partial<Pick<BodyState, 'x' | 'y' | 'theta' | 'energy' | 'alive'>>;
      requestId: string;
    }
  | { type: 'envRestore'; state: EnvState; body: BodyState | null; simTimeSec: number; requestId: string }
  | { type: 'exportWeights'; compact: boolean; requestId: string }
  | { type: 'importWeights'; weights: Float32Array; asBaseline: boolean; requestId: string }
  | { type: 'sensoryConfig'; cfg: Record<string, unknown> }
  | { type: 'motorConfig'; cfg: Record<string, number> }
  | { type: 'bodyConfig'; cfg: Record<string, number> }
  | { type: 'inspectNeuron'; index: number }
  | { type: 'requestWeights'; edges: number[] }
  | { type: 'runExperiment'; id: string; config: EngineConfig; durationSec: number; sampleHz: number }
  | { type: 'cancelExperiment' }
  | { type: 'runEvolution'; id: string; config: EngineConfig; population: number; generations: number; mutationRate: number; mutationScale: number; elitism: number; durationSec: number };

export interface NeuronDetail {
  index: number;
  id: string;
  type: string;
  region: string;
  inDegree: number;
  outDegree: number;
  incoming: { edge: number; from: number; fromId: string; w0: number; w: number }[];
  outgoing: { edge: number; to: number; toId: string; w0: number; w: number }[];
  v: number;
  activity: number;
  plasticIn: number;
}

export type FromWorker =
  | { type: 'ready' }
  | { type: 'snapshot'; snapshot: Snapshot; series: SeriesPoint | null; realTimeMs: number; stepsPerSec: number }
  | { type: 'neuronDetail'; detail: NeuronDetail }
  | { type: 'experimentProgress'; id: string; progress: number; series: SeriesPoint[] }
  | { type: 'experimentDone'; id: string; summary: RunSummary; series: SeriesPoint[] }
  | { type: 'evolutionProgress'; id: string; generation: number; generations: number; best: number; mean: number; worst: number }
  | { type: 'evolutionDone'; id: string; history: { generation: number; best: number; mean: number; worst: number }[] }
  | { type: 'envReport'; requestId: string; ok: boolean; message: string; env: unknown }
  | { type: 'weights'; requestId: string; weights: Float32Array | Uint16Array; encoding: 'f32' | 'f16' }
  | { type: 'weightsLoaded'; requestId: string; ok: boolean; message: string }
  | { type: 'error'; message: string };
