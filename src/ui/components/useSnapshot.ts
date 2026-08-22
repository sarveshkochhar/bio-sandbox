import { useEffect, useState } from 'react';
import { simClient } from '../../state/simClient';
import type { Snapshot } from '../../core/sim/engine';
import type { SimEvent } from '../../state/simClient';

/** Subscribe to snapshots at a throttled rate so React re-renders stay bounded. */
export function useSnapshot(intervalMs = 100): Snapshot | null {
  const [snap, setSnap] = useState<Snapshot | null>(simClient.latest);
  useEffect(() => {
    let last = 0;
    return simClient.onSnapshot((s) => {
      const now = performance.now();
      if (now - last < intervalMs) return;
      last = now;
      setSnap(s);
    });
  }, [intervalMs]);
  return snap;
}

export function useSimEvents(): SimEvent[] {
  const [events, setEvents] = useState<SimEvent[]>(simClient.events);
  useEffect(() => simClient.onEvents((e) => setEvents([...e])), []);
  return events;
}
