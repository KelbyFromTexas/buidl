import { ServiceError, assertId, canonicalJson, jsonCopy, limit, plainRecord } from './data.mjs';

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

/** Bounded local job queue. Idempotency lasts for the lifetime of this service (not across restarts). */
export function createJobService({ run, concurrency, maxJobs, maxBytes, maxWaiters } = {}) {
  if (typeof run !== 'function') throw new ServiceError('invalid_service', 'A trusted local mock job handler is required');
  const slots = limit(concurrency, 'concurrency', 2, 16);
  const capacity = limit(maxJobs, 'maxJobs', 256, 4096);
  const bytes = limit(maxBytes, 'maxBytes', 64 * 1024);
  const waiterLimit = limit(maxWaiters, 'maxWaiters', 64, 1024);
  const jobs = new Map(), byKey = new Map();
  const queue = [];
  let sequence = 0, active = 0, closed = false;

  const view = record => ({
    id: record.id, ownerId: record.ownerId, roomId: record.roomId, operation: record.operation,
    status: record.status, result: record.result === null ? null : jsonCopy(record.result, { maxBytes: bytes }),
    error: record.error,
  });
  function resolveOwned(ownerId, id) {
    assertId(ownerId, 'ownerId');
    const record = jobs.get(assertId(id, 'job ID'));
    return record?.ownerId === ownerId ? record : null;
  }
  function finish(record, status, result = null, error = null) {
    if (TERMINAL.has(record.status)) return false;
    record.status = status;
    record.result = result;
    record.error = error;
    for (const complete of record.waiters) complete(view(record));
    record.waiters.clear();
    return true;
  }
  async function execute(record) {
    try {
      record.controller.signal.throwIfAborted();
      const result = await run(Object.freeze({
        id: record.id, ownerId: record.ownerId, roomId: record.roomId, operation: record.operation,
        signal: record.controller.signal,
      }), jsonCopy(record.input, { maxBytes: bytes }));
      record.controller.signal.throwIfAborted();
      finish(record, 'succeeded', jsonCopy(result, { maxBytes: bytes }));
    } catch (error) {
      if (record.controller.signal.aborted) finish(record, 'cancelled');
      else finish(record, 'failed', null, error instanceof ServiceError ? error.code : 'job_failed');
    } finally {
      active--;
      drain();
    }
  }
  function drain() {
    while (!closed && active < slots && queue.length) {
      const record = queue.shift();
      if (record.status !== 'queued') continue;
      record.status = 'running';
      active++;
      // The slot stays occupied until the underlying handler exits, even after cancellation.
      void execute(record);
    }
  }
  function cancel(record) {
    if (finish(record, 'cancelled')) {
      record.controller.abort(new ServiceError('cancelled', 'Local job was cancelled'));
      if (queue.includes(record)) queue.splice(queue.indexOf(record), 1);
    }
    return view(record);
  }

  return Object.freeze({
    mode: 'local-demo',
    submit(request) {
      if (closed) throw new ServiceError('service_closed', 'Local job service is closed');
      if (!plainRecord(request)) throw new ServiceError('invalid_job', 'Job request must be an object');
      const ownerId = assertId(request.ownerId, 'ownerId');
      const roomId = request.roomId === undefined || request.roomId === null ? null : assertId(request.roomId, 'roomId');
      const operation = assertId(request.operation, 'operation ID');
      const idempotencyKey = assertId(request.idempotencyKey, 'idempotency key');
      const input = jsonCopy(request.input, { maxBytes: bytes });
      const signature = canonicalJson({ roomId, operation, input });
      const key = JSON.stringify([ownerId, idempotencyKey]);
      const existing = byKey.get(key);
      if (existing) {
        if (existing.signature !== signature) throw new ServiceError('idempotency_conflict', 'The job key was already used with another request');
        return view(existing);
      }
      // Keep terminal keys until shutdown rather than re-running completed requests after eviction.
      if (jobs.size >= capacity) throw new ServiceError('job_limit', 'Local job capacity reached');
      const record = {
        id: `job-${++sequence}`, ownerId, roomId, operation, signature, input,
        status: 'queued', result: null, error: null, controller: new AbortController(), waiters: new Set(),
      };
      jobs.set(record.id, record);
      byKey.set(key, record);
      queue.push(record);
      queueMicrotask(drain);
      return view(record);
    },
    get(ownerId, id) { const record = resolveOwned(ownerId, id); return record ? view(record) : null; },
    cancel(ownerId, id) { const record = resolveOwned(ownerId, id); return record ? cancel(record) : null; },
    async wait(ownerId, id) {
      const record = resolveOwned(ownerId, id);
      if (!record) return null;
      if (TERMINAL.has(record.status)) return view(record);
      if (record.waiters.size >= waiterLimit) throw new ServiceError('waiter_limit', 'Local job waiter limit reached');
      return new Promise(resolve => record.waiters.add(resolve));
    },
    close() {
      closed = true;
      for (const record of jobs.values()) if (!TERMINAL.has(record.status)) cancel(record);
      queue.length = 0;
    },
  });
}
