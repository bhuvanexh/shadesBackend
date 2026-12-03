import { makeWorker } from '../config/bull.js';
import { INSTAGRAM_QUEUE } from '../queues/instagramWatch.queue.js';
import { expirePastDrafts, scanGroup, watchAll } from '../services/instagram/watch.js';

// Instagram watching (Phase 32). One job at a time: AI free tiers allow ~15 reads a minute.
makeWorker(INSTAGRAM_QUEUE, async (job) => {
  if (job.name === 'check-all') {
    const r = await watchAll();
    const drafts = (r.results || []).reduce((n, x) => n + x.drafts, 0);
    console.log(
      `[${INSTAGRAM_QUEUE}] check-all: ${r.skipped || `${r.groups} groups, ${drafts} drafts`}${r.stopped ? ` (stopped: ${r.stopped}; ${r.left} groups wait for the next check)` : ''}`,
    );
    return r;
  }
  if (job.name === 'scan-group') {
    const r = await scanGroup(job.data.groupId, { mode: 'scan' });
    console.log(`[${INSTAGRAM_QUEUE}] scan ${r.group}: ${r.read} read, ${r.drafts} drafts, ${r.errors.length} errors`);
    return r;
  }
  if (job.name === 'expire-drafts') return expirePastDrafts();
  return null;
});
