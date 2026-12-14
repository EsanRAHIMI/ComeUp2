import { createContext } from 'react';
import type { AuthMode, Exercise, Program, User } from '../types';

export type ToastTone = 'info' | 'success' | 'error';
export type Toast = { id: number; message: string; tone: ToastTone };

export type AppContextValue = {
  ready: boolean;
  token: string | null;
  user: User | null;
  programs: Program[];
  activeProgram: Program | null;
  exerciseMedia: Record<string, string>;
  busy: boolean;
  toast: Toast | null;
  notify: (message: string, tone?: ToastTone) => void;
  authenticate: (mode: AuthMode, formData: FormData) => Promise<void>;
  logout: () => void;
  refreshPrograms: () => Promise<void>;
  importCoachPlan: (input: {
    text: string;
    startDate: string;
    workoutTime: string;
    weeks: number;
    sessionDuration: number;
  }) => Promise<Program | null>;
  activateProgram: (program: Program) => Promise<void>;
  shareProgram: (program: Program) => Promise<void>;
  duplicateProgram: (program: Program) => Promise<void>;
  deleteProgram: (program: Program) => Promise<void>;
  updateProgram: (id: string, patch: Partial<Program>) => Promise<boolean>;
  updateProfile: (patch: Partial<User>, opts?: { silent?: boolean }) => Promise<boolean>;
  saveExerciseImage: (exercise: Exercise, imageUrl: string) => Promise<void>;
  refreshUser: () => Promise<User | null>;
};

export const AppContext = createContext<AppContextValue | null>(null);
