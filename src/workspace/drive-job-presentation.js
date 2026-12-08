const TERMINAL_JOB_STATES = new Set(['completed', 'partial', 'failed', 'stopped']);

export function driveJobPresentation(job = {}) {
  const progress = job.result?.progress || {};
  const destinations = Array.isArray(progress.destinations) ? progress.destinations : [];
  const scheduled = job.status === 'publishing'
    && destinations.length > 0
    && destinations.every((destination) => destination?.status === 'scheduled');

  if (scheduled) {
    return {
      status: 'scheduled',
      percent: 100,
      detail: 'Scheduled · waiting for publish time.',
    };
  }

  const reportedPercent = Number(progress.percent);
  const percent = Number.isFinite(reportedPercent) && reportedPercent > 0
    ? Math.min(100, reportedPercent)
    : job.status === 'queued' ? 10
      : job.status === 'processing' ? 45
        : job.status === 'publishing' ? 92
          : TERMINAL_JOB_STATES.has(job.status) ? 100
            : 15;

  return {
    status: String(job.status || 'queued').toLowerCase(),
    percent,
    detail: String(progress.detail || ''),
  };
}
