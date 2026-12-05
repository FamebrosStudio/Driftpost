import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function withIsolatedMemory(run) {
  const root = process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : os.tmpdir();
  await fs.mkdir(root, { recursive: true });
  const fixture = await fs.mkdtemp(path.join(root, 'driftpost-feed-test-'));
  try {
    await fs.cp(new URL('../src/brand-memory/', import.meta.url), path.join(fixture, 'brand-memory'), { recursive: true });
    await fs.writeFile(path.join(fixture, 'package.json'), '{"type":"module"}');
    const memory = await import(pathToFileURL(path.join(fixture, 'brand-memory/index.js')).href);
    return await run(memory);
  } finally {
    await fs.rm(fixture, { recursive: true, force: true });
  }
}

test('feedBrand ignores @handle-only lines when inferring brand name and supports cloud bundle export/hydrate', () => withIsolatedMemory(({
  feedBrand, exportFedBrandsBundle, deleteFedBrand, listFedBrands, hydrateFedBrandsBundle,
}) => {
  const sampleText = [
    '@almas.bridal.gallery',
    'Brand Name: Test Guard Bridal Studio',
    'Category: Bridal Couture',
    'Address: Vakola, Santacruz East, Mumbai',
    'Phone: 9004656157',
    'Instagram: @almas.bridal.gallery',
  ].join('\n');

  const saved = feedBrand({ brandName: '', rawText: sampleText });
  try {
    assert.equal(saved.name, 'Test Guard Bridal Studio');
    assert.notEqual(saved.name, 'almas.bridal.gallery');

    const bundle = exportFedBrandsBundle();
    assert.ok(bundle.customEntries.some((entry) => entry.id === saved.id));
    assert.ok(bundle.deepFiles[`auto-${saved.id}.json`]);

    assert.equal(deleteFedBrand(saved.id), true);
    assert.equal(listFedBrands().some((entry) => entry.id === saved.id), false);

    const restored = hydrateFedBrandsBundle(bundle);
    assert.ok(restored >= 1);
    assert.equal(listFedBrands().some((entry) => entry.id === saved.id), true);
  } finally {
    deleteFedBrand(saved.id);
  }
}));

test('Feed It preserves product, audience, rules, and the approved footer in caption context', () => withIsolatedMemory(({
  feedBrand, exportFedBrandsBundle, deleteFedBrand, hydrateFedBrandsBundle, fullPack, getBrandById,
}) => {
  const sampleText = [
    'Brand Name: Caption Detail Test Studio',
    'Category: Bespoke furniture',
    'Location: Mumbai',
    'Address: Shop 8, Example Road, Mumbai',
    'Phone: 9876543210',
    'Instagram: @captiondetailtest',
    'Language: English',
    'Tone: Refined and approachable',
    'Products / Services & USP: Custom solid-wood dining tables made to order',
    'Target Audience: Homeowners furnishing a new home',
    'Approved Footer:',
    '📍 Shop 8, Example Road, Mumbai',
    '📞 9876543210',
    '💫 Managed by: @famebrosstudio',
    'Hashtags: #CaptionDetailTest #MumbaiFurniture',
    'SEO Keywords: custom dining table, solid wood furniture',
    "Strict Rules / Do's & Don'ts: Never claim a wood species unless it is confirmed for the item.",
  ].join('\n');
  const saved = feedBrand({ rawText: sampleText });
  try {
    const bundle = exportFedBrandsBundle();
    assert.ok(bundle.deepFiles[`auto-${saved.id}.json`]);
    assert.equal(deleteFedBrand(saved.id), true);
    assert.ok(hydrateFedBrandsBundle(bundle) >= 1);
    const prompt = fullPack(getBrandById(saved.id));
    assert.match(prompt, /Custom solid-wood dining tables made to order/);
    assert.match(prompt, /Homeowners furnishing a new home/);
    assert.match(prompt, /Never claim a wood species unless it is confirmed/);
    assert.deepEqual(saved.footer, [
      '📍 Shop 8, Example Road, Mumbai',
      '📞 9876543210',
      '💫 Managed by: @famebrosstudio',
    ]);
    assert.ok(!saved.footer.some((line) => /\[Confirmed (?:Address|Phone)\]/i.test(line)));
  } finally {
    deleteFedBrand(saved.id);
  }
}));
