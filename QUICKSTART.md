# Cài đặt và chạy Funnelmetry lần đầu

**Tiếng Việt** · [English](#english)

## Mở dashboard trên máy cá nhân

Cài Git và Node.js kèm npm. Dashboard hỗ trợ Node.js 20 từ 20.19.0 trong dòng 20.x, hoặc Node.js từ 22.12.0 trở lên. Kiểm tra phiên bản bằng `node --version` và `npm --version`.

Mở terminal tại thư mục muốn lưu dự án rồi chạy:

```sh
git clone https://github.com/3002tad/Funnelmetry.git
cd Funnelmetry/apps/dashboard-web
npm ci
npm run dev -- --host 127.0.0.1 --strictPort
```

Khi Vite báo `ready`, mở [trang đăng nhập](http://127.0.0.1:5180/login). Giữ terminal đang chạy khi sử dụng giao diện. Nhấn Ctrl+C để dừng. Nếu cổng 5180 đang bận, thêm `--port 5181` vào cuối lệnh cuối và mở địa chỉ Vite in ra.

## Đăng nhập và xem dữ liệu

Lệnh trên khởi động giao diện web. Để đăng nhập và xem số liệu, bạn cần Dashboard API đang chạy, tài khoản do quản trị viên môi trường cấp và nguồn dữ liệu đã kết nối.

1. Trong `apps/dashboard-web`, tạo file `.env.local` theo [mẫu cấu hình](apps/dashboard-web/.env.example).
2. Đặt `VITE_DASHBOARD_API_URL` thành địa chỉ gốc của API mà trình duyệt truy cập được, ví dụ `http://localhost:32000` nếu API chạy ở cổng đó. Frontend tự thêm đường dẫn `/api/...`. Đặt `VITE_ANALYTICS_SOURCE_ID` theo nguồn dữ liệu của môi trường.
3. Cấu hình `CORS_ORIGIN_DASHBOARD` ở API để cho phép origin của giao diện, ví dụ `http://127.0.0.1:5180`. Khởi động lại Vite sau khi sửa `.env.local`, rồi đăng nhập.

Để tự dựng API, cơ sở dữ liệu và các worker, xem [hướng dẫn triển khai Docker Swarm](docs/current/DEPLOYMENT.md). Sau khi triển khai, dùng [hướng dẫn vận hành](docs/current/OPERATIONS.md) để kiểm tra dữ liệu từ nguồn đến dashboard.

## English

### Run the dashboard locally

Install Git and Node.js with npm. The dashboard supports Node.js 20.19.0 or later in the 20.x series, or Node.js 22.12.0 and above. Check your versions with `node --version` and `npm --version`.

Open a terminal where you want to keep the project and run:

```sh
git clone https://github.com/3002tad/Funnelmetry.git
cd Funnelmetry/apps/dashboard-web
npm ci
npm run dev -- --host 127.0.0.1 --strictPort
```

When Vite reports `ready`, open the [sign-in page](http://127.0.0.1:5180/login). Keep the terminal running while you use the web app. Press Ctrl+C to stop it. If port 5180 is busy, append `--port 5181` to the last command and open the address Vite prints.

### Sign in and view data

The commands above start the web interface. To sign in and see metrics, you need a running Dashboard API, an account from the environment administrator, and a connected data source.

1. In `apps/dashboard-web`, create `.env.local` using the [configuration example](apps/dashboard-web/.env.example).
2. Set `VITE_DASHBOARD_API_URL` to the API origin reachable from your browser, such as `http://localhost:32000` if the API runs on that port. The frontend appends the `/api/...` path. Set `VITE_ANALYTICS_SOURCE_ID` to your environment's source ID.
3. Configure `CORS_ORIGIN_DASHBOARD` on the API to allow the frontend origin, such as `http://127.0.0.1:5180`. Restart Vite after changing `.env.local`, then sign in.

To deploy your own API, database, and workers, follow the [Docker Swarm deployment guide](docs/current/DEPLOYMENT.md). After deployment, use the [operations guide](docs/current/OPERATIONS.md) to verify data flow from the source to the dashboard.
