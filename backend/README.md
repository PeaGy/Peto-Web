# Backend Peto Web

Backend chia theo tính năng. `main.py` chỉ khởi tạo ứng dụng, gắn router và phục vụ frontend.

```text
backend/
  main.py                # Điểm chạy uvicorn main:app
  xai_auth.py            # Giữ lệnh python -m xai_auth login/status/logout
  core/                  # Cấu hình, khởi động, giới hạn tải, nhận diện, static
  ai/                    # Provider, danh mục model, routing effort, đăng nhập xAI
  features/
    accounts/            # Đăng nhập, hồ sơ, đọc trí nhớ Discord
    chat/                # Chat, lịch sử, phiên bản hội thoại, đặt tiêu đề
    library/             # Trang Thư viện: danh sách gộp và ảnh thu nhỏ
    projects/            # Dự án, hướng dẫn riêng, tài liệu chung và ngữ cảnh được chọn
    companion/           # API, ghi nhớ, cảm xúc, ghi chú riêng
    imagine/             # Tạo/sửa ảnh và thư viện
    documents/           # Đọc, tạo, xuất và xem tài liệu
    connectors/          # Cấp quyền GitHub theo tài khoản và công cụ chỉ đọc
    agent/               # API Agent, công cụ, bộ cài, hướng dẫn CLI
    admin/               # Trang Quản trị của chủ web: số liệu vận hành, chi phí ước tính
    docs/                # API hướng dẫn, tìm kiếm và ngữ cảnh cho Peto
    voice/               # API giọng nói và gọi dịch vụ tạo giọng
  storage/               # Schema và truy vấn SQLite theo nhóm dữ liệu
  prompts/               # Chỉ dẫn model bằng tiếng Anh: lõi, Trò chuyện, Agent, nhà cung cấp, Companion, sơ đồ, hồ sơ
  shared/                # Tệp, công cụ đọc/tìm tệp, thời gian, nguồn web, SSE
  evals/                 # Benchmark prompt/hội thoại giả, CLI mock hoặc API thật
  tests/                 # Kiểm tra với provider giả và dữ liệu tạm
  assets/                # Font và tài nguyên xuất tài liệu
  docs_content/          # Nội dung hướng dẫn công khai
  data/                  # Dữ liệu chạy; không đưa vào Git
```

## Luồng chat

- `features/chat/api.py`: nhận yêu cầu, trả lịch sử và tệp; đăng ký `/api/chat`.
- `schemas.py`: định nghĩa dữ liệu gửi lên và giới hạn lựa chọn.
- `service.py`: kiểm tra quyền, xếp hàng, gọi AI, stream SSE và lưu câu trả lời. Timeout/hủy vẫn giữ phần đã phát.
- `history.py`: chọn lịch sử, phân bổ nội dung tài liệu, lọc ghi chú/cảm xúc khỏi dữ liệu công khai.
- `prompt_context.py`: ghép persona với hướng dẫn, hồ sơ và trí nhớ của đúng tài khoản.
- `titles.py`, `conversations.py`: đặt tiêu đề, đổi tên, ghim và tạo nhánh khi sửa tin nhắn.

## Thêm hoặc sửa tính năng

Đặt router và logic trong thư mục tương ứng dưới `features/`. Các module dùng chung nằm trong `shared/`; code provider
nằm trong `ai/`. Không import `main.py` từ tính năng. Gắn router mới trước `static_files.mount()` trong `main.py`.

`storage/__init__.py` là giao diện truy vấn chung. SQL chia thành `users`, `conversations`, `attachments`, `documents`,
`imagine`, `agent`, `usage`, `memory`, `connectors`; khởi tạo và nâng cấp bảng nằm trong `schema.py`. Kết nối dùng chung ở
`storage/connection.py`. Mọi thao tác trên dữ liệu tài khoản phải giữ kiểm tra `owner`.

Prompt chia theo vai trò trong `prompts/`, toàn bộ bằng tiếng Anh (2026-10-18): `core.py` là lõi Peto dùng chung,
`chat.py` cho tab Trò chuyện, `agent.py` cho Peto Agent, `providers.py` là đoạn riêng theo nhà cung cấp ghép sau prompt
chung (như opencode), `companion.py` là persona Companion, `context.py` đóng khung hồ sơ và trí nhớ. Peto vẫn trả lời
theo ngôn ngữ người dùng, mặc định tiếng Việt. Chế độ nhập vai đã bỏ; hội thoại nhập vai cũ chỉ còn để xem. Cách ghép
ngữ cảnh theo tài khoản nằm ở `features/chat/prompt_context.py`.

Khi viết test, patch module sở hữu hàm: provider chat ở `features.chat.service`, ngân sách nội dung tài liệu ở
`features.chat.history`, database cho test nâng cấp ở `storage.connection`. Patch lớp provider thay vì instance dùng chung.

## Chạy và kiểm tra

Từ thư mục gốc dự án:

```powershell
cd backend
../.venv/Scripts/python.exe -m uvicorn main:app --reload --port 8000
../.venv/Scripts/python.exe -m pytest
```

Giữ nguyên `.env` tại gốc dự án, đường dẫn database/upload/token hiện có và lệnh systemd `uvicorn main:app`.
Tách thư mục không yêu cầu chuyển dữ liệu hay đổi API. Test đặt cấu hình giả trước khi import ứng dụng và không
gọi AI thật. Quy tắc chi tiết nằm trong `../CLAUDE.md`.

## Vận hành

Benchmark Chat/Companion có dataset, phiếu chấm ẩn tên model và báo cáo riêng. Xem
[Peto Brain Benchmark v1](evals/README.md); mặc định dùng mock, không cần khóa và không tính phí. Chạy API thật phải
chọn chế độ và đồng ý billing rõ ràng. Công cụ không đổi prompt/model đang phục vụ Web hoặc ghi database người dùng.

Kết nối GitHub cần cấu hình GitHub App và khóa mã hóa riêng trên máy chủ. Hướng dẫn cấp quyền repo,
callback và sử dụng nằm trong [features/connectors/README.md](features/connectors/README.md).

PDF scan được nhận dạng bằng Tesseract tại máy chủ. Cần cài chương trình và dữ liệu `vie`/`eng` ngoài các gói Python;
cấu hình cùng giới hạn OCR nằm trong `.env.example`.
Nếu chưa cài, Peto vẫn đọc PDF có chữ/Word và báo rõ phần scan chưa đọc được. Tệp cũ được nâng cache khi hỏi tiếp.
OCR chạy trong tiến trình có thể hủy, không ghi ảnh scan tạm ra đĩa và không gửi tới dịch vụ OCR bên ngoài.

Trên VPS Ubuntu, chủ máy chạy:

```bash
sudo apt update
sudo apt install tesseract-ocr tesseract-ocr-vie tesseract-ocr-eng
tesseract --list-langs
```

Danh sách phải có `vie` và `eng`; Peto kiểm tra đủ các ngôn ngữ cấu hình trước khi nhận dạng.
OCR mặc định bật khi có chương trình trong PATH của dịch vụ. Nếu dịch vụ không tìm thấy, đặt
`PETO_DOCUMENT_OCR_COMMAND` trong `.env` thành đường dẫn tuyệt đối tới chương trình rồi khởi động lại dịch vụ.
Trên Windows, cài Tesseract cùng dữ liệu tiếng Việt/Anh và đặt biến này thành đường dẫn tới `tesseract.exe`.
Xem [hướng dẫn cài Tesseract](https://tesseract-ocr.github.io/tessdoc/Installation.html).
Muốn tắt, đặt `PETO_DOCUMENT_OCR=0`.

Mỗi tệp mặc định nhận dạng tối đa 8 trang scan trong tối đa 30 giây (8 giây mỗi trang); chờ lượt và dựng ảnh trang
cũng tính trong thời gian này. Hai trang được OCR đồng thời trên toàn máy chủ; mỗi tiến trình dùng một luồng.
Trang có lớp chữ được đọc trước; số trang giữ theo bản gốc. OCR có thể nhầm chữ/số, không phân tích biểu đồ hay
bảo toàn bố cục bảng. Nếu thiếu chương trình/gói ngôn ngữ hoặc hết thời gian, vẫn giữ chữ đọc được và báo phần thiếu.
Tệp cũ thiếu OCR được đọc lại khi hỏi tiếp sau khi thay cấu hình hoặc cài chương trình.
Nếu vừa thêm dữ liệu ngôn ngữ hoặc muốn thử lại tệp từng lỗi/hết thời gian mà cấu hình không đổi, gửi lại tệp.

`ops/` chứa công cụ sao lưu, kiểm tra/khôi phục vào thư mục riêng và tổng hợp log tốc độ/token/chi phí ước tính.
Hướng dẫn cùng cấu hình timer VPS nằm ở [deploy/OPERATIONS.md](../deploy/OPERATIONS.md). Chưa tự bật lịch hoặc
thay dữ liệu đang dùng. Sao lưu gồm database và uploads; `.env`/credential lưu riêng.
