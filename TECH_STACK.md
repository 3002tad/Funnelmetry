# Công nghệ của Funnelmetry

**Tiếng Việt** · [English](#english)

| Thành phần | Công nghệ | Vai trò trong Funnelmetry |
|---|---|---|
| Thu thập hành vi | [Browser SDK của Funnelmetry](packages/browser-sdk/README.md) | Ghi nhận tương tác của khách trên trình duyệt và gửi sự kiện từ cửa hàng. |
| Đồng bộ dữ liệu cửa hàng | [Medusa, PostgreSQL, Debezium và Kafka Connect](infra/swarm-cdc-live.yml) | Đọc các thay đổi trong cơ sở dữ liệu Medusa và chuyển chúng thành luồng sự kiện CDC. |
| Xử lý sự kiện | [Apache Kafka, Node.js và KafkaJS](workers/funnel-processor/package.json) | Kafka truyền sự kiện giữa các dịch vụ. Worker Node.js dùng KafkaJS để đọc sự kiện và tổng hợp các bước trong phễu. |
| Dữ liệu phân tích | [PostgreSQL và SQL](analytics/sql/) | Lưu và truy vấn dữ liệu dùng cho các chỉ số phân tích. |
| Dashboard API | [Node.js, Express và node-postgres](apps/dashboard-api/package.json) | Cung cấp API cho dashboard và truy vấn PostgreSQL qua thư viện `pg`. |
| Giao diện | [React, TypeScript, React Router, TanStack Query, Tailwind CSS và Vite](apps/dashboard-web/package.json) | React và TypeScript xây dựng giao diện. React Router xử lý điều hướng, TanStack Query quản lý dữ liệu từ API, Tailwind CSS hỗ trợ định kiểu và Vite đóng gói ứng dụng. |
| Triển khai | [Docker và Docker Swarm](docs/current/DEPLOYMENT.md) | Đóng gói các dịch vụ thành container và triển khai chúng theo stack. |
| Giám sát tùy chọn | [Prometheus và Grafana](infra/swarm-monitoring.yml) | Khi bật stack giám sát, Prometheus thu thập số liệu vận hành và Grafana hiển thị chúng. |
| Tích hợp liên tục | [GitHub Actions](.github/workflows/) | Chạy kiểm tra bộ cài CDC và phát hành image hoặc gói tích hợp theo từng workflow. |

## English

[Tiếng Việt](#công-nghệ-của-funnelmetry) · **English**

| Component | Technology | Role in Funnelmetry |
|---|---|---|
| Behavior tracking | [Funnelmetry browser SDK](packages/browser-sdk/README.md) | Captures shopper interactions in the browser and sends events from the storefront. |
| Store data integration | [Medusa, PostgreSQL, Debezium, and Kafka Connect](infra/swarm-cdc-live.yml) | Captures changes in the Medusa database and streams them as change data capture (CDC) events. |
| Event processing | [Apache Kafka, Node.js, and KafkaJS](workers/funnel-processor/package.json) | Kafka carries events between services. Node.js workers consume them with KafkaJS and aggregate funnel steps. |
| Analytics storage | [PostgreSQL and SQL](analytics/sql/) | Store and query the data behind analytical metrics. |
| Dashboard API | [Node.js, Express, and node-postgres](apps/dashboard-api/package.json) | Serve dashboard requests and query PostgreSQL through the `pg` client. |
| Web dashboard | [React, TypeScript, React Router, TanStack Query, Tailwind CSS, and Vite](apps/dashboard-web/package.json) | React and TypeScript power the interface. React Router handles navigation, TanStack Query manages API data, Tailwind CSS provides styling utilities, and Vite bundles the app. |
| Deployment | [Docker and Docker Swarm](docs/current/DEPLOYMENT.md) | Package services as containers and deploy them in stacks. |
| Optional monitoring | [Prometheus and Grafana](infra/swarm-monitoring.yml) | When the monitoring stack is enabled, Prometheus collects operational metrics and Grafana visualizes them. |
| Continuous integration | [GitHub Actions](.github/workflows/) | Runs CDC installer checks and publishes images and integration packages through dedicated workflows. |
