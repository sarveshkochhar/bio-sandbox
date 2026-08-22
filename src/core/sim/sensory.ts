import type { Body } from './body';
import type { Environment } from './environment';
import { RETINA_BINS, SENSOR_CHANNELS } from './io';
import { RNG } from './rng';

/**
 * Sensory system: world -> continuous channel signals -> spike/current input.
 *
 * Deliberate design constraint: no boolean "food detected" flag ever reaches
 * the network. The retina ray-casts luminance and occlusion into bins, and the
 * chemoreceptors sample a scalar field at two antenna positions, so the brain
 * receives an ambiguous, noisy code it must interpret.
 */

export interface SensoryConfig {
  fovDeg: number;
  visionRange: number;
  visionGain: number;
  chemGain: number;
  antennaSpread: number;   // radians between the two antennae
  antennaOffset: number;   // wu forward of body centre
  proprioGain: number;
  nociGain: number;
  noise: number;
  /** 'poisson': signals drive stochastic spike input; 'current': graded current */
  encoding: 'poisson' | 'current';
  maxRateHz: number;
  inputStrength: number;
}

export const DEFAULT_SENSORY: SensoryConfig = {
  fovDeg: 240,
  visionRange: 46,
  visionGain: 1.0,
  chemGain: 0.5,
  antennaSpread: 0.7,
  antennaOffset: 1.6,
  proprioGain: 1.0,
  nociGain: 1.0,
  noise: 0.03,
  encoding: 'poisson',
  maxRateHz: 250,
  inputStrength: 1.6,
};

export class SensorySystem {
  cfg: SensoryConfig;
  /** latest normalised channel values, aligned with SENSOR_CHANNELS */
  readonly values = new Float32Array(SENSOR_CHANNELS.length);
  /** what each retina bin is currently looking at, for the UI */
  readonly binKind = new Uint8Array(RETINA_BINS); // 0 none 1 food 2 obstacle 3 hazard 4 light
  private rng: RNG;

  constructor(cfg: SensoryConfig, seed: number) {
    this.cfg = { ...cfg };
    this.rng = new RNG(seed ^ 0x5ee5);
  }

  sense(body: Body, env: Environment): Float32Array {
    const c = this.cfg;
    const v = this.values;
    v.fill(0);
    const fov = (c.fovDeg * Math.PI) / 180;
    const half = fov / 2;

    // --- vision: one ray per bin, nearest intersecting object sets the bin ---
    for (let b = 0; b < RETINA_BINS; b++) {
      const a = body.theta - half + (fov * (b + 0.5)) / RETINA_BINS;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let best = Infinity;
      let kind = 0;
      let signal = 0;
      const test = (ox: number, oy: number, r: number, k: number, gain: number) => {
        const ex = ox - body.x;
        const ey = oy - body.y;
        const proj = ex * dx + ey * dy;
        if (proj <= 0 || proj > c.visionRange) return;
        const perp2 = ex * ex + ey * ey - proj * proj;
        if (perp2 > r * r) return;
        if (proj < best) {
          best = proj;
          kind = k;
          // apparent size * distance falloff -> luminance-like scalar
          signal = Math.min(1, ((r / Math.max(1, proj)) * 6) / 1.6) * (1 - proj / c.visionRange);
          signal *= gain;
        }
      };
      for (const f of env.food) if (f.alive) test(f.x, f.y, f.r + 1.2, 1, 1.0);
      for (const o of env.obstacles) test(o.x, o.y, o.r, 2, 0.85);
      for (const z of env.hazards) test(z.x, z.y, z.r, 3, 0.7);
      // light contributes independently of occlusion (it is a field, not an object)
      let lightTerm = 0;
      for (const L of env.lights) {
        const ex = L.x - body.x;
        const ey = L.y - body.y;
        const d = Math.hypot(ex, ey) || 1e-6;
        const cosA = (ex * dx + ey * dy) / d;
        if (cosA > Math.cos(fov / RETINA_BINS)) {
          lightTerm += (L.intensity * 200) / (200 + d * d);
        }
      }
      if (lightTerm > signal && kind === 0) kind = 4;
      this.binKind[b] = kind;
      v[b] = Math.max(0, Math.min(1.5, (signal + lightTerm + env.cfg.ambientLight * 0.3) * c.visionGain));
    }

    // --- chemoreception: two spatially separated samples of the same field ---
    const aL = body.theta + c.antennaSpread / 2;
    const aR = body.theta - c.antennaSpread / 2;
    const lx = body.x + Math.cos(aL) * c.antennaOffset;
    const ly = body.y + Math.sin(aL) * c.antennaOffset;
    const rx = body.x + Math.cos(aR) * c.antennaOffset;
    const ry = body.y + Math.sin(aR) * c.antennaOffset;
    const iL = SENSOR_CHANNELS.findIndex((s) => s.key === 'chemL');
    v[iL] = Math.min(1.5, env.chemAt(lx, ly) * c.chemGain);
    v[iL + 1] = Math.min(1.5, env.chemAt(rx, ry) * c.chemGain);

    // --- proprioception ---
    const iV = SENSOR_CHANNELS.findIndex((s) => s.key === 'propV');
    v[iV] = Math.min(1.2, Math.abs(body.v) / Math.max(1e-3, body.cfg.maxSpeed)) * c.proprioGain;
    v[iV + 1] = Math.min(1.2, (body.omega / Math.max(1e-3, body.cfg.maxTurnRate)) * 0.5 + 0.5) * c.proprioGain;
    v[iV + 2] = Math.min(1.2, 1 - body.energy / body.cfg.energyMax) * c.proprioGain;

    // --- nociception ---
    const iN = SENSOR_CHANNELS.findIndex((s) => s.key === 'noci');
    v[iN] = Math.min(1.5, body.lastHazard * c.nociGain);

    if (c.noise > 0) {
      for (let i = 0; i < v.length; i++) v[i] = Math.max(0, v[i] + this.rng.normal(0, c.noise));
    }
    return v;
  }

  /**
   * Encode channel values into the network input buffer.
   * Poisson mode converts a rate into stochastic unit inputs; current mode
   * injects a graded value. Both are model choices, exposed in SETTINGS.
   */
  encode(
    input: Float32Array,
    bindings: { key: string; neurons: Uint32Array }[],
    dtMs: number,
  ) {
    const c = this.cfg;
    for (let i = 0; i < bindings.length; i++) {
      const chan = SENSOR_CHANNELS.findIndex((s) => s.key === bindings[i].key);
      if (chan < 0) continue;
      const sig = this.values[chan];
      const ns = bindings[i].neurons;
      if (c.encoding === 'poisson') {
        const p = Math.min(0.95, (sig * c.maxRateHz * dtMs) / 1000);
        for (let k = 0; k < ns.length; k++) {
          if (this.rng.next() < p) input[ns[k]] += c.inputStrength;
        }
      } else {
        for (let k = 0; k < ns.length; k++) input[ns[k]] += sig * c.inputStrength;
      }
    }
  }
}
