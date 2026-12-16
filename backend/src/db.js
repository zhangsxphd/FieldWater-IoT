import { migrateWithdrawal, protectProfiles } from "./withdraw.js";
import Database from "better-sqlite3";
import { migrateOperations } from "./operations-schema.js";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Migration 1 also adopts databases created by the initial pre-migration release.
const migrations = [
  (db) =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS gateways (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS sensors (id TEXT PRIMARY KEY, gateway_id TEXT NOT NULL REFERENCES gateways(id), type TEXT NOT NULL CHECK(type IN ('water_level','electromagnetic_flow','rainfall')), name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS idx_sensors_gateway ON sensors(gateway_id);
  `),
  (db) =>
    db.exec(`
    ALTER TABLE gateways ADD COLUMN transport TEXT;
    ALTER TABLE gateways ADD COLUMN timeout_seconds INTEGER CHECK(timeout_seconds IS NULL OR timeout_seconds > 0);
    ALTER TABLE sensors ADD COLUMN manufacturer TEXT;
    ALTER TABLE sensors ADD COLUMN model TEXT;
    ALTER TABLE sensors ADD COLUMN location TEXT;
    ALTER TABLE sensors ADD COLUMN unit TEXT;
    ALTER TABLE sensors ADD COLUMN notes TEXT;
    CREATE TABLE telemetry_raw (
      id INTEGER PRIMARY KEY, gateway_id TEXT NOT NULL, sensor_id TEXT, message_id TEXT,
      raw_payload BLOB NOT NULL, received_at TEXT NOT NULL, device_timestamp TEXT,
      transport TEXT NOT NULL, source TEXT NOT NULL, parse_status TEXT NOT NULL,
      parse_error TEXT
    );
    CREATE UNIQUE INDEX idx_raw_message ON telemetry_raw(gateway_id, message_id) WHERE message_id IS NOT NULL;
    CREATE INDEX idx_raw_sensor_time ON telemetry_raw(sensor_id, received_at DESC);
    CREATE TABLE telemetry_measurements (
      id INTEGER PRIMARY KEY, raw_id INTEGER NOT NULL REFERENCES telemetry_raw(id),
      sensor_id TEXT NOT NULL REFERENCES sensors(id), measurement_code TEXT NOT NULL,
      value REAL NOT NULL, unit TEXT NOT NULL, measured_at TEXT, received_at TEXT NOT NULL,
      quality_status TEXT NOT NULL, source TEXT NOT NULL
    );
    CREATE INDEX idx_measurements_sensor_time ON telemetry_measurements(sensor_id, received_at DESC);
    CREATE INDEX idx_measurements_code_time ON telemetry_measurements(measurement_code, received_at DESC);
    CREATE TABLE device_events (
      id INTEGER PRIMARY KEY, gateway_id TEXT NOT NULL REFERENCES gateways(id), sensor_id TEXT REFERENCES sensors(id),
      event_type TEXT NOT NULL, occurred_at TEXT NOT NULL, details TEXT
    );
    CREATE INDEX idx_events_gateway_time ON device_events(gateway_id, occurred_at DESC);
    CREATE TABLE alarms (
      id INTEGER PRIMARY KEY, sensor_id TEXT REFERENCES sensors(id), gateway_id TEXT REFERENCES gateways(id),
      raised_at TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL
    );
    CREATE INDEX idx_alarms_time ON alarms(raised_at DESC);
  `),
  (db) =>
    db.exec(`
    ALTER TABLE gateways ADD COLUMN manufacturer TEXT;
    ALTER TABLE gateways ADD COLUMN model TEXT;
    ALTER TABLE gateways ADD COLUMN firmware_version TEXT;
    ALTER TABLE gateways ADD COLUMN location TEXT;
    ALTER TABLE gateways ADD COLUMN notes TEXT;
    ALTER TABLE sensors ADD COLUMN freshness_seconds INTEGER CHECK(freshness_seconds IS NULL OR freshness_seconds > 0);
    ALTER TABLE telemetry_raw ADD COLUMN communication_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_raw ADD COLUMN protocol_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_raw ADD COLUMN value_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_raw ADD COLUMN time_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_raw ADD COLUMN duplicate_of INTEGER REFERENCES telemetry_raw(id);
    ALTER TABLE telemetry_measurements ADD COLUMN communication_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_measurements ADD COLUMN protocol_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_measurements ADD COLUMN value_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    ALTER TABLE telemetry_measurements ADD COLUMN time_quality TEXT NOT NULL DEFAULT 'legacy_unknown';
    DROP INDEX idx_raw_message;
    CREATE INDEX idx_raw_message ON telemetry_raw(gateway_id, message_id);
    CREATE INDEX idx_raw_gateway_time ON telemetry_raw(gateway_id, received_at DESC);
    CREATE INDEX idx_measurements_series_time ON telemetry_measurements(sensor_id, measurement_code, unit, received_at DESC);
  `),
  (db) =>
    db.exec(`
    CREATE TABLE protocol_profiles (
      id INTEGER PRIMARY KEY,
      sensor_id TEXT NOT NULL REFERENCES sensors(id),
      version TEXT NOT NULL,
      protocol_name TEXT, parser_version TEXT, calibration_version TEXT, evidence_ref TEXT,
      definitions_json TEXT NOT NULL CHECK(json_valid(definitions_json)),
      created_at TEXT NOT NULL,
      UNIQUE(sensor_id, version)
    );
    CREATE INDEX idx_profiles_sensor ON protocol_profiles(sensor_id, id DESC);
    CREATE TRIGGER profiles_no_update BEFORE UPDATE ON protocol_profiles BEGIN SELECT RAISE(ABORT, 'protocol profiles are immutable'); END;
    CREATE TRIGGER profiles_no_delete BEFORE DELETE ON protocol_profiles BEGIN SELECT RAISE(ABORT, 'protocol profiles are immutable'); END;
    ALTER TABLE telemetry_raw ADD COLUMN profile_id INTEGER REFERENCES protocol_profiles(id);
    ALTER TABLE telemetry_raw ADD COLUMN profile_snapshot TEXT;
    ALTER TABLE telemetry_measurements ADD COLUMN semantics TEXT NOT NULL DEFAULT 'unknown' CHECK(semantics IN ('unknown','instantaneous','cumulative','interval'));
    CREATE INDEX idx_measurements_series_device_time ON telemetry_measurements(sensor_id, measurement_code, unit, measured_at DESC);
  `),
  migrateOperations,
  (db) => db.exec(`
    ALTER TABLE alarms ADD COLUMN measurement_code TEXT;
    ALTER TABLE alarms ADD COLUMN unit TEXT;
    ALTER TABLE alarms ADD COLUMN observed_at TEXT;
  `),
  (db) => db.exec(`
    ALTER TABLE telemetry_raw ADD COLUMN mqtt_topic TEXT;
    ALTER TABLE telemetry_raw ADD COLUMN mqtt_qos INTEGER;
    ALTER TABLE telemetry_raw ADD COLUMN mqtt_retained INTEGER;
    ALTER TABLE telemetry_raw ADD COLUMN report_sequence INTEGER;
    CREATE INDEX idx_mqtt_received ON telemetry_raw(received_at DESC) WHERE mqtt_topic IS NOT NULL;
  `),
  (db) => db.exec(`
    CREATE TABLE field_maps (
      experiment_id TEXT PRIMARY KEY REFERENCES experiments(id),
      version INTEGER NOT NULL CHECK(version>0),
      content TEXT NOT NULL CHECK(json_valid(content))
    );
  `),
  (db) => db.exec(`
    CREATE TABLE nameplates (
      sensor_id TEXT PRIMARY KEY NOT NULL REFERENCES sensors(id),
      title TEXT NOT NULL, model TEXT, manufacturer TEXT, organization TEXT,
      published INTEGER NOT NULL CHECK(published IN (0,1))
    );
  `),
  (db) => db.exec(`
    CREATE TABLE mqtt_enrollments (
      gateway_id TEXT PRIMARY KEY NOT NULL REFERENCES gateways(id),
      sensor_id TEXT UNIQUE NOT NULL REFERENCES sensors(id),
      state TEXT NOT NULL CHECK(state IN ('pending','issued','existing','failed'))
    );
  `),
  (db) => db.exec(`
    ALTER TABLE mqtt_enrollments ADD COLUMN group_code TEXT CHECK(group_code IN ('flow'));
    CREATE TABLE flow_group_settings (
      id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
    );
    INSERT INTO flow_group_settings VALUES (1,0);
    ALTER TABLE telemetry_raw ADD COLUMN flow_request TEXT;
    ALTER TABLE telemetry_raw ADD COLUMN flow_first_raw_id INTEGER REFERENCES telemetry_raw(id);
  `),
  (db) => db.exec(`
    ALTER TABLE flow_group_settings ADD COLUMN interval_minutes INTEGER NOT NULL DEFAULT 15
      CHECK(typeof(interval_minutes)='integer' AND interval_minutes BETWEEN 1 AND 1440);
    UPDATE flow_group_settings SET interval_minutes=1 WHERE enabled=1;
  `),
  (db) => db.exec(`
    CREATE TABLE dtu_reports (
      raw_id INTEGER PRIMARY KEY REFERENCES telemetry_raw(id), gateway_id TEXT NOT NULL REFERENCES gateways(id),
      observed_at TEXT NOT NULL, boot INTEGER NOT NULL, seq INTEGER NOT NULL,
      data TEXT NOT NULL CHECK(json_valid(data)), UNIQUE(gateway_id,boot,seq)
    );
    CREATE INDEX dtu_latest ON dtu_reports(gateway_id,raw_id DESC);
    CREATE TABLE dtu_commands (
      id TEXT PRIMARY KEY, gateway_id TEXT NOT NULL REFERENCES gateways(id), sensor_id TEXT NOT NULL REFERENCES sensors(id),
      action TEXT NOT NULL CHECK(action IN ('refresh','restart','interval')), minutes INTEGER,
      boot INTEGER NOT NULL, sent_at TEXT NOT NULL, deadline TEXT NOT NULL, state TEXT NOT NULL,
      raw_id INTEGER REFERENCES telemetry_raw(id), finished_at TEXT
    );
    CREATE INDEX dtu_recent ON dtu_commands(gateway_id,sent_at DESC);
    CREATE TABLE dtu_thresholds (
      gateway_id TEXT PRIMARY KEY REFERENCES gateways(id), channel TEXT NOT NULL,
      minimum_mv INTEGER NOT NULL, since_raw_id INTEGER NOT NULL
    );
  `),
  // Additive only. Earlier releases can still use every original table.
  (db) => db.exec(`
    CREATE TABLE sites (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE experiment_sites (
      experiment_id TEXT PRIMARY KEY REFERENCES experiments(id),
      site_id TEXT NOT NULL REFERENCES sites(id)
    );
    CREATE INDEX experiments_by_site ON experiment_sites(site_id);
  `),
  migrateWithdrawal,
  (db) => db.exec(`
    -- Rebuild only the enrollment table to extend its group CHECK. Keep
    -- the flow-only withdrawal view and its immutable profile trigger.
    CREATE TEMP TABLE prior_enrollments AS SELECT gateway_id,sensor_id,state,group_code FROM mqtt_enrollments;
    DROP TABLE mqtt_enrollments;
    CREATE TABLE mqtt_enrollments (
      gateway_id TEXT PRIMARY KEY NOT NULL REFERENCES gateways(id),
      sensor_id TEXT UNIQUE NOT NULL REFERENCES sensors(id),
      state TEXT NOT NULL CHECK(state IN ('pending','issued','existing','failed')),
      group_code TEXT CHECK(group_code IN ('flow','rain'))
    );
    INSERT INTO mqtt_enrollments SELECT * FROM prior_enrollments;
    DROP TABLE prior_enrollments;
    CREATE TABLE rain_group_settings (
      id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      interval_minutes INTEGER NOT NULL CHECK(typeof(interval_minutes)='integer' AND interval_minutes BETWEEN 1 AND 1440)
    );
    INSERT INTO rain_group_settings VALUES (1,0,1);
    ALTER TABLE telemetry_raw ADD COLUMN rain_request TEXT;
  `),
  (db) => db.exec(`
    ALTER TABLE dtu_commands ADD COLUMN snapshot_raw_id INTEGER REFERENCES telemetry_raw(id);
    ALTER TABLE dtu_commands ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE rain_restart_plans (
      gateway_id TEXT PRIMARY KEY REFERENCES gateways(id),
      sensor_id TEXT NOT NULL REFERENCES sensors(id),
      minutes INTEGER NOT NULL CHECK(minutes BETWEEN 60 AND 65535),
      due_at TEXT NOT NULL, last_attempt TEXT, outcome TEXT
    );
  `),
  // List visibility is independent of enrollment, polling and observation ownership.
  (db) => db.exec("ALTER TABLE sensors ADD COLUMN removed_from_list_at TEXT"),
  db => {
    db.exec(`
      ALTER TABLE sensors ADD COLUMN device_code TEXT;
      ALTER TABLE sensors ADD COLUMN station_name TEXT;
      ALTER TABLE sensors ADD COLUMN province TEXT;
      ALTER TABLE sensors ADD COLUMN city TEXT;
      ALTER TABLE sensors ADD COLUMN registration_key TEXT;
      UPDATE sensors SET device_code=id,registration_key=lower(hex(randomblob(16)));
      CREATE UNIQUE INDEX sensor_code ON sensors(device_code);
      CREATE TRIGGER sensor_defaults AFTER INSERT ON sensors BEGIN
        UPDATE sensors SET device_code=coalesce(NEW.device_code,NEW.id),
          registration_key=lower(hex(randomblob(16))) WHERE id=NEW.id;
      END;
      CREATE TABLE device_erasures (
        sensor_id TEXT PRIMARY KEY REFERENCES sensors(id), gateway_id TEXT NOT NULL REFERENCES gateways(id),
        registration_key TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1))
      );
    `);
    protectProfiles(db, true);
  },
];

export function openDatabase(file) {
  if (file !== ":memory:")
    mkdirSync(dirname(resolve(file)), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma("foreign_keys = ON");
    db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
    );
    const applied = new Set(
      db
        .prepare("SELECT version FROM schema_migrations")
        .all()
        .map((row) => row.version),
    );
    migrations.forEach((migration, i) => {
      if (!applied.has(i + 1))
        db.transaction(() => {
          migration(db);
          db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(
            i + 1,
          );
        })();
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
