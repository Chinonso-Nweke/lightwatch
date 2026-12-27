const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false },
  max: 8,
});

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS lw_areas (
      id SERIAL PRIMARY KEY,
      state TEXT NOT NULL,
      city TEXT NOT NULL,
      name TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS lw_reports (
      id BIGSERIAL PRIMARY KEY,
      area_id INT NOT NULL REFERENCES lw_areas(id) ON DELETE CASCADE,
      device TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('on','off')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE lw_reports ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
    CREATE INDEX IF NOT EXISTS lw_reports_area_time ON lw_reports (area_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS lw_reports_device_time ON lw_reports (device, created_at DESC);
    CREATE TABLE IF NOT EXISTS lw_follows (
      device TEXT NOT NULL,
      area_id INT NOT NULL REFERENCES lw_areas(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (device, area_id)
    );
    CREATE TABLE IF NOT EXISTS lw_gen_logs (
      id SERIAL PRIMARY KEY,
      device TEXT NOT NULL,
      day DATE NOT NULL,
      hours NUMERIC(5,2) NOT NULL CHECK (hours >= 0 AND hours <= 24),
      litres NUMERIC(6,2) NOT NULL CHECK (litres >= 0 AND litres <= 500),
      price_per_litre NUMERIC(8,2) NOT NULL CHECK (price_per_litre >= 0 AND price_per_litre <= 100000),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS lw_gen_logs_device_day ON lw_gen_logs (device, day DESC);
  `);
}

module.exports = { pool, init };
