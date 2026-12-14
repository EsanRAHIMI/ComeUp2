import { Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { buildApiUrl } from '../../api/client';
import { useT } from '../../i18n/useLocale';

type Props = {
  path: string;
  token: string;
  alt?: string;
  className?: string;
};

export function NutritionAuthImage({ path, token, alt = '', className }: Props) {
  const t = useT();
  const [reloadKey, setReloadKey] = useState(0);
  // Result is tagged with the request it belongs to; anything else means "loading".
  const requestKey = `${path}|${token}|${reloadKey}`;
  const [result, setResult] = useState<{ key: string; src: string | null; failed: boolean } | null>(null);
  const current = result?.key === requestKey ? result : null;
  const loading = current === null;
  const src = current?.src ?? null;
  const failed = current?.failed ?? false;

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch(buildApiUrl(path), {
          headers: { authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok || cancelled) {
          if (!cancelled) setResult({ key: requestKey, src: null, failed: true });
          return;
        }
        const blob = await response.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({ key: requestKey, src: objectUrl, failed: false });
      } catch (error) {
        if (cancelled || (error instanceof DOMException && error.name === 'AbortError')) return;
        setResult({ key: requestKey, src: null, failed: true });
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, token, requestKey]);

  if (loading) {
    return (
      <div className={`nutrition-photo__placeholder ${className ?? ''}`.trim()} aria-hidden>
        <Loader2 className="spin nutrition-photo__loader" size={20} />
      </div>
    );
  }

  if (failed || !src) {
    return (
      <button
        type="button"
        className={`nutrition-photo__placeholder nutrition-photo__placeholder--error ${className ?? ''}`.trim()}
        onClick={() => setReloadKey((value) => value + 1)}
        aria-label={t.nutrition.reloadImage}
      >
        <RefreshCw size={18} />
      </button>
    );
  }

  return <img src={src} alt={alt} className={className} />;
}
