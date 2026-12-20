# Màn hình xe

Web app cho iPhone phụ gắn trên ô tô: tìm đường và chỉ đường bằng giọng nói, tốc độ GPS lớn, cảnh báo quá tốc độ, bản đồ xoay theo hướng xe, camera xem/quay video, gọi nhanh và hướng dẫn nghe cuộc gọi của máy chính.

Mở trang bằng Safari → nút Chia sẻ → "Thêm vào MH chính".

Chạy thử trên máy: `python3 -m http.server` rồi mở http://localhost:8000

## Dữ liệu đường

- Giới hạn tốc độ, camera tốc độ, đèn giao thông, biển báo: OpenStreetMap qua Overpass API (miễn phí, không cần key).
- Đường chưa có giới hạn tốc độ: ước tính theo loại đường (Thông tư 38/2024/TT-BGTVT), hiện kèm dấu ≈.
- Không bắt buộc, nhập trong Cài đặt của app (chỉ lưu trên máy): TomTom key (giới hạn tốc độ), Mapillary token (biển báo), Goong key (tìm địa chỉ Việt Nam). Goong key (tìm địa chỉ Việt Nam).
