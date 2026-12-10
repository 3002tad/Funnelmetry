import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'
Object.assign(process.env,{PORT:'32000',CORS_ORIGIN_DASHBOARD:'http://localhost:5180',JWT_SECRET:'explorer-test-only',JWT_EXPIRES:'1h',DASHBOARD_ADMIN_EMAIL:'test@example.invalid',DASHBOARD_ADMIN_PASSWORD:'test',POSTGRES_HOST:'unused',POSTGRES_PORT:'5432',POSTGRES_DB:'unused',POSTGRES_USER:'unused',POSTGRES_PASSWORD:'unused',DASHBOARD_ENABLE_AI:'false',DASHBOARD_ENABLE_LEGACY:'false'})
const {createDashboardExplorerRouter,parseExplorerQuery}=await import('../src/routes/dashboard-explorer.js')

test('detailed CSV requires analytics access and emits only allowed columns', async () => {
  const app = express()
  let acquired = 0
  app.use(createDashboardExplorerRouter({
    execute: async () => [{ role: 'analyst', is_active: true, session_version: 1 }],
    readOnly: work => {
      acquired++
      return work(async (sql, args) => {
        if (sql.startsWith('DECLARE')) {
          assert.match(sql, /FROM canonical_events e/)
          assert.deepEqual(args, ['medusa-reference', '2026-12-07T00:00:00.000Z', '2026-12-08T00:00:00.000Z'])
          return []
        }
        assert.equal(sql, 'FETCH FORWARD 1000 FROM analytics_event_export')
        return [{
          event_id: 'can_1', event_type: 'behavior.search_query_submitted',
          occurred_at_utc: new Date('2026-12-07T10:00:00Z'),
          search_keyword: '=1+1', private_payload: 'private-example',
        }]
      })
    },
  }))
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/v2/analytics/explorer/events.csv?source_id=medusa-reference&from=2026-12-07&to=2026-12-08`
    const token = jwt.sign({ sub: 'owner', role: 'analyst', session_version: 1 }, process.env.JWT_SECRET)
    const headers = { Authorization: `Bearer ${token}` }
    assert.equal((await fetch(url)).status, 401)
    assert.equal((await fetch(url + '&variant_id=v1', { headers })).status, 400)
    assert.equal(acquired, 0)
    const response = await fetch(url, { headers })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^text\/csv/)
    const csv = await response.text()
    assert.match(csv, /"occurred_at_utc"/)
    assert.match(csv, /"OBSERVED_SOURCE","medusa-reference","can_1","2026-12-07T10:00:00.000Z"/)
    assert.match(csv, /"'=1\+1","2026-12-07T17:00:00.000\+07:00"/)
    assert.doesNotMatch(csv, /private-example/)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('observed exploration preserves aggregates, scopes session IDs and gates catalog descriptions',async()=>{
  let quality=true,installed=true,broken=false
  const app=express()
  app.use(createDashboardExplorerRouter({execute:async()=>[{role:'analyst',is_active:true,session_version:1}],readOnly:work=>work(async(sql,args)=>{
    if(sql.includes('to_regclass'))return [{installed}]
    if(sql.includes('FROM catalog_cdc_binding'))return [{readable:quality}]
    if(sql.includes('FROM current_product_reference_names_cdc')){
      if(broken)throw Error('private database details')
      assert.deepEqual(args,['medusa-reference',['p1']])
      return [{product_id:'p1',title:'Current catalog name',provider:'catalog_cdc'}]
    }
    assert.deepEqual(args,['medusa-reference','2026-11-18T00:00:00.000Z','2026-11-19T00:00:00.000Z',"variant'quoted",null])
    assert.ok(sql.includes('occurred_at >= $2::timestamptz'))
    assert.ok(sql.includes("data->>'variant_id'=$4"))
    assert.ok(!sql.includes("variant'quoted"))
    if(sql.includes("AS variant_id,data->>'product_id'"))return [{variant_id:"variant'quoted",product_id:'p1'}]
    if(sql.includes('AS sessions_with_events')){
      assert.ok(sql.includes("count(DISTINCT nullif(btrim(identity->>'session_id'),''))"))
      assert.ok(sql.includes("event_class IN ('CLIENT_OBSERVATION','BEHAVIOR_INTENT')"))
      return [{sessions_with_events:'2',events_without_session_id:'1',checkout_events:'1'}]
    }
    if(sql.includes("AS product_id,count"))return [{product_id:'p1',views:'3'}]
    if(sql.includes('AS searches'))return [{date:'2026-11-18',total:'8',views:'3',searches:'1'}]
    if(sql.includes('AS cart'))return [{date:'2026-11-18',cart:'2'}]
    return []
  })}))
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r))
  const token=jwt.sign({sub:'owner',role:'analyst',session_version:1},process.env.JWT_SECRET)
  const url=`http://127.0.0.1:${server.address().port}/api/v2/analytics/explorer?source_id=medusa-reference&from=2026-11-18&to=2026-11-19&variant_id=variant%27quoted`
  const get=()=>fetch(url,{headers:{Authorization:`Bearer ${token}`}})
  try{
    let response=await get();assert.equal(response.status,200);const ready=await response.json()
    assert.equal(ready.counts,null);assert.equal(ready.observed_activity.sessions_with_events,'2')
    assert.equal(ready.observed_activity.events_without_session_id,'1');assert.equal(ready.observed_activity.coverage_verified,false)
    assert.equal(ready.products[0].reference.title,'Current catalog name');assert.equal(ready.products[0].views,'3')
    assert.equal(ready.product_reference_status,'AVAILABLE')
    assert.deepEqual(ready.variants,[{variant_id:"variant'quoted",product_id:'p1',title:'Current catalog name'}])
    assert.deepEqual(ready.prices,[])
    assert.deepEqual(ready.current_prices,{status:'DISABLED',items:[]})
    quality=false;response=await get();assert.equal(response.status,200);const blocked=await response.json()
    assert.deepEqual(blocked.daily,ready.daily);assert.equal(blocked.product_reference_status,'BLOCKED_BY_QUALITY')
    assert.deepEqual(blocked.products,[{product_id:'p1',views:'3'}])
    assert.equal(blocked.variants[0].title,'p1')
    installed=false;response=await get();assert.equal((await response.json()).product_reference_status,'UNAVAILABLE')
    installed=true;quality=true;broken=true;response=await get();assert.equal(response.status,503)
    assert.ok(!JSON.stringify(await response.json()).includes('private database details'))
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
})
test('exploration limits source, dataset, time window and disallows extra query fields',()=>{
  const base={source_id:'medusa-reference',from:'2026-10-01',to:'2026-11-01'}
  assert.equal(parseExplorerQuery(base).timeZone,'UTC')
  assert.equal(parseExplorerQuery({...base,time_zone:'Asia/Ho_Chi_Minh'}).timeZone,'Asia/Ho_Chi_Minh')
  assert.throws(()=>parseExplorerQuery({...base,time_zone:"UTC'"}))
  assert.equal(parseExplorerQuery(base).dataset,'observed')
  assert.equal(parseExplorerQuery({...base,product_id:'p1'}).product,'p1')
  assert.equal(parseExplorerQuery({...base,product_id:'p1',price_variant_id:'v1'}).priceVariant,'v1')
  assert.throws(()=>parseExplorerQuery({...base,price_variant_id:'v1'}))
  assert.throws(()=>parseExplorerQuery({...base,product_id:'p1',variant_id:'v1',price_variant_id:'v1'}))
  for(const patch of [{dataset:'pg_catalog'},{source_id:'other-source'},{from:'2025-01-01'},{to:'2026-09-01'},{unknown:'x'},{variant_id:['x'] },{product_id:['x']},{product_id:' '},{product_id:'p1',dataset:'demo-historical-100000-v2'}])assert.throws(()=>parseExplorerQuery({...base,...patch}))
})
test('catalog variants can look up current prices while keeping product-level views', async () => {
  const catalogVariant = { variant_id:'v1', product_id:'p1', title:'Yellow Peeler', variant_title:'Default' }
  let priceLookup = false
  const app = express()
  app.use(createDashboardExplorerRouter({
    execute: async () => [{ role:'analyst', is_active:true, session_version:1 }],
    offerEnabled: true,
    readOnly: work => work(async (sql, args) => {
      if (sql.includes('JOIN inventory_price_cdc_quality_lease')) {
        priceLookup = true
        assert.deepEqual(args, ['medusa-reference'])
        return [{ ready:false }]
      }
      if (sql.includes('to_regclass')) return [{ installed:true }]
      if (sql.includes('FROM catalog_cdc_binding')) return [{ readable:true }]
      if (sql.includes('JOIN catalog_cdc_variants_current')) {
        assert.deepEqual(args, ['medusa-reference', ['p1']])
        return [catalogVariant]
      }
      if (sql.includes('FROM current_product_reference_names_cdc')) return [{ product_id:'p1', title:'Yellow Peeler' }]
      assert.deepEqual(args, ['medusa-reference', '2026-11-18T00:00:00.000Z', '2026-11-19T00:00:00.000Z', null, 'p1'])
      if (sql.includes("AS product_id,count")) return [{ product_id:'p1', views:'7' }]
      if (sql.includes('AS searches')) return [{ date:'2026-11-18', total:'7', views:'7', searches:'0' }]
      return []
    }),
  }))
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const token = jwt.sign({ sub:'owner', role:'analyst', session_version:1 }, process.env.JWT_SECRET)
    const url = `http://127.0.0.1:${server.address().port}/api/v2/analytics/explorer?source_id=medusa-reference&from=2026-11-18&to=2026-11-19&product_id=p1&price_variant_id=v1`
    const response = await fetch(url, { headers:{ Authorization:`Bearer ${token}` } })
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.deepEqual(data.variants, [{ ...catalogVariant, catalog_only:true }])
    assert.equal(data.daily[0].views, '7')
    assert.equal(priceLookup, true)
    assert.deepEqual(data.current_prices, { status:'BLOCKED_BY_QUALITY', items:[] })
    assert.deepEqual(data.prices, [])
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
test('exploration enforces live identity, parameterizes dataset/variant and preserves errors and origin',async()=>{
  let role='analyst',version=1,fail=false,calls=0
  const app=express();app.use(createDashboardExplorerRouter({execute:async()=>[{role,is_active:true,session_version:version}],readOnly:async work=>work(async(sql,args)=>{
    calls++;if(fail)throw Error('secret SQL detail')
    assert.ok(!sql.includes("variant'quoted"));assert.equal(args[0],'demo-historical-100000-v2')
    if(sql.startsWith('SELECT (SELECT')){assert.equal(args.length,3);return [{sessions:'2',orders:'1',catalog_products:'4'}]}
    if(sql.includes('GROUP BY 1,2'))return [{date:'2026-10-01',event_type:'behavior.product_viewed',total:'2'}]
    if(sql.includes('AS source,count'))return [{source:'organic',total:'3'}]
    if(sql.includes('count(*)::text AS total'))return [{date:'2026-10-01',total:'3',views:'2',searches:'1'}]
    if(sql.includes("change_type='ADD'"))return [{date:'2026-10-01',cart:'2'},{date:'2026-10-02',cart:'1'}]
    return []
  })}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const token=jwt.sign({sub:'owner',role:'analyst',session_version:1},process.env.JWT_SECRET);const url=`http://127.0.0.1:${server.address().port}/api/v2/analytics/explorer?source_id=medusa-reference&from=2026-10-01&to=2026-11-01&dataset=demo-historical-100000-v2&variant_id=variant%27quoted`;const get=auth=>fetch(url,{headers:auth?{Authorization:`Bearer ${token}`}:{}})
  try{assert.equal((await get(false)).status,401);let response=await get(true);assert.equal(response.status,200);let body=await response.json();assert.equal(body.origin,'SYNTHETIC_BACKFILL');assert.equal(body.quality,'UNVERIFIED');assert.equal(body.contract.official,false);assert.equal(body.counts.sessions,'2');assert.equal(body.counts.orders,'1');assert.equal(body.utm[0].source,'organic');assert.equal(body.event_types[0].event_type,'behavior.product_viewed');assert.equal(body.daily[0].cart,'2');assert.equal(body.daily[1].total,'0');assert.equal(body.daily[1].cart,'1');role='super_admin';const count=calls;assert.equal((await get(true)).status,403);assert.equal(calls,count);role='analyst';version=2;assert.equal((await get(true)).status,401);version=1;fail=true;response=await get(true);assert.equal(response.status,503);assert.ok(!JSON.stringify(await response.json()).includes('secret'))}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
})
