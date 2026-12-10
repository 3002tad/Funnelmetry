import { formatVietnamTime } from '../../lib/date-range'
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { Package, Search, RefreshCw, Download } from 'lucide-react';
import type { ShellContext } from '../../app/AppShell';
import { useAuth } from '../../auth/AuthContext';
import { fetchExploration, productTitles, type Exploration } from '../../lib/exploration-api';
import { dateWindow, vietnamCalendar, VIETNAM_TIME_ZONE } from '../../lib/date-range';
import { downloadCsv } from '../../lib/csv-export';
import { PageHeader } from '../../components/ui/page';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DesignCard, DesignStats, ScopeMarker, number } from '../../components/ui/prototype';
type Price = Exploration['prices'][number];
const contextKey = (p: Price) => [p.currency, p.channel, p.region, p.price_rule].join(' · ');
const money = (p: Price | null) => p ? new Intl.NumberFormat('vi-VN', { style: 'currency', currency: p.currency }).format(p.amount_minor / 100) : 'Không áp dụng tại mốc';
export default function ProductsWorkspacePage() {
    const { range, sourceId, dataset } = useOutletContext<ShellContext>(), { user } = useAuth(), [product, setProduct] = useState(''), [variant, setVariant] = useState(''), [context, setContext] = useState(''), [search, setSearch] = useState('');
    const window = useMemo(() => dateWindow(range), [range]), [from, setFrom] = useState(vietnamCalendar(window.from).slice(0, 16)), [to, setTo] = useState(vietnamCalendar(window.to).slice(0, 16));
    useEffect(() => { setProduct(''); setVariant(''); setContext(''); }, [sourceId, dataset]);
    useEffect(() => { setFrom(vietnamCalendar(window.from).slice(0, 16)); setTo(vietnamCalendar(window.to).slice(0, 16)); }, [window]);
    const summary = useQuery({ queryKey: ['products-explore', user?.id, sourceId, dataset, window], queryFn: ({ signal }) => fetchExploration(sourceId, dataset, window, undefined, signal), retry: false, gcTime: 0 });
    const data = summary.isError ? undefined : summary.data;
    const titles = productTitles(data);
    const selected = data?.products.find(p => p.product_id === product);
    const priceProducts = dataset === 'observed'
        ? (data?.products ?? []).map(p => p.product_id)
        : [...new Set([...(data?.variants ?? []).map(v => v.product_id), ...(selected ? [selected.product_id] : [])])];
    const detailProduct = priceProducts.includes(product) ? product : priceProducts[0];
    const variants = (data?.variants ?? []).filter(v => v.product_id === detailProduct);
    const selectedVariant = variants.find(v => v.variant_id === variant) ?? variants[0];
    const variantId = selectedVariant?.variant_id;
    const activityVariantId = selectedVariant?.catalog_only ? undefined : variantId;
    const priceVariantId = selectedVariant?.catalog_only ? variantId : undefined;
    const start = Date.parse(from + '+07:00'), end = Date.parse(to + '+07:00'), valid = Number.isFinite(start) && Number.isFinite(end) && start < end && end - start <= 366 * 86400000;
    const detail = useQuery({
        queryKey: ['price-interest', user?.id, sourceId, dataset, from, to, activityVariantId, priceVariantId, detailProduct],
        queryFn: ({ signal }) => fetchExploration(
            sourceId, dataset, { from: new Date(start).toISOString(), to: new Date(end).toISOString() },
            activityVariantId, signal, dataset === 'observed' ? detailProduct : undefined, priceVariantId,
        ),
        enabled: valid && (!!variantId || (dataset === 'observed' && !!detailProduct)),
        retry: false, gcTime: 0,
    });
    const result = detail.isError ? undefined : detail.data, allPrices = result?.prices ?? [], contexts = [...new Set(allPrices.map(contextKey))], ctx = contexts.includes(context) ? context : contexts.find(c => c.endsWith(' · base')) || contexts[0], prices = allPrices.filter(p => contextKey(p) === ctx);
    const currentPrices = result?.current_prices?.items.filter(price => price.status === 'PASS_SAMPLE_ONLY') ?? [];
    const currencyOf = (priceContext: string) => priceContext.split(' · ', 1)[0].toUpperCase();
    const contextLabel = (priceContext: string) => {
        const currency = currencyOf(priceContext);
        return contexts.filter(item => currencyOf(item) === currency).length > 1 ? priceContext : currency;
    };
    const at = (t: number) => { const rows = prices.filter(p => Date.parse(p.effective_at) <= t && (!p.valid_to || Date.parse(p.valid_to) > t)); return rows.length === 1 ? rows[0] : null; };
    const products = (data?.products ?? []).filter(p => (titles.get(p.product_id) || p.product_id).toLowerCase().includes(search.toLowerCase())).slice(0, 10);
    const selectProduct = (id: string) => { setProduct(id); setVariant(''); setContext(''); };
    const choose = (id: string) => selectProduct(product === id ? '' : id);
    const stats = selected ? [
        { label: 'Sản phẩm đang chọn', value: titles.get(product) || product, detail: 'Danh mục cùng bộ dữ liệu' },
        { label: 'Lượt xem sản phẩm', value: number(selected.views), detail: 'Số lượt trong khoảng đã chọn' },
        { label: 'Biến thể trả về', value: variants.length },
        { label: 'Nguồn dữ liệu', value: dataset === 'observed' ? 'Observed' : 'Synthetic', detail: 'UNVERIFIED' },
    ] : [{ label: 'Sản phẩm trong catalog', value: number(data?.counts?.catalog_products), detail: 'Sản phẩm duy nhất' }, { label: 'Lượt xem sản phẩm', value: number(data?.daily.reduce((n, r) => n + Number(r.views), 0)), detail: 'Số lượt xem' }, { label: 'Sản phẩm đang hiển thị', value: products.length, detail: 'Top theo lượt xem trong khoảng đã chọn' }, { label: 'Nguồn dữ liệu', value: dataset === 'observed' ? 'Observed' : 'Synthetic', detail: 'UNVERIFIED' }];
    return <div className="tpl-page products-page"><PageHeader title="Sản phẩm" actions={<><Button variant="outline" disabled={summary.isFetching} onClick={() => { void summary.refetch(); if (valid && (variantId || (dataset === 'observed' && detailProduct))) void detail.refetch(); }}><RefreshCw size={14}/>Làm mới</Button><Button disabled={!data} onClick={() => downloadCsv('funnelmetry-products.csv', ['Sản phẩm', 'Lượt xem'], products.map(p => [titles.get(p.product_id) || p.product_id, p.views]))}><Download size={14}/>Xuất dữ liệu</Button></>}/>

 {summary.isError && <p role="alert">Không tải được sản phẩm. Hãy thử lại.</p>}
 <ScopeMarker title={selected ? 'Đang chọn: ' + (titles.get(product) || product) : 'Tất cả sản phẩm trong bộ dữ liệu'}>{product ? <button onClick={() => { setProduct(''); setVariant(''); }}>Bỏ chọn sản phẩm</button> : <Badge>Toàn bộ dữ liệu</Badge>}</ScopeMarker>
 {data && <><DesignStats items={stats.filter(item => item.label !== 'Nguồn dữ liệu' && item.value !== 'Chưa đo')}/>{stats.some(item => item.value === 'Chưa đo') && <p className="tpl-semantic-footnote">Chưa đo: {stats.filter(item => item.value === 'Chưa đo').map(item => item.label).join(', ')}.</p>}</>}
 <DesignCard title="Sản phẩm được quan tâm"><div className="tpl-toolbar"><label className="tpl-search-wrap"><Search size={14}/><input aria-label="Tìm sản phẩm" placeholder="Tìm trong top sản phẩm…" value={search} onChange={e => setSearch(e.target.value)}/></label></div><div className="tpl-table-scroll"><table><thead><tr><th>Sản phẩm</th><th>Lượt xem</th><th /></tr></thead><tbody>{products.map(p => <tr key={p.product_id} tabIndex={0} aria-selected={product === p.product_id} className={product === p.product_id ? "tpl-product-row-selected" : ""} onClick={() => choose(p.product_id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        choose(p.product_id);
    } }}><td><span className="tpl-product-thumb"><Package size={17}/></span><strong title={p.product_id}>{titles.get(p.product_id) || `Chưa có tên · …${p.product_id.slice(-8)}`}</strong></td><td>{number(p.views)}</td><td><Button variant="outline" onClick={e => { e.stopPropagation(); setProduct(p.product_id); setVariant(''); setContext(''); document.querySelector('#price-interest')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Xem giá & lượt xem</Button></td></tr>)}</tbody></table>{!summary.isFetching && !products.length && <div className="tpl-empty">Không có sản phẩm phù hợp trong tập top sản phẩm.</div>}</div></DesignCard>
 <DesignCard title="Giá & mức quan tâm" className="tpl-price-panel" action={<Badge tone="warning">Chưa xác minh</Badge>}>
 <div id="price-interest"/>
 {dataset === 'observed' && result && <div className="tpl-price-summary"><div><small>Giá hiện tại · Medusa</small>
 {currentPrices.length ? currentPrices.map((price, index) => (
     <strong key={price.region_id}>
         {currentPrices.length > 1 && <>{price.region_name?.trim() || `Khu vực ${index + 1}`}: </>}
         {price.amount?.replace('.', ',')} {price.currency_code?.toUpperCase()}
     </strong>
 )) : <strong>{result.current_prices?.status === 'BLOCKED_BY_QUALITY' ? 'Đang chờ xác minh dữ liệu giá' : 'Chưa có giá khả dụng'}</strong>}
 </div><div><small>Lịch sử giá</small><strong>Chưa được thu thập</strong></div></div>}
 <>
 <div className="tpl-price-controls">
     <label>Sản phẩm
         <select aria-label="Sản phẩm" value={detailProduct ?? ''} disabled={!priceProducts.length} onChange={e => selectProduct(e.target.value)}>
             {!priceProducts.length && <option value="">Chưa có sản phẩm</option>}
             {priceProducts.map(id => <option key={id} value={id}>{titles.get(id) || id}</option>)}
         </select>
     </label>
     <label>Biến thể
         <select aria-label="Biến thể" value={variantId ?? ''} disabled={!variants.length} onChange={e => { setVariant(e.target.value); setContext(''); }}>
             {!variants.length && <option value="">Chưa có biến thể</option>}
             {variants.map((v, i) => <option key={v.variant_id} value={v.variant_id}>{v.variant_title?.trim() || `Biến thể ${i + 1}`}</option>)}
         </select>
     </label>
     <label>Từ thời điểm UTC+7<input aria-label="Từ thời điểm UTC+7" type="datetime-local" value={from} onChange={e => setFrom(e.target.value)}/></label>
     <label>Đến trước thời điểm UTC+7<input aria-label="Đến trước thời điểm UTC+7" type="datetime-local" value={to} onChange={e => setTo(e.target.value)}/></label>
 </div>
 {dataset !== 'observed' && contexts.length > 0 && <div className="tpl-price-controls">
     <label>Ngữ cảnh giá
         <select aria-label="Ngữ cảnh giá" value={ctx} onChange={e => setContext(e.target.value)}>
             {contexts.map(c => <option key={c} value={c}>{contextLabel(c)}</option>)}
         </select>
     </label>
 </div>}
 {!valid && <p role="alert">Chọn khoảng thời gian hợp lệ, tối đa 366 ngày.</p>}{detail.isError && <p role="alert">Không tải được lịch sử giá. Hãy thử lại.</p>}{detail.isFetching && <p className="tpl-card-body tpl-semantic-footnote">Đang đọc giá và lượt xem…</p>}
 {result && valid && <><div className="tpl-price-summary">{[['Giá đầu khoảng', money(at(start))], ['Giá cuối khoảng', money(at(end - 1))], [activityVariantId ? 'Lượt xem variant' : 'Lượt xem sản phẩm', number(result.daily.reduce((n, r) => n + Number(r.views), 0))], ['Mốc hiệu lực mới trong khoảng', prices.filter(p => Date.parse(p.effective_at) > start && Date.parse(p.effective_at) < end).length]].filter((_, index) => dataset !== 'observed' || index === 2).map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div><PriceChart prices={prices} daily={result.daily} start={start} end={end} showPrice={dataset !== 'observed'} context={ctx ? contextLabel(ctx) : 'Chưa có bản giá'}/>{dataset !== 'observed' && <PriceHistory prices={prices}/>}</>}
 {!variantId && !summary.isFetching && <div className="tpl-empty">{detailProduct ? 'Chưa có mã biến thể để tra giá cho sản phẩm này.' : 'Không có dữ liệu biến thể trong khoảng đã chọn.'}</div>}
 </>
 </DesignCard>
 </div>;
}
const priceDateTime = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: VIETNAM_TIME_ZONE,
});

function PriceHistory({ prices }: { prices: Price[] }) {
    const numericStyle = { textAlign: 'right' } as const;
    return <details className="tpl-price-history">
        <summary>Xem lịch sử giá trong khoảng đã chọn ({prices.length} bản ghi)</summary>
        {prices.length === 0 ? <p className="tpl-empty">Chưa có bản ghi giá trong khoảng này.</p> :
            <table>
                <thead><tr>
                    <th scope="col">Có hiệu lực từ (UTC+7)</th>
                    <th scope="col">Hết hiệu lực lúc (UTC+7)</th>
                    <th scope="col" style={numericStyle}>Mức giá</th>
                    <th scope="col" style={numericStyle}>So với bản ghi trước</th>
                </tr></thead>
                <tbody>{prices.map((price, index) => {
                    const previous = prices[index - 1];
                    const change = previous ? price.amount_minor - previous.amount_minor : null;
                    return <tr key={index}>
                        <td className="whitespace-nowrap tabular-nums"><time dateTime={formatVietnamTime(price.effective_at)}>{priceDateTime.format(new Date(price.effective_at))}</time></td>
                        <td className="whitespace-nowrap tabular-nums">{price.valid_to ? <time dateTime={formatVietnamTime(price.valid_to)}>{priceDateTime.format(new Date(price.valid_to))}</time> : 'Không giới hạn'}</td>
                        <td className="whitespace-nowrap font-semibold tabular-nums" style={numericStyle}>{money(price)}</td>
                        <td className="whitespace-nowrap tabular-nums" style={numericStyle}>
                            {change === null ? '—' : change === 0 ? 'Không đổi' :
                                <Badge tone={change > 0 ? 'warning' : 'success'}>
                                    {change > 0 ? 'Tăng' : 'Giảm'} {money({ ...price, amount_minor: Math.abs(change) })}
                                </Badge>}
                        </td>
                    </tr>;
                })}</tbody>
            </table>}
    </details>;
}

function PriceChart({ prices, daily, start, end, context, showPrice }: {
    showPrice: boolean;
    prices: Price[];
    daily: Exploration['daily'];
    start: number;
    end: number;
    context: string;
}) {
    const rows = daily, maxPrice = Math.max(1, ...prices.map(p => p.amount_minor)), maxViews = Math.max(1, ...rows.map(r => Number(r.views))), x = (t: number) => 55 + (t - start) / (end - start) * 780, y = (v: number) => 150 - v / maxPrice * 100;
    return <div className="tpl-price-chart-scroll"><svg className="tpl-price-chart" viewBox={showPrice ? "0 0 900 360" : "0 185 900 175"} role="img" aria-label={showPrice ? "Giá và lượt xem theo ngày" : "Lượt xem theo ngày"}><text x="8" y="24">Giá · {context}</text><text x="8" y="207">Lượt xem / ngày trong khoảng chọn</text>{[0, .5, 1].map(r => <g key={r}><line x1="55" x2="835" y1={y(r * maxPrice)} y2={y(r * maxPrice)}/><text x="48" y={y(r * maxPrice) + 4} textAnchor="end">{(r * maxPrice / 100).toFixed(2)}</text></g>)}{prices.map((p, i) => <path key={i} d={`M${x(Math.max(start, Date.parse(p.effective_at)))} ${y(p.amount_minor)}H${x(Math.min(end, p.valid_to ? Date.parse(p.valid_to) : end))}`} stroke="currentColor" className="text-primary" fill="none" strokeWidth="3"><title>{money(p)} · {formatVietnamTime(p.effective_at)} → {formatVietnamTime(p.valid_to)}</title></path>)}<line x1="55" x2="835" y1="320" y2="320"/>{rows.map(r => <rect key={r.date} x={x(Math.max(start, Date.parse(r.date + 'T00:00:00+07:00')))} y={320 - Number(r.views) / maxViews * 85} height={Number(r.views) / maxViews * 85} width={Math.max(1, x(Math.min(end, Date.parse(r.date + 'T00:00:00+07:00') + 86400000)) - x(Math.max(start, Date.parse(r.date + 'T00:00:00+07:00'))) - 2)} fill="currentColor" className="text-primary" opacity=".7"><title>{r.date}: {r.views} lượt xem</title></rect>)}{[0, .25, .5, .75, 1].map(r => <text key={r} x={x(start + (end - start) * r)} y="345" textAnchor="middle">{vietnamCalendar(start + (end - start) * r).slice(0, 10)}</text>)}</svg></div>;
}
