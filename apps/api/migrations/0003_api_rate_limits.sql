-- ANODOS D1 Schema Migration 0003: Per-IP Edge API Rate Limits
-- Stores strictly hashed client IP buckets (never raw IP addresses).

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 1,
  window_end_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_window_end ON api_rate_limits(window_end_ms);
