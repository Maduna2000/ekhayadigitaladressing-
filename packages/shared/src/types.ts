/** Response shapes shared by the API, the mobile app and (later) the business console. */

export interface EvidenceView {
  signal: string;
  weight: number;
  /** Best score seen for this signal, 0-1. */
  best_score: number;
  /** Distinct people who contributed evidence with a score above zero. */
  contributors: number;
}

export interface AddressView {
  id: string;
  class: string;
  official_id: string | null;
  formatted: string | null;
  postcode: string | null;
  position: { lat: number; lng: number; accuracy_m: number | null };
  lifecycle: string;
  source: string;
  confidence: number;
  verification: string;
  verified_at: string | null;
  components: Record<string, string>;
  aliases: { id: number; alias: string; alias_type: string; language: string }[];
  evidence: EvidenceView[];
  /** True when the caller (by X-Device-Id) created this address. False when no device id is sent. */
  is_mine: boolean;
  created_at: string;
  updated_at: string;
}

export interface NearbyItem {
  id: string;
  formatted: string | null;
  position: { lat: number; lng: number };
  distance_m: number;
  confidence: number;
  verification: string;
}

export interface ProfileComponent {
  code: string;
  name: string;
  kind: string;
  position: number;
  required: boolean;
}

export interface ProfileClass {
  code: string;
  name: string;
  description: string | null;
  confirmed: boolean;
  components: ProfileComponent[];
}

export interface ProfileResponse {
  profile: { code: string; name: string; version: string; confirmed: boolean; source: string | null };
  classes: ProfileClass[];
  admin_units: { id: number; parent_id: number | null; component: string; name: string; official_code: string | null }[];
  postcodes: { code: string; place_name: string; region_id: number | null }[];
  signal_weights: { signal: string; weight: number }[];
}

export interface EventResponse {
  event: { id: number; signal: string; score: number } | null;
  matched?: boolean;
  duplicate?: boolean;
  address: AddressView;
}

export interface SyncResultItem {
  index: number;
  status: number;
  body: unknown;
}

export interface SessionResponse {
  token: string;
  expires_at: string;
  user: { anonymous: boolean; phone_last4: string | null };
  /** True when signing in joined this phone's earlier account with the one used on this device. */
  merged?: boolean;
}

export interface MeResponse {
  anonymous: boolean;
  phone_last4: string | null;
}
