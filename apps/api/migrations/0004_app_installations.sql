CREATE TABLE app_installations (
  installation_id_hash TEXT PRIMARY KEY NOT NULL,
  registered_at TEXT NOT NULL,
  initial_app_version TEXT NOT NULL,
  initial_build_number INTEGER NOT NULL CHECK (initial_build_number > 0)
) WITHOUT ROWID;

CREATE INDEX app_installations_registered ON app_installations (registered_at);
CREATE INDEX app_installations_version ON app_installations (initial_app_version, initial_build_number);

-- Short-lived suppression of delayed registration retries after a deletion.
CREATE TABLE installation_deletion_holds (
  installation_id_hash TEXT PRIMARY KEY NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX installation_deletion_holds_expiry ON installation_deletion_holds (expires_at);
