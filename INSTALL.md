# Chạy toàn bộ pipeline · Run the full pipeline

Hướng dẫn cho một máy Linux x86-64 mới, dùng Bash. Stack chính gồm PostgreSQL, Kafka, các worker, Dashboard API, web và cổng HTTPS. Chọn nguồn dữ liệu ở bước 2 **trước khi tạo stack**. CDC của Medusa có điều kiện riêng ở bước 5.

These Bash instructions target a fresh Linux x86-64 host. The main stack includes PostgreSQL, Kafka, processing workers, the dashboard API and web app, and an HTTPS edge. Choose your data source in step 2 **before creating the stack**. Step 5 covers the separate Medusa CDC integration.

## 1. Chuẩn bị máy · Prepare the host

Cài Git, Node.js 22.12+ và Docker Engine với Docker CLI. Máy cần kéo được các image đã ghim trong cấu hình mẫu, có ổ đĩa bền vững cho PostgreSQL/Kafka và cổng TCP 443 còn trống. Ví dụ dùng tên miền `funnelmetry.local`. Trên máy mở trình duyệt, cấu hình DNS hoặc hosts để tên này trỏ đến IP máy Swarm. Chuẩn bị certificate PEM cho đúng tên miền và private key bên ngoài repo. Trình duyệt cần tin cậy CA cấp certificate.

Install Git, Node.js 22.12+, and Docker Engine with the Docker CLI. The host needs access to the pinned container images, persistent storage for PostgreSQL/Kafka, and an available TCP port 443. Map `funnelmetry.local` to the Swarm host IP in the browser machine’s DNS or hosts file. Prepare a PEM certificate for that hostname and its private key outside the checkout. The browser must trust the issuing CA.

```bash
git clone https://github.com/3002tad/Funnelmetry.git
cd Funnelmetry
docker info --format '{{.OSType}} {{.Swarm.LocalNodeState}}'
```

Nếu kết quả là `linux inactive`, chạy `docker swarm init`. Nếu đã là manager riêng một node, tiếp tục bên dưới. / For `linux inactive`, run `docker swarm init`. On an existing dedicated single-node manager, continue below.

```bash
docker node update --label-add funnelmetry.stateful=true --label-add funnelmetry.edge=true self
cp runtime/deploy.env.example runtime/deploy.env
ENV_FILE="$PWD/runtime/deploy.env"
```

## 2. Chọn nguồn và cấu hình · Configure the stack and source

Trong `runtime/deploy.env`, đặt các giá trị sau. Giữ bộ image đã ghim và ba bootstrap replica ở `1` cho lần chạy đầu. / Edit these values in `runtime/deploy.env`. Keep the pinned image set and the three bootstrap replica settings at `1` for the first deployment.

```dotenv
SWARM_STACK_NAME=funnelmetry_demo
SWARM_TLS_MODE=local
SWARM_PUBLIC_DOMAIN=funnelmetry.local
SWARM_LOCAL_TLS_CERT_FILE=/absolute/path/to/funnelmetry.local.pem
SWARM_LOCAL_TLS_KEY_FILE=/absolute/path/to/funnelmetry.local-key.pem
SWARM_ADMIN_EMAIL=admin@example.org
```

- **Dùng dữ liệu cửa hàng / Live storefront feed** — Set `SWARM_MIGRATION_MODE=PARALLEL_LIVE` and `SWARM_LIVE_ACK=FRESH_PARALLEL_LIVE`. Điền `SWARM_CONNECTOR_ID` mới, `SWARM_FEED_URL` (HTTPS), `SWARM_FEED_ID` (UUID), `SWARM_FEED_TOKEN` và `SWARM_INITIAL_AFTER_SEQ` theo nguồn. Chủ cửa hàng phải kết nối SDK với Source Ingress/Event Feed và cấp quyền đọc feed. / Obtain these values and the agreed starting sequence from the source operator. The storefront SDK and its Source Ingress/Event Feed must already be connected. The live launcher also requires `SWARM_DASHSCOPE_BASE_URL` (HTTPS) and `SWARM_DASHSCOPE_API_KEY`.
- **Dựng thử hạ tầng / Offline installation** — Giữ / keep `SWARM_MIGRATION_MODE=OFFLINE_DEMO`. Chế độ này chạy stack chính với các worker và dashboard. Source Connector chỉ khởi chạy trong chế độ live, nên cửa hàng sẽ chưa gửi dữ liệu vào bản offline. / This starts the main stack. Storefront ingestion requires live mode. An empty dashboard is expected on a fresh installation without input data.

## 3. Kiểm tra và triển khai · Check and deploy

Chạy từ thư mục gốc, trong cùng terminal. Các lệnh tạo secret dành cho lần đầu. / Run from the repository root in the same shell. Create each secret set once for this new stack.

```bash
node runtime/swarm.mjs check-host "$ENV_FILE"
node runtime/swarm.mjs check-app "$ENV_FILE"
node runtime/swarm.mjs create-db-secret "$ENV_FILE"
node runtime/swarm.mjs create-app-secrets "$ENV_FILE"
node runtime/swarm.mjs create-tls-secrets "$ENV_FILE"
```

**Chỉ cho PARALLEL_LIVE / Only for PARALLEL_LIVE**, run:

```bash
node runtime/swarm.mjs create-live-secrets "$ENV_FILE"
```

Sau khi các bước trên thành công, triển khai và kiểm tra task. / Once the checks and secret creation succeed, deploy and inspect the tasks.

```bash
node runtime/swarm.mjs deploy-app "$ENV_FILE"
docker stack services funnelmetry_demo
docker stack ps --no-trunc funnelmetry_demo
```

Đợi PostgreSQL, Kafka, API, web, edge và worker đạt số replica mong muốn. Kiểm tra các job `bootstrap`, `kafka-topics` và `profile-publisher` đã `Complete`. Nếu task lỗi, xem ví dụ `docker service logs funnelmetry_demo_bootstrap`. / Wait for long-running services to reach their desired replicas. The three initialization jobs should finish with task state `Complete`. Inspect failed tasks and service logs before continuing.

## 4. Mở dashboard và kiểm tra dữ liệu · Verify the data path

Mở **https://funnelmetry.local**. Đăng nhập bằng `SWARM_ADMIN_EMAIL` và mật khẩu đã đặt. Nếu để trống mật khẩu trong env, launcher lưu mật khẩu sinh tự động tại `runtime/credentials/funnelmetry_demo-admin-password`.

Open **https://funnelmetry.local** and sign in using the configured admin email. If the launcher generated the password, retrieve it from the credential file above on the manager.

Với live feed, thực hiện một thao tác được SDK theo dõi trên cửa hàng thử nghiệm, chẳng hạn xem sản phẩm. Ghi lại thời điểm, source và mã sự kiện nếu có. Kiểm tra sự kiện xuất hiện ở feed, cursor của connector đi qua sequence đó, rồi đối chiếu event ở canonical ledger và màn hình sự kiện với cùng nguồn và khoảng thời gian. Để kiểm tra phễu, thực hiện đủ các bước của profile đã bật trong cùng hành trình và kiểm tra kết quả ở dashboard.

With a live feed, perform a tracked action on the test storefront. Record its time, source, and event ID if available. Verify that the feed contains it, the connector cursor advances past its sequence, and the canonical ledger and dashboard show the event for the selected source and time window. To validate a funnel, complete its configured steps in the same journey and check the resulting projection. [Operations and verification](docs/current/OPERATIONS.md)

## 5. Đồng bộ dữ liệu Medusa · Connect Medusa CDC

Để có dữ liệu đơn hàng, catalog, tồn kho/giá và cart line item, triển khai thêm stack CDC. Launcher hiện tại dành cho môi trường tham chiếu `medusa-reference`. Bản clone mới **chưa tự cấp** PostgreSQL replication role, publication, slot, cấu hình connector, network, secret hay volume mapper của nguồn.

The CDC launcher targets the Medusa reference environment. Before deploying it, provision the source replication role, publications and slots, connector configuration, external networks, secrets, and the expected mapper volume. Use the [Medusa integration guide](tools/medusa-ci-installer/CDC_DEVELOPMENT.md) and [CDC operations guide](tools/cdc-operations/README.md). On a host with these prerequisites, copy the template once, replace its image digest placeholders, and set the identifiers for the provisioned source.

```bash
cp runtime/cdc-live.env.example runtime/cdc-live.env
# Điền cấu hình nguồn và image digest trước khi chạy tiếp.
# Fill in the source configuration and image digests before continuing.
node runtime/cdc-live.mjs check "$PWD/runtime/cdc-live.env"
node runtime/cdc-live.mjs deploy "$PWD/runtime/cdc-live.env"
docker stack services funnelmetry_cdc
```

Kiểm tra bảy service CDC, trạng thái connector, offset của bốn profile, dữ liệu tại writer/sink và thời hạn quality lease. / Verify the seven CDC services, connector status, offsets for all four profiles, writer/sink output, and quality lease freshness. [CDC verification](tools/cdc-operations/README.md)
