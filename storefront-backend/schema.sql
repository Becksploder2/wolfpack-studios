CREATE TABLE IF NOT EXISTS orders (
 order_id TEXT PRIMARY KEY, session_hash TEXT NOT NULL, sku TEXT NOT NULL,
 invoice_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('created','paid')),
 capture_id TEXT UNIQUE, created_at INTEGER NOT NULL, paid_at INTEGER, download_until INTEGER,
 CHECK((state='created' AND capture_id IS NULL) OR (state='paid' AND capture_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS orders_session ON orders(session_hash);
