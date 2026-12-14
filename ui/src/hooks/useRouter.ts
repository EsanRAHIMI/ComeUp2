import { createContext, useContext } from 'react';
import type { ViewKey } from '../types';

const VIEWS: ViewKey[] = ['dashboard', 'programs', 'workout', 'history', 'nutrition', 'profile', 'admin'];

export type ProgramsAction = 'gpt' | 'quick' | 'import' | 'coach';

export type NavigateOptions = {
  programsAction?: ProgramsAction;
};

export function viewFromPath(pathname: string): ViewKey {
  const segment = pathname.replace(/^\/+/, '').split('/')[0] as ViewKey;
  return VIEWS.includes(segment) ? segment : 'dashboard';
}

export type RouterValue = {
  view: ViewKey;
  programsAction: ProgramsAction | null;
  navigate: (view: ViewKey, options?: NavigateOptions) => void;
  clearProgramsAction: () => void;
};

export const RouterContext = createContext<RouterValue | null>(null);

export function useRouter() {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('useRouter must be used within RouterProvider');
  return ctx;
}
