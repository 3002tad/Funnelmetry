# Behavior Event Catalog v2 — add outcome và server-side search hook

> Bản sao tham chiếu từ [System Backbone](https://github.com/3002tad/System_Backbone/blob/main/docs/implementation/BEHAVIOR_EVENT_CATALOG_V2_ROLLOUT.md). Backbone giữ thẩm quyền quyết định; bản sao không tự đồng bộ.
> Phần search/backend hook đã được DEC-143/144 thay thế: search dùng Browser SDK `behavior.search_query_submitted`, cart dùng CDC; Backend Integration Kit đã retired. Xem [CDC hiện hành](../current/MEDUSA_REFERENCE_CDC_CURRENT.md) và [catalog trong code](../../packages/behavior-event-catalog/src/index.js).

> **Ngày chốt:** 2026-09-20
> **Decision:** DEC-115
> **Trạng thái:** `APPROVED CONTRACT; CATALOG V2 SOURCE IMPLEMENTED; DEC-119 PIPELINE SEMANTIC MIGRATION PENDING`
> **Supersedes:** composition/producer policy của Behavior Event Catalog v1; v1 vẫn là provenance.

## 1. Mục tiêu

Catalog v2 giảm signal trùng/không cần thiết trong conversion funnel:

- loại `cart.add_clicked` khỏi active catalog và reference instrumentation;
- giữ `cart.item_added` backend-confirmed làm add-to-cart step duy nhất của strict funnel;
- chuyển `behavior.search_submitted` từ Browser SDK sang source-side semantic integration hook;
- cho phép phân tích search term bằng query đã normalize/sanitize mà không lưu raw query;
- giữ non-interference: Search API và commerce flow không phụ thuộc Funnelmetry.

## 2. Active behavior catalog

| Event | Class | Producer reference |
|---|---|---|
| `behavior.page_viewed` | `CLIENT_OBSERVATION` | Browser SDK |
| `behavior.scroll_depth_reached` | `CLIENT_OBSERVATION` | Browser SDK |
| `promotion.banner_impression` | `CLIENT_OBSERVATION` | Browser SDK |
| `promotion.banner_clicked` | `BEHAVIOR_INTENT` | Browser semantic hook |
| `behavior.search_submitted` | `BEHAVIOR_INTENT` | Source-side Search integration hook |
| `behavior.filter_applied` | `BEHAVIOR_INTENT` | Browser semantic hook |
| `behavior.product_viewed` | `BEHAVIOR_INTENT` | Browser semantic hook |
| `checkout.started` | `BEHAVIOR_INTENT` | Browser semantic hook |

`cart.add_clicked` không còn thuộc active catalog. Event lịch sử vẫn được ledger giữ nguyên theo
schema/mapping version cũ; không rewrite hoặc xóa lịch sử. Producer/manifest v2 phải ngừng phát event này.

Reference Commerce Conversion hiện hành:

```text
behavior.product_viewed
→ cart.item_added
→ checkout.started
→ order.placed
```

Theo DEC-119, Medusa native `order.placed` phát `medusa.order_placed` và Pipeline map versioned sang canonical `order.placed`. Đây là reference order-conversion boundary. `order.accepted` chỉ là optional capability cho source có transition acceptance riêng.

Reference source schema v2 phải giữ stored `cart_id`, `correlation_id = cart:<cart_id>`, consented opaque browser identity khi event được phát ở browser/storefront boundary, và `total_amount` dạng decimal string theo Medusa major currency units. `currency_code` phải là ISO-4217 ba ký tự; tên `total_minor` không được dùng cho Medusa v2 major-unit values.

Theo DEC-121, Browser SDK có thể tự gắn raw first-touch `utm_source` tại
`source_metadata.utm_source` cho mọi browser-produced event. Đây là session attribution metadata,
không phải field payload riêng của từng behavior event; catalog validator không normalize hoặc
gán canonical traffic-source meaning. Các UTM field khác và Pipeline mapping registry chưa thuộc
rollout này.

## 3. Search event contract

Reference payload:

```json
{
  "search_interaction_id": "search_opaque_id",
  "query_normalized": "ao thun nam",
  "outcome": "succeeded",
  "result_count": 24
}
```

Rules:

- `search_interaction_id` là opaque ID được tạo một lần cho intentional submit và giữ ổn định qua
  retry/refresh của cùng interaction; stable event ID phải derive từ ID này.
- `query_normalized` bắt buộc Unicode-normalize, trim, collapse whitespace, lowercase theo normalizer
  versioned và enforce catalog bound trước enqueue.
- Email, phone, credential, payment data và field nhạy cảm phải redact/reject trước event builder.
- Raw query không được đưa vào event, structured log, metric label, error message hoặc delivery queue.
- `outcome` là `succeeded | failed`. `result_count` bắt buộc khi `succeeded`, không âm và không có
  khi source không có authoritative result.
- Pagination, sort, filter, autocomplete, render lại và technical retry không tạo search interaction mới.
- Browser có thể chuyển opaque interaction/correlation context nhưng không phát event search thứ hai.

## 4. Integration hook boundary

Reference hook nằm tại wrapper/server action gọi Search API, không sửa Medusa core và không intercept
mù mọi request catalog:

```text
intentional search request
→ local normalize/sanitize
→ existing Search API
→ observe original outcome/result count
→ enqueue tracking without awaiting network delivery
→ return/rethrow original Search API result unchanged
```

Invariant bắt buộc:

- local normalize/event build có chi phí bounded;
- enqueue trả ngay vào bounded in-process queue hoặc equivalent approved async handoff;
- timeout/retry/circuit breaker chỉ áp dụng ở delivery worker;
- queue full, missing config/signing key, Source/Pipeline outage hoặc mapping failure không thay đổi
  Search API status/body, host retry hay commerce state;
- warning phải rate-limit và không chứa query;
- tracking không retry Search API và Search API không retry vì tracking;
- Pipeline unavailable sau Source durable acceptance được xử lý bằng Event Feed cursor/catch-up;
- loss trước Source durable acceptance được đo bằng hook/queue metrics, không che giấu bằng claim exactly-once.

## 5. Cross-repository change plan

### System_Backbone

- Master v0.3.13 cùng DEC-115/119 là normative contract.
- Catalog v1 giữ provenance; file này là rollout hiện hành.

### Streaming_Pipeline

- phát hành Behavior Event Catalog v2, bỏ `cart.add_clicked` khỏi type/validator/mapping;
- thay payload validator của `behavior.search_submitted` theo §3;
- cập nhật Browser SDK allowlist/tests để search text không vào browser queue;
- cập nhật Medusa installer/manifest/planner để sinh server hook và bỏ add-click patch;
- bump catalog/mapping/package version tương xứng; không đổi semantics dưới version cũ;
- generic V2 Events/analytics đọc `query_normalized` theo access/retention policy, không dùng V1 table.

### Medusa_Reference

- xóa `cart.add_clicked` khỏi manifest, generated client và product action hook;
- bỏ browser `trackSearchSubmitted`;
- thêm server-only Search integration hook dùng shared managed dispatcher;
- hook chỉ chạy cho intentional submit, sinh stable interaction/event ID và enqueue sau outcome;
- secret/signing key chỉ ở server runtime; không đưa vào `NEXT_PUBLIC_*` hoặc browser bundle;
- giữ product view, checkout start và authoritative backend events độc lập.

## 6. Acceptance gates

1. **Contract:** catalog v2 type/payload/privacy fixtures pass; v1 fixtures vẫn truy vết được.
2. **No add-click:** active manifest, installer output, Medusa UI và API bot không phát
   `cart.add_clicked`; historical canonical rows không bị mutate.
3. **Search semantics:** một intentional submit tạo tối đa một logical search event qua
   retry/refresh; pagination/autocomplete không tạo event mới.
4. **Privacy:** raw query/PII fixtures không xuất hiện trong event, queue, warning hoặc logs.
5. **Failure isolation:** tắt signing config, Source Ingress, Event Feed và Pipeline lần lượt;
   Search API response/status vẫn giống control run và hook không block request.
6. **Delivery:** Source-accepted search event giữ stable `(source_id,event_id)`, Pipeline replay/catch-up
   không double-apply canonical/analytical effect.
7. **Analytics:** search result/top-query projection chỉ claim support sau canonical v2 runtime evidence;
   `cart.item_added` chỉ claim khi authoritative producer và mapping đã có.
8. **Minimal attribution:** browser event trong session có landing `utm_source` giữ đúng raw value
   trong `source_metadata`; thiếu consent hoặc lỗi URL/storage không chặn page/event lifecycle.

## 7. Compatibility và rollback

- Đây là breaking catalog change; producer/consumer phải pin explicit catalog/mapping version.
- Trong rollout window, Normalizer có thể đọc v1 và v2 theo source schema version, nhưng active
  producer chỉ phát một version cho cùng interaction.
- Rollback v2 được phép khôi phục package/binding version trước, nhưng không được map
  `cart.add_clicked` thành `cart.item_added` hoặc gửi raw search text.
- Nếu server hook chưa sẵn sàng, capability search phải báo `DISABLED/IN_PROGRESS`; không âm thầm
  phục hồi browser-side raw query tracking.
