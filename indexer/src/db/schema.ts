/**
 * Bumped on any change to an existing table; an older database must be rebuilt from the deploy
 * block. A new table is created when the database opens, and fills from its own cursor.
 */
export const SCHEMA_VERSION = 2;

/**
 * Every row that comes from the chain carries the block it came from, so a reorg is undone by
 * deleting every row above the common ancestor. Integers from the chain are stored as decimal
 * text and handled as bigint; SQL never does arithmetic on them.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  number INTEGER PRIMARY KEY,
  hash TEXT NOT NULL,
  parent_hash TEXT NOT NULL,
  time INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pools (
  address TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  registered_at INTEGER NOT NULL,
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS markets (
  address TEXT PRIMARY KEY,
  pool TEXT NOT NULL,
  token TEXT NOT NULL,
  adapter TEXT NOT NULL,
  tier INTEGER NOT NULL,
  creator TEXT NOT NULL,
  max_open_interest TEXT NOT NULL,
  stake TEXT NOT NULL,
  withdrawal_window INTEGER NOT NULL,
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL,
  replaced_by TEXT,
  replaced_block INTEGER,
  wind_down_started_at INTEGER,
  close_expired_opens_at INTEGER,
  wind_down_block INTEGER
);
CREATE INDEX IF NOT EXISTS markets_pool ON markets (pool, block);
CREATE INDEX IF NOT EXISTS markets_adapter ON markets (adapter);

CREATE TABLE IF NOT EXISTS events (
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL,
  market TEXT NOT NULL,
  name TEXT NOT NULL,
  account TEXT,
  account_type TEXT,
  vault_type TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS events_market_name ON events (market, name, block, log_index);
CREATE INDEX IF NOT EXISTS events_account ON events (account, block, log_index);
CREATE INDEX IF NOT EXISTS events_name ON events (name, block, log_index);
CREATE INDEX IF NOT EXISTS events_vault ON events (market, vault_type, block, log_index);

CREATE TABLE IF NOT EXISTS trades (
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL,
  market TEXT NOT NULL,
  account TEXT NOT NULL,
  kind TEXT NOT NULL,
  size_delta TEXT NOT NULL,
  new_size TEXT NOT NULL,
  entry_price TEXT NOT NULL,
  fill_price TEXT NOT NULL,
  notional TEXT NOT NULL,
  realized_pnl TEXT NOT NULL,
  trading_fee TEXT NOT NULL,
  skew_fee TEXT NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS trades_market ON trades (market, block, log_index);
CREATE INDEX IF NOT EXISTS trades_market_time ON trades (market, time);
CREATE INDEX IF NOT EXISTS trades_account ON trades (account, market, block, log_index);

CREATE TABLE IF NOT EXISTS price_updates (
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  market TEXT NOT NULL,
  price_time INTEGER NOT NULL,
  raw_price TEXT NOT NULL,
  price TEXT NOT NULL,
  clamped INTEGER NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS price_updates_market ON price_updates (market, price_time, block, log_index);

CREATE TABLE IF NOT EXISTS market_snapshots (
  market TEXT NOT NULL,
  block INTEGER NOT NULL,
  time INTEGER NOT NULL,
  price TEXT NOT NULL,
  price_time INTEGER NOT NULL,
  price_status INTEGER NOT NULL,
  long_size TEXT NOT NULL,
  short_size TEXT NOT NULL,
  long_funding_index TEXT NOT NULL,
  short_funding_index TEXT NOT NULL,
  funding_rate TEXT,
  backing TEXT NOT NULL,
  creator_stake TEXT NOT NULL,
  lp_assets TEXT NOT NULL,
  total_shares TEXT NOT NULL,
  insurance TEXT NOT NULL,
  insurance_target TEXT,
  bad_debt TEXT NOT NULL,
  nav_for_withdrawal TEXT,
  skew_cap TEXT,
  open_interest_cap TEXT,
  haircut_ratio TEXT,
  PRIMARY KEY (market, block)
);

CREATE TABLE IF NOT EXISTS runes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  token TEXT NOT NULL,
  pool TEXT NOT NULL,
  etcher TEXT NOT NULL,
  amount_per_mint TEXT NOT NULL,
  mint_price TEXT NOT NULL,
  mint_cap TEXT NOT NULL,
  mint_start TEXT NOT NULL,
  mint_end TEXT NOT NULL,
  premine_bps INTEGER NOT NULL,
  max_mints_per_wallet TEXT NOT NULL,
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runes_order ON runes (block, log_index);

CREATE TABLE IF NOT EXISTS rune_events (
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  time INTEGER NOT NULL,
  tx TEXT NOT NULL,
  rune_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  account TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS rune_events_rune ON rune_events (rune_id, name, block, log_index);
CREATE INDEX IF NOT EXISTS rune_events_name ON rune_events (name, block, log_index);

CREATE TABLE IF NOT EXISTS account_snapshots (
  market TEXT NOT NULL,
  account TEXT NOT NULL,
  block INTEGER NOT NULL,
  time INTEGER NOT NULL,
  margin TEXT NOT NULL,
  size TEXT NOT NULL,
  entry_price TEXT NOT NULL,
  PRIMARY KEY (market, account, block)
);
`;

/** Tables whose rows are removed above the common ancestor on a reorg. */
export const BLOCK_TABLES = [
  "blocks",
  "pools",
  "markets",
  "events",
  "trades",
  "price_updates",
  "market_snapshots",
  "account_snapshots",
  "runes",
  "rune_events",
] as const;
