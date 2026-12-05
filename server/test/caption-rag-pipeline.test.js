import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

test('all saved brands reach the provider and canonical assembly, including a brand-only Reshine brief', async () => {
  // Generation records usage locally. Isolate the complete source/data tree so
  // this regression never writes to the developer's profiles or learning data.
  const tempRoot = process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : os.tmpdir();
  await fs.mkdir(tempRoot, { recursive: true });
  const fixture = await fs.mkdtemp(path.join(tempRoot, 'driftpost-caption-rag-'));
  const previousFetch = globalThis.fetch;
  const previousEnv = { AI_PROVIDER: process.env.AI_PROVIDER, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  try {
    await fs.cp(new URL('../src/', import.meta.url), path.join(fixture, 'src'), { recursive: true });
    await fs.writeFile(path.join(fixture, 'package.json'), '{"type":"module"}');
    const memory = await import(pathToFileURL(path.join(fixture, 'src/brand-memory/index.js')).href);
    const { generateCaptions } = await import(pathToFileURL(path.join(fixture, 'src/ai.js')).href);
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = 'test-key-not-real';
    let expectedBrand;
    let receivedSystem = '';
    globalThis.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      receivedSystem = request.messages[0].content;
      if (expectedBrand) {
        assert.ok(receivedSystem.includes(`ID: ${expectedBrand.id}`), expectedBrand.id);
        assert.ok(receivedSystem.includes(memory.fullPack(expectedBrand)), `${expectedBrand.id}: complete RAG reaches provider`);
      } else {
        assert.doesNotMatch(receivedSystem, /BRAND LOCK|99604 01016|Founder and Cosmetologist/);
      }
      return { ok: true, text: async () => JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          instagram: { caption: 'A closer look at the work behind this business.\n\nConsultation and skin analysis guide the discussion.', hashtags: ['ReshineClinic'], keywords: ['skin clinic Powai'] },
          facebook: { message: 'Before choosing a treatment, ask about the assessment process. A consultation helps frame that discussion.' },
          youtube: { title: 'Consultation and skin analysis', description: 'This video introduces the consultation process. Learn which questions to raise during a skin assessment.', tags: [] },
          x: { text: 'Start with questions, not assumptions. Ask about consultation and skin analysis.' },
        }) } }], usage: {},
      }) };
    };
    for (const brand of memory.loadBrands()) {
      expectedBrand = brand;
      for (const platform of ['instagram', 'facebook', 'youtube', 'x']) {
        const result = await generateCaptions(brand.name, {
          allowPrivateBrandData: true, brandId: brand.id, only: platform,
        });
        assert.equal(result.brand_id, brand.id);
        assert.deepEqual(Object.keys(result.captions), [platform], 'unrequested platform drafts cannot enter caption memory');
        assert.equal(result.brandContext.status, 'loaded');
        assert.equal(result.brandContext.profile, memory.getDeepForCompact(brand) ? 'deep' : memory.getFullBrand(brand.id) ? 'full' : 'compact');
        const deep = memory.getDeepForCompact(brand);
        const footer = memory.deepFooter(deep).length ? memory.deepFooter(deep) : memory.getFullBrand(brand.id)?.footer_lines || brand.footer || [];
        if (platform !== 'x') {
          const field = { instagram: 'caption', facebook: 'message', youtube: 'description' }[platform];
          for (const line of footer) assert.ok(result.captions[platform][field].includes(line), `${brand.id}/${platform}: approved footer preserved`);
        }
      }
    }
    expectedBrand = memory.getBrandById('reshine_clinic');
    const reshine = await generateCaptions('reshine clinic', { allowPrivateBrandData: true, only: 'instagram' });
    assert.equal(reshine.brand_id, 'reshine_clinic');
    assert.equal(reshine.brandContext.source, 'brief');
    assert.match(receivedSystem, /Consultation and skin analysis/);
    assert.match(receivedSystem, /SHORT, WITH A SAVED BRAND PROFILE/);
    assert.doesNotMatch(receivedSystem, /GOOD PROMPT = GOOD CAPTION/);
    assert.match(reshine.captions.instagram.caption, /99604 01016/);
    assert.match(reshine.captions.instagram.caption, /\[.*(?:clinic|Clinic|skin)/);
    assert.doesNotMatch(reshine.captions.instagram.caption, /₹499|₹999|guaranteed results/);
    const selected = await generateCaptions('reshine clinic', { allowPrivateBrandData: true, platforms: ['instagram', 'facebook'] });
    assert.deepEqual(Object.keys(selected.captions), ['instagram', 'facebook']);
    memory.updateSavedCaptionData('reshine_clinic', { tone: 'Clear and reassuring' });
    expectedBrand = memory.getBrandById('reshine_clinic');
    const edited = await generateCaptions('reshine clinic', { allowPrivateBrandData: true, only: 'instagram' });
    assert.match(receivedSystem, /Consultation and skin analysis/);
    assert.match(receivedSystem, /Never diagnose|Do not diagnose/i);
    assert.match(edited.captions.instagram.caption, /99604 01016/);
    assert.match(edited.captions.instagram.caption, /\[.*(?:clinic|Clinic|skin)/);
    memory.updateSavedCaptionData('reshine_clinic', { footer: [], kw: [], hashtags: [] });
    expectedBrand = memory.getBrandById('reshine_clinic');
    const cleared = await generateCaptions('reshine clinic', { allowPrivateBrandData: true, only: 'instagram' });
    assert.match(receivedSystem, /Consultation and skin analysis/);
    assert.doesNotMatch(cleared.captions.instagram.caption, /99604 01016|Managed by|#|\[/);
    expectedBrand = null;
    const publicCaption = await generateCaptions('reshine clinic', { brandId: 'reshine_clinic', only: 'instagram' });
    assert.equal(publicCaption.brandContext.status, 'unbranded');
    assert.doesNotMatch(publicCaption.captions.instagram.caption, /99604 01016|Managed by|\[/);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await fs.rm(fixture, { recursive: true, force: true });
  }
});
