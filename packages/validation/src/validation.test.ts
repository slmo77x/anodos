import { describe, expect, it } from 'vitest';
import {
  cfHandleSchema,
  createChallengeSchema,
  trainingGoalSchema,
  updatePreferencesSchema,
} from './index.js';

describe('@anodos/validation schemas', () => {
  it('accepts valid handles and rejects unsafe injection characters', () => {
    expect(cfHandleSchema.safeParse('tourist').success).toBe(true);
    expect(cfHandleSchema.safeParse('Benq_01').success).toBe(true);
    expect(cfHandleSchema.safeParse('a; DROP TABLE users;--').success).toBe(false);
    expect(cfHandleSchema.safeParse('x').success).toBe(false);
  });

  it('enforces valid training goal rating ranges', () => {
    const valid = trainingGoalSchema.safeParse({
      targetRating: 1600,
      dailyMinutes: 60,
      trainingDays: [1, 2, 3, 4, 5],
      weakTopics: ['dp', 'graphs'],
      preferredMinRating: 1200,
      preferredMaxRating: 1600,
    });
    expect(valid.success).toBe(true);

    const inverted = trainingGoalSchema.safeParse({
      targetRating: 1600,
      dailyMinutes: 60,
      trainingDays: [1],
      preferredMinRating: 1800,
      preferredMaxRating: 1200,
    });
    expect(inverted.success).toBe(false);
  });

  it('validates challenge constraints and preferences', () => {
    expect(
      createChallengeSchema.safeParse({
        opponentHandle: 'Benq',
        difficultyMin: 1200,
        difficultyMax: 1600,
        problemCount: 3,
        durationMinutes: 60,
      }).success,
    ).toBe(true);

    expect(
      updatePreferencesSchema.safeParse({
        locale: 'ar',
        theme: 'dark',
        timezone: 'Asia/Riyadh',
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
      }).success,
    ).toBe(true);
  });
});
