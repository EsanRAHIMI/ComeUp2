import { Bot, Dumbbell, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAiGenerationStages } from '../hooks/useAiGenerationStages';
import { equipmentLabel, goalLabel, levelLabel } from '../i18n';
import { useT } from '../i18n/useLocale';

export type AiProfileContext = {
  name?: string;
  goal?: string;
  fitnessLevel?: string;
  workoutDaysPerWeek?: number;
  sessionDuration?: number;
  equipment?: string[];
  injuries?: string[];
};

type Props = {
  active: boolean;
  profile?: AiProfileContext | null;
  compact?: boolean;
};

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}ث`;
}

export function AiGeneratingPanel({ active, profile, compact = false }: Props) {
  const fa = useT();
  const { stage, stages, stageIndex, totalStages, elapsedSec, progress } = useAiGenerationStages(active);
  // The stage message fades in shortly after each stage change.
  const [shownStageId, setShownStageId] = useState<string | null>(null);
  const messageVisible = !active || shownStageId === stage.id;

  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => setShownStageId(stage.id), 120);
    return () => window.clearTimeout(t);
  }, [stage.id, active]);

  if (!active) return null;

  const chips = [
    profile?.goal ? goalLabel(profile.goal, fa) : null,
    profile?.fitnessLevel ? levelLabel(profile.fitnessLevel, fa) : null,
    profile?.workoutDaysPerWeek ? fa.aiGen.daysWk(profile.workoutDaysPerWeek) : null,
    profile?.sessionDuration ? fa.aiGen.min(profile.sessionDuration) : null,
    ...(profile?.equipment?.slice(0, 3).map((item) => equipmentLabel(item, fa)) ?? []),
    profile?.injuries?.length ? fa.aiGen.injuryNotes(profile.injuries.length) : null,
  ].filter(Boolean) as string[];

  return (
    <div className={`ai-gen ${compact ? 'ai-gen--compact' : ''}`} role="status" aria-live="polite" aria-busy="true">
      <div className="ai-gen__hero">
        <div className="ai-gen__orb" aria-hidden="true">
          <span className="ai-gen__ring" />
          <span className="ai-gen__ring ai-gen__ring--delay" />
          <span className="ai-gen__avatar">
            <Bot size={compact ? 22 : 28} />
          </span>
        </div>
        <div className="ai-gen__hero-text">
          <p className="ai-gen__eyebrow">
            <Sparkles size={14} /> {fa.gptExtra.title}
          </p>
          <strong>{stage.message}</strong>
          <small>{fa.aiGen.usuallyTakes(formatElapsed(elapsedSec))}</small>
        </div>
      </div>

      <div className="ai-gen__progress" aria-hidden="true">
        <div className="ai-gen__progress-track">
          <div className="ai-gen__progress-bar" style={{ width: `${progress}%` }} />
        </div>
        <span>{progress}%</span>
      </div>

      <ol className="ai-gen__steps">
        {stages.map((item, index) => {
          const state = index < stageIndex ? 'done' : index === stageIndex ? 'active' : 'pending';
          return (
            <li key={item.id} className={`ai-gen__step ai-gen__step--${state}`}>
              <span className="ai-gen__step-dot" />
              <span className="ai-gen__step-label">{item.label}</span>
            </li>
          );
        })}
      </ol>

      <div className={`ai-gen__message ${messageVisible ? 'is-visible' : ''}`}>
        <Dumbbell size={16} aria-hidden="true" />
        <p>{stage.message}</p>
        <span className="ai-gen__typing" aria-hidden="true">
          <span /><span /><span />
        </span>
      </div>

      {chips.length ? (
        <div className="ai-gen__chips">
          {chips.map((chip) => (
            <span key={chip} className="ai-gen__chip">{chip}</span>
          ))}
        </div>
      ) : null}

      <p className="ai-gen__hint">
        {fa.aiGen.stepOf(stageIndex + 1, totalStages)}
      </p>
    </div>
  );
}
