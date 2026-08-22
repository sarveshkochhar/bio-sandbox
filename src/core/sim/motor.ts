import type { MotorCommand } from './body';
import { MOTOR_CHANNELS } from './io';

/**
 * Motor system: population spike rates -> body command.
 *
 * Decoding is a leaky rate estimate per channel, then a differential-drive
 * mapping. This is a MODEL of a descending command pathway, not fly motor
 * control. It contains no task logic: it cannot steer toward anything, it only
 * transcribes whatever the network produces.
 */

export interface MotorConfig {
  tauMs: number;          // rate-estimate time constant
  gain: number;           // spikes/s -> drive
  turnGain: number;
  baseline: number;       // tonic forward drive added to the decoded value
  deadzone: number;
}

export const DEFAULT_MOTOR: MotorConfig = {
  tauMs: 120,
  gain: 0.040,
  turnGain: 1.6,
  baseline: 0.0,
  deadzone: 0.01,
};

export class MotorSystem {
  cfg: MotorConfig;
  /** smoothed rate estimate per motor channel (Hz) */
  readonly rates = new Float32Array(MOTOR_CHANNELS.length);
  readonly drives = new Float32Array(MOTOR_CHANNELS.length);
  last: MotorCommand = { forward: 0, turn: 0, brake: 0 };

  constructor(cfg: MotorConfig) { this.cfg = { ...cfg }; }

  reset() { this.rates.fill(0); this.drives.fill(0); this.last = { forward: 0, turn: 0, brake: 0 }; }

  decode(
    spike: Uint8Array,
    bindings: { key: string; neurons: Uint32Array }[],
    dtMs: number,
  ): MotorCommand {
    const c = this.cfg;
    const d = Math.exp(-dtMs / Math.max(1, c.tauMs));
    for (let i = 0; i < MOTOR_CHANNELS.length; i++) {
      const b = bindings.find((x) => x.key === MOTOR_CHANNELS[i].key);
      let count = 0;
      const ns = b?.neurons;
      if (ns) for (let k = 0; k < ns.length; k++) count += spike[ns[k]];
      const instRate = ns && ns.length ? (count / ns.length) * (1000 / dtMs) : 0;
      this.rates[i] = this.rates[i] * d + instRate * (1 - d);
      let drive = this.rates[i] * c.gain;
      if (drive < c.deadzone) drive = 0;
      this.drives[i] = Math.min(1, drive);
    }
    const [mL, mR, stop] = this.drives;
    const cmd: MotorCommand = {
      forward: Math.max(0, Math.min(1, (mL + mR) / 2 + c.baseline)),
      turn: Math.max(-1, Math.min(1, (mR - mL) * c.turnGain)),
      brake: Math.min(1, stop),
    };
    this.last = cmd;
    return cmd;
  }
}
