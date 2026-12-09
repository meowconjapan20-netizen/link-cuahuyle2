# Hướng dẫn chạy & đóng gói `.exe` trên Windows 11 (Đa GPU: từ RTX 3050 trở lên)

## 1. Yêu cầu hệ thống khuyến nghị
- **Hệ điều hành:** Windows 11 64-bit, RAM 8GB–16GB+.
- **Card đồ họa hỗ trợ tự động:**
  - **NVIDIA:** Tối thiểu GeForce **RTX 3050** (4GB/6GB/8GB VRAM), RTX 3060/3070/40-series (`h264_nvenc`).
  - **AMD Radeon:** RX 6000/7000 hoặc Radeon iGPU (`h264_amf`).
  - **Intel:** Arc / Iris Xe (`h264_qsv`).
  - **Không có GPU rời:** Tự động chuyển sang `libx264` CPU đa nhân giới hạn 4 luồng chống nóng máy.
- **Node.js 20 LTS** trở lên (chỉ cần khi chạy từ mã nguồn hoặc tự đóng gói `.exe`; nếu chạy file `.exe` đã đóng gói thì không cần cài gì thêm).
- **Trình duyệt Lớp 2 (cào web động `manwa.vn`):** Tự động dùng **Microsoft Edge** có sẵn trên Windows 11 hoặc Google Chrome (không cần tải thêm Chromium nặng máy).
- **FFmpeg tích hợp sẵn (`ffmpeg-static`):** Đã nhúng sẵn trực tiếp trong ứng dụng, không cần tải hay cài FFmpeg vào Windows `PATH` (vẫn tự động kích hoạt tăng tốc phần cứng NVENC / AMF / QSV khi máy có hỗ trợ).

## 2. Cấu hình API Key không cần file `.env`
- Mở ứng dụng và bấm nút **Cài đặt (API Key & Thư mục)** ở góc trên bên phải.
- Dán **Gemini API Key** trực tiếp vào ô cấu hình và bấm **Lưu cài đặt** — key sẽ tự động được lưu cục bộ trong `settings.json` (không cần mở Notepad tạo file `.env`).

## 3. Chạy nhanh để kiểm thử trước khi đóng gói (`start-windows.bat`)
Nháy đúp chuột vào **`start-windows.bat`** tại thư mục gốc để tự động cài thư viện (`--legacy-peer-deps`), build giao diện và mở ứng dụng web + máy chủ cục bộ tại `http://localhost:3000`.

## 4. Đóng gói thành file `.exe` độc lập chỉ với 1 chạm (`build-exe.bat`)
Nháy đúp chuột vào file **`build-exe.bat`** tại thư mục gốc (đã tắt ký số `signAndEditExecutable: false` để tránh lỗi symlink `winCodeSign` trên Windows 11).
Toàn bộ ứng dụng sẽ được đóng gói vào thư mục **`dist-exe/`** gồm:
- `App-Tu-Recap-Manga-Portable.exe` (mở lên là chạy ngay như phần mềm thông thường).
- `App-Tu-Recap-Manga-Setup.exe` (bộ cài đặt chuẩn Windows 11).

## 4. Ba chế độ hiệu năng chống quá tải & bảo vệ VRAM
- **Tự động (Khuyên dùng):** Tự quét GPU và chọn `h264_nvenc` / `h264_amf` / `h264_qsv` / `libx264`, giới hạn 3 ảnh trong RAM và nghỉ 200ms giữa các phân cảnh.
- **An toàn / Tiết kiệm VRAM (RTX 3050 4GB / Laptop mỏng):** Giữ tối đa **2 ảnh** trong RAM, nghỉ **250ms** sau mỗi phân cảnh và hạ `-maxrate 6M -bufsize 8M` để máy luôn mát, không tràn VRAM.
- **Tăng tốc tối đa (RTX 3060 / 3070+):** Tối ưu tốc độ render nhanh hơn trong giới hạn an toàn tài nguyên.

Chạy CLI render trực tiếp từ file manifest xuất ra:
```bash
node desktop/ffmpeg-nvenc-runner.mjs my-project-manifest.json output-1080p.mp4 safe_low_vram
```
