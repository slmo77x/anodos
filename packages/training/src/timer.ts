/**
 * Background-Resilient Practice Session Timer State Machine.
 * Guarantees mathematical accuracy across app backgrounding, screen locks, and returning hours later:
 * - Elapsed and remaining seconds are ALWAYS computed from authoritative timestamps (`startedAtMs`, `pausedAtMs`, `totalPausedMs`, `endedAtMs`).
 * - Never depends on an in-memory interval counter ticking while the screen is open.
 * - Never inflates recorded duration past `targetDurationSec` when a user leaves and returns hours after deadline.
 */

export type PracticeSessionStatus = 'active' | 'paused' | 'completed' | 'abandoned';

export interface SessionTimerState {
  status: PracticeSessionStatus;
  startedAtMs: number;
  targetDurationSec: number;
  pausedAtMs: number | null;
  totalPausedMs: number;
  endedAtMs: number | null;
}

export interface TimerSnapshot {
  status: PracticeSessionStatus;
  elapsedSec: number;
  remainingSec: number;
  recordedDurationSec: number;
  progressPct: number;
  isExpired: boolean;
}

export function computeTimerSnapshot(state: SessionTimerState, nowMs: number = Date.now()): TimerSnapshot {
  const targetMs = Math.max(0, state.targetDurationSec * 1000);
  let effectiveCursorMs = nowMs;

  if (state.status === 'paused' && state.pausedAtMs !== null) {
    effectiveCursorMs = state.pausedAtMs;
  } else if ((state.status === 'completed' || state.status === 'abandoned') && state.endedAtMs !== null) {
    effectiveCursorMs = state.endedAtMs;
  }

  const rawElapsedMs = Math.max(0, effectiveCursorMs - state.startedAtMs - state.totalPausedMs);
  const cappedElapsedMs = Math.min(targetMs, rawElapsedMs);
  const elapsedSec = Math.floor(cappedElapsedMs / 1000);
  const remainingSec = Math.max(0, state.targetDurationSec - elapsedSec);
  const isExpired = rawElapsedMs >= targetMs && targetMs > 0;
  const progressPct =
    state.targetDurationSec > 0 ? Math.min(100, Math.round((elapsedSec / state.targetDurationSec) * 100)) : 100;

  return {
    status: state.status,
    elapsedSec,
    remainingSec,
    recordedDurationSec: elapsedSec,
    progressPct,
    isExpired,
  };
}

export function pauseSessionTimer(state: SessionTimerState, nowMs: number = Date.now()): SessionTimerState {
  if (state.status !== 'active') return state;
  const snap = computeTimerSnapshot(state, nowMs);
  if (snap.isExpired) {
    return endSessionTimer(state, nowMs);
  }
  return {
    ...state,
    status: 'paused',
    pausedAtMs: nowMs,
  };
}

export function resumeSessionTimer(state: SessionTimerState, nowMs: number = Date.now()): SessionTimerState {
  if (state.status !== 'paused' || state.pausedAtMs === null) return state;
  const pausedDelta = Math.max(0, nowMs - state.pausedAtMs);
  return {
    ...state,
    status: 'active',
    pausedAtMs: null,
    totalPausedMs: state.totalPausedMs + pausedDelta,
  };
}

export function endSessionTimer(
  state: SessionTimerState,
  nowMs: number = Date.now(),
  finalStatus: 'completed' | 'abandoned' = 'completed',
): SessionTimerState {
  if (state.status === 'completed' || state.status === 'abandoned') return state;
  let totalPausedMs = state.totalPausedMs;
  let effectiveEndMs = nowMs;

  if (state.status === 'paused' && state.pausedAtMs !== null) {
    // Do not count paused interval as active study time
    effectiveEndMs = state.pausedAtMs;
  }

  // Clamp effectiveEndMs so recorded time never exceeds targetDurationSec (e.g. user returns 8h later)
  const maxEndMs = state.startedAtMs + totalPausedMs + state.targetDurationSec * 1000;
  const clampedEndMs = Math.min(effectiveEndMs, maxEndMs);

  return {
    ...state,
    status: finalStatus,
    pausedAtMs: null,
    totalPausedMs,
    endedAtMs: Math.max(state.startedAtMs + totalPausedMs, clampedEndMs),
  };
}
