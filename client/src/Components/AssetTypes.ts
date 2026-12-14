/**
 * Asset types as the pages see them (decision 0044): the shape the server sends, one icon per family, and the list loaded once per visit.
 *
 * Rules: the list comes from the server (active types only for pickers); a family's icon is chosen here, nowhere else.
 * Never: decides which attribute is required (the server checks every value).
 */
import { get } from '../lib/api.ts';
import type { IconName } from '../lib/icons.tsx';

export interface AssetAttr { id: number; key: string; label: string; kind: 'text' | 'int' | 'decimal' | 'rials' | 'date' | 'bool' | 'choice'; choices: string[]; required: boolean; active: boolean }
export interface AssetType {
  id: number; key: string; name: string; family: string; measureUnit: string; divisible: boolean; needsProject: boolean;
  valuation: string; categoryId: number | null; currencyCode: string | null; active: boolean; attrs: AssetAttr[];
  price?: { id: number; source: 'price' | 'rate'; priceRials: number; day: string; stale: boolean } | null;
  prices?: { id: number; priceRials: number; day: string; note: string | null }[];
}

export const FAMILY_ICON: Record<string, IconName> = {
  real_estate: 'famRealEstate', share: 'famShare', vehicle: 'famVehicle', precious_metal: 'famMetal',
  currency: 'famCurrency', commodity: 'famCommodity', equipment: 'famEquipment', receivable: 'famReceivable',
};

let cache: Promise<AssetType[]> | null = null;

/** Active types with their active attributes; `fresh` after a settings change. */
export function loadAssetTypes(fresh = false): Promise<AssetType[]> {
  if (fresh || !cache) cache = get<AssetType[]>('assetTypes.list').catch((e) => { cache = null; throw e; });
  return cache;
}
