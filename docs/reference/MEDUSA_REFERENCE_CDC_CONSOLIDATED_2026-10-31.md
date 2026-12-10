# Medusa reference CDC — tóm tắt quyết định, triển khai và bằng chứng

> Bản sao tham chiếu từ [System Backbone](https://github.com/3002tad/System_Backbone/blob/main/docs/implementation/MEDUSA_REFERENCE_CDC_CONSOLIDATED_2026-10-31.md). Backbone giữ thẩm quyền quyết định; bản sao không tự đồng bộ.
> Checkpoint 2026-10-31 không phải số đo runtime hiện tại. Xem [CDC hiện hành](../current/MEDUSA_REFERENCE_CDC_CURRENT.md) để vận hành.

**Checkpoint 2026-10-31, sau CDC-14.** Đây là điểm đọc tập trung cho quá trình
chuyển dữ liệu thương mại điện tử của **Medusa reference** từ Backend Adapter
và Admin API catalog pull sang CDC. Quyết định chuẩn vẫn là
[Decision Record](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/DINH_HUONG_DE_TAI.md) và
[Master Specification](https://github.com/3002tad/System_Backbone/blob/main/MASTER_SPECIFICATION.md); tài liệu này tổng hợp
chúng với local tracker `Funnelmetry_CDC_Migration_Tracking.md` ở workspace
root, các báo cáo Pipeline/Medusa và bằng chứng VPS. Tracker local ghi lịch sử
theo ngày, có đoạn nói “chưa cutover” đúng ở thời điểm cũ; không dùng đoạn đó
để suy ra trạng thái hiện tại. Bản mô tả runtime dành cho operator ở
[Pipeline CDC current](https://github.com/3002tad/Funnelmetry/blob/main/docs/current/MEDUSA_REFERENCE_CDC_CURRENT.md).

## Kết luận hiện hành

> **Runtime đã kiểm định sau checkpoint CDC-14 (DEC-143):** installer V3 chuyển
> search submit sang Browser SDK với keyword đã normalize, submit/page identity,
> session/correlation/time/UTM trong envelope; `cart.item_added` chuyển sang CDC
> `cart_line_item` sau initial snapshot. Backend Integration Kit và server message
> hooks được loại khỏi patch V3; DEC-144 hard-retire producer, credential, current
> mapping và package distribution cũ. CI xác nhận hai đường thu thập.
> V3 còn thêm `context.cart_linked` sau add-to-cart thành công để giữ bằng chứng
> session–`cart_id` CDC; event này không là một lần thêm giỏ thứ hai. Current
> Search được chốt cho Search Demand Analytics độc lập; `context.cart_linked` không
> phải dependency của use case này. Không có metric search→cart trong contract hiện hành.

- **Backend/master data Medusa reference:** ba profile CDC lấy thay đổi đã
  commit từ PostgreSQL WAL trên mạng riêng, qua Debezium Connect/Kafka tới
  mapper/projection/sink và PostgreSQL Pipeline. Installer CI đọc
  `funnelmetry.integration.yaml`, sinh profile CDC/Browser SDK/storefront
  hooks trên nhánh Medusa; source owner cấp quyền replication, publication,
  slot và Pipeline operator vận hành Connect. Installer không tự thay đổi DB
  hay bí mật source.
- **Đường cũ:** Medusa native Funnelmetry `order.placed` subscriber/dispatcher
  và Pipeline `catalog-sync` bằng Medusa Admin API đã gỡ theo CDC-12/13;
  Source Ingress từ chối **message mới** `medusa.order_placed` của reference.
  Historical `order.placed` ledger/profile/facts còn cho truy vấn và replay;
  không viết lại chúng thành CDC state. Medusa Admin/Store API vẫn là API vận
  hành cửa hàng, không bị xóa.
- **Behavior:** Browser SDK phát `behavior.search_query_submitted` và các
  behavioral event hiện hành qua HTTP ingress → Kafka. `cart.item_added` là fact
  CDC từ tăng quantity sau baseline; không còn storefront server producer.
  CDC không nhận browser event.
- **Runtime:** CDC-14 chuyển stop-first sang stack `funnelmetry_cdc` sáu
  service, 1/1 mỗi service. `funnelmetry_vps_live` vẫn là stack Pipeline chính.
  Quality monitor trả `PASS_ACTIVE_LEASE`; cả ba public health endpoint đạt
  HTTP 200 tại checkpoint. Tên slot/topic/group/mapper volume có chữ
  `shadow` được giữ để bảo toàn state và offset, **không** hàm ý runtime còn
  chạy ở shadow. Không chạy hai owner trên cùng replication slot/group.

## Ngữ nghĩa và dữ liệu được công bố

| Luồng | Contract/grain | Quyền đọc và giới hạn |
|---|---|---|
| Order current state | [`reference.medusa.order_recorded_state.v2`](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/REFERENCE_MEDUSA_ORDER_RECORDED_STATE_V2.md); key source × coverage epoch × order, metric funnel riêng ở grain journey. | `active` dựa trên `order` không soft-delete, link `order_cart` hợp lệ và cart completed. Initial snapshot chỉ là BASELINE, không tạo ON; sau activation mới có ON/OFF có thể rút lại. `reference-commerce-current-state@2.0.0` và `metric.reference_currently_recorded_journey_count@2.0.0` không phải canonical `order.placed`, conversion lịch sử hoặc revenue. |
| Catalog/master | `reference.medusa.catalog_master_data.v1`; product, variant, category và quan hệ. | Initial snapshot rồi CDC, source/projection/offset và lease phải khớp. Dùng current product reference; không viết lại giá trị đơn hàng quá khứ. |
| Inventory/price | `reference.medusa.inventory_price_context.v2`; 16 bảng quan hệ, giá, tồn kho và ngữ cảnh. | Current-offer metadata `asset.reference_medusa_current_offer@1.0.0` ở grain source × variant × sales channel × region × currency. Tồn kho khả dụng không suy từ một `inventory_level`; shape chưa chứng minh trả `UNVERIFIED`, lease lỗi trả `BLOCKED_BY_QUALITY`. Không suy ra historical order amount. |

Slot mất tạo **coverage gap `INCOMPLETE`**; snapshot epoch mới phục hồi
current state nhưng không phát lại occurrence bị mất. Transaction `END`,
ordered prefix, checkpoint/inbox và idempotent mapper/sink là ranh giới replay.
Các payment/capture/refund/fulfillment/delivery metric, net/paid revenue và
`order.completed` cần contract nguồn và analytical semantics riêng. Một
Medusa reference không chứng minh tích hợp tự động mọi website.

## Lộ trình đã thực hiện và bằng chứng chính

| Chặng | Kết quả được xác nhận |
|---|---|
| CDC-00–09 | Khảo sát Medusa 2.19.0, loại các marker DB không tương đương native `order.placed`; WAL logical message hoạt động ở normal path nhưng thiếu marker khi source write lỗi. Phê duyệt contract current-state riêng v1/v2; shadow mapper/sink, snapshot catalog và installer mẫu đạt replay/dedup/đối chiếu. |
| CDC-10 | Trên clone: Connect/Kafka outage, mất slot, snapshot epoch mới, snapshot bị ngắt, mất slot lần hai, replay và đo tải/WAL. Lost WAL không được coi là đã thu đủ; gap là `INCOMPLETE`. Ngân sách đo trên clone **không** là SLO production. |
| CDC-11 | Ba connector/profile order v2, catalog, inventory/price trên topology VPS; 23 bảng allowlist (3 + 4 + 16), initial snapshots và quality gate/offset reconciliation đạt. Runbook theo ngày là hồ sơ chuyển trạng thái, không là lệnh triển khai mới. |
| CDC-12 | Catalog read path và current-offer metadata quality-gated ACTIVE; order current-state profile/metric v2 ACTIVE riêng. Medusa native Backend Adapter được installer gỡ; một checkout mới lên CDC ON mà không sinh canonical `order.placed`. Historical commerce-conversion activation dừng nhận event mới, dữ liệu cũ giữ nguyên. |
| CDC-13 | Installer CDC-only và Source Ingress retirement guard, gỡ `catalog-sync`/Admin API pull và credential Pipeline; CI Pipeline/Medusa và API image pass. Medusa Secret API Key riêng được giữ theo quyết định người dùng nhưng Pipeline không dùng. Browser/storefront feed tiếp tục. |
| CDC-14 | Backup/restore rehearsal PASS, cutover stop-first sang `funnelmetry_cdc` 6/6; source/projection khớp 104 product, 16 bảng stage-2, 187 current-state order; fact offset 376, quality `PASS_ACTIVE_LEASE`. Cart rỗng sau cutover làm Kafka cart end và mapper applied offset 559→560. Gỡ stack cũ và dọn chính xác clone test/rollback theo inventory. |

Xem [CDC-13 retirement](https://github.com/3002tad/Funnelmetry/blob/main/docs/archive/checkpoints/CDC13_RETIREMENT_2026-10-31.md)
và [CDC-14 execution](https://github.com/3002tad/Funnelmetry/blob/main/docs/archive/checkpoints/CDC14_RUNTIME_EXECUTION_2026-10-31.md)
để kiểm tra commit, image digest, backup, số lượng tài nguyên và gate chi tiết.
Tài liệu kiểm kê CDC-14 là **baseline trước dọn**, không phải inventory live.

## Giới hạn và công việc độc lập

1. Chưa chứng nhận flash-sale/production SLO, multi-node HA hoặc retention
   theo thời gian chỉ từ các mẫu tải clone/reference; đo peak WAL, lag, disk,
   outage và recovery cho môi trường triển khai thực tế.
2. Các shape giá, stock, reservation, multi-location phức tạp ngoài tập đã
   đối chiếu vẫn phải công bố `UNVERIFIED` hoặc chặn bằng quality gate.
3. Gateway HTTP → Kafka cần contract receipt/dedup/recovery, scale và cutover
   riêng cho Browser SDK/storefront. CDC tiếp tục đọc WAL trực tiếp; không
   chuyển WAL qua Gateway. Xem [Gateway backlog](https://github.com/3002tad/System_Backbone/blob/main/docs/implementation/DEFERRED_GATEWAY_KAFKA_INGRESS_DIRECTION_2026-10-15.md).
4. Theo DEC-146, [DB-GPT Agent/UI và mở rộng tool/skill](https://github.com/3002tad/System_Backbone/blob/main/docs/implementation/Funnelmetry_DB_GPT_And_Embedded_Agent_Ideas_2026-10-23.md)
   là ưu tiên phát triển sau CDC reference và trước implementation Gateway.
   Metadata/quality/evidence cho các nghiệp vụ được chọn phải được bảo toàn;
   Agent hiện hành chỉ là runtime chuyển tiếp. Agent chủ động theo lịch/sự kiện
   trong module là pha mở rộng tiếp theo, chưa phải runtime hiện hành.

## Chỉ mục tài liệu nguồn

**Quyết định và local plan.** DEC-119/135/136/140/141/142 trong
[Decision Record](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/DINH_HUONG_DE_TAI.md),
[contract v1](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/REFERENCE_MEDUSA_ORDER_RECORDED_STATE_V1.md),
[contract v2](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/REFERENCE_MEDUSA_ORDER_RECORDED_STATE_V2.md),
[đề xuất acquisition 15/10](https://github.com/3002tad/System_Backbone/blob/main/docs/implementation/PROPOSED_CDC_DATA_PLATFORM_ACQUISITION_2026-10-15.md),
local `Funnelmetry_CDC_Migration_Tracking.md`. Local plan không được push theo
yêu cầu trước đó; bản tóm tắt này ghi lại trạng thái cuối CDC-14.

**Pipeline docs.** Các checkpoint tại `Streaming_Pipeline/docs/`:
`CDC11_THREE_STREAM_CUTOVER_RUNBOOK.md`,
`CDC12_CATALOG_CANARY_2026-10-30.md`,
`CDC12_STAGE2_REFERENCE_OFFER.md`,
`CDC12_ORDER_REFERENCE_PROFILE_2026-10-30.md`,
`CDC12_REFERENCE_CURRENT_OFFER_METADATA_2026-10-30.md`,
`CDC13_RETIREMENT_2026-10-31.md`,
`CDC14_RUNTIME_CONSOLIDATION_PLAN_2026-10-31.md`,
`CDC14_RUNTIME_EXECUTION_2026-10-31.md`,
`CDC14_VPS_RESOURCE_INVENTORY_2026-10-31.json` và
`MEDUSA_REFERENCE_CDC_CURRENT.md`. Inventory JSON là chứng cứ trước cleanup.

**Installer/Medusa.** `Streaming_Pipeline/tools/medusa-ci-installer/CDC_DEVELOPMENT.md`,
`Medusa_Reference/docs/FUNNELMETRY_CDC_DEVELOPMENT.md`,
`Medusa_Reference/docs/CDC_ORDER_DB_SEMANTIC_EVIDENCE_2026-10-27.md` và
`Medusa_Reference/funnelmetry.integration.yaml`. Manifest còn tên kỹ thuật
`*_shadow` do liên tục vật lý; `bindings.medusa_backend: []` là ranh giới
source hiện hành.

**Shadow/conformance archive trong Pipeline.** Dưới
`Streaming_Pipeline/tools/archive/medusa-reference-cdc-shadow/`, nhóm marker và
order-state gồm `VALIDATION_2026-10-27.md`, `MARKER_PROBE_2026-10-27.md`,
`WAL_MESSAGE_PROBE_2026-10-27.md`,
`NATIVE_WAL_MARKER_CONFORMANCE_2026-10-27.md`,
`ORDER_CDC_VERIFICATION_POINT_AUDIT_2026-10-27.md`,
`ORDER_STATE_GATE_PROBE_2026-10-27.md`,
`ORDER_STATE_SOFT_DELETE_PROBE_2026-10-27.md`,
`REFERENCE_ORDER_RECORDED_STATE_CONTRACT_V1.md`,
`REFERENCE_MAPPER_RUNTIME_EVIDENCE_2026-10-27.md` và
`REFERENCE_ANALYTICS_RUNTIME_EVIDENCE_2026-10-27.md`.

Nhóm installer/recovery: `INSTALLER_RUNTIME_EVIDENCE_2026-10-27.md`,
`INSTALLER_RESUME_DATA_EVIDENCE_2026-10-28.md`,
`CDC_RECOVERY_FAULT_EVIDENCE_2026-10-28.md`,
`CDC_SLOT_LOSS_RECOVERY_DESIGN_CANDIDATE_2026-10-28.md`,
`CDC10_REBASELINE_EVIDENCE_2026-10-28.md`,
`CDC10_DURABLE_SLOT_RECOVERY_EVIDENCE_2026-10-28.md`,
`CDC10_LAG_LOAD_RETENTION_EVIDENCE_2026-10-28.md` và
`CDC10_SECOND_LOSS_SNAPSHOT_LOAD_BUDGET_2026-10-28.md`.

Nhóm catalog/inventory/read path: `CATALOG_CDC_SHADOW_EVIDENCE_2026-10-28.md`,
`CATALOG_CDC_STAGE2_SCOPE.md`,
`CATALOG_CDC_STAGE2_SHADOW_EVIDENCE_2026-10-29.md`,
`CATALOG_CDC_STAGE2_V2_SHADOW_EVIDENCE_2026-10-29.md`,
`CATALOG_GOVERNED_CANDIDATE_EVIDENCE_2026-10-29.md`,
`CATALOG_STAGE1_STAGE2_READ_PATH_CANDIDATE_2026-10-29.md`,
`INVENTORY_PRICE_GOVERNED_CANDIDATE_EVIDENCE_2026-10-29.md`,
`INVENTORY_PRICE_KIT_SINGLE_LOCATION_EVIDENCE_2026-10-30.md`,
`INVENTORY_PRICE_MULTILOCATION_EVIDENCE_2026-10-29.md`,
`INVENTORY_PRICE_REGION_SALE_EVIDENCE_2026-10-30.md`,
`INVENTORY_PRICE_RESOLVER_CANDIDATE_EVIDENCE_2026-10-29.md`,
`ORDER_V2_JOURNEY_READ_PATH_CANDIDATE_2026-10-29.md`,
`REFERENCE_ORDER_V2_GOVERNED_SINK_CANDIDATE_EVIDENCE_2026-10-29.md`,
`REFERENCE_ORDER_V2_MAPPER_CHAIN_CANDIDATE_EVIDENCE_2026-10-29.md` và
`REFERENCE_ORDER_V2_QUALITY_GATE_EVIDENCE_2026-10-29.md`. Các file này là
bằng chứng theo checkpoint; không dùng Compose/probe clone làm lệnh runtime
cho VPS hiện hành.
