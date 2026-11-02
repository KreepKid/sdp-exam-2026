// Bounded, replacement-based snapshot cache. History belongs in PostgreSQL.
export class LatestCache {
  constructor(maxEntries = 2000, maxBytes = 8 * 1024 * 1024) {
    Object.assign(this, { maxEntries, maxBytes });
    this.entries = new Map();
    this.bytes = 0;
  }

  delete(key) {
    this.bytes -= this.entries.get(key)?.bytes ?? 0;
    this.entries.delete(key);
  }

  set(key, value) {
    this.delete(key);
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > this.maxBytes) return;
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) {
      this.delete(this.entries.keys().next().value);
    }
  }

  values() { return [...this.entries.values()].map(({ value }) => value); }
}
