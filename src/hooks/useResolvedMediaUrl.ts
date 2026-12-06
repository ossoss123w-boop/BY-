import { useEffect, useState } from 'react';
import { resolveMediaUrl } from '../lib/socialService';

export function useResolvedMediaUrl(rawUrl?: string): string {
  const [resolved, setResolved] = useState<string>(() =>
    rawUrl && !rawUrl.startsWith('fsmedia://') ? rawUrl : '',
  );

  useEffect(() => {
    if (!rawUrl) {
      setResolved('');
      return;
    }
    if (!rawUrl.startsWith('fsmedia://')) {
      setResolved(rawUrl);
      return;
    }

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
