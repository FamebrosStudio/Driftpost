import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Meta Ads chat offers image/video attachment and hands the file to the ad setup', async () => {
  const dock = await readFile(new URL('../../src/workspace/AssistantDock.jsx', import.meta.url), 'utf8');
  const panel = await readFile(new URL('../../src/workspace/MetaAdsAutomationPanel.jsx', import.meta.url), 'utf8');
  assert.match(dock, /accept="image\/\*,\s*video\/\*"/);
  assert.match(dock, /Attach photo\/video/);
  assert.match(dock, /onMediaAttach/);
  assert.match(dock, /uploaded_media: \{ name: mediaFile\.name, type: mediaFile\.type, size: mediaFile\.size \}/);
  assert.match(dock, /!draft\.trim\(\) && !attachedMedia/);
  assert.match(panel, /onMediaAttach=\{\(file\) => \{ setMediaSource\('upload'\); handleFilePick\(file\); \}\}/);
});
