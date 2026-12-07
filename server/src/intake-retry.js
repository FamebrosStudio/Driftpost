const fail = (message, status = 409, code = 'RETRY_BLOCKED') => {
  throw new Error(message, { cause: { status, code } });
};
export function classifyRetryDestinations(rows) {
  const retryable = [], uncertain = [], skipped = [];
  for (const row of rows || []) {
    if (row.status !== 'failed' || row.result_url || row.body?.approval_status === 'pending') {
      skipped.push(row);
      continue;
    }
    retryable.push(row);
    if (/timed?\s*out|timeout|interrupted|restart|unknown|unverified|accepted|network|connection reset|platform response/i.test(row.error || '')) uncertain.push(row);
  }
  return { retryable, uncertain, skipped };
}

export async function retryIntakeJob(supabase, userId, jobId, { confirmedUncertain = false } = {}) {
  const { data: job, error } = await supabase.from('google_drive_video_jobs').select('*')
    .eq('id', jobId).eq('owner_user_id', userId).maybeSingle();
  if (error) fail('Could not load this publishing job.', 503);
  if (!job) return fail('Publishing job not found.', 404);
  if (!['failed', 'partial'].includes(job.status)) fail('This job is already active, finished, or stopped. Refresh its status.');
  if (job.result?.review_decision?.action === 'stopped') fail('This job was explicitly stopped. Create a new reviewed request instead of retrying it.');
  if (!['send', 'stopped'].includes(job.result?.review_decision?.action)
    && (job.result?.review || job.result?.brand_reviews?.length)) fail('Resolve this suspected file in Video review before publishing.', 409, 'REVIEW_REQUIRED');
  const { data: rows, error: rowError } = await supabase.from('scheduled_posts').select('id, platform, status, result_url, error, body')
    .eq('user_id', userId).contains('body', { google_drive_intake_job_id: job.id });
  if (rowError) fail('Could not safely verify destination outcomes; nothing was retried.', 503);
  if (!rows) return fail('Destination status is unavailable; nothing was retried.', 503);
  const { retryable, uncertain, skipped } = classifyRetryDestinations(rows);
  if (uncertain.length && !confirmedUncertain) fail('Some platform responses were interrupted. Check these accounts for an existing post before retrying to avoid duplicates.', 409, 'CHECK_PLATFORM_FIRST');
  if (rows.length && !retryable.length) fail('No confirmed failed destinations can be retried. Published, active, cancelled, and pending-review destinations are unchanged.');
  if (!rows.length && job.status === 'partial') fail('The original destination records are unavailable. Check the platform before uploading again.');
  const now = new Date().toISOString();
  // Claim the parent before any child update. The intake worker only claims
  // queued jobs, and outcome reconciliation only touches publishing jobs.
  const { data: claimed, error: claimError } = await supabase.from('google_drive_video_jobs')
    .update({ status: rows.length ? 'processing' : 'queued', error: null, updated_at: now })
    .eq('id', job.id).eq('owner_user_id', userId).eq('status', job.status).eq('updated_at', job.updated_at).select('id').maybeSingle();
  if (claimError) fail('Could not claim this retry.', 503);
  if (!claimed) fail('The job changed while requesting a retry. Refresh before trying again.');
  if (!rows.length) return { ok: true, status: 'queued', retried: 0, preparation_retried: true, preserved: 0 };
  const { data: changed, error: retryError } = await supabase.from('scheduled_posts')
    .update({ status: 'scheduled', scheduled_at: now, error: null, updated_at: now })
    .eq('user_id', userId).in('id', retryable.map((row) => row.id)).eq('status', 'failed').is('result_url', null).select('id');
  if (retryError) {
    // Do not repeat an uncertain write; reconciliation sees the original IDs.
    await supabase.from('google_drive_video_jobs').update({
      status: 'publishing', result: { ...(job.result || {}), destinations: rows.map(({ id, platform }) => ({ id, platform })) },
      updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('owner_user_id', userId).eq('status', 'processing');
    fail('Retry outcome could not be verified. Refresh status; do not submit another upload.', 503);
  }
  const count = changed?.length || 0;
  const { error: finishError } = await supabase.from('google_drive_video_jobs').update({
    status: 'publishing', error: null,
    result: { ...(job.result || {}), destinations: rows.map(({ id, platform }) => ({ id, platform })),
      last_retry_at: now, progress: { stage: 'publishing', detail: `Retrying ${count} failed destination(s); successful destinations are preserved.`, percent: 90 } },
    updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('owner_user_id', userId).eq('status', 'processing');
  if (finishError) fail('Destinations were queued but the inbox could not be updated. Refresh; do not upload again.', 503);
  return { ok: true, status: 'publishing', retried: count, preserved: skipped.length };
}


