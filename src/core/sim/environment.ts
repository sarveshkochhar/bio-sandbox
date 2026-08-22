import { RNG } from './rng';

/**
 * 2D arena. Units are arbitrary "world units" (wu); the arena is 100x100 wu.
 * Nothing here is a physical model of a fly or of air; it is a testbed.
 */

export interface FoodItem { id: number; x: number; y: number; r: number; value: number; alive: boolean; respawn: boolean; }
export interface Obstacle { id: number; x: number; y: number; r: number; }
export interface LightSource { id: number; x: number; y: number; intensity: number; }
export interface Hazard { id: number; x: number; y: number; r: number; severity: number; }

/**
 * Generic environment entity.
 *
 * The arena is not limited to the four built-in object types. A zone carries an
 * arbitrary `kind` label plus physical parameters, so a new element (fire,
 * shade, a scent source, a cold patch) can be introduced at runtime without a
 * code change. Only these physical parameters affect the simulation — a zone
 * cannot alter the nervous system.
 */
export interface Zone {
  id: number;
  kind: string;
  x: number;
  y: number;
  r: number;
  /** energy drain per second at the centre (like a hazard) */
  damage: number;
  /** light emitted (adds to the light field) */
  light: number;
  /** chemical signal emitted (adds to the chemical field) */
  chem: number;
  /** solid: blocks movement like an obstacle */
  solid: boolean;
  /** radius growth per second; negative shrinks and the zone eventually dies */
  spread: number;
  /** seconds remaining, or -1 for permanent */
  ttl: number;
  color?: string;
}

/**
 * A second (third, nth) creature sharing the arena with the subject organism.
 *
 * IMPORTANT — what this is and is not: a creature is driven by a hand-written
 * reactive rule (chase / flee / wander), NOT by a connectome. It has no spiking
 * network, no neurons and no plasticity. It exists so the world can contain
 * other moving agents that the subject organism must actually cope with; it is
 * scenery with a policy, and every readout labels it SCRIPTED. The subject
 * organism remains the only connectome-driven entity in the simulation.
 */
export interface Creature {
  id: number;
  kind: string;
  x: number;
  y: number;
  theta: number;
  v: number;
  r: number;
  alive: boolean;
  /** reactive policy — a fixed rule, not a learned or neural controller */
  behavior: 'aggressive' | 'flee' | 'wander' | 'idle';
  /** max speed in world units per second */
  speed: number;
  /** energy per second drained from the subject while in contact */
  damage: number;
  /** how far it can sense the subject (world units) */
  senseRange: number;
  color?: string;
}

export const CREATURE_DEFAULTS: Record<Creature['behavior'], Partial<Creature>> = {
  aggressive: { speed: 11, damage: 6, senseRange: 45, color: '#d9614a' },
  flee:       { speed: 13, damage: 0, senseRange: 35, color: '#5cb98b' },
  wander:     { speed: 6,  damage: 0, senseRange: 0,  color: '#93a1b1' },
  idle:       { speed: 0,  damage: 0, senseRange: 0,  color: '#93a1b1' },
};

/** Presets used when a caller names a kind without giving full parameters. */
export const ZONE_PRESETS: Record<string, Partial<Zone>> = {
  fire:    { damage: 1.4, light: 1.6, chem: 0, solid: false, spread: 0.35, ttl: 40, color: '#e2703a' },
  ember:   { damage: 0.4, light: 0.7, chem: 0, solid: false, spread: -0.05, ttl: 25, color: '#d99b4a' },
  smoke:   { damage: 0.15, light: -0.2, chem: 0, solid: false, spread: 0.6, ttl: 30, color: '#6b7684' },
  water:   { damage: 0, light: 0, chem: 0, solid: false, spread: 0, ttl: -1, color: '#4a9eda' },
  ice:     { damage: 0.5, light: 0.1, chem: 0, solid: false, spread: 0, ttl: -1, color: '#7fd1e0' },
  acid:    { damage: 2.0, light: 0, chem: 0.4, solid: false, spread: 0, ttl: -1, color: '#9ad14a' },
  scent:   { damage: 0, light: 0, chem: 1.0, solid: false, spread: 0, ttl: -1, color: '#5cb98b' },
  shade:   { damage: 0, light: -0.5, chem: 0, solid: false, spread: 0, ttl: -1, color: '#2a3441' },
  wall:    { damage: 0, light: 0, chem: 0, solid: true, spread: 0, ttl: -1, color: '#39434f' },
  heat:    { damage: 0.6, light: 0.2, chem: 0, solid: false, spread: 0, ttl: -1, color: '#d9614a' },
};

export interface EnvConfig {
  width: number;
  height: number;
  foodCount: number;
  foodValue: number;
  foodRespawn: boolean;
  obstacleCount: number;
  lightCount: number;
  ambientLight: number;
  hazardCount: number;
  hazardSeverity: number;
  disturbance: number;       // drift field magnitude (wu/s)
  disturbanceDrift: number;  // how fast the drift field rotates
  difficulty: number;        // 0..1 scales obstacle/hazard size and food scarcity
  seed: number;
}

export const DEFAULT_ENV: EnvConfig = {
  width: 100, height: 100,
  foodCount: 14, foodValue: 26, foodRespawn: true,
  obstacleCount: 7, lightCount: 2, ambientLight: 0.08,
  hazardCount: 2, hazardSeverity: 0.6,
  disturbance: 0, disturbanceDrift: 0.15,
  difficulty: 0.35,
  seed: 7,
};

export class Environment {
  cfg: EnvConfig;
  food: FoodItem[] = [];
  obstacles: Obstacle[] = [];
  lights: LightSource[] = [];
  hazards: Hazard[] = [];
  zones: Zone[] = [];
  creatures: Creature[] = [];
  time = 0;
  windAngle = 0;
  private rng: RNG;
  private nextId = 1;

  constructor(cfg: EnvConfig) {
    this.cfg = { ...cfg };
    this.rng = new RNG(cfg.seed);
    this.regenerate();
  }

  regenerate() {
    const c = this.cfg;
    this.rng = new RNG(c.seed);
    this.time = 0;
    this.nextId = 1;
    const sizeScale = 0.6 + c.difficulty * 1.1;
    this.zones = [];
    this.creatures = [];
    this.food = Array.from({ length: c.foodCount }, () => this.makeFood());
    this.obstacles = Array.from({ length: c.obstacleCount }, () => ({
      id: this.nextId++,
      x: this.rng.range(8, c.width - 8),
      y: this.rng.range(8, c.height - 8),
      r: this.rng.range(3, 7) * sizeScale,
    }));
    this.lights = Array.from({ length: c.lightCount }, () => ({
      id: this.nextId++,
      x: this.rng.range(10, c.width - 10),
      y: this.rng.range(10, c.height - 10),
      intensity: this.rng.range(0.7, 1.2),
    }));
    this.hazards = Array.from({ length: c.hazardCount }, () => ({
      id: this.nextId++,
      x: this.rng.range(12, c.width - 12),
      y: this.rng.range(12, c.height - 12),
      r: this.rng.range(6, 11) * sizeScale,
      severity: c.hazardSeverity,
    }));
  }

  private makeFood(): FoodItem {
    const c = this.cfg;
    return {
      id: this.nextId++,
      x: this.rng.range(5, c.width - 5),
      y: this.rng.range(5, c.height - 5),
      r: 1.6,
      value: c.foodValue * (1 - 0.4 * c.difficulty),
      alive: true,
      respawn: c.foodRespawn,
    };
  }

  addFood(x: number, y: number) {
    this.food.push({
      id: this.nextId++, x, y, r: 1.6,
      value: this.cfg.foodValue, alive: true, respawn: this.cfg.foodRespawn,
    });
  }
  addObstacle(x: number, y: number, r = 5) { this.obstacles.push({ id: this.nextId++, x, y, r }); }
  addLight(x: number, y: number, intensity = 1) { this.lights.push({ id: this.nextId++, x, y, intensity }); }
  addHazard(x: number, y: number, r = 8) {
    this.hazards.push({ id: this.nextId++, x, y, r, severity: this.cfg.hazardSeverity });
  }
  /** Create or replace a generic zone. Unknown kinds are allowed. */
  addZone(kind: string, x: number, y: number, r: number, params: Partial<Zone> = {}): Zone {
    const preset = ZONE_PRESETS[kind.toLowerCase()] ?? {};
    const z: Zone = {
      id: this.nextId++,
      kind: kind.toLowerCase(),
      x, y, r,
      damage: 0, light: 0, chem: 0, solid: false, spread: 0, ttl: -1,
      ...preset,
      ...params,
    };
    this.zones.push(z);
    return z;
  }
  /** Spawn a scripted creature. Unknown kinds are allowed. */
  addCreature(kind: string, x: number, y: number, params: Partial<Creature> = {}): Creature {
    const behavior = (params.behavior ?? 'wander') as Creature['behavior'];
    const d = CREATURE_DEFAULTS[behavior] ?? CREATURE_DEFAULTS.wander;
    const c: Creature = {
      id: this.nextId++,
      kind: kind.toLowerCase(),
      x, y,
      theta: this.rng.range(-Math.PI, Math.PI),
      v: 0,
      r: 1.6,
      alive: true,
      behavior,
      speed: 6, damage: 0, senseRange: 0,
      ...d,
      ...params,
    };
    this.creatures.push(c);
    return c;
  }

  removeCreatures(kind?: string): number {
    const before = this.creatures.length;
    this.creatures = kind
      ? this.creatures.filter((c) => c.kind !== kind.toLowerCase())
      : [];
    return before - this.creatures.length;
  }

  /**
   * Advance every creature one step against the subject organism's position.
   * Called by the engine before the subject's own step so contact is resolved
   * against where the creatures actually are this tick.
   */
  stepCreatures(dtSec: number, targetX: number, targetY: number, targetAlive: boolean) {
    const W = this.cfg.width;
    const H = this.cfg.height;
    for (const c of this.creatures) {
      if (!c.alive) continue;
      const dx = targetX - c.x;
      const dy = targetY - c.y;
      const dist = Math.hypot(dx, dy);
      const senses = targetAlive && c.senseRange > 0 && dist < c.senseRange;

      let desired = c.theta;
      if (c.behavior === 'aggressive' && senses) {
        desired = Math.atan2(dy, dx);
      } else if (c.behavior === 'flee' && senses) {
        desired = Math.atan2(-dy, -dx);
      } else if (c.behavior === 'idle') {
        c.v = 0;
        continue;
      } else {
        // wander: a slow random walk in heading
        desired = c.theta + this.rng.normal(0, 0.6) * dtSec;
      }
      // turn toward the desired heading rather than snapping to it
      let diff = desired - c.theta;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      c.theta += Math.max(-4 * dtSec, Math.min(4 * dtSec, diff));

      const targetV = c.behavior === 'wander' ? c.speed * 0.45 : c.speed;
      c.v += (targetV - c.v) * Math.min(1, 4 * dtSec);
      c.x += Math.cos(c.theta) * c.v * dtSec;
      c.y += Math.sin(c.theta) * c.v * dtSec;
      if (c.x < c.r) { c.x = c.r; c.theta = Math.PI - c.theta; }
      if (c.y < c.r) { c.y = c.r; c.theta = -c.theta; }
      if (c.x > W - c.r) { c.x = W - c.r; c.theta = Math.PI - c.theta; }
      if (c.y > H - c.r) { c.y = H - c.r; c.theta = -c.theta; }
    }
  }

  removeZones(kind?: string): number {
    const before = this.zones.length;
    this.zones = kind ? this.zones.filter((z) => z.kind !== kind.toLowerCase()) : [];
    return before - this.zones.length;
  }
  removeZoneNear(x: number, y: number, radius = 6): boolean {
    const i = this.zones.findIndex((z) => (z.x - x) ** 2 + (z.y - y) ** 2 < (z.r + radius) ** 2);
    if (i < 0) return false;
    this.zones.splice(i, 1);
    return true;
  }
  removeNear(x: number, y: number, radius = 4): boolean {
    const dist2 = (a: { x: number; y: number }) => (a.x - x) ** 2 + (a.y - y) ** 2;
    if (this.removeZoneNear(x, y, radius)) return true;
    const ci = this.creatures.findIndex((c) => dist2(c) < (c.r + radius) ** 2);
    if (ci >= 0) { this.creatures.splice(ci, 1); return true; }
    for (const list of [this.food, this.obstacles, this.lights, this.hazards] as { x: number; y: number }[][]) {
      const i = list.findIndex((o) => dist2(o) < radius * radius);
      if (i >= 0) { list.splice(i, 1); return true; }
    }
    return false;
  }

  step(dtSec: number) {
    this.time += dtSec;
    this.windAngle += this.cfg.disturbanceDrift * dtSec;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      if (z.spread) z.r = Math.max(0, z.r + z.spread * dtSec);
      if (z.ttl > 0) {
        z.ttl -= dtSec;
        if (z.ttl <= 0 || z.r <= 0.2) { this.zones.splice(i, 1); continue; }
      } else if (z.r <= 0.2) { this.zones.splice(i, 1); }
    }
    for (const f of this.food) {
      if (!f.alive && f.respawn) {
        f.alive = true;
        f.x = this.rng.range(5, this.cfg.width - 5);
        f.y = this.rng.range(5, this.cfg.height - 5);
      }
    }
  }

  /** wind/current vector acting on the body */
  disturbanceVector(): [number, number] {
    const m = this.cfg.disturbance;
    return m === 0 ? [0, 0] : [Math.cos(this.windAngle) * m, Math.sin(this.windAngle) * m];
  }

  /** Light intensity at a point: ambient + inverse-square-ish falloff (MODEL). */
  lightAt(x: number, y: number): number {
    let l = this.cfg.ambientLight;
    for (const s of this.lights) {
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      l += (s.intensity * 400) / (400 + d2);
    }
    for (const z of this.zones) {
      if (!z.light) continue;
      const d = Math.hypot(z.x - x, z.y - y);
      const scale = z.r * z.r;
      l += (z.light * scale) / (scale + d * d);
    }
    return Math.max(0, l);
  }

  /** Chemical (food) gradient at a point: summed inverse-square-ish (MODEL). */
  chemAt(x: number, y: number): number {
    let c = 0;
    for (const f of this.food) {
      if (!f.alive) continue;
      const d2 = (f.x - x) ** 2 + (f.y - y) ** 2;
      c += 120 / (120 + d2);
    }
    for (const z of this.zones) {
      if (!z.chem) continue;
      const d2 = (z.x - x) ** 2 + (z.y - y) ** 2;
      c += (z.chem * z.r * z.r) / (z.r * z.r + d2);
    }
    return c;
  }

  hazardAt(x: number, y: number): number {
    let h = 0;
    for (const z of this.hazards) {
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < z.r) h = Math.max(h, z.severity * (1 - d / z.r));
    }
    for (const z of this.zones) {
      if (!z.damage) continue;
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < z.r) h = Math.max(h, z.damage * (1 - d / z.r));
    }
    // A creature attacking the subject enters through the same channel a hazard
    // does: it drains energy and drives the nociceptive input. Nothing about
    // "aggression" bypasses the model — it is contact damage, and the organism
    // only ever senses it as nociception.
    for (const c of this.creatures) {
      if (!c.alive || c.damage <= 0) continue;
      const contact = c.r + 2.2;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < contact) h = Math.max(h, c.damage * (1 - d / contact));
    }
    return h;
  }

  /** Solid zones act as obstacles for collision. */
  solidZones(): { x: number; y: number; r: number }[] {
    return this.zones.filter((z) => z.solid).map((z) => ({ x: z.x, y: z.y, r: z.r }));
  }

  /**
   * Replace the entire arena contents with a saved state. Used to load a world
   * document into the running engine, so each world keeps its own copy of the
   * environment rather than sharing one mutable arena.
   */
  restore(state: EnvState) {
    this.cfg = { ...this.cfg, ...state.cfg };
    this.food = state.food.map((f) => ({ ...f }));
    this.obstacles = state.obstacles.map((o) => ({ ...o }));
    this.lights = state.lights.map((l) => ({ ...l }));
    this.hazards = state.hazards.map((h) => ({ ...h }));
    this.zones = state.zones.map((z) => ({ ...z }));
    this.creatures = (state.creatures ?? []).map((c) => ({ ...c }));
    this.time = 0;
    this.windAngle = 0;
    this.rng = new RNG(this.cfg.seed);
    const ids = [...this.food, ...this.obstacles, ...this.lights, ...this.hazards, ...this.zones]
      .map((o) => o.id);
    this.nextId = ids.length ? Math.max(...ids) + 1 : 1;
  }

  /** The arena contents, detached from this instance — a world document's payload. */
  captureState(): EnvState {
    return {
      cfg: { ...this.cfg },
      food: this.food.map((f) => ({ ...f })),
      obstacles: this.obstacles.map((o) => ({ ...o })),
      lights: this.lights.map((l) => ({ ...l })),
      hazards: this.hazards.map((h) => ({ ...h })),
      zones: this.zones.map((z) => ({ ...z })),
      creatures: this.creatures.map((c) => ({ ...c })),
    };
  }

  serialize() {
    return {
      cfg: this.cfg,
      food: this.food.map((f) => ({ ...f })),
      obstacles: this.obstacles.map((o) => ({ ...o })),
      lights: this.lights.map((l) => ({ ...l })),
      hazards: this.hazards.map((h) => ({ ...h })),
      zones: this.zones.map((z) => ({ ...z })),
      creatures: this.creatures.map((c) => ({ ...c })),
      wind: this.disturbanceVector(),
    };
  }
}

export type EnvSnapshot = ReturnType<Environment['serialize']>;

/** A complete, transferable copy of an arena's contents. */
export interface EnvState {
  cfg: EnvConfig;
  food: FoodItem[];
  obstacles: Obstacle[];
  lights: LightSource[];
  hazards: Hazard[];
  zones: Zone[];
  creatures: Creature[];
}
