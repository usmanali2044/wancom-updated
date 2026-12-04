import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { CoverageLocationSearch } from './CoverageLocationSearch.jsx';

const mapTilerKey = import.meta.env.VITE_MAPTILER_KEY;
const tileUrl = mapTilerKey
  ? `https://api.maptiler.com/maps/streets-v4/{z}/{x}/{y}.png?key=${encodeURIComponent(mapTilerKey)}`
  : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const osmAttribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const attribution = mapTilerKey ? `© <a href="https://www.maptiler.com/copyright/">MapTiler</a> · ${osmAttribution}` : osmAttribution;

export default function LeafletCoverageMap({ center, radiusMeters, pin, onChange, circleAtPin = false, label, searchCity }) {
  const element = useRef(null);
  const mapRef = useRef(null);
  const [tileError, setTileError] = useState(false);
  const [latitude, longitude] = center;
  const pinLat = pin?.latitude;
  const pinLng = pin?.longitude;
  const interactive = Boolean(onChange);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  useEffect(() => {
    const map = L.map(element.current, { scrollWheelZoom: false }).setView([latitude, longitude], 16);
    mapRef.current = map;
    const tiles = L.tileLayer(tileUrl, { attribution, maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin' });
    tiles.on('tileerror', () => setTileError(true));
    tiles.addTo(map);
    if (interactive) {
      map.on('click', ({ latlng }) => onChangeRef.current?.({
        latitude: Number(latlng.lat.toFixed(6)), longitude: Number(latlng.wrap().lng.toFixed(6)),
      }));
    }
    return () => { mapRef.current = null; map.remove(); };
  }, [latitude, longitude, interactive]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || circleAtPin || !radiusMeters) return;
    const bounds = L.latLng(latitude, longitude).toBounds(radiusMeters * 2);
    map.fitBounds(bounds, { padding: [20, 20], maxZoom: 17, animate: false });
  }, [latitude, longitude, radiusMeters, circleAtPin]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layers = L.layerGroup().addTo(map);
    const hasPin = Number.isFinite(pinLat) && Number.isFinite(pinLng);
    const boundaryCenter = circleAtPin ? (hasPin ? [pinLat, pinLng] : null) : [latitude, longitude];
    if (boundaryCenter && radiusMeters > 0) {
      L.circle(boundaryCenter, { radius: radiusMeters, color: '#157456', weight: 2, fillOpacity: .17, interactive: false }).addTo(layers);
    }
    if (hasPin) {
      L.circleMarker([pinLat, pinLng], { radius: 8, color: '#fff', weight: 3, fillColor: '#007f58', fillOpacity: 1, interactive: false }).addTo(layers);
      if (!map.getBounds().contains([pinLat, pinLng])) map.panTo([pinLat, pinLng], { animate: false });
    }
    return () => layers.remove();
  }, [latitude, longitude, pinLat, pinLng, radiusMeters, circleAtPin]);

  return <div className="coverage-map-field">
    {searchCity && interactive && <CoverageLocationSearch city={searchCity} onSelect={({ latitude, longitude }) => {
      mapRef.current?.setView([latitude, longitude], 16, { animate: false });
      onChangeRef.current?.({ latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) });
    }}/>}
    <div className="coverage-map-canvas" ref={element} role="region" aria-label={label}/>
    {tileError ? <small role="status">Some map tiles could not load. Use the coordinate fields if needed.</small> : null}
  </div>;
}
