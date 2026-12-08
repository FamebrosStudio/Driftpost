import test from 'node:test';
import assert from 'node:assert/strict';
import { driveJobPresentation } from '../../src/workspace/drive-job-presentation.js';

test('scheduled destinations display Scheduled instead of a stuck publishing percentage', () => {
  const view = driveJobPresentation({
    status: 'publishing',
    result: {
      progress: {
        stage: 'publishing',
        percent: 90,
        destinations: [
          { platform: 'instagram', status: 'scheduled' },
          { platform: 'facebook', status: 'scheduled' },
        ],
      },
    },
  });
  assert.deepEqual(view, {
    status: 'scheduled',
    percent: 100,
    detail: 'Scheduled · waiting for publish time.',
  });
});

test('a mixture of scheduled and actively publishing destinations stays in progress', () => {
  const view = driveJobPresentation({
    status: 'publishing',
    result: {
      progress: {
        percent: 94,
        destinations: [
          { platform: 'instagram', status: 'scheduled' },
          { platform: 'facebook', status: 'publishing' },
        ],
      },
    },
  });
  assert.equal(view.status, 'publishing');
  assert.equal(view.percent, 94);
});

test('completed jobs keep their final published status and full progress', () => {
  const view = driveJobPresentation({
    status: 'completed',
    result: { progress: { stage: 'completed', percent: 100, detail: 'Published successfully.' } },
  });
  assert.equal(view.status, 'completed');
  assert.equal(view.percent, 100);
  assert.equal(view.detail, 'Published successfully.');
});
