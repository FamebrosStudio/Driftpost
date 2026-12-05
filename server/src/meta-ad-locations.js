const MAX_LOCATIONS = 20;
const MIN_RADIUS_KM = 1;
const MAX_RADIUS_KM = 80;

export function normalizeMetaAdLocations(input) {
  if (input == null || input === '') return [];
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      throw new Error('Audience locations are invalid. Add the locations again on the map.');
    }
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_LOCATIONS) {
    throw new Error(`Select between 1 and ${MAX_LOCATIONS} audience locations.`);
  }

  return value.map((item) => {
    if (['lat', 'lng'].some((key) => item?.[key] == null || typeof item[key] === 'boolean' || String(item[key]).trim() === '')) {
      throw new Error('A map pin has invalid coordinates. Move the pin and try again.');
    }
    if (item?.radius_km == null || typeof item.radius_km === 'boolean' || String(item.radius_km).trim() === '') {
      throw new Error(`Each location radius must be between ${MIN_RADIUS_KM} and ${MAX_RADIUS_KM} km.`);
    }
    const lat = Number(item?.lat);
    const lng = Number(item?.lng);
    const radius = Number(item?.radius_km);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new Error('A map pin has invalid coordinates. Move the pin and try again.');
    }
    if (!Number.isFinite(radius) || radius < MIN_RADIUS_KM || radius > MAX_RADIUS_KM) {
      throw new Error(`Each location radius must be between ${MIN_RADIUS_KM} and ${MAX_RADIUS_KM} km.`);
    }
    const countryCode = String(item?.country_code || '').trim().toUpperCase();
    return {
      label: String(item?.label || `Map pin ${lat.toFixed(4)}, ${lng.toFixed(4)}`)
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 180),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      radius_km: Math.round(radius),
      country_code: /^[A-Z]{2}$/.test(countryCode) ? countryCode : '',
    };
  });
}

export function toMetaCustomGeoLocations(locations) {
  return {
    custom_locations: locations.map(({ lat, lng, radius_km }) => ({
      latitude: lat,
      longitude: lng,
      radius: radius_km,
      distance_unit: 'kilometer',
    })),
    location_types: ['home', 'recent'],
  };
}
