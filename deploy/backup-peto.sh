#!/usr/bin/env bash
# Dừng riêng web để database và tệp tải lên cùng một thời điểm; luôn mở lại nếu web đã chạy.
# Sau khi web chạy lại, nếu đã có khóa công khai age thì mã hóa bản mới nhất vào thư mục chép ra ngoài (5/12/2026).
set -euo pipefail
umask 077
project=/home/ubuntu/peto-web
output=/home/ubuntu/peto-backups
marker=/run/peto-backup-restart
# Bản mã hóa để một máy khác kéo về. Chỉ khóa công khai nằm trên VPS; khóa giải mã ở máy người vận hành.
# Nằm ngoài /home/ubuntu (10/12/2026) để tài khoản kéo về không cần đi qua thư mục có database và bot Discord.
offsite=/srv/peto-backups-offsite
recipients=/home/ubuntu/.config/peto-backup/age-recipients.txt
age_bin=age
keep=7
# Tài khoản chỉ được deploy và kéo bản mã hóa về (10/12/2026). Chưa tạo tài khoản này thì bỏ qua.
reader=peto-deploy

# umask 077 làm tệp mới chỉ ubuntu đọc được, nên cấp quyền đọc cho $reader trên từng tệp trước khi đổi tên.
grant_reader() {
    id -u "$reader" >/dev/null 2>&1 || return 0
    if ! command -v setfacl >/dev/null; then
        echo "Thiếu setfacl (sudo apt install acl): $reader sẽ không kéo được bản mã hóa mới."
        return 1
    fi
    setfacl -m "u:$reader:r" -- "$@"
}

# Mã hóa bản sao mới nhất (hoặc bản được chỉ định) vào $offsite và chỉ giữ $keep bản. Chạy dưới tài khoản ubuntu.
# Tệp đang ghi có tên bắt đầu bằng dấu chấm; máy kéo về chỉ lấy bản đã có tệp .sha256 đi kèm.
encrypt_offsite() {
    local archive="${1:-}" name tmp
    if [[ -z "$archive" ]]; then
        archive=$(find "$output" -maxdepth 1 -type f -name 'peto-data-*.zip' -printf '%f\n' \
            | grep -E '^peto-data-[0-9]{8}T[0-9]{12}Z-[0-9a-f]{8}\.zip$' | sort | tail -n 1 || true)
        [[ -n "$archive" ]] || { echo "Không có bản sao nào trong $output để mã hóa."; return 1; }
        archive="$output/$archive"
    fi
    name=$(basename -- "$archive")
    mkdir -p -- "$offsite"
    tmp="$offsite/.$name.age.partial"
    rm -f -- "$tmp" "$offsite/.$name.age.sha256.partial"
    "$age_bin" -R "$recipients" -o "$tmp" "$archive"
    grant_reader "$tmp"
    mv -f -- "$tmp" "$offsite/$name.age"
    (cd "$offsite" && sha256sum -b "$name.age" > ".$name.age.sha256.partial" && grant_reader ".$name.age.sha256.partial"         && mv -f -- ".$name.age.sha256.partial" "$name.age.sha256")
    local old
    find "$offsite" -maxdepth 1 -type f -name 'peto-data-*.zip.age' -printf '%f\n' | sort -r | tail -n +"$((keep + 1))" \
        | while IFS= read -r old; do rm -f -- "$offsite/$old" "$offsite/$old.sha256"; done
    echo "Đã mã hóa bản sao để chép ra ngoài: $offsite/$name.age"
}

if [[ "${1:-}" == "--resume" ]]; then
    if [[ -f "$marker" ]]; then
        systemctl start peto-web.service
        rm -- "$marker"
    fi
    exit 0
fi
if [[ "${1:-}" == "--offsite" ]]; then
    encrypt_offsite "${2:-}"
    exit 0
fi
was_active=0
if systemctl is-active --quiet peto-web.service; then
    was_active=1
    touch "$marker"
fi
restart_web() {
    if [[ "$was_active" == 1 ]]; then
        systemctl start peto-web.service
        rm -f -- "$marker"
    fi
}
trap restart_web EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
systemctl stop peto-web.service
cd "$project/backend"
runuser -u ubuntu -- "$project/.venv/bin/python" -m ops.backup create --offline --output "$output" --keep "$keep"
# Mở web lại ngay: mã hóa không cần web dừng, nên không kéo dài lúc Peto tắt.
restart_web
trap - EXIT

if [[ ! -f "$recipients" ]]; then
    echo "Chưa bật bản sao chép ra ngoài: thiếu $recipients (xem deploy/OPERATIONS.md)."
    exit 0
fi
if ! command -v "$age_bin" > /dev/null; then
    echo "Bản sao trên VPS vẫn tốt, nhưng chưa mã hóa được bản chép ra ngoài: máy chưa cài age (sudo apt install age)."
    exit 1
fi
if ! runuser -u ubuntu -- bash "${BASH_SOURCE[0]}" --offsite; then
    echo "Bản sao trên VPS vẫn tốt, nhưng chưa mã hóa được bản chép ra ngoài."
    exit 1
fi
