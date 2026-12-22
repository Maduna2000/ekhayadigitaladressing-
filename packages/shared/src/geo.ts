export interface LatLng {
  lat: number;
  lng: number;
}

/** Bounding range of Eswatini; matches the CHECK constraints on address.lat / address.lng. */
export const ESWATINI = { latMin: -27.5, latMax: -25.5, lngMin: 30.5, lngMax: 32.5 } as const;

export function inEswatini(lat: number, lng: number): boolean {
  return lat >= ESWATINI.latMin && lat <= ESWATINI.latMax && lng >= ESWATINI.lngMin && lng <= ESWATINI.lngMax;
}

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Lat/lng bounding box around a point, for an indexed first pass before the exact distance check. */
export function boundingBox(center: LatLng, radiusM: number) {
  const dLat = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.01, Math.cos(rad(center.lat)));
  return {
    latMin: center.lat - dLat,
    latMax: center.lat + dLat,
    lngMin: center.lng - dLng,
    lngMax: center.lng + dLng,
  };
}

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export function geohashEncode(lat: number, lng: number, precision = 9): string {
  let latLo = -90, latHi = 90, lngLo = -180, lngHi = 180;
  let hash = "";
  let bits = 0;
  let bit = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngLo + lngHi) / 2;
      if (lng >= mid) { bits = (bits << 1) | 1; lngLo = mid; } else { bits <<= 1; lngHi = mid; }
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) { bits = (bits << 1) | 1; latLo = mid; } else { bits <<= 1; latHi = mid; }
    }
    even = !even;
    if (++bit === 5) {
      hash += BASE32[bits];
      bits = 0;
      bit = 0;
    }
  }
  return hash;
}
