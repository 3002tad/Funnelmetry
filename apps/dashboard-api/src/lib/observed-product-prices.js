import { LEASE_RECHECK_SQL, offerLeaseUnchanged } from './reference-cdc-offer-lease.js'
import { STAGE2_TABLES, resolveReferenceOffer } from './reference-cdc-offer.js'

// Current reference prices are separate from effective-dated price history.
export async function readObservedProductPrices(readOnly, readCurrent, sourceId, variantId, productId) {
  try {
    const result = await readOnly(async sql => {
      const [lease] = await sql(LEASE_RECHECK_SQL, [sourceId])
      if (!offerLeaseUnchanged(lease ?? {}, lease)) return {status:'BLOCKED_BY_QUALITY',items:[]}
      const [variant] = await sql(`SELECT variant_id,product_id,soft_deleted FROM catalog_cdc_variants_current
        WHERE source_id=$1 AND coverage_epoch_id=$2 AND variant_id=$3`, [sourceId,lease.catalog_epoch_id,variantId])
      if (!variant || (productId && variant.product_id !== productId)) return {status:'UNAVAILABLE',items:[]}
      const [product] = await sql(`SELECT product_id,status,soft_deleted FROM catalog_cdc_products_current
        WHERE source_id=$1 AND coverage_epoch_id=$2 AND product_id=$3`, [sourceId,lease.catalog_epoch_id,variant.product_id])
      const raw = await sql(`SELECT table_name,payload,soft_deleted FROM inventory_price_cdc_context_current
        WHERE source_id=$1 AND coverage_epoch_id=$2`, [sourceId,lease.stage2_epoch_id])
      const rows = Object.fromEntries(STAGE2_TABLES.map(table => [table,[]]))
      for (const row of raw) {
        if (!Object.hasOwn(rows,row.table_name)) return {status:'BLOCKED_BY_QUALITY',items:[]}
        rows[row.table_name].push(row)
      }
      const regions = rows.region.filter(row=>!row.soft_deleted).map(row=>row.payload)
      const items = regions.map(region=>({region_id:region.id,region_name:region.name,
        ...resolveReferenceOffer({rows,product,variant,regionId:region.id,currencyCode:region.currency_code}).price}))
      return {status:'REFERENCE_CURRENT_ONLY',...lease,items}
    })
    if (result.status !== 'REFERENCE_CURRENT_ONLY') return result
    const [current] = await readCurrent(LEASE_RECHECK_SQL,[sourceId])
    if (!offerLeaseUnchanged(result,current)) return {status:'BLOCKED_BY_QUALITY',items:[]}
    return {status:result.status,items:result.items,verified_at:result.stage2_verified_at,
      catalog_epoch_id:result.catalog_epoch_id,stage2_epoch_id:result.stage2_epoch_id}
  } catch { return {status:'UNAVAILABLE',items:[]} }
}
