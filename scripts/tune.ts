import { buildSyntheticConnectome } from '../src/core/connectome/synthetic';
import { compileConnectome } from '../src/core/connectome/compile';
import { SimulationEngine, defaultEngineConfig } from '../src/core/sim/engine';

const c = buildSyntheticConnectome({ seed: 20250822, scale: 1 });
const { compiled, binding } = compileConnectome(c);

function run(seed: number, floor: number, metab: number, secs = 120) {
  const cfg = defaultEngineConfig();
  cfg.seed = seed;
  cfg.env = { ...cfg.env, seed };
  cfg.neuronParams = { ...cfg.neuronParams, hyperFloor: floor };
  cfg.body = { ...cfg.body, metabolicRate: metab };
  const e = new SimulationEngine(compiled, binding, cfg);
  const steps = Math.round((secs * 1000) / cfg.dtMs);
  let sp = 0;
  for (let i = 0; i < steps; i++) { e.step(); for (let k = 0; k < compiled.n; k++) sp += e.neurons.spike[k]; }
  return { seed, floor, metab, food: e.body.foodEaten, dist: +e.body.distance.toFixed(0),
    alive: e.body.alive ? 1 : 0, rate: +(sp / compiled.n / secs).toFixed(1) };
}
const out: unknown[] = [];
for (const floor of [10, 25, 60]) for (const seed of [1, 2, 3]) out.push(run(seed, floor, 0.6));
console.table(out);
