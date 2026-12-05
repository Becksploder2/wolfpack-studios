CREATE TABLE IF NOT EXISTS orders (
 order_id TEXT PRIMARY KEY, session_hash TEXT NOT NULL, sku TEXT NOT NULL,
 invoice_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('created','paid')),
 capture_id TEXT UNIQUE, created_at INTEGER NOT NULL, paid_at INTEGER, download_until INTEGER,
 CHECK((state='created' AND capture_id IS NULL) OR (state='paid' AND capture_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS orders_session ON orders(session_hash);

-- Additional authenticated devices from emailed recovery links.
CREATE TABLE IF NOT EXISTS recovery_sessions (
 order_id TEXT NOT NULL REFERENCES orders(order_id),
 session_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(order_id, session_hash)
);
CREATE INDEX IF NOT EXISTS recovery_sessions_hash ON recovery_sessions(session_hash);
-- Receipt state contains no buyer email or bearer token.
CREATE TABLE IF NOT EXISTS receipt_delivery (
 order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
 attempted_at INTEGER NOT NULL,
 sent_at INTEGER
);
