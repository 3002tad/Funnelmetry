# Funnelmetry Streaming Pipeline

**Tiếng Việt** · [English](README.en.md)

[Giấy phép MIT](LICENSE)

Funnelmetry là hệ thống phân tích hành vi mua sắm trên cửa hàng trực tuyến. Hệ thống thu thập các tương tác như tìm kiếm và xem sản phẩm, sau đó tổng hợp chúng thành hành trình và phễu mua sắm. Nhờ đó, người phân tích có thể xem khách đi đến bước nào và bước nào có ít khách đi tiếp nhất.

[Cài đặt và chạy toàn bộ pipeline](INSTALL.md) · [Chạy riêng giao diện](QUICKSTART.md) · [Công nghệ](TECH_STACK.md) · [Tài liệu hệ thống](docs/current/README.md)

![Màn hình Tổng quan của Funnelmetry hiển thị xu hướng hoạt động, sản phẩm được quan tâm và cơ cấu sự kiện](docs/images/dashboard-overview.png)

## Ai dùng Funnelmetry?

- **Người phân tích dữ liệu** dùng dashboard để xem nguồn truy cập, theo dõi hành trình và so sánh số khách giữa các bước trong phễu. Ví dụ, khi có nhiều lượt xem sản phẩm, họ có thể kiểm tra bao nhiêu khách đi tiếp đến bước thêm vào giỏ trong khoảng thời gian đã chọn.
- **Người vận hành** dùng giao diện quản trị để theo dõi luồng sự kiện và kiểm tra độ trễ, chất lượng dữ liệu khi một chỉ số trên dashboard có dấu hiệu bất thường.

## Dữ liệu đi từ cửa hàng đến dashboard như thế nào?

1. **Thu thập.** SDK trên trình duyệt ghi nhận tương tác của khách. Một luồng riêng đọc các thay đổi trong cơ sở dữ liệu Medusa (CDC) để cập nhật thông tin như sản phẩm, giá, tồn kho và trạng thái đơn hàng.
2. **Xử lý.** Các worker đọc sự kiện từ Kafka, chuẩn hóa dữ liệu và tổng hợp các bước trong hành trình mua sắm thành chỉ số.
3. **Tra cứu.** Dashboard đọc kết quả qua API. Khi đọc số liệu phễu, người dùng có thể đối chiếu với tình trạng nguồn dữ liệu. Dữ liệu trạng thái đơn hàng từ Medusa được dùng để tham chiếu; cách diễn giải từng chỉ số được mô tả trong [tài liệu về năng lực và giới hạn](docs/current/CAPABILITIES.md).

Repo này chứa mã nguồn và hướng dẫn vận hành pipeline, API và dashboard. Các quyết định kiến trúc được lưu trong [System Backbone](https://github.com/3002tad/System_Backbone).

## Bắt đầu

| Mục đích | Tài liệu |
|---|---|
| Xem các công nghệ sử dụng và vai trò của từng công nghệ | [Công nghệ của Funnelmetry](TECH_STACK.md) |
| Hiểu hệ thống đang phát triển | [Tài liệu hiện hành](docs/current/README.md) |
| Triển khai/kiểm thử Docker Swarm | [Triển khai](docs/current/DEPLOYMENT.md) và [vận hành](docs/current/OPERATIONS.md) |
| Biết chức năng và giới hạn | [Năng lực hiện hành](docs/current/CAPABILITIES.md) |
| Tìm tài liệu kỹ thuật và lịch sử | [Mục lục docs](docs/README.md) |
| Hiểu CDC Medusa reference đang chạy | [CDC hiện hành](docs/current/MEDUSA_REFERENCE_CDC_CURRENT.md) |
| Tìm module trong repo | [Kiến trúc và ownership](docs/current/SYSTEM.md) |

Triển khai Pipeline dùng Docker Swarm: [`runtime/swarm.mjs`](runtime/swarm.mjs), các stack YAML trong [`infra/`](infra/) và `runtime/deploy.env` cục bộ tạo từ [`runtime/deploy.env.example`](runtime/deploy.env.example). CDC Medusa có stack và launcher riêng. Xem [triển khai](docs/current/DEPLOYMENT.md) trước khi chạy. Dữ liệu và credential local không đưa lên Git. Chọn mode theo [DEC-125](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/PIPELINE_PARALLEL_DEMO_AND_MIGRATION_RULES_V1.md); fresh demo không phải authoritative state migration.

Xem tài liệu của từng thành phần trong [mục lục kỹ thuật](docs/README.md). Các tài liệu theo ngày và `docs/archive/` giữ provenance nhưng không phải runbook hiện hành. Đừng suy “đã có file” thành “đã hoàn tất Master” hoặc “đã nghiệm thu production”.
