// Trusted extensions publish snapshots over Pi's event bus; no credentials,
// provider names, network I/O or global mutable module state are required.
export const routerQuotaEvent = 'workbench:router-quota';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const time = value => Number.isSafeInteger(value) && value >= 0;
const amount = value => Number.isFinite(value) && value >= 0;
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value);
const fields = (value, allowed) => record(value) && Object.keys(value).every(key => allowed.includes(key));

export function validateQuotaSnapshot(snapshot) {
  if (!fields(snapshot, ['observedAt', 'expiresAt', 'meters']) || !time(snapshot.observedAt) || !time(snapshot.expiresAt) || snapshot.expiresAt <= snapshot.observedAt ||
      !Array.isArray(snapshot.meters) || !snapshot.meters.length || snapshot.meters.length > 32) throw new Error('Invalid quota snapshot.');
  const ids = new Set();
  for (const meter of snapshot.meters) {
    if (!fields(meter, ['id', 'used', 'limit', 'unit', 'resetsAt']) || !identifier(meter.id) || ids.has(meter.id) || !identifier(meter.unit) ||
        !amount(meter.used) || !amount(meter.limit) || (Object.hasOwn(meter, 'resetsAt') && (!time(meter.resetsAt) || meter.resetsAt <= snapshot.observedAt))) throw new Error('Invalid quota meter.');
    ids.add(meter.id);
  }
  return structuredClone(snapshot);
}

export function quotaSnapshotStatus(snapshot, now = Date.now()) {
  if (!snapshot) return { status: 'unknown', reason: 'missing' };
  try { snapshot = validateQuotaSnapshot(snapshot); }
  catch { return { status: 'unknown', reason: 'invalid' }; }
  if (snapshot.observedAt > now) return { status: 'unknown', reason: 'future' };
  if (snapshot.expiresAt <= now) return { status: 'unknown', reason: 'stale' };
  const currentMeters = snapshot.meters.filter(meter => meter.resetsAt === undefined || meter.resetsAt > now);
  const exhausted = currentMeters.some(meter => meter.used >= meter.limit);
  // An elapsed short window must not hide a still-current monthly exhaustion.
  if (!exhausted && currentMeters.length !== snapshot.meters.length) return { status: 'unknown', reason: 'stale' };
  return {
    status: exhausted ? 'exhausted' : 'available', reason: exhausted ? 'limit-reached' : 'fresh',
    observedAt: snapshot.observedAt, expiresAt: snapshot.expiresAt,
    // Never sum different native units. The most consumed window is diagnostic only.
    maxUsedFraction: Math.max(...currentMeters.map(meter => meter.limit === 0 ? 1 : Math.min(meter.used / meter.limit, 1))),
  };
}

export function createQuotaStore(clock = Date.now) {
  const snapshots = new Map();
  return {
    get: group => snapshots.has(group) ? structuredClone(snapshots.get(group)) : undefined,
    receive(request) {
      if (!record(request)) return;
      let preservePrevious = false;
      try {
        if (!identifier(request.group)) throw new Error('Invalid quota group.');
        if (request.snapshot === null) snapshots.delete(request.group);
        else {
          const snapshot = validateQuotaSnapshot(request.snapshot);
          const now = clock();
          if (snapshot.observedAt > now) {
            preservePrevious = true;
            throw new Error('Quota observation is in the future.');
          }
          const previous = snapshots.get(request.group);
          if (previous && snapshot.observedAt < previous.observedAt) {
            preservePrevious = true;
            throw new Error('Quota snapshot is older than stored observation.');
          }
          if (!previous && snapshots.size >= 256) {
            for (const [group, stored] of snapshots) if (stored.expiresAt <= now) snapshots.delete(group);
            if (snapshots.size >= 256) throw new Error('Quota snapshot store is full.');
          }
          snapshots.set(request.group, snapshot);
        }
        request.accepted = true;
      } catch {
        // Bad updates invalidate old data so a prior available reading cannot survive
        // a malformed exhaustion update. Consumers apply their unknown-data policy.
        if (!preservePrevious && identifier(request.group)) snapshots.delete(request.group);
        request.error = 'Quota update rejected; publish a valid current snapshot.';
      }
    },
  };
}

export function publishRouterQuota(pi, group, snapshot) {
  const request = { group, snapshot, accepted: false, error: null };
  pi.events.emit(routerQuotaEvent, request);
  if (request.error) throw new Error(request.error);
  if (!request.accepted) throw new Error('Router quota update unconfirmed; enable the Workbench model-router extension.');
}
