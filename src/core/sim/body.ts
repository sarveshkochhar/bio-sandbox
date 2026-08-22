import type { Environment } from './environment';

/**
 * Body plan v1: a planar, differential-drive point mass with a heading.
 *
 * EXPLICIT LIMITATION, shown in the UI: this is NOT fly locomotion. A fly walks
 * on six legs and flies with two wings at ~200 Hz; none of that is modelled.
 * The body exists so that neural output has consequences in a world, which is
 * the minimum needed to study embodiment and plasticity.
 */

export interface BodyConfig {
  maxSpeed: number;        // wu/s
  maxTurnRate: number;     // rad/s
  linearDamping: number;
  radius: number;
  energyStart: number;
  energyMax: number;
  metabolicRate: number;   // energy/s at rest
  movementCost: number;    // energy per wu travelled
  hazardCost: number;      // energy/s at full hazard severity
}

export const DEFAULT_BODY: BodyConfig = {
  maxSpeed: 16,
  maxTurnRate: 3.2,
  linearDamping: 3.5,
  radius: 1.5,
  energyStart: 100,
  energyMax: 160,
  metabolicRate: 0.6,
  movementCost: 0.10,
  hazardCost: 9,
};

export interface MotorCommand { forward: number; turn: number; brake: number; }

export class Body {
  cfg: BodyConfig;
  x = 50; y = 50; theta = 0;
  v = 0; omega = 0;
  energy: number;
  alive = true;
  distance = 0;
  foodEaten = 0;
  hazardTime = 0;
  collisions = 0;
  lastHazard = 0;
  lastAte = -1e9;
  private inContact = false;
  /** cumulative energy actually gained from food (a real bioenergetic ledger, MODEL units) */
  energyGained = 0;
  /** cumulative energy spent on metabolism, movement and hazard damage */
  energySpent = 0;
  /** starvation index: energy deficit x time-since-last-meal (see getter below) */
  starvation = 0;
  /** 20x20 coarse grid over the arena, marking cells the body has visited */
  private visited = new Uint8Array(400);
  private visitedCount = 0;
  private gridW = 20;

  constructor(cfg: BodyConfig) {
    this.cfg = { ...cfg };
    this.energy = cfg.energyStart;
  }

  reset(x: number, y: number, theta: number) {
    this.x = x; this.y = y; this.theta = theta;
    this.v = 0; this.omega = 0;
    this.energy = this.cfg.energyStart;
    this.alive = true;
    this.distance = 0; this.foodEaten = 0; this.hazardTime = 0; this.collisions = 0;
    this.lastHazard = 0; this.lastAte = -1e9;
    this.inContact = false;
    this.energyGained = 0;
    this.energySpent = 0;
    this.starvation = 0;
    this.visited.fill(0);
    this.visitedCount = 0;
  }

  /** Returns the reward impulse generated this step (eat: +, hazard: -). */
  step(dt: number, cmd: MotorCommand, env: Environment, tSec: number): number {
    const c = this.cfg;
    let reward = 0;
    if (!this.alive) return 0;
    let contact = false;

    const targetV = c.maxSpeed * Math.max(0, Math.min(1, cmd.forward)) * (1 - Math.min(1, Math.max(0, cmd.brake)));
    this.v += (targetV - this.v) * Math.min(1, c.linearDamping * dt);
    this.omega = c.maxTurnRate * Math.max(-1, Math.min(1, cmd.turn));
    this.theta += this.omega * dt;
    if (this.theta > Math.PI) this.theta -= 2 * Math.PI;
    if (this.theta < -Math.PI) this.theta += 2 * Math.PI;

    const [wx, wy] = env.disturbanceVector();
    let nx = this.x + (Math.cos(this.theta) * this.v + wx) * dt;
    let ny = this.y + (Math.sin(this.theta) * this.v + wy) * dt;

    // obstacle collision: slide out, cost momentum
    for (const o of env.obstacles.concat(env.solidZones() as typeof env.obstacles)) {
      const dx = nx - o.x;
      const dy = ny - o.y;
      const d = Math.hypot(dx, dy);
      const minD = o.r + c.radius;
      if (d < minD && d > 1e-6) {
        nx = o.x + (dx / d) * minD;
        ny = o.y + (dy / d) * minD;
        this.v *= 0.25;
        contact = true;
      }
    }
    // arena boundary
    const W = env.cfg.width;
    const H = env.cfg.height;
    if (nx < c.radius) { nx = c.radius; this.v *= 0.4; contact = true; }
    if (ny < c.radius) { ny = c.radius; this.v *= 0.4; contact = true; }
    if (nx > W - c.radius) { nx = W - c.radius; this.v *= 0.4; contact = true; }
    if (ny > H - c.radius) { ny = H - c.radius; this.v *= 0.4; contact = true; }
    // count a collision once per contact episode, not once per step
    if (contact && !this.inContact) this.collisions++;
    this.inContact = contact;

    const moved = Math.hypot(nx - this.x, ny - this.y);
    this.distance += moved;
    this.x = nx; this.y = ny;

    // feeding
    for (const f of env.food) {
      if (!f.alive) continue;
      if ((f.x - this.x) ** 2 + (f.y - this.y) ** 2 < (f.r + c.radius) ** 2) {
        f.alive = false;
        this.energy = Math.min(c.energyMax, this.energy + f.value);
        this.energyGained += f.value;
        this.foodEaten++;
        this.lastAte = tSec;
        reward += 1;
      }
    }

    // hazard
    const hz = env.hazardAt(this.x, this.y);
    this.lastHazard = hz;
    if (hz > 0) {
      const hazardCost = c.hazardCost * hz * dt;
      this.energy -= hazardCost;
      this.energySpent += hazardCost;
      this.hazardTime += dt;
      reward -= 1.2 * hz * dt;
    }

    const upkeep = (c.metabolicRate + Math.abs(this.omega) * 0.25) * dt + moved * c.movementCost;
    this.energy -= upkeep;
    this.energySpent += upkeep;
    if (this.energy <= 0) { this.energy = 0; this.alive = false; }

    // starvation: energy deficit (0..1) scaled by how long since the last
    // successful feed, capped so a brief lull right after eating doesn't
    // read as starvation even at low energy. Both terms are already tracked
    // state (energy, lastAte); nothing here is a new independent knob.
    const deficit = Math.max(0, 1 - this.energy / c.energyMax);
    const sinceFed = Math.max(0, tSec - this.lastAte);
    this.starvation = deficit * Math.min(2, sinceFed / 30);

    // exploration coverage: mark the coarse grid cell the body currently
    // occupies (a real, cheap, O(1)-per-step measure of arena coverage).
    const gx = Math.max(0, Math.min(this.gridW - 1, Math.floor((this.x / env.cfg.width) * this.gridW)));
    const gy = Math.max(0, Math.min(this.gridW - 1, Math.floor((this.y / env.cfg.height) * this.gridW)));
    const gi = gy * this.gridW + gx;
    if (!this.visited[gi]) { this.visited[gi] = 1; this.visitedCount++; }

    return reward;
  }

  /** net energy economy: gained minus spent — a real bioenergetic ledger that
   *  starts at 0 and goes negative as soon as upkeep outpaces foraging. */
  get productivity(): number {
    return this.energyGained - this.energySpent;
  }

  /** fraction of the 20x20 arena grid visited so far (0..1) */
  get explorationCoverage(): number {
    return this.visitedCount / this.visited.length;
  }

  /** Complete body state, for storing the organism inside a world document. */
  captureState(): BodyState {
    return {
      x: this.x, y: this.y, theta: this.theta, v: this.v, omega: this.omega,
      energy: this.energy, alive: this.alive,
      distance: this.distance, foodEaten: this.foodEaten,
      hazardTime: this.hazardTime, collisions: this.collisions,
      lastHazard: this.lastHazard, lastAte: this.lastAte,
      energyGained: this.energyGained, energySpent: this.energySpent,
      starvation: this.starvation,
      visited: Array.from(this.visited),
      visitedCount: this.visitedCount,
    };
  }

  /** Restore the organism saved in a world document. */
  restoreState(s: BodyState) {
    this.x = s.x; this.y = s.y; this.theta = s.theta;
    this.v = s.v; this.omega = s.omega;
    this.energy = s.energy; this.alive = s.alive;
    this.distance = s.distance; this.foodEaten = s.foodEaten;
    this.hazardTime = s.hazardTime; this.collisions = s.collisions;
    this.lastHazard = s.lastHazard; this.lastAte = s.lastAte;
    this.energyGained = s.energyGained; this.energySpent = s.energySpent;
    this.starvation = s.starvation;
    this.visited = Uint8Array.from(
      s.visited.length === this.visited.length ? s.visited : new Array(this.visited.length).fill(0));
    this.visitedCount = s.visitedCount;
    this.inContact = false;
  }

  serialize() {
    return {
      x: this.x, y: this.y, theta: this.theta, v: this.v, omega: this.omega,
      energy: this.energy, energyMax: this.cfg.energyMax, alive: this.alive,
      distance: this.distance, foodEaten: this.foodEaten,
      hazardTime: this.hazardTime, collisions: this.collisions, hazard: this.lastHazard,
      radius: this.cfg.radius,
      energyGained: this.energyGained, energySpent: this.energySpent, productivity: this.productivity,
      starvation: this.starvation, explorationCoverage: this.explorationCoverage,
    };
  }
}

export type BodySnapshot = ReturnType<Body['serialize']>;

/** The organism's full state — carried inside a world document. */
export interface BodyState {
  x: number; y: number; theta: number; v: number; omega: number;
  energy: number; alive: boolean;
  distance: number; foodEaten: number; hazardTime: number; collisions: number;
  lastHazard: number; lastAte: number;
  energyGained: number; energySpent: number; starvation: number;
  visited: number[]; visitedCount: number;
}
