import { formatVietnamTime } from '../../lib/date-range'
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { apiRequest, analyticsSourceId } from '../../lib/api';
import { PageHeader } from '../../components/ui/page';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { DesignCard, DesignStats } from '../../components/ui/prototype';
import { DesignDialog } from '../../components/ui/design-dialog';
type Worker = {
    worker: string;
    status: string;
    ready: boolean | null;
    checked_at: string;
};
type Controller = {
    service: string; status: string; recovery_mode?: string; recovery_status?: string; last_observed_at?: string;
    recovery_attempts?: number | null;
    recovery_policy?: {failure_threshold: number; cooldown_ms: number; window_ms: number; max_attempts: number; startup_grace_ms: number; single_replica_only?: boolean; strategy?: string} | null;
    history: {at: string; kind: string; reason: string; action: string; result: string; task_id?: string | null; replaced_task_id?: string | null}[];
};
const modeLabel = (mode?: string) => ({AUTO_RECOVERY: 'Tự phục hồi đang bật', DISABLED: 'Chưa bật tự phục hồi',
    OBSERVE_ONLY: 'Chỉ quan sát', STALE: 'Dữ liệu đã cũ', NEEDS_REVIEW: 'Cần kiểm tra',
    STOPPED: 'Controller đã dừng', IMAGE_MISMATCH: 'Image không khớp'}[mode || ''] || 'Chưa xác minh');
export default function HealthRecoveryPage() {
    const {user} = useAuth(), [tab,setTab] = useState('health'), [selected,setSelected] = useState<Worker | null>(null);
    const workersQuery = useQuery({queryKey:['admin-worker-readiness',user?.id],queryFn:({signal})=>apiRequest<{workers:Worker[];reason?:string}>('/api/v2/admin/worker-readiness',{signal}),retry:false,refetchInterval:15000});
    const controllerQuery = useQuery({queryKey:['admin-scaling',user?.id],queryFn:({signal})=>apiRequest<{controller:Controller;worker_controllers?:Controller[]}>('/api/v2/admin/scaling',{signal}),retry:false,refetchInterval:15000,gcTime:0});
    const workers = workersQuery.isError ? [] : workersQuery.data?.workers ?? [];
    const controllers = controllerQuery.isError ? [] : controllerQuery.data?.worker_controllers ?? (controllerQuery.data?.controller ? [{...controllerQuery.data.controller,service:'canonical-normalizer'}] : []);
    const ready = workers.filter(w=>w.ready === true).length;
    const history = controllers.flatMap(c=>(c.history ?? []).filter(h=>h.kind === 'RECOVERY').map(h=>({...h,service:c.service}))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
    return <div className="tpl-page admin-readable">
        <PageHeader title="Health & Recovery" description="Sức khỏe worker và hoạt động tự phục hồi." actions={<Button variant="outline" disabled={workersQuery.isFetching || controllerQuery.isFetching} onClick={()=>{void workersQuery.refetch();void controllerQuery.refetch();}}><RefreshCw size={14}/>Làm mới</Button>}/>
        <Badge>{analyticsSourceId}</Badge>
        {(workersQuery.isError || controllerQuery.isError) && <p role="alert">Không tải được trạng thái mới nhất. Hãy thử lại.</p>}
        <DesignStats items={[{label:'Worker sẵn sàng',value:workers.length ? `${ready} / ${workers.length}` : 'Chưa đo',detail:'Readiness hiện tại'},
            {label:'Tự phục hồi đang bật',value:controllers.filter(c=>c.recovery_mode === 'AUTO_RECOVERY').length,detail:'Theo worker'},
            {label:'Worker chưa sẵn sàng',value:workers.filter(w=>w.ready === false).length,detail:'Không tự suy ra cần restart'}]}/>
        <nav className="tpl-tabs tpl-module-tabs">{[['health','Health'],['policy','Recovery policy'],['history','Lịch sử recovery']].map(([id,label])=><Button key={id} variant="ghost" aria-pressed={id === tab} onClick={()=>setTab(id)}>{label}</Button>)}</nav>
        {tab === 'health' && <DesignCard title="Trạng thái worker"><div className="tpl-table-scroll"><table><thead><tr><th>Worker</th><th>Readiness</th><th>Tự phục hồi</th><th/></tr></thead><tbody>{workers.map(w=><tr key={w.worker}><td>{w.worker}</td><td><Badge>{w.status}</Badge></td><td>{modeLabel(controllers.find(c=>c.service === w.worker)?.recovery_mode)}</td><td><Button variant="outline" onClick={()=>setSelected(w)}>Xem chi tiết worker</Button></td></tr>)}</tbody></table></div></DesignCard>}
        {tab === 'policy' && <DesignCard title="Recovery policy"><p className="tpl-card-body">Swarm thay task chết hoặc mất liveness. Controller xử lý mất readiness kéo dài khi dependency còn hoạt động, theo cách phục hồi đã cấu hình. Autoscale chờ task thay thế và nhóm Kafka ổn định trước khi tiếp tục.</p><div className="tpl-table-scroll"><table><thead><tr><th>Worker</th><th>Chế độ</th><th>Cách phục hồi</th><th>Ngưỡng lỗi</th><th>Chờ giữa hai lần</th><th>Giới hạn thử</th></tr></thead><tbody>{controllers.map(c=><tr key={c.service}><td>{c.service}</td><td>{modeLabel(c.recovery_mode)}</td><td>{c.recovery_policy?.strategy === 'TARGETED_TASK' ? 'Thay riêng task lỗi' : c.recovery_policy ? 'Service 1 replica' : '—'}</td><td>{c.recovery_policy?.failure_threshold ?? '—'}</td><td>{c.recovery_policy ? `${c.recovery_policy.cooldown_ms / 1000} giây` : '—'}</td><td>{c.recovery_policy ? `${c.recovery_attempts ?? '—'} / ${c.recovery_policy.max_attempts} lần trong ${c.recovery_policy.window_ms / 60000} phút` : '—'}</td></tr>)}</tbody></table></div></DesignCard>}
        {tab === 'history' && <DesignCard title="Lịch sử recovery"><div className="tpl-table-scroll"><table><thead><tr><th>Thời gian</th><th>Worker</th><th>Task</th><th>Hành động</th><th>Lý do</th><th>Kết quả</th></tr></thead><tbody>{history.map((h,i)=><tr key={i}><td>{new Date(h.at).toLocaleString('vi-VN')}</td><td>{h.service}</td><td title={[h.replaced_task_id,h.task_id].filter(Boolean).join(' → ')}>{h.task_id ? `${h.replaced_task_id ? h.replaced_task_id.slice(0,8) + ' → ' : ''}${h.task_id.slice(0,8)}` : '—'}</td><td>{h.action}</td><td>{h.reason}</td><td>{h.result === 'ACCEPTED_AWAITING_READINESS' ? 'Đã yêu cầu thay task · đang chờ readiness' : h.result}</td></tr>)}</tbody></table></div>{!history.length && <p className="tpl-empty">Chưa có lịch sử recovery trong dữ liệu nhận được.</p>}</DesignCard>}
        {selected && <DesignDialog title={`Health · ${selected.worker}`} onClose={()=>setSelected(null)}><p>Readiness: {selected.status}</p><p>Kiểm tra lúc: {formatVietnamTime(selected.checked_at)}</p><p>{modeLabel(controllers.find(c=>c.service === selected.worker)?.recovery_mode)}</p><p>Readiness không chứng minh dữ liệu đã xử lý hết. Liveness do Swarm kiểm tra riêng.</p></DesignDialog>}
    </div>;
}
