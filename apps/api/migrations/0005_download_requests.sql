CREATE TABLE IF NOT EXISTS download_requests (
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (day, version)
) WITHOUT ROWID;
