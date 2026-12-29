import { useEffect, useState } from 'react';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';
import { subscribePrescriptionMaps, type OversizedMap } from './prescriptionMapFirestore';

export function usePrescriptionMaps(farmId: string | undefined) {
  const [maps, setMaps] = useState<PrescriptionMapDoc[]>([]);
  const [oversized, setOversized] = useState<OversizedMap[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!farmId) {
      setMaps([]);
    setOversized([]);
      setLoading(false);
      return;
    }
    setMaps([]);
    setOversized([]);
    setLoading(true);
    const unsub = subscribePrescriptionMaps(farmId, (next, tooLarge) => {
      setMaps(next);
      setOversized(tooLarge);
      setLoading(false);
    });
    return () => unsub();
  }, [farmId]);

  return { maps, oversized, loading };
}