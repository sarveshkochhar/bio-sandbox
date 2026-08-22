import type { Connectome, ValidationReport, ValidationIssue } from '../types';

export function validateConnectome(c: Connectome): ValidationReport {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  let dupes = 0;
  let badPos = 0;
  for (const n of c.neurons) {
    if (ids.has(n.id)) dupes++;
    ids.add(n.id);
    const p = n.position;
    if (!p || p.length !== 3 || p.some((v) => !Number.isFinite(v))) badPos++;
  }
  if (!c.neurons.length) {
    issues.push({ level: 'error', code: 'no-neurons', message: 'Dataset contains no neurons.' });
  }
  if (dupes) {
    issues.push({ level: 'error', code: 'duplicate-ids', message: 'Duplicate neuron ids.', count: dupes });
  }
  if (badPos) {
    issues.push({
      level: 'warning', count: badPos, code: 'missing-position',
      message: 'Neurons without a usable 3D position; a layout position will be assigned (MODEL).',
    });
  }

  let dangling = 0;
  let selfLoops = 0;
  let nonFiniteW = 0;
  let unsigned = 0;
  let noDelay = 0;
  for (const e of c.connections) {
    if (!ids.has(e.source) || !ids.has(e.target)) dangling++;
    if (e.source === e.target) selfLoops++;
    if (!Number.isFinite(e.weight)) nonFiniteW++;
    if (e.sign === undefined || e.sign === 0) unsigned++;
    if (e.delay === undefined) noDelay++;
  }
  if (dangling) {
    issues.push({
      level: 'warning', count: dangling, code: 'dangling-edges',
      message: 'Connections referencing unknown neurons; these are dropped at compile time.',
    });
  }
  if (selfLoops) {
    issues.push({ level: 'info', count: selfLoops, code: 'self-loops', message: 'Self-connections present (kept).' });
  }
  if (nonFiniteW) {
    issues.push({ level: 'error', count: nonFiniteW, code: 'bad-weight', message: 'Non-finite connection weights.' });
  }
  if (unsigned) {
    issues.push({
      level: 'warning', count: unsigned, code: 'unsigned',
      message: 'Connections with no excitatory/inhibitory sign. A sign will be assigned from ' +
        'neurotransmitter labels where present, otherwise assumed excitatory (MODEL ASSUMPTION).',
    });
  }
  if (noDelay) {
    issues.push({
      level: 'info', count: noDelay, code: 'no-delay',
      message: 'Connections with no conduction delay; the simulation applies a default (MODEL ASSUMPTION).',
    });
  }
  if (!c.provenance || !c.provenance.kind) {
    issues.push({ level: 'error', code: 'no-provenance', message: 'Dataset has no provenance record.' });
  }

  return {
    ok: !issues.some((i) => i.level === 'error'),
    issues,
    checked: c.neurons.length + c.connections.length,
  };
}
