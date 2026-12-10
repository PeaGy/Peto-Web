# Sao lưu và báo cáo vận hành Peto

Công cụ chạy trên máy chủ, không có API công khai, không gọi AI và không đổi schema. Hiện chưa bật lịch trên VPS.
Trước khi bật, kiểm tra cơ chế sao lưu/snapshot đang có ở nhà cung cấp để tránh chạy hai lịch trùng nhau.

## Dữ liệu được giữ

`ops.backup` giữ database theo `PETO_WEB_DB` và toàn bộ thư mục `PETO_UPLOAD_DIR`. Database chứa hội thoại,
hồ sơ, ghi nhớ, quota, tài liệu và các tệp DOCX/PDF đã tạo; thư mục tải lên chứa tệp đính kèm và thư viện ảnh.
Không sao chép `.env`, token xAI, mã nguồn, log hoặc dữ liệu bot Discord. Cần giữ `.env` trong kho bí mật riêng
để dựng lại dịch vụ; xAI có thể đăng nhập lại. Bản sao dữ liệu chứa thông tin riêng tư, chưa mã hóa. Trên Linux,
công cụ tạo thư mục riêng quyền 700 và bản sao quyền 600; trên Windows cần dùng thư mục có quyền truy cập phù hợp.

Bản sao SQLite dùng [Backup API của SQLite](https://www.sqlite.org/backup.html), gồm cả phần đã commit còn trong WAL.
Toàn bộ tiến trình ghi dữ liệu vẫn phải dừng để tệp tải lên khớp với database. `--offline` xác nhận người chạy đã
làm việc này, không tự phát hiện hoặc dừng server. Nếu có nhiều worker/service cùng ghi vào dữ liệu, dừng tất cả.
Script mẫu dưới đây chỉ dừng `peto-web.service`; không ảnh hưởng bot Discord.

## Thử trên máy cá nhân

Từ thư mục `backend`, sau khi dừng backend đang dùng dữ liệu cần sao lưu:

```powershell
../.venv/Scripts/python.exe -m ops.backup create --offline --output ../backups --keep 7
../.venv/Scripts/python.exe -m ops.backup verify ../backups/<ten-ban-sao>.zip
../.venv/Scripts/python.exe -m ops.backup restore ../backups/<ten-ban-sao>.zip --destination ../restore-drill
```

Dọn dữ liệu tài khoản khách cũ (đăng nhập khách bỏ ngày 6/10/2026). Lệnh mặc định chỉ đếm, thêm `--yes` mới xóa;
nên sao lưu trước:

```bash
../.venv/bin/python -m ops.purge_guests
../.venv/bin/python -m ops.purge_guests --yes
```

Có thể chỉ định `--db` và `--uploads` khi thử với bộ dữ liệu riêng. Chạy từ `backend` giống server để các đường dẫn
tương đối trong cấu hình có cùng nghĩa. Verify/restore không cần nạp `.env`.

Mỗi bản có database, tệp và danh sách SHA-256/kích thước/số dòng từng bảng. Công cụ kiểm tra toàn bộ trước khi
công bố bản mới, chỉ sau đó mới bỏ các bản cũ vượt quá `--keep` (mặc định 7 bản thành công). Không xóa các tệp khác
trong thư mục sao lưu. Bản sao thiếu tệp, hỏng hash/database, có đường dẫn ngoài thư mục tải lên hoặc liên kết tượng
trưng/junction bị từ chối. Lỗi trước khi công bố bản mới không làm mất các bản cũ.

Khôi phục chỉ nhận thư mục **chưa tồn tại**, không ghi đè database đang dùng. Đường dẫn tệp được đổi trong database
khôi phục để trỏ vào thư mục mới. Mã kiểm tra trong archive áp dụng cho bản gốc, trước khi đổi đường dẫn.
Sao lưu và khôi phục trên cùng hệ điều hành; chuyển Windows/Linux cần chuyển đổi đường dẫn riêng.
Kiểm tra yêu cầu dung lượng trống: bản sao nén, snapshot SQLite và một lượt giải nén kiểm tra cùng tồn tại;
thư mục tạm hệ thống cũng phải đủ chỗ cho dữ liệu giải nén.

Nếu tiến trình bị tắt cưỡng bức, `.peto-backup-lock` và tệp `.partial` có thể còn lại. Chỉ dọn các mục này sau khi
xác minh không còn tiến trình sao lưu. Công cụ không tự phá khóa cũ để tránh hai lượt chạy đè nhau.

## Bật lịch trên VPS

Mẫu dùng project `/home/ubuntu/peto-web`, tài khoản `ubuntu`, dịch vụ `peto-web.service`, thư mục sao lưu
`/home/ubuntu/peto-backups`. Nếu thực tế khác, sửa `backup-peto.sh` và các unit trước. Không dùng thư mục nằm trong
`backend/data` hoặc uploads; service web không cần quyền truy cập bản sao. Bản chép ra máy khác xem mục "Bản sao mã hóa
chép ra ngoài" bên dưới.

Script tạm dừng web trong lúc sao lưu và kiểm tra (khoảng 35 giây với dữ liệu ngày 5/12/2026), sau đó mở lại nếu web
đã chạy trước đó; lỗi bình thường cũng mở lại. Bước mã hóa bản chép ra ngoài chạy sau khi web đã mở lại.
`ExecStopPost` dùng marker riêng để mở lại web nếu lượt sao lưu bị dừng bất thường. Web vốn đang dừng thì giữ dừng.
Không thao tác khởi động/dừng web bằng tay đồng thời với lượt sao lưu. Khoảng nghỉ phụ thuộc kích thước dữ liệu,
nên chọn giờ ít người dùng; các lượt chat đang chạy có thể bị ngắt khi service dừng.

```bash
cd /home/ubuntu/peto-web
sudo cp deploy/peto-backup.service deploy/peto-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start peto-backup.service
sudo journalctl -u peto-backup.service -n 50 --no-pager
systemctl is-active peto-web.service
```

Sau khi lần thử thành công, lấy tên archive vừa tạo và diễn tập vào thư mục mới:

```bash
cd /home/ubuntu/peto-web/backend
../.venv/bin/python -m ops.backup restore /home/ubuntu/peto-backups/<ten-ban-sao>.zip --destination /home/ubuntu/peto-restore-drill
```

Có thể mở backend tạm chỉ nghe loopback, dùng dữ liệu đã phục hồi, provider giả và khóa phiên riêng để kiểm tra:

```bash
PYTHON_DOTENV_DISABLED=1 PETO_AI_PROVIDER=mock PETO_MEMORY_GATEWAY_URL='' PETO_MEMORY_GATEWAY_TOKEN='' OPENAI_API_KEY='' PETO_SESSION_SECRET='khoa-phien-thu-rieng' PETO_COOKIE_SECURE=false PETO_WEB_DB=/home/ubuntu/peto-restore-drill/database/peto_web.db PETO_UPLOAD_DIR=/home/ubuntu/peto-restore-drill/uploads PETO_XAI_TOKEN_PATH=/home/ubuntu/peto-restore-drill/test-tokens.json ../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8011
```

Không đưa server thử vào Cloudflare Tunnel. Xác minh khởi động, lịch sử, tải ảnh/tệp và xem tài liệu trên bản thử;
test tự động đã kiểm tra schema hiện tại, đọc lịch sử và cách ly owner trên database khôi phục. Không chuyển dữ liệu
thử thành production tự động. Khi cần phục hồi thật, dừng dịch vụ và trỏ cấu hình tới database/uploads đã kiểm tra;
giữ dữ liệu cũ để có thể quay lại. `.env`/credential vẫn lấy từ nơi lưu bí mật riêng.

Sau diễn tập thành công:

```bash
sudo systemctl enable --now peto-backup.timer
systemctl list-timers peto-backup.timer
```

Timer chạy khoảng 03:30 **giờ Việt Nam** (`Asia/Ho_Chi_Minh`), lệch tối đa 10 phút; không chạy bù ngay khi reboot.
VPS chạy giờ UTC: trước ngày 5/12/2026 lịch ghi "03:30" trơn nên chạy lúc 10:30 sáng giờ Việt Nam và tắt Peto giữa giờ
dùng. Sau khi sửa tệp timer phải chép lại và nạp lại:

```bash
cd /home/ubuntu/peto-web
sudo cp deploy/peto-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
systemctl list-timers peto-backup.timer
```

Dòng `NEXT` phải là 20:30 UTC (03:30 giờ Việt Nam) cộng tối đa 10 phút. Kiểm tra log nếu service báo lỗi. Một bản sao
trên cùng VPS chỉ giúp phục hồi lỗi dữ liệu; để chịu được mất VPS/ổ đĩa, bật mục dưới đây.

## Bản sao mã hóa chép ra ngoài

Từ ngày 5/12/2026, sau mỗi lần sao lưu thành công và web đã mở lại, `backup-peto.sh` mã hóa bản mới nhất bằng
[age](https://github.com/FiloSottile/age) vào `/srv/peto-backups-offsite` và chỉ giữ 7 bản. Một máy khác (chủ
web chọn máy của bot Yui trên Grok Bot) kéo các bản này về bằng SSH. Trên VPS chỉ có **khóa công khai**: VPS mã hóa
được nhưng không giải mã được. Khóa giải mã chỉ nằm ở máy người vận hành, nên máy giữ bản chép (và nhà cung cấp của nó)
không đọc được nội dung. Mất khóa giải mã là mất luôn mọi bản chép, nên giữ thêm một bản của khóa ở nơi an toàn khác
(trình quản lý mật khẩu hoặc USB cất riêng).

Mỗi bản gồm `peto-data-....zip.age` và `peto-data-....zip.age.sha256`. Tệp đang ghi có tên bắt đầu bằng dấu chấm; chỉ
kéo bản đã có tệp `.sha256`. Chưa có tệp khóa công khai thì bước này bỏ qua và log ghi "Chưa bật bản sao chép ra
ngoài". Mã hóa lỗi thì service báo lỗi, log ghi "Bản sao trên VPS vẫn tốt…", và bản trên VPS không bị ảnh hưởng.

### Bật lần đầu

1. Trên máy người vận hành (Windows), tạo cặp khóa một lần. Lệnh in khóa công khai (bắt đầu bằng `age1`); tệp
   `peto-backup-key.txt` là khóa giải mã, không gửi cho ai, không đặt lên VPS hay máy kéo bản sao:

   ```powershell
   winget install FiloSottile.age
   age-keygen -o $HOME\peto-backup-key.txt
   ```

2. Trên VPS, cài age và lưu khóa công khai (dưới tài khoản `ubuntu`, không dùng sudo cho dòng thứ hai trở đi):

   ```bash
   sudo apt install age
   mkdir -p ~/.config/peto-backup
   echo 'age1...khoa-cong-khai...' > ~/.config/peto-backup/age-recipients.txt
   ```

3. Mã hóa ngay bản mới nhất để thử, không cần dừng web (dưới tài khoản `ubuntu`, **không** sudo, để tệp thuộc về
   `ubuntu`):

   ```bash
   bash /home/ubuntu/peto-web/deploy/backup-peto.sh --offsite
   ls -l /srv/peto-backups-offsite
   ```

4. Trên máy kéo bản sao, mỗi ngày sau 04:00 giờ Việt Nam: chép các cặp `.age` + `.sha256` chưa có, kiểm bằng
   `sha256sum -c`, và chỉ giữ 7 bản mới nhất (để lời hứa "dữ liệu đã xóa tự mất sau khoảng 7 ngày" trong trang Quyền
   riêng tư vẫn đúng). Máy đó chỉ cần quyền đọc thư mục `peto-backups-offsite`.

   Từ 10/12/2026 máy kéo dùng tài khoản riêng `peto-deploy` (chỉ được chạy `sudo /usr/local/sbin/peto-deploy` và đọc
   thư mục này), không dùng `ubuntu`. Thư mục nằm ở `/srv` (trước đó là `/home/ubuntu/peto-backups-offsite`) để
   `peto-deploy` không phải đi qua `/home/ubuntu`, nơi có database, bản database cũ và bot Discord. Vì script chạy với
   `umask 077`, khi tài khoản `peto-deploy` tồn tại nó cấp quyền đọc cho tài khoản đó trên từng tệp mới bằng `setfacl`
   trước khi đổi sang tên thật; cần gói `acl` (`sudo apt install acl`), thiếu thì bước mã hóa báo lỗi để biết sớm.
   Chuyển thư mục và cấp quyền, chạy một lần ngay sau khi deploy bản có đường dẫn mới:

   ```bash
   sudo install -d -m 750 -o ubuntu -g ubuntu /srv/peto-backups-offsite
   sudo mv /home/ubuntu/peto-backups-offsite/peto-data-* /srv/peto-backups-offsite/
   sudo rmdir /home/ubuntu/peto-backups-offsite
   sudo setfacl -m u:peto-deploy:rx /srv/peto-backups-offsite
   sudo setfacl -m u:peto-deploy:r /srv/peto-backups-offsite/peto-data-*
   ```

5. Diễn tập khôi phục một lần trên máy người vận hành: lấy một tệp `.age` từ máy kéo bản sao, rồi

   ```powershell
   age -d -i $HOME\peto-backup-key.txt -o peto-thu.zip peto-data-....zip.age
   cd backend
   ../.venv/Scripts/python.exe -m ops.backup verify ../peto-thu.zip
   ```

   `verify` báo "Bản sao hợp lệ" là xong. Xóa `peto-thu.zip` sau khi thử: nó chứa dữ liệu chưa mã hóa.

## Báo cáo vận hành

Backend bật INFO cho nhánh logger `peto_web` khi khởi động, ghi thời gian, model, effort và mã kết quả; không thêm
nội dung tin nhắn, khóa tài khoản hoặc credential vào các bản ghi thống kê. Công cụ chỉ đọc các trường thống kê,
không in log thô. Các log lỗi cũ vẫn theo cơ chế của provider.

Từ `backend` trên VPS:

```bash
journalctl -u peto-web.service --since '24 hours ago' --no-pager -o cat | ../.venv/bin/python -m ops.report
journalctl -u peto-web.service --since '7 days ago' --no-pager -o cat | ../.venv/bin/python -m ops.report --json
```

Hoặc đọc tệp log trên Windows:

```powershell
../.venv/Scripts/python.exe -m ops.report ../operations-output/server.log --json
```

Không đưa cùng bản ghi hai lần, ví dụ tệp log và bản journal chứa cùng thời điểm. Thời gian báo cáo là phạm vi log
đầu vào; công cụ không lọc ngày thêm lần nữa. Báo cáo tổng hợp theo model/effort/mode, số lượt hoàn tất/ngắt,
nguyên nhân kết thúc, p50/p95 tổng thời gian, phản hồi đầu, hàng chờ và chuẩn bị. Với Agent, phản hồi đầu là sự kiện
đầu tiên (có thể là suy nghĩ/công cụ), không nhất thiết là chữ hiển thị. Log cũ thiếu outcome chỉ đánh dấu incomplete.
Lỗi bị từ chối trước khi vào stream, như xác thực/đầu vào không hợp lệ, không nằm trong thống kê này.

`model_usage` có số token/cache và số lần tìm web quan sát được của provider chat/tiêu đề; không tính token suy luận
lần hai vì đã nằm trong output token. `purpose` là nhãn kỹ thuật hiện có, các tác vụ phụ dùng chung provider có thể
chung nhãn `title` hoặc `chat`; không coi đó là bảng chi phí chính xác theo tính năng. Agent có log timing riêng,
token đã lưu theo ngày có thể xem bằng `--db /duong-dan/peto_web.db`. Tùy chọn này cũng đọc tổng ký tự giọng theo tháng
và khoản USD đã dự trù trong `speech_budget`; khoản dự trù không phải hóa đơn. Nó tổng hợp **toàn bộ** ngày/tháng trong
database, không cùng phạm vi với journal. Không xuất thông tin tài khoản. Kết nối chỉ đọc, không tạo database mới.

Chi phí token là tùy chọn: `--rates /duong-dan/don-gia.json`. Đơn giá là USD trên một triệu token, khóa là **model ID
trong log**, không phải tên hiển thị `peto`, `luna`. File cần ba giá cho mỗi model, dạng sau (các số chỉ minh họa):

```json
{
  "model-id-trong-log": {"input": 1, "cached_input": 0.5, "output": 2}
}
```

Người vận hành điền và cập nhật giá phù hợp nhà cung cấp/gói sử dụng. Không có bảng giá hardcode có thể cũ.
Lượt thiếu usage/cache/đơn giá sẽ không được định giá; báo cáo chỉ rõ số lượt có giá trên tổng lượt gọi.
Phí tìm web, tạo ảnh, giọng nói, tác vụ Agent không có usage theo model trong log, thuế và usage ngoài Peto không
nằm trong ước tính token này. Đối chiếu billing của nhà cung cấp khi cần số tiền thực tế. Không cộng khoản dự trù TTS
vào tổng token. Riêng `ops.report` chỉ đọc log, không ghi gì vào database.

### Kiểm prompt cache của Chat

`ops.cache_check` đọc bảng `usage_events` ở chế độ chỉ đọc và in các lần gọi Chat gần đây: giờ, model, mức suy nghĩ,
token đầu vào, token đọc và ghi cache, tỉ lệ đọc, và dấu vân tay 8 ký tự của phần đầu cố định (không chứa chữ nào).
Cột ghi chú báo "phần đầu đổi" khi dấu của một model khác lần gọi trước; lần gọi đó không đọc lại được cache.

```bash
cd /home/ubuntu/peto-web/backend
../.venv/bin/python -m ops.cache_check --hours 1
```

Lần gọi cũ hơn bản G1.1b không có dấu (`?`). Các lần gọi của nhiều hội thoại xen nhau theo thời gian.

### Báo cáo CSP

Máy chủ gửi CSP ở chế độ chỉ báo cáo (chưa chặn gì). Trình duyệt gặp nguồn ngoài danh sách thì gửi báo cáo; log chỉ
ghi loại vi phạm, gốc của nguồn và phần đầu đường dẫn trang:

```bash
sudo journalctl -u peto-web --since today --no-pager | grep csp_violation
```

Không có dòng nào trong một thời gian dùng thật thì mới tính chuyển CSP sang chế độ chặn.

## Trang Quản trị (`/admin`)

Từ bản có trang Quản trị, máy chủ ghi thêm số liệu vào bảng `usage_events` tại đúng ba chỗ đang log
`model_usage`, `chat_timing`, `agent_timing`: dịch vụ, model, kết quả, thời gian, token. Không có owner, mã hội
thoại hay nội dung. Ghi theo lô vài giây một lần ngoài đường gửi tin; tự xóa dữ liệu cũ hơn 90 ngày. Số liệu chỉ có
từ lần khởi động đầu tiên của bản này; trang ghi rõ "mới có N ngày" thay vì vẽ số 0 cho phần trước đó.

Chỉ tài khoản trong `PETO_OWNER_ACCOUNTS` thấy mục "Quản trị" trong menu tài khoản và đọc được
`/api/admin/overview`; người khác nhận 404. Chi phí ước tính dùng tệp giá cùng định dạng với `--rates` ở trên:

```bash
nano /home/ubuntu/peto-web/gia.json
# trong .env:  PETO_COST_RATES_FILE=/home/ubuntu/peto-web/gia.json
sudo systemctl restart peto-web
```

Mẫu tệp giá theo bảng giá công bố của OpenAI và Anthropic, kiểm ngày 2026-10-11 (tự đối chiếu lại khi nhà cung cấp đổi
giá). `long_context` là mức giá khi một request có prompt dài hơn `threshold` token, tính cả token cache: OpenAI trên
272K, Claude Haiku 5.5 trên 100.000; Sonnet 5.5 không có mức này. Token ghi cache của Claude được cộng phụ phí 0,25
lần giá đầu vào (ghi cache 5 phút = 1,25 lần), không cần khai.

```json
{
  "gpt-6-luna": {"input": 0.10, "cached_input": 0.01, "output": 0.50,
    "long_context": {"threshold": 272000, "input": 0.20, "cached_input": 0.02, "output": 0.75}},
  "gpt-6-sol": {"input": 2.00, "cached_input": 0.20, "output": 10.00,
    "long_context": {"threshold": 272000, "input": 4.00, "cached_input": 0.40, "output": 15.00}},
  "gpt-5.6-terra": {"input": 2.00, "cached_input": 0.20, "output": 12.00,
    "long_context": {"threshold": 272000, "input": 4.00, "cached_input": 0.40, "output": 18.00}},
  "claude-haiku-5-5": {"input": 0.10, "cached_input": 0.01, "output": 0.50,
    "long_context": {"threshold": 100000, "input": 0.50, "cached_input": 0.05, "output": 2.50}},
  "claude-sonnet-5-5": {"input": 2.00, "cached_input": 0.10, "output": 10.00}
}
```

Chỉ cần khởi động lại lần đầu để nạp biến môi trường; sau đó sửa tệp giá là trang tự đọc lại. Không cần khai giá Grok:
từ 22/10/2026 mỗi lần gọi Grok lưu số tiền xAI tự báo (`cost_in_usd_ticks`, 1 USD = 10^10 tick, đã trừ giảm giá cache,
gồm cả lượt chạy mã), và trang dùng số đó cho Peto kể cả khi không có tệp giá. Lượt gọi trước bản cập nhật không có số
này nên vẫn "chưa có giá", không ghi $0. Với Peto đăng nhập bằng gói thuê bao, đó là số xAI báo, chưa chắc là tiền bị
trừ. Các model khác vẫn là ước tính từ token theo tệp giá, không gồm tạo ảnh, phí tra web, giọng đọc hay thuế.

## Phát hành bản Peto Agent (trang `/download/`)

Trang `/download/` là trang công khai, không cần đăng nhập. Bộ cài ứng dụng máy tính Peto Agent nằm ở GitHub Releases
của repo công khai `PETO_DESKTOP_RELEASES_REPO`, không nằm trên VPS. Mặc định là `PeaGy/peto-harness`, chính repo mã
nguồn của ứng dụng (công khai từ 6/11/2026), nên bộ cài nằm ngay cạnh mã đã dựng ra nó.

Máy chủ đọc `https://api.github.com/repos/<repo>/releases` (không token) và nhớ kết quả 10 phút, lỗi thì 2 phút. Bản
được chọn là bản mới nhất, không tính bản nháp, có ít nhất một tệp `.exe`, `.msi` hay `.dmg`; bản đánh dấu pre-release
vẫn được tính. Tệp `.blockmap`, `.yml` hay `.zip` đi kèm không hiện trên trang. Có tệp `.dmg` thì menu tải tự hiện bản
macOS thay cho dòng "Sắp có".

Mỗi lần phát hành:

1. Dựng bộ cài trong peto-harness (Windows, chưa ký). Lệnh đọc `apps/desktop/.env.windows` (Git bỏ qua, không chứa
   khóa nào), từ bản 0.2.2-rc.1.20261117.1 là:

   ```text
   DSH_DESKTOP_APP_ID=shop.pearto.peto.agent
   DSH_DESKTOP_AUTO_UPDATE_ENV=production
   DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN=https://peto.peagy.com
   ```

   Tên miền chính từ 17/11/2026 là `https://peto.peagy.com` (trước đó biến này là `https://peto.pearto.shop`). Máy chủ
   "cập nhật bắt buộc" cũng là nơi app hỏi bản mới, nên các bản từ 0.2.2-rc.1.20261117.1 hỏi tên miền mới; địa chỉ
   API mặc định của app đổi cùng lúc (peto-harness `packages/bundle/base/cordis.patch.yml`), và lần đăng nhập lưu với
   tên miền cũ được chuyển sang tên miền mới khi app mở, không bắt đăng nhập lại. `/api/` của `peto.pearto.shop` vẫn
   chạy để các bản đã cài không hỏng. App ID giữ `shop.pearto.peto.agent`: đổi thì Windows coi là app khác, bản cũ
   không tự cập nhật sang được.

   App ID riêng để Peto Agent cài song song chứ không đè lên DeepSeek Harness. Máy chủ "cập nhật bắt buộc" là Peto Web
   (`GET /api/v0/check_client_update`, hiện luôn trả "không bắt buộc"). Số phiên bản phải nối dài phiên bản sản phẩm
   trong `apps/desktop/package.json`, dạng `<sản phẩm>.<ngày>.<thứ tự>`:

   ```powershell
   corepack pnpm run package:desktop:win:x64:unsigned --check --build-version 0.2.2-rc.1.20261106.1
   corepack pnpm run package:desktop:win:x64:unsigned --build-version 0.2.2-rc.1.20261106.1
   ```

   Bộ cài nằm ở `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`. Lệnh tự chạy kiểm tra runtime của
   bản đã đóng gói; nên cài thử một lần trước khi phát hành. Từ 7/11/2026 bản dựng còn ghi nguồn cập nhật
   `<máy chủ cập nhật bắt buộc>/api/agent/desktop/update/win-x64/` (kênh `stable`) và viết `stable.yml` cạnh bộ cài.
   Gom tệp phát hành (đổi tên bộ cài, kèm `.blockmap` và `stable.yml` trỏ đúng tên mới; không ghi đè tệp có sẵn):

   ```powershell
   node --import tsx apps/desktop/scripts/peto-release-assets.ts 0.2.2-rc.1.20261107.1
   ```

   Ba tệp nằm ở `apps/desktop/.desktop-build/targets/win-x64/peto-release/<phiên bản>/`.
2. Tạo bản phát hành với thẻ `v<phiên bản>` (đúng phiên bản trong `stable.yml`), đánh dấu pre-release, và đính kèm cả
   ba tệp: `Peto-Agent-Setup-<phiên bản>-x64.exe`, tệp `.blockmap` cùng tên và `stable.yml` (trang nhận ra bản Windows
   64-bit nhờ đuôi `.exe` và chữ `x64`). Trên web: Releases → Draft a new release → chọn thẻ mới, nhánh `peto` → kéo
   tệp vào → Set as a pre-release → Publish. Hoặc với GitHub CLI:

   ```powershell
   gh release create v0.2.2-rc.1.20261107.1 "<thư mục>\Peto-Agent-Setup-0.2.2-rc.1.20261107.1-x64.exe" "<thư mục>\Peto-Agent-Setup-0.2.2-rc.1.20261107.1-x64.exe.blockmap" "<thư mục>\stable.yml" --repo PeaGy/peto-harness --target peto --prerelease --title "Peto Agent 0.2.2-rc.1.20261107.1" --notes "Có gì mới…"
   ```

3. Trong 10 phút, trang `/download/` hiện bản mới: nút tải trỏ thẳng tới tệp trên GitHub, kèm số phiên bản, ngày, cỡ
   tệp và link "Có gì mới" (trang phát hành trên GitHub). Cùng lúc, ứng dụng đã cài (từ bản 7/11/2026) báo có bản mới ở
   góc dưới bên trái. Không cần khởi động lại backend.

Chưa có bản phát hành nào (hoặc GitHub lỗi) thì trang vẫn mở được, nút chính đổi thành "Cài bản dòng lệnh".

### Cập nhật tự động

Ứng dụng Windows hỏi `GET /api/agent/desktop/update/win-x64/stable.yml` khoảng 10 phút một lần (thêm lúc mở và khi
người dùng chọn Check for Updates). Máy chủ đọc `stable.yml` của bản phát hành mới nhất có tệp đó (bỏ bản nháp), kiểm
phiên bản khớp thẻ và bộ cài có thật với đúng kích thước, rồi trả lại với link tải tuyệt đối trên GitHub; nhớ 10 phút
như trang tải. Ứng dụng tự tải bộ cài từ GitHub và đối chiếu SHA-512 trong tệp; bản chưa ký nên không có bước kiểm
chữ ký số. Tải xong, người dùng xác nhận khởi động lại; thư mục Harness (phiên làm việc, cài đặt) không bị đụng tới.

- Bản phát hành thiếu `stable.yml` vẫn hiện trên trang tải, nhưng ứng dụng chỉ được báo bản mới nhất có `stable.yml`.
- Ngừng phát một bản hỏng: chuyển bản đó về nháp trên GitHub (hoặc xóa `stable.yml` của nó). Tối đa 10 phút sau máy
  chủ quay về bản trước. Máy đã lên bản hỏng vẫn giữ bản đó (ứng dụng không hạ phiên bản): phát hành bản sửa mới hơn.
- Tắt hẳn: `PETO_DESKTOP_UPDATES=false` rồi khởi động lại backend; nguồn cập nhật trả 404, ứng dụng chỉ coi như lần
  kiểm tra lỗi (tự kiểm tra thì không hiện gì).
- Bảo mật: ai nắm được tài khoản GitHub giữ repo là phát được bản cập nhật tới mọi máy. Bật xác thực hai bước cho tài
  khoản đó.
- Bản cài trước ngày 7/11/2026 chưa biết hỏi nguồn này; người dùng cài đè một lần bằng bộ cài mới.

## Kiểm tra code

```powershell
cd backend
../.venv/Scripts/python.exe -m pytest tests/test_operations.py tests/test_chat.py tests/test_agent_api.py tests/test_startup.py
```

Kiểm tra dùng database/uploads giả: WAL, tài liệu BLOB, ảnh, hash hỏng, đường dẫn nguy hiểm, tệp thiếu, giữ bản cũ,
khóa chạy đồng thời, khôi phục schema hiện tại, báo cáo token/đơn giá và logger không nhân đôi. Không đọc dữ liệu thật.
Script VPS cũng được thử bằng lệnh hệ thống giả cho trường hợp web đang chạy/đang dừng và sao lưu thành công/thất bại.
Chưa thử bật unit trên máy Linux/VPS thực tế; cần hoàn tất lần chạy thủ công ở trên trước khi bật timer.
