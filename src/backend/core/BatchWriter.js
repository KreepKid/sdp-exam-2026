export class BatchWriter {
  constructor({ write, intervalMs = 5000, batchSize = 1000, maxRecords = 20000,
    maxBytes = 64 * 1024 * 1024, onError = () => {} }) {
    Object.assign(this, { write, intervalMs, batchSize, maxRecords, maxBytes, onError });
    this.queue = [];
    this.records = 0;
    this.bytes = 0;
    this.rejected = 0;
    this.failures = 0;
    this.lastFlushAt = null;
    this.inFlight = null;
    this.closed = false;
  }

  start() {
    this.timer ??= setInterval(() => { void this.flush(); }, this.intervalMs);
    this.timer.unref();
  }

  enqueue(record) {
    const bytes = Buffer.byteLength(JSON.stringify(record));
    // Counts include the in-flight batch, so a slow database cannot grow memory forever.
    if (this.closed || this.records >= this.maxRecords || this.bytes + bytes > this.maxBytes) {
      this.rejected += 1;
      return false;
    }
    this.queue.push({ record, bytes });
    this.records += 1;
    this.bytes += bytes;
    return true;
  }

  flush() {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.drain().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async drain() {
    // Work only through the records present at entry; continuous intake cannot starve the loop.
    let remaining = this.queue.length;
    while (remaining > 0) {
      const batch = this.queue.splice(0, Math.min(this.batchSize, remaining));
      try {
        await this.write(batch.map(({ record }) => record));
      } catch {
        this.queue.unshift(...batch);
        this.failures += 1;
        this.onError();
        return false;
      }
      this.records -= batch.length;
      this.bytes -= batch.reduce((sum, item) => sum + item.bytes, 0);
      this.lastFlushAt = new Date().toISOString();
      this.failures = 0;
      remaining -= batch.length;
    }
    return true;
  }

  stats() {
    return { queued: this.records, bytes: this.bytes, rejected: this.rejected,
      consecutiveFailures: this.failures, lastFlushAt: this.lastFlushAt };
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    await this.inFlight;
    // Intake must be stopped first. Failure is reported; accepted records are never silently removed.
    return this.flush();
  }
}
