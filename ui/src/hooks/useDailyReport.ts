import { useEffect, useState } from 'react';
import { reportsApi } from '../api';
import { readActiveSession, subscribeActiveSession } from '../lib/sessionStore';
import { localDayKey } from '../lib/format';
import type { DailyReport } from '../types';
import { useApp } from './useApp';

export function useDailyReport() {
  const { token, activeProgram } = useApp();
  const programId = activeProgram?._id;
  const [result, setResult] = useState<{ token: string; day: string; report: DailyReport | null }>();
  const [day, setDay] = useState(() => localDayKey(new Date()));
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!token) return;
    let sequence = 0;
    const refresh = () => {
      const today = localDayKey(new Date());
      setDay(today);
      const id = ++sequence;
      reportsApi.daily(token).then((report) => {
        if (sequence === id) setResult({ token, day: today, report });
      }).catch(() => {
        if (sequence === id) setResult({ token, day: today, report: null });
      });
    };
    refresh();
    const timer = window.setInterval(() => {
      if (day !== localDayKey(new Date())) refresh();
    }, 30000);
    // Set toggles write local storage too. Only refetch when a session clears.
    const unsubscribe = subscribeActiveSession(() => { if (!readActiveSession()) refresh(); });
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      sequence++;
      window.clearInterval(timer);
      unsubscribe();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [token, programId, day, attempt]);

  const current = result && token === result.token && day === result.day ? result : null;
  const daily = current?.report?.programId === programId ? current?.report : null;
  const workoutPendingToday = Boolean(activeProgram && daily && !daily.completedToday && daily.todayStatus !== 'rest');
  return { daily, workoutPendingToday, failed: Boolean(current && !daily), reload: () => retry(n => n + 1) };
}
