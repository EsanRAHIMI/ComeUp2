import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ViewKey } from '../types';
import { RouterContext, viewFromPath, type NavigateOptions, type ProgramsAction } from './useRouter';

export function RouterProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<ViewKey>(() => viewFromPath(window.location.pathname));
  const [programsAction, setProgramsAction] = useState<ProgramsAction | null>(null);

  useEffect(() => {
    const onPop = () => setView(viewFromPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((next: ViewKey, options?: NavigateOptions) => {
    const target = `/${next}`;
    if (window.location.pathname !== target) {
      window.history.pushState({}, '', target);
    }
    setView(next);
    if (options?.programsAction) setProgramsAction(options.programsAction);
    window.scrollTo({ top: 0 });
  }, []);

  const clearProgramsAction = useCallback(() => setProgramsAction(null), []);

  const value = useMemo(
    () => ({ view, programsAction, navigate, clearProgramsAction }),
    [view, programsAction, navigate, clearProgramsAction],
  );
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}
