import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const MAP_CENTER = [19.076, 72.8777];
const MIN_RADIUS_KM = 1;
const MAX_RADIUS_KM = 80;

const makeId = () => globalThis.crypto?.randomUUID?.()
  || `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const cleanLabel = (value) => String(value || '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .trim()
  .slice(0, 180);

export default function MetaAdsLocationMap({
  locations,
  onChange,
  selectedId,
  onSelect,
}) {
  const mapHostRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  const onChangeRef = useRef(onChange);
  const locationsRef = useRef(locations);
  const mountedRef = useRef(true);
  const geocodeQueueRef = useRef(Promise.resolve());
  const lastGeocodeAtRef = useRef(0);
  const searchingRef = useRef(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const selected = locations.find((location) => location.id === selectedId) || null;

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  locationsRef.current = locations;

  const queueGeocode = useCallback((url) => {
    const request = geocodeQueueRef.current.then(async () => {
      const wait = Math.max(0, 1100 - (Date.now() - lastGeocodeAtRef.current));
      if (wait) await new Promise((resolve) => window.setTimeout(resolve, wait));
      lastGeocodeAtRef.current = Date.now();
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('Location search is temporarily unavailable. Try clicking the map instead.');
      return response.json();
    });
    geocodeQueueRef.current = request.catch(() => {});
    return request;
  }, []);

  useEffect(() => {
    if (!mapHostRef.current || mapRef.current) return undefined;
    mountedRef.current = true;
    const map = L.map(mapHostRef.current, {
      center: MAP_CENTER,
      zoom: 10,
      zoomControl: false,
      scrollWheelZoom: true,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      maxZoom: 19,
    }).addTo(map);

    const layers = L.featureGroup().addTo(map);
    map.on('click', (event) => {
      if (event.originalEvent?.detail > 1) return;
      if (locationsRef.current.length >= 20) {
        setSearchError('You can add up to 20 locations to one audience.');
        return;
      }
      setSearchError('');
      const id = makeId();
      const next = {
        id,
        label: `Map pin ${event.latlng.lat.toFixed(4)}, ${event.latlng.lng.toFixed(4)}`,
        lat: Number(event.latlng.lat.toFixed(6)),
        lng: Number(event.latlng.lng.toFixed(6)),
        radius_km: 25,
        is_map_pin: true,
      };
      onSelectRef.current(id);
      onChangeRef.current((current) => [...current, next]);
      const reverseParams = new URLSearchParams({
        format: 'jsonv2',
        lat: String(next.lat),
        lon: String(next.lng),
      });
      void queueGeocode(`https://nominatim.openstreetmap.org/reverse?${reverseParams}`)
        .then((result) => {
          if (!mountedRef.current) return;
          const address = result?.address || {};
          const label = cleanLabel(result?.display_name || '')
            .split(',')
            .slice(0, 3)
            .join(',')
            .trim();
          if (!label) return;
          onChangeRef.current((current) => current.map((item) => item.id === id
            ? {
              ...item,
              label,
              country_code: String(address.country_code || '').toUpperCase(),
            }
            : item));
        })
        .catch(() => {});
    });
    mapRef.current = map;
    layersRef.current = layers;

    // Leaflet measures its container; defer once so a newly-mounted panel lays out first.
    requestAnimationFrame(() => map.invalidateSize());
    return () => {
      mountedRef.current = false;
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, [queueGeocode]);

  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers) return;
    layers.clearLayers();
    locations.forEach((location, index) => {
      const active = location.id === selectedId;
      const marker = L.marker([location.lat, location.lng], {
        draggable: true,
        icon: L.divIcon({
          className: 'ma-map-pin-icon',
          html: `<span class="ma-map-pin${active ? ' is-active' : ''}"><span>${index + 1}</span></span>`,
          iconSize: [34, 42],
          iconAnchor: [17, 38],
        }),
        zIndexOffset: active ? 1000 : 0,
      }).addTo(layers);
      const tooltipContent = document.createElement('span');
      tooltipContent.textContent = cleanLabel(location.label);
      marker.bindTooltip(tooltipContent, { direction: 'top', offset: [0, -30] });
      marker.on('click', () => onSelect(location.id));
      marker.on('dragstart', () => onSelect(location.id));
      marker.on('dragend', (event) => {
        const point = event.target.getLatLng();
        onChangeRef.current((current) => current.map((item) => item.id === location.id
          ? {
            ...item,
            lat: Number(point.lat.toFixed(6)),
            lng: Number(point.lng.toFixed(6)),
            ...(item.is_map_pin ? { label: `Map pin ${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}` } : {}),
          }
          : item));
      });
      L.circle([location.lat, location.lng], {
        radius: Math.max(MIN_RADIUS_KM, Math.min(MAX_RADIUS_KM, Number(location.radius_km) || 25)) * 1000,
        color: active ? '#68a9ff' : '#92a8c4',
        weight: active ? 2 : 1,
        opacity: active ? 0.92 : 0.58,
        fillColor: active ? '#398bff' : '#7891b2',
        fillOpacity: active ? 0.15 : 0.09,
        interactive: false,
      }).addTo(layers);
    });
  }, [locations, selectedId, onSelect]);

  useEffect(() => {
    if (!selected || !mapRef.current) return;
    mapRef.current.panTo([selected.lat, selected.lng], { animate: true, duration: 0.25 });
  }, [selected?.id]);

  const removeLocation = useCallback((id) => {
    const next = locations.filter((location) => location.id !== id);
    onChange(next);
    if (selectedId === id) onSelect(next[0]?.id || '');
  }, [locations, onChange, onSelect, selectedId]);

  const updateSelected = (key, value) => {
    if (!selected) return;
    onChange(locations.map((location) => location.id === selected.id
      ? { ...location, [key]: value }
      : location));
  };

  const searchLocation = async (event) => {
    event.preventDefault();
    const search = query.trim();
    if (!search || searchingRef.current || locations.length >= 20) return;
    searchingRef.current = true;
    setSearching(true);
    setSearchError('');
    try {
      const params = new URLSearchParams({ format: 'jsonv2', addressdetails: '1', limit: '1', q: search });
      const results = await queueGeocode(`https://nominatim.openstreetmap.org/search?${params}`);
      const result = results[0];
      const lat = Number(result?.lat);
      const lng = Number(result?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error('No matching place found. Try a nearby city or click directly on the map.');
      }
      const next = {
        id: makeId(),
        label: cleanLabel(result.display_name || search).split(',').slice(0, 3).join(',').trim(),
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        radius_km: 25,
        country_code: String(result.address?.country_code || '').toUpperCase(),
      };
      onChange((prev) => [...(Array.isArray(prev) ? prev : locations), next]);
      onSelect(next.id);
      setQuery('');
      mapRef.current?.setView([lat, lng], Math.max(mapRef.current.getZoom(), 11), { animate: true });
    } catch (error) {
      setSearchError(error.name === 'TimeoutError'
        ? 'Location search took too long. Try again or click directly on the map.'
        : error.message || 'Could not find that location.');
    } finally {
      searchingRef.current = false;
      if (mountedRef.current) setSearching(false);
    }
  };

  return (
    <section className="ma-location-builder" aria-label="Audience locations">
      <div className="ma-location-toolbar">
        <div>
          <strong>Choose audience locations</strong>
          <span>Search for a place or click the map to add a pin. Drag pins to fine-tune them.</span>
        </div>
        <div className="ma-location-search" role="search" aria-label="Audience location search">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                void searchLocation(event);
              }
            }}
            placeholder="Search city, neighborhood, or address"
            aria-label="Search for a location"
            maxLength={180}
          />
          <button type="button" onClick={searchLocation} disabled={searching || !query.trim() || locations.length >= 20}>
            {searching ? 'Searching…' : 'Add location'}
          </button>
        </div>
      </div>

      {searchError ? <p className="ma-location-error" role="alert">{searchError}</p> : null}

      <div className="ma-map-frame">
        <div ref={mapHostRef} className="ma-location-map" role="application" aria-label="Interactive audience location map" />
        {locations.length === 0 ? (
          <div className="ma-map-hint"><span>Click anywhere on the map to drop your first pin</span></div>
        ) : null}
      </div>

      <div className="ma-location-footer">
        <div className="ma-location-list" aria-label="Selected locations">
          {locations.length ? locations.map((location, index) => (
            <div className={`ma-location-chip${selectedId === location.id ? ' is-selected' : ''}`} key={location.id}>
              <button type="button" className="ma-location-select" onClick={() => onSelect(location.id)}>
                <span className="ma-location-index">{index + 1}</span>
                <span className="ma-location-name">{location.label}</span>
                <small>{location.radius_km} km</small>
              </button>
              <button
                type="button"
                className="ma-location-remove"
                onClick={() => removeLocation(location.id)}
                aria-label={`Remove ${location.label}`}
                title="Remove location"
              >×</button>
            </div>
          )) : <p className="ma-location-empty">No areas selected yet. Add a place or drop a pin on the map.</p>}
        </div>

        {selected ? (
          <div className="ma-radius-control">
            <label htmlFor="ma-radius-range">Radius around <b>{selected.label}</b></label>
            <div className="ma-radius-inputs">
              <input
                id="ma-radius-range"
                type="range"
                min={MIN_RADIUS_KM}
                max={MAX_RADIUS_KM}
                step="1"
                value={selected.radius_km}
                onChange={(event) => updateSelected('radius_km', Number(event.target.value))}
                aria-label="Selected location radius in kilometers"
              />
              <input
                type="number"
                min={MIN_RADIUS_KM}
                max={MAX_RADIUS_KM}
                step="1"
                value={selected.radius_km}
                onChange={(event) => {
                  const radius = Number(event.target.value);
                  if (Number.isFinite(radius)) updateSelected('radius_km', Math.max(MIN_RADIUS_KM, Math.min(MAX_RADIUS_KM, radius)));
                }}
                aria-label="Radius in kilometers"
              />
              <span>km</span>
            </div>
          </div>
        ) : null}
      </div>
      <p className="ma-map-attribution">Map data © OpenStreetMap contributors · Map tiles © CARTO. Location search via OpenStreetMap.</p>
    </section>
  );
}
