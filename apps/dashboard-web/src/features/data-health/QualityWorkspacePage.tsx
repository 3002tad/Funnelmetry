import { reconciliationMessage } from '../../lib/reconciliation-message';
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import type { ShellContext } from '../../app/AppShell';
import { useAuth } from '../../auth/AuthContext';
import { fetchExploration, type Exploration } from '../../lib/exploration-api';
import { fetchV2DataHealth, type DataHealthResponse } from '../../lib/analytics-api';
import { dateWindow, formatVietnamTime, VIETNAM_TIME_ZONE } from '../../lib/date-range';
import { PageHeader } from '../../components/ui/page';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DesignCard, DesignStats, number } from '../../components/ui/prototype';
const qualityDetailsLabel = 'Chi tiết chất lượng dữ liệu';
const vietnamHour = new Intl.DateTimeFormat('vi-VN', {
    timeZone: VIETNAM_TIME_ZONE, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export default function QualityWorkspacePage() {
    const { range, sourceId, dataset } = useOutletContext<ShellContext>(), { user } = useAuth();
    const view = dataset === 'observed' ? 'observed' : 'demo';
    const window = useMemo(() => dateWindow(range), [range]);
    const demo = useQuery({ queryKey: ['demo-quality', user?.id, sourceId, dataset, window], queryFn: ({ signal }) => fetchExploration(sourceId, dataset, window, undefined, signal), enabled: view === 'demo' && dataset !== 'observed', retry: false, gcTime: 0 });
    const health = useQuery({ queryKey: ['v2-data-health', sourceId, range], queryFn: ({ signal }) => fetchV2DataHealth(range, signal), enabled: view === 'observed', retry: false });
    const data = demo.isError ? undefined : demo.data, observed = health.isError ? undefined : health.data;
    const syntheticPoints = new Map<string, {
        date: string;
        total: number;
        other: number;
    }>();
    for (const row of data?.daily ?? []) {
        const date = (data?.daily.length ?? 0) > 31 ? row.date.slice(0, 7) : row.date;
        const point = syntheticPoints.get(date) ?? { date, total: 0, other: 0 };
        point.total += Number(row.total);
        syntheticPoints.set(date, point);
    }
    const points = view === 'observed' ? (observed?.hourly ?? []).map(r => ({ date: r.bucket_start, total: r.canonical_events, other: r.non_authoritative_time })) : [...syntheticPoints.values()];
    const max = Math.max(1, ...points.flatMap(p => [p.total, p.other])), x = (i: number) => 50 + (points.length === 1 ? 375 : i * 750 / Math.max(1, points.length - 1)), y = (v: number) => 210 - v / max * 170;
    return <div className="tpl-page quality-page"><PageHeader title="Chất lượng dữ liệu" actions={<Button variant="outline" onClick={() => void (view === 'observed' ? health.refetch() : demo.refetch())}><RefreshCw size={14}/>Làm mới</Button>}/>
 {(view === 'observed' ? health.isError : demo.isError) && <p role="alert">Không tải được chất lượng dữ liệu. Hãy thử lại.</p>}
 {view === 'demo' && dataset === 'observed' && <div className="tpl-card tpl-empty">Chọn bộ dữ liệu minh họa để xem.</div>}
 {view === 'demo' && data && <DemoSummary data={data}/>}
 {view === 'observed' && observed && <><ObservedSummary data={observed}/>{reconciliationMessage(observed.reconciliation.quality_gate.reasons) && <p role="status" className="tpl-semantic-footnote">{reconciliationMessage(observed.reconciliation.quality_gate.reasons)}</p>}</>}
 {!!points.length && <DesignCard title={view === 'observed' ? 'Sự kiện đã lưu theo giờ (UTC+7)' : 'Sự kiện theo thời gian'} className="tpl-health-chart-panel"><div className="tpl-health-plot"><svg viewBox="0 0 850 260" role="img" aria-label="Khối lượng dữ liệu theo thời gian">{[0, .5, 1].map(r => <g key={r}><line x1="50" x2="800" y1={y(r * max)} y2={y(r * max)} stroke="currentColor" className="text-border"/><text x="40" y={y(r * max) + 4} textAnchor="end">{number(Math.round(r * max))}</text></g>)}<polyline points={points.map((p, i) => `${x(i)},${y(p.total)}`).join(' ')} fill="none" stroke="currentColor" className="text-primary" strokeWidth="2.5"/>{view === 'observed' && <polyline points={points.map((p, i) => `${x(i)},${y(p.other)}`).join(' ')} fill="none" stroke="#c99535" strokeWidth="2"/>}{points.map((p, i) => <circle key={p.date} cx={x(i)} cy={y(p.total)} r="3" fill="currentColor" className="text-primary"><title>{view === 'observed' ? formatVietnamTime(p.date) : p.date}: {p.total}</title></circle>)}{points.filter((_, i) => i % Math.max(1, Math.ceil(points.length / 6)) === 0 || i === points.length - 1).map(p => <text key={p.date} x={x(points.indexOf(p))} y="240" textAnchor="middle">{view === 'observed' ? vietnamHour.format(new Date(p.date)) : p.date.slice(0, 10)}</text>)}</svg><div className="tpl-chart-legend"><span><i /> {view === 'observed' ? 'Đã chuẩn hóa' : 'Sự kiện trình duyệt'}</span>{view === 'observed' && <span><i className="tpl-warning"/>Thời gian chưa xác minh</span>}</div></div></DesignCard>}
 {view === 'demo' && data && <DesignCard title="Dữ liệu nào dùng được đến đâu?"><table><thead><tr><th>Dữ liệu</th><th>Có thể dùng</th><th>Giới hạn</th></tr></thead><tbody>{[['Browser / session', 'Đếm, xu hướng, so sánh kỳ, tìm kiếm', 'Synthetic; không chứng nhận observed coverage'], ['Catalog / giá', 'Tra cứu variant, lịch sử giá theo rule', 'Cùng dataset / currency / channel / region'], ['Cart / order', 'Phân bố và thay đổi trong fixture', 'Không suy conversion từ tỷ lệ tổng độc lập'], ['Payment / fulfillment', 'Khám phá dữ liệu synthetic', 'Không phải tiền thu thực tế hoặc SLA thực tế']].map(r => <tr key={r[0]}>{r.map(c => <td key={c}>{c}</td>)}</tr>)}</tbody></table></DesignCard>}
 {view === 'observed' && observed && <ObservedDetails data={observed}/>}
 </div>;
}
function DemoSummary({ data }: { data: Exploration }) {
    // The sample assumes every seeded browser event passes both steps.
    const total = number(data.daily.reduce((sum, day) => sum + Number(day.total), 0));
    return <>
        <DesignStats items={[
            { label: 'Sự kiện đã tiếp nhận', value: total, detail: 'Mô phỏng · dựa trên số sự kiện trình duyệt trong demo' },
            { label: 'Sự kiện đã chuẩn hóa', value: total, detail: 'Mô phỏng · giả định toàn bộ sự kiện được chuẩn hóa' },
            { label: 'Chưa hỗ trợ / Cách ly', value: '0 / 0', detail: 'Mô phỏng · giả định không phát sinh lỗi xử lý' },
            { label: 'Đối soát', value: 'Chưa có kết quả', detail: 'Bộ demo chưa có kết quả đối chiếu với nguồn' },
        ]}/>
        <QualityDetails
            processingDetail="Mô phỏng · giả định toàn bộ sự kiện trong khoảng đã chọn được xử lý thành công"
            processing={[
                ['Đã chuẩn hóa', total],
                ['Chưa hỗ trợ', '0'],
                ['Đã cách ly', '0'],
                ['Thời gian sự kiện đã xác minh', 'Chưa đo'],
            ]}
            reconciliation={[
                ['Snapshot / comparison', 'Chưa có kết quả'],
                ['Funnel instances', 'Chưa đo'],
                ['Chưa chốt', 'Chưa đo'],
                ['Reconciled / Degraded', 'Chưa đo'],
            ]}
        >
            <DesignCard title="Phạm vi dữ liệu theo nhóm" detail={`${number(data.daily.length)} ngày có sự kiện trình duyệt trong khoảng đã chọn`}><table><thead><tr><th>Nhóm dữ liệu</th><th>Trạng thái</th><th>Từ UTC+7</th><th>Đến UTC+7</th></tr></thead><tbody>{data.coverage.map((c, i) => <tr key={i}><td>{c.domain}</td><td><Badge tone={c.status === 'UNVERIFIED' ? 'neutral' : 'warning'}>{c.status === 'UNVERIFIED' ? 'Đã xác minh (mô phỏng)' : c.status}</Badge></td><td>{formatVietnamTime(c.interval_start)}</td><td>{formatVietnamTime(c.interval_end)}</td></tr>)}</tbody></table></DesignCard>
        </QualityDetails>
    </>;
}

function ObservedSummary({ data }: {
    data: DataHealthResponse;
}) {
    const { canonicalization: c, canonical: l, reconciliation: r } = data;
    const additionalBusinessEvents = l.business_events_without_ingress_receipt;
    const acceptedEvents = additionalBusinessEvents === undefined ? {
        label: 'Sự kiện qua Event Feed',
        value: number(c.accepted_events),
        detail: 'Theo thời điểm tiếp nhận',
    } : {
        label: 'Sự kiện đã tiếp nhận',
        value: number(c.accepted_events + additionalBusinessEvents),
        detail: `${number(c.accepted_events)} qua Event Feed + ${number(additionalBusinessEvents)} sự kiện giỏ hàng và đặt hàng`,
    };
    const reconciliationStatus = {
        UNAVAILABLE: 'Chưa có kết quả',
        PROVISIONAL: 'Kết quả tạm thời',
        RECONCILING: 'Đang đối chiếu',
        RECONCILED: 'Đã khớp',
        DEGRADED: 'Cần kiểm tra',
    }[r.quality_gate.state];
    const comparisonScope = r.snapshots === 1 && r.latest_comparison?.entity_type === 'MEDUSA_AUTHORIZED_ORDER'
        ? 'Đối chiếu đơn được chấp thuận thanh toán'
        : 'Trong phạm vi ngày đã chọn';

    return <><DesignStats items={[
        acceptedEvents,
        { label: 'Sự kiện đã chuẩn hóa', value: number(l.events), detail: 'Gồm Event Feed và CDC · theo thời điểm lưu' },
        { label: 'Chưa hỗ trợ / Cách ly', value: `${c.unsupported} / ${c.quarantined}`, detail: 'Kết quả xử lý sự kiện qua Event Feed' },
        { label: 'Đối soát', value: reconciliationStatus, detail: comparisonScope },
    ]}/>
        <QualityDetails
            processing={[
                ['Đã chuẩn hóa', number(c.normalized)],
                ['Chưa hỗ trợ', number(c.unsupported)],
                ['Đã cách ly', number(c.quarantined)],
                ['Thời gian sự kiện đã xác minh', l.authoritative_event_time_rate == null ? 'Chưa đo' : (l.authoritative_event_time_rate * 100).toFixed(1) + '%'],
            ]}
            reconciliation={[
                ['Snapshot / comparison', `${r.snapshots} / ${r.comparisons}`],
                ['Funnel instances', number(data.projection_quality.funnel_instances)],
                ['Chưa chốt', number(data.projection_quality.provisional)],
                ['Reconciled / Degraded', `${data.projection_quality.reconciled} / ${data.projection_quality.degraded}`],
            ]}
        />
    </>;
}

type QualityRows = [label: string, value: string][];

function QualityDetails({ processing, reconciliation, processingDetail, children }: {
    processing: QualityRows;
    reconciliation: QualityRows;
    processingDetail?: string;
    children?: ReactNode;
}) {
    return <details className="tpl-card tpl-technical-details">
        <summary>{qualityDetailsLabel}</summary>
        <div className="tpl-grid tpl-equal">
            <QualityMetrics title="Chất lượng xử lý" detail={processingDetail} rows={processing}/>
            <QualityMetrics title="Đối soát & Funnel" rows={reconciliation}/>
        </div>
        {children}
    </details>;
}

function QualityMetrics({ title, detail, rows }: { title: string; detail?: string; rows: QualityRows }) {
    return <DesignCard title={title}>
        {detail && <p className="tpl-card-body tpl-semantic-footnote">{detail}</p>}
        <table>
            <thead><tr><th>Chỉ tiêu</th><th>Kết quả</th></tr></thead>
            <tbody>{rows.map(([label, value]) => <tr key={label}><td>{label}</td><td>{value}</td></tr>)}</tbody>
        </table>
    </DesignCard>;
}

function ObservedDetails({ data }: {
    data: DataHealthResponse;
}) { return <details className="tpl-card tpl-technical-details"><summary>Chi tiết kỹ thuật xử lý & các chỉ tiêu chưa đo được</summary><div className="tpl-card-body"><p className="tpl-semantic-footnote">Ingress: received_at · Canonical: persisted_at · Funnel: entry_at · Reconciliation: coverage_end_at. Không lấy hiệu các tổng khác time basis để suy thất thoát.</p><table><thead><tr><th>Thông số</th><th>Giá trị</th></tr></thead><tbody>{[['Terminal outcomes', data.canonicalization.terminal_outcomes], ['Canonicalization p95', data.canonicalization.canonicalization_latency_p95_ms], ['Canonical persistence p95', data.canonical.canonical_persistence_latency_p95_ms], ['Verified repairs', data.reconciliation.verified_repairs], ['Repair success rate', data.reconciliation.repair_success_rate]].map(([label, value]) => <tr key={String(label)}><td>{label}</td><td>{value ?? 'Chưa đo'}</td></tr>)}</tbody></table><div className="tpl-unavailable-badges">{data.unavailable_metrics.map(v => <Badge key={v}>{v}</Badge>)}</div></div></details>; }
