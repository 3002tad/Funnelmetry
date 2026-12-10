import { VIETNAM_TIME_ZONE } from './date-range'
import { apiRequest } from './api'
export type CurrentPrices = {status:string;verified_at?:string;items:{region_id:string;region_name?:string;status:string;amount?:string;currency_code?:string}[]}
type ExplorationVariant = {variant_id:string;product_id:string;title:string;variant_title?:string|null;catalog_only?:boolean}
export type Exploration={current_prices?:CurrentPrices;dataset:string;origin:string;quality:string;window:{from:string;to:string;basis:string};counts?:{sessions:string;orders:string;catalog_products:string}|null;observed_activity?:{sessions_with_events:string;events_without_session_id:string;checkout_events:string;basis:string;session_grain:string;coverage_verified:boolean}|null;product_reference_status?:string;utm?:{source:string|null;total:string}[];event_types?:{date:string;event_type:string;total:string}[];daily:{date:string;total:string;views:string;searches:string;cart:string}[];products:{product_id:string;views:string;reference?:{title:string|null;provider:string;observed_at:string;coverage_epoch_id:string}|null}[];keywords:{keyword:string;submits:string}[];variants:ExplorationVariant[];prices:{effective_at:string;valid_to:string|null;currency:string;amount_minor:number;channel:string;region:string;price_rule:string}[];coverage:{domain:string;status:string;interval_start:string;interval_end:string}[]}
export function productTitles(data:Exploration|undefined){const names=new Map((data?.variants??[]).map(v=>[v.product_id,v.title]));for(const p of data?.products??[])if(p.reference?.title)names.set(p.product_id,p.reference.title);return names}
export function fetchExploration(sourceId:string,dataset:string,window:{from:string;to:string},variant?:string,signal?:AbortSignal,productId?:string,priceVariantId?:string) {
  const params = new URLSearchParams({source_id:sourceId,dataset,...window,time_zone:VIETNAM_TIME_ZONE})
  if (variant) params.set('variant_id',variant)
  if (productId) params.set('product_id',productId)
  if (priceVariantId) params.set('price_variant_id',priceVariantId)
  return apiRequest<Exploration>(`/api/v2/analytics/explorer?${params}`,{signal})
}
