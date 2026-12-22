-- Support for the API: ownership, idempotent client writes, abuse limits, query indexes.

-- Who created the address (anonymous device id until real auth lands in M4).
ALTER TABLE address ADD COLUMN created_by TEXT;

-- Client-generated id so a retried upload of the same evidence does nothing.
ALTER TABLE address_event ADD COLUMN client_event_id TEXT;
CREATE UNIQUE INDEX idx_event_client_id
  ON address_event(client_event_id) WHERE client_event_id IS NOT NULL;

-- One attestation per actor per address.
CREATE UNIQUE INDEX idx_event_one_attestation
  ON address_event(address_id, actor_id) WHERE signal = 'attestation';

-- "Nearby" uses a lat/lng bounding box first, then an exact distance check in code.
CREATE INDEX idx_address_position ON address(lat, lng);

-- Duplicate detection at capture time.
CREATE INDEX idx_address_formatted ON address(class_id, lower(formatted));
