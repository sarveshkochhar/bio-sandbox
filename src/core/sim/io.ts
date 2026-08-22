/** Canonical sensor/motor channel definitions for the fly-like body (v1). */

export const RETINA_BINS = 12;

export interface ChannelSpec { key: string; group: string; label: string; }

export const SENSOR_CHANNELS: ChannelSpec[] = [
  ...Array.from({ length: RETINA_BINS }, (_, i) => ({
    key: `vis${i}`, group: 'vision',
    label: `Retina bin ${i + 1}/${RETINA_BINS}`,
  })),
  { key: 'chemL', group: 'chemo', label: 'Chemoreceptor L (gradient)' },
  { key: 'chemR', group: 'chemo', label: 'Chemoreceptor R (gradient)' },
  { key: 'propV', group: 'proprio', label: 'Forward speed' },
  { key: 'propW', group: 'proprio', label: 'Angular velocity' },
  { key: 'propE', group: 'proprio', label: 'Energy / internal state' },
  { key: 'noci',  group: 'noci',    label: 'Nociception (hazard contact)' },
];

export const MOTOR_CHANNELS: ChannelSpec[] = [
  { key: 'mL',   group: 'locomotion', label: 'Left drive' },
  { key: 'mR',   group: 'locomotion', label: 'Right drive' },
  { key: 'stop', group: 'locomotion', label: 'Brake / stop' },
];

export interface IOBinding {
  strategy: 'declared' | 'auto-region' | 'auto-random';
  /** SCAFFOLD flag: true when the mapping is not part of the source dataset. */
  scaffold: boolean;
  note: string;
  sensors: { key: string; neurons: Uint32Array }[];
  motors: { key: string; neurons: Uint32Array }[];
}
