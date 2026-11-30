import test from 'node:test'
import assert from 'node:assert/strict'
import {readObservedProductPrices} from '../src/lib/observed-product-prices.js'
import {STAGE2_TABLES} from '../src/lib/reference-cdc-offer.js'

test('observed current prices use the conformed resolver, preserve major-unit amounts and recheck leases',async()=>{
  const lease={ready:true,catalog_epoch_id:'catalog',stage2_epoch_id:'offers',
    stage2_source_row_counts:Object.fromEntries(STAGE2_TABLES.map(t=>[t,1])),
    catalog_verified_at:'2026-11-25T00:00:00Z',catalog_valid_until:'2026-11-26T00:00:00Z',
    stage2_verified_at:'2026-11-25T00:00:00Z',stage2_valid_until:'2026-11-26T00:00:00Z'}
  let current=lease,ruleCount=0,deleted=false
  const readOnly=work=>work(async(sql,args)=>{
    assert.equal(args[0],'medusa-reference')
    if(sql.includes('AS catalog_epoch_id'))return [lease]
    if(sql.includes('FROM catalog_cdc_variants_current'))return [{variant_id:'v1',product_id:'p1',soft_deleted:deleted}]
    if(sql.includes('FROM catalog_cdc_products_current'))return [{product_id:'p1',status:'published',soft_deleted:false}]
    if(sql.includes('FROM inventory_price_cdc_context_current'))return Object.entries({
      region:{id:'dk',name:'Denmark',currency_code:'dkk'},currency:{code:'dkk'},
      product_variant_price_set:{variant_id:'v1',price_set_id:'ps1'},price_set:{id:'ps1'},
      price:{id:'price1',price_set_id:'ps1',currency_code:'dkk',amount:'125.50',rules_count:ruleCount}
    }).map(([table_name,payload])=>({table_name,payload,soft_deleted:false}))
    throw Error('Unexpected SQL')
  })
  const read=()=>readObservedProductPrices(readOnly,async()=>[current],'medusa-reference','v1')
  const result=await read()
  assert.equal(result.status,'REFERENCE_CURRENT_ONLY')
  assert.equal(result.items[0].amount,'125.50')
  assert.equal(result.items[0].status,'PASS_SAMPLE_ONLY')
  assert.equal(result.items[0].currency_code,'dkk')
  ruleCount=1
  assert.equal((await read()).items[0].amount,undefined)
  ruleCount=0;deleted=true
  assert.equal((await read()).items[0].amount,undefined)
  deleted=false;current={...lease,stage2_epoch_id:'changed'}
  assert.deepEqual(await read(),{status:'BLOCKED_BY_QUALITY',items:[]})
  lease.ready=false
  assert.deepEqual(await read(),{status:'BLOCKED_BY_QUALITY',items:[]})
})

test('missing CDC tables do not hide observed interest or expose database errors',async()=>{
  assert.deepEqual(await readObservedProductPrices(async()=>{throw Error('private SQL')},async()=>[], 'medusa-reference','v1'),{status:'UNAVAILABLE',items:[]})
})
