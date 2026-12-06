import { useEffect, useState } from 'react';
import { getCachedMediaUrlSync, resolveMediaUrl } from '../lib/socialService';

export function useResolvedMediaUrl(rawUrl?: string): string {
  const [resolved, setResolved] = useState<string>(() => getCachedMediaUrlSync(rawUrl));

  useEffect(() => {
    if (!rawUrl) {
      setResolved('');
      return;
    }

    const immediate = getCachedMediaUrlSync(rawUrl);
    if (immediate) {
      setResolved(immediate);
      return;
    }

    setResolved('');
    let active = true;
    void resolveMediaUrl(rawUrl).then((url) => {
      if (active) setResolved(url);
    });
    return () => {
      active = false;
    };
  }, [rawUrl]);

  return resolved;
}
