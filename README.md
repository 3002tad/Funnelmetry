# Funnelmetry

**Nền tảng dữ liệu và phân tích thương mại điện tử tích hợp AI Agent**

Funnelmetry là dự án khóa luận tốt nghiệp hướng tới một nền tảng tự triển khai: thu thập hành vi mua sắm, đồng bộ dữ liệu nghiệp vụ, tổ chức dữ liệu phân tích và hỗ trợ khai thác bằng ngôn ngữ tự nhiên. Hệ thống kết hợp **Browser SDK, Change Data Capture (CDC), xử lý luồng và DB-GPT**, trong đó phân tích hành trình mua hàng là một nghiệp vụ trọng tâm.

**Medusa là cửa hàng tham chiếu để triển khai và kiểm chứng tích hợp.** Nền tảng phân tích được phát triển độc lập với cửa hàng; kết nối thêm một hệ thống thương mại điện tử khác cần ánh xạ dữ liệu và xác nhận ngữ nghĩa tương ứng.

[Cài đặt](INSTALL.md) · [Kiến trúc](docs/current/SYSTEM.md) · [Dữ liệu và contract](docs/current/DATA.md) · [Tài liệu hiện hành](docs/current/README.md) · [English](README.en.md) · [MIT License](LICENSE)

![Giao diện tổng quan Funnelmetry: xu hướng hoạt động, sản phẩm được quan tâm và cơ cấu sự kiện](docs/images/dashboard-overview.png)

*Giao diện tổng quan trên cửa hàng tham chiếu. Số liệu trong ảnh minh họa một phiên kiểm thử, không đại diện cho hoạt động kinh doanh thực tế.*

## Bài toán và mục tiêu

Dữ liệu thương mại điện tử thường nằm ở hai phía: hành vi trước khi mua trên trình duyệt và dữ liệu nghiệp vụ trong hệ thống bán hàng. Việc phân tích cần kết nối hai phía, thống nhất khóa, thời gian và định nghĩa chỉ số trước khi đưa ra kết luận.

Funnelmetry giải quyết bài toán này qua bốn mục tiêu:

- **Thu thập và đồng bộ:** ghi nhận hành vi bằng SDK; cập nhật dữ liệu giỏ hàng, đơn hàng, sản phẩm, danh mục, tồn kho và giá qua CDC.
- **Tổ chức dữ liệu:** chuẩn hóa sự kiện, xây dựng hành trình và các bảng/view phân tích trên PostgreSQL, kèm thông tin chất lượng và nguồn gốc.
- **Phân tích trực quan:** theo dõi xu hướng, nguồn truy cập, tìm kiếm, sản phẩm và các tín hiệu trong hành trình mua sắm.
- **Phân tích với AI:** cho phép Agent tra cứu kiến thức, viết SQL, chạy Python, tạo biểu đồ và giải thích kết quả dựa trên dữ liệu được cấp quyền.

## Kiến trúc và luồng dữ liệu

Sơ đồ dưới mô tả **luồng tích hợp hiện hành**. Dữ liệu hành vi và dữ liệu nghiệp vụ đi theo hai đường riêng, cùng hội tụ vào nền tảng xử lý và lưu trữ phân tích.

```mermaid
flowchart TB
    subgraph Source["Cửa hàng tham chiếu Medusa"]
        Browser["Storefront + Browser SDK"]
        Ingress["Source Ingress / HTTPS Event Feed"]
        MedusaDB[("PostgreSQL Medusa")]
        Browser -->|"HTTP: sự kiện hành vi"| Ingress
    end

    subgraph Pipeline["Funnelmetry Pipeline · Docker Swarm"]
        Connector["Source Connector"]
        Connect["Debezium / Kafka Connect"]
        Kafka[("Apache Kafka")]
        Workers["Chuẩn hóa · Ledger · Journey · Funnel · KPI · CDC projections"]
        PG[("PostgreSQL phân tích")]
        Catalog["Semantic catalog có version"]
        API["Dashboard API"]
        Web["Funnelmetry Web · Admin / Analyst"]
        Connector --> Kafka
        Connect --> Kafka
        Kafka --> Workers --> PG
        PG --> API --> Web
        Catalog --> API
    end

    subgraph AI["AI Agent · DB-GPT"]
        Agent["LLM + SQL / Python / Tools / Skills"]
        KB["Knowledge Base + Vector / Reranker"]
        MySQL[("MySQL nội bộ DB-GPT")]
        Agent <--> KB
        Agent <--> MySQL
    end

    Ingress -->|"HTTPS long-poll · cursor"| Connector
    MedusaDB -->|"Logical WAL"| Connect
    Web <-->|"Phiên đăng nhập tích hợp"| Agent
    Agent -->|"Truy vấn theo quyền"| PG
    Catalog -->|"Đồng bộ metadata / xuất bản kiến thức"| KB
```

**Các ranh giới quan trọng:**

- Browser SDK ghi nhận tương tác như xem sản phẩm, tìm kiếm và bắt đầu checkout. Source Connector đọc Event Feed có xác thực và quản lý cursor.
- CDC đọc thay đổi đã ghi trong PostgreSQL Medusa; các mapper/writer chuyển chúng thành sự kiện hoặc projection phân tích. Backend Integration Kit và đồng bộ catalog bằng API polling đã được loại khỏi luồng live.
- PostgreSQL và semantic catalog giữ dữ liệu, định nghĩa và version làm căn cứ phân tích. Knowledge Base và chỉ mục vector của DB-GPT là các bản dẫn xuất có thể dựng lại.
- DB-GPT chạy bằng Compose riêng, tích hợp phiên đăng nhập và giao diện với Pipeline. MySQL lưu dữ liệu vận hành của DB-GPT; PostgreSQL phục vụ truy vấn phân tích.

Gateway HTTP do Pipeline quản lý là hướng phát triển tiếp theo, **chưa thay thế Source Ingress/Event Feed trong luồng hiện hành**. Xem [kiến trúc chi tiết](docs/current/SYSTEM.md).

## Các nhóm chức năng

| Nhóm | Chức năng tiêu biểu |
| --- | --- |
| Tổng quan và hành trình | Theo dõi hoạt động, sản phẩm được quan tâm và các bước trong hành trình; đối chiếu phạm vi và chất lượng dữ liệu khi đọc chỉ số. |
| Dữ liệu thương mại điện tử | Projection CDC cho catalog, giỏ hàng, trạng thái đơn và thông tin tồn kho/giá; tra cứu sự kiện và dữ liệu tham chiếu. |
| AI phân tích | Hội thoại và câu hỏi tiếp nối; tra cứu KB/metadata; truy vấn SQL, tính toán Python, tạo biểu đồ và lưu sản phẩm của phiên. |
| Tri thức và ngữ nghĩa | Catalog có version, định nghĩa asset/metric, khóa nối, ví dụ truy vấn; Knowledge Base phục vụ truy hồi nội dung giải thích. |
| Ứng dụng và tự động hóa | Ứng dụng multi-agent, workflow AWEL, bảng tổng quan và tác vụ theo lịch trong DB-GPT. |
| Quản trị và vận hành | Hai vai trò Admin/Analyst; quản lý kết nối/model theo quyền; quan sát service, chất lượng và chính sách autoscale cho các service được cho phép. |

LLM đảm nhiệm lập kế hoạch, lựa chọn công cụ và diễn giải. **SQL/Python thực hiện truy vấn và tính toán**; kết quả cần được đọc cùng nguồn dữ liệu, khoảng thời gian, grain và giới hạn bằng chứng. Hệ thống giữ khả năng khám phá dữ liệu của DB-GPT, đồng thời phân biệt kết quả khám phá với metric chính thức.

### Phân tích bằng ngôn ngữ tự nhiên

![Agent tổng hợp kết quả SQL, dẫn nguồn và giải thích giới hạn của số liệu demo](docs/images/readme/agent-analysis.png)

*Ảnh Playwright minh họa câu trả lời có số liệu, nguồn SQL và giới hạn diễn giải. Số phiên và số bản ghi đơn được trình bày ở grain riêng; không tự coi thương số của chúng là conversion.*

### Phối hợp nhiều Agent và trực quan hóa

![Ứng dụng multi-agent hiển thị biểu đồ cột từ kết quả phân tích các dataset demo](docs/images/readme/multi-agent-chart.png)

*Ảnh Playwright minh họa biểu đồ trong ứng dụng multi-agent. Đây là kết quả trên dữ liệu synthetic, dùng để trình diễn luồng truy vấn, phối hợp và hiển thị.*

## Dữ liệu và cách đánh giá

| Loại dữ liệu | Mục đích |
| --- | --- |
| Dữ liệu từ cửa hàng tham chiếu | Kiểm chứng Browser SDK, CDC và khả năng cập nhật dữ liệu từ nguồn sang Pipeline. |
| Dữ liệu synthetic lịch sử | Tạo bối cảnh nhiều tháng để demo phân tích xu hướng, phân rã và câu hỏi tiếp nối; không phải lịch sử kinh doanh thật của Medusa. |

Bộ demo có fixture lịch sử **100.000 session trải 12 tháng**, được tổ chức trong schema `funnelmetry_demo`, cùng manifest/checksum và các câu hỏi SQL chuẩn để đối chiếu. Khi cộng với fixture bổ sung, tổng số trong một phiên demo có thể khác 100.000; cần đọc theo `dataset_id` và coverage tương ứng.

Việc đánh giá được tách thành các lớp:

1. **Dữ liệu:** đối chiếu khóa, thời gian, nguồn, coverage và kết quả SQL với fixture/manifest.
2. **Tích hợp:** kiểm tra CDC, replay/dedup và các projection theo contract của từng luồng.
3. **Ứng dụng:** thao tác end-to-end bằng Playwright trên từng module và theo vai trò.
4. **AI Agent:** đối chiếu câu trả lời với SQL chuẩn, nguồn truy hồi và trace công cụ; theo dõi token, thời gian và khả năng giữ context qua câu hỏi tiếp nối.

Các ảnh trong README là ảnh chụp từ những lần kiểm thử, **không phải chứng nhận mọi chức năng hoặc mọi model đều đạt chất lượng như nhau**. Xem [metadata và tích hợp DB-GPT](docs/current/DB_GPT_METADATA_AND_VECTOR.md) và [công cụ tạo dữ liệu demo](tools/demo-seed-pilot/).

## Kịch bản trình bày gợi ý

1. Thực hiện thao tác trên cửa hàng tham chiếu và giải thích hai đường Browser SDK/CDC.
2. Mở tổng quan, xem sản phẩm và các tín hiệu hành trình trong một khoảng thời gian cố định.
3. Đặt câu hỏi AI trên dataset demo đã chọn, chẳng hạn: **“Trong tháng 10/2026, nguồn UTM nào có nhiều phiên bắt đầu checkout nhưng chưa có đơn tham chiếu trong cửa sổ quan sát?”**
4. Hỏi tiếp để trực quan hóa kết quả; mở SQL/trace để đối chiếu nguồn, cách tính và giới hạn.
5. Minh họa một workflow hoặc tác vụ theo lịch đã cấu hình và kiểm thử trước buổi trình bày.

Chọn đúng datasource, KB có version và model đang khả dụng trước khi demo. Với chỉ số rời bỏ, cần công bố cửa sổ quan sát và điều kiện liên kết; không đánh đồng “chưa quan sát thấy đơn” với “khách chắc chắn bỏ mua”.

## Công nghệ chính

| Lớp | Công nghệ |
| --- | --- |
| Thu thập và đồng bộ | Browser SDK, PostgreSQL logical replication, Debezium, Kafka Connect |
| Streaming và xử lý | Apache Kafka, Node.js, KafkaJS |
| Lưu trữ phân tích | PostgreSQL, SQL views/projections, semantic catalog |
| API và giao diện Pipeline | Express, React, TypeScript, Vite, Tailwind CSS, TanStack Query |
| AI | DB-GPT, LLM API, SQL/Python tools, Knowledge Base, Chroma, embedding/reranker |
| Lưu trữ nội bộ AI | MySQL và volume cho dữ liệu/sản phẩm của DB-GPT |
| Triển khai và kiểm thử | Docker Swarm, Docker Compose cho các thành phần riêng, GitHub Actions, Playwright Firefox |

Chi tiết công nghệ của Pipeline tại [TECH_STACK.md](TECH_STACK.md). Mã nguồn DB-GPT được phát triển trong [repository riêng](https://github.com/3002tad/DB-GPT).

## Cài đặt và cấu trúc repository

Để triển khai Pipeline, bắt đầu từ [INSTALL.md](INSTALL.md), sau đó đọc [hướng dẫn triển khai hiện hành](docs/current/DEPLOYMENT.md). Triển khai CDC và DB-GPT có cấu hình, credential và điều kiện khởi tạo riêng; chạy giao diện đơn lẻ không khởi tạo toàn bộ hệ thống.

| Thư mục / tài liệu | Nội dung |
| --- | --- |
| [`apps/`](apps/) | Dashboard API, Dashboard Web và các ứng dụng HTTP. |
| [`workers/`](workers/) | Xử lý sự kiện, hành trình, funnel và các tác vụ nền. |
| [`analytics/`](analytics/) | SQL và định nghĩa dữ liệu phân tích. |
| [`packages/`](packages/) | SDK, contract và các thư viện dùng chung. |
| [`tools/`](tools/) | Installer Medusa, công cụ CDC, seed và đồng bộ metadata/KB. |
| [`infra/`](infra/), [`runtime/`](runtime/) | Stack manifest, launcher và cấu hình mẫu triển khai. |
| [`docs/current/`](docs/current/) | Tài liệu kiến trúc, dữ liệu, vận hành và giới hạn hiện hành. |

[Chạy riêng giao diện](QUICKSTART.md) · [Vận hành](docs/current/OPERATIONS.md) · [CDC Medusa](docs/current/MEDUSA_REFERENCE_CDC_CURRENT.md) · [Mục lục kỹ thuật](docs/README.md)

## Phạm vi của khóa luận

Funnelmetry là hệ thống phát triển và kiểm thử phục vụ KLTN. Các giới hạn cần giữ khi trình bày:

- Deployment Swarm một node phục vụ phát triển/demo; chưa chứng minh HA cho Kafka/PostgreSQL hoặc khả năng chịu tải production/flash-sale.
- CDC order ON/OFF thể hiện trạng thái hiện diện của bản ghi tham chiếu, **không tự chứng minh thanh toán, giao hàng thành công hoặc doanh thu**.
- Search từ SDK phản ánh nhu cầu tìm kiếm; không mặc nhiên chứng minh đầy đủ liên kết search → cart → order.
- Bộ seed hỗ trợ demo phân tích lịch sử; các kết luận trên đó chỉ có ý nghĩa trong phạm vi dữ liệu synthetic.
- Chất lượng AI phụ thuộc model, dữ liệu, metadata/KB và công cụ. Trace và kết quả truy vấn là căn cứ kiểm tra; lời giải thích của LLM cần được đối chiếu.

Quyết định kiến trúc và định hướng phát triển được quản lý tại [System Backbone](https://github.com/3002tad/System_Backbone). Repository này mô tả và triển khai Pipeline; các tài liệu lịch sử không thay thế runbook hiện hành.
