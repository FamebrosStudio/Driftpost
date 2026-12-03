import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMetaAdLocations, toMetaCustomGeoLocations } from '../src/meta-ad-locations.js';

test('normalizes several map pins and radius values for storage', () => {
  const locations = normalizeMetaAdLocations(JSON.stringify([
    { label: 'Mumbai, India', lat: 19.07612349, lng: 72.87771234, radius_km: 15, country_code: 'in' },
    { label: 'Pune, India', lat: 18.5204, lng: 73.8567, radius_km: 35 },
  ]));
  assert.deepEqual(locations, [
    { label: 'Mumbai, India', lat: 19.076123, lng: 72.877712, radius_km: 15, country_code: 'IN' },
    { label: 'Pune, India', lat: 18.5204, lng: 73.8567, radius_km: 35, country_code: '' },
  ]);
});

test('rejects malformed coordinates, radii, and excessive locations', () => {
  assert.throws(() => normalizeMetaAdLocations('{bad json'), /Audience locations are invalid/);
  assert.throws(() => normalizeMetaAdLocations([{ lat: 91, lng: 0, radius_km: 25 }]), /invalid coordinates/);
  assert.throws(() => normalizeMetaAdLocations([{ lat: 0, lng: 0, radius_km: 81 }]), /between 1 and 80 km/);
  assert.throws(() => normalizeMetaAdLocations(Array.from({ length: 21 }, () => ({ lat: 0, lng: 0, radius_km: 25 }))), /between 1 and 20/);
});

test('converts every selected radius into Meta custom-location targeting', () => {
  const locations = normalizeMetaAdLocations([
    { label: 'Mumbai', lat: 19.076, lng: 72.8777, radius_km: 10 },
    { label: 'Pune', lat: 18.5204, lng: 73.8567, radius_km: 25 },
  ]);
  assert.deepEqual(toMetaCustomGeoLocations(locations), {
    custom_locations: [
      { latitude: 19.076, longitude: 72.8777, radius: 10, distance_unit: 'kilometer' },
      { latitude: 18.5204, longitude: 73.8567, radius: 25, distance_unit: 'kilometer' },
    ],
    location_types: ['home', 'recent'],
  });
});
