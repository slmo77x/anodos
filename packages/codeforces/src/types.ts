export interface CfApiEnvelope<T> {
  status: 'OK' | 'FAILED';
  comment?: string;
  result?: T;
}

export interface CfApiUser {
  handle: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  country?: string;
  city?: string;
  organization?: string;
  contribution?: number;
  rank?: string;
  rating?: number;
  maxRank?: string;
  maxRating?: number;
  lastOnlineTimeSeconds?: number;
  registrationTimeSeconds?: number;
  friendOfCount?: number;
  avatar?: string;
  titlePhoto?: string;
}

export interface CfApiRatingChange {
  contestId: number;
  contestName: string;
  handle: string;
  rank: number;
  ratingUpdateTimeSeconds: number;
  oldRating: number;
  newRating: number;
}

export interface CfApiProblem {
  contestId?: number;
  problemsetName?: string;
  index: string;
  name: string;
  type?: string;
  points?: number;
  rating?: number;
  tags?: string[];
}

export interface CfApiProblemStatistics {
  contestId?: number;
  index: string;
  solvedCount: number;
}

export interface CfApiAuthor {
  contestId?: number;
  members: Array<{ handle: string; name?: string }>;
  participantType: 'CONTESTANT' | 'PRACTICE' | 'VIRTUAL' | 'MANAGER' | 'OUT_OF_COMPETITION' | string;
  ghost?: boolean;
  startTimeSeconds?: number;
}

export interface CfApiSubmission {
  id: number;
  contestId?: number;
  creationTimeSeconds: number;
  relativeTimeSeconds?: number;
  problem: CfApiProblem;
  author: CfApiAuthor;
  programmingLanguage: string;
  verdict?: string;
  testset?: string;
  passedTestCount?: number;
  timeConsumedMillis?: number;
  memoryConsumedBytes?: number;
}

export interface CfApiContest {
  id: number;
  name: string;
  type: string;
  phase: 'BEFORE' | 'CODING' | 'PENDING_SYSTEM_TEST' | 'SYSTEM_TEST' | 'FINISHED' | string;
  frozen?: boolean;
  durationSeconds: number;
  startTimeSeconds?: number;
  relativeTimeSeconds?: number;
}

export interface CfApiStandingsResult {
  contest: CfApiContest;
  problems: CfApiProblem[];
  rows: Array<{
    party: CfApiAuthor;
    rank: number;
    points: number;
    penalty: number;
    problemResults: Array<{
      points: number;
      rejectedAttemptCount: number;
      type: string;
      bestSubmissionTimeSeconds?: number;
    }>;
  }>;
}
