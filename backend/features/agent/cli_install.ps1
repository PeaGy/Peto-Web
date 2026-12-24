# Bộ cài một dòng cho lệnh peto (Peto Agent) trên Windows:
#
#     irm https://<địa chỉ Peto>/install.ps1 | iex
#
# Máy chủ Peto phục vụ tệp này tại /install.ps1 và điền các biến ở đầu khối bên dưới. Bộ cài chỉ đụng tới tài khoản
# Windows đang dùng, không cần quyền quản trị, Python hay Node:
#   1. Tải chương trình peto từ GitHub và so mã SHA-256.
#   2. Chương trình đó tự tải engine, đặt cả hai vào %LOCALAPPDATA%\PetoAgent.
#   3. Thêm %LOCALAPPDATA%\PetoAgent\bin vào PATH của tài khoản.
# Máy đang có peto cũ viết bằng Python thì chương trình đổi tên bản đó thành peto-cu, dữ liệu giữ nguyên.
# PETO_AGENT_NO_MODIFY_PATH=1 để không sửa PATH.
#
# Mọi thứ nằm trong một khối & { } để biến và hàm không sót lại trong cửa sổ PowerShell. Không dùng exit: chạy qua iex
# thì exit đóng luôn cửa sổ đó.

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'

    $PetoServer = '__PETO_SERVER__'
    $PetoVersion = '__PETO_VERSION__'
    $PetoUrl = '__PETO_URL__'
    $PetoSha256 = '__PETO_SHA256__'

    function Write-PetoError([string]$Text) {
        Write-Host "✗ $Text" -ForegroundColor Red
    }

    function Write-PetoOld {
        Write-Host "  Bản cũ, chạy bằng Python: irm $PetoServer/install-cu.ps1 | iex"
    }

    # Nối thư mục vào chuỗi PATH nếu chưa có, so không phân biệt hoa thường và bỏ dấu \ cuối; $null nếu đã có.
    function Join-PetoPath([string]$Current, [string]$Directory) {
        $wanted = $Directory.TrimEnd('\')
        foreach ($entry in $Current -split ';') {
            if ($entry -and [Environment]::ExpandEnvironmentVariables($entry).TrimEnd('\') -ieq $wanted) { return $null }
        }
        if (-not $Current.Trim(';')) { return $Directory }
        return $Current.TrimEnd(';') + ';' + $Directory
    }

    function Add-PetoPath([string]$Directory) {
        $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
        try {
            # Đọc PATH chưa mở rộng để giữ nguyên các mục dạng %USERPROFILE%\..., rồi ghi lại đúng kiểu giá trị cũ.
            $options = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
            $current = [string]$key.GetValue('Path', '', $options)
            $updated = Join-PetoPath $current $Directory
            if ($null -eq $updated) { return $false }
            $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
            if ($current -and $key.GetValueKind('Path') -eq [Microsoft.Win32.RegistryValueKind]::String) {
                $kind = [Microsoft.Win32.RegistryValueKind]::String
            }
            $key.SetValue('Path', $updated, $kind)
        } finally {
            $key.Close()
        }
        # Đặt rồi xóa một biến tạm: Windows phát thông báo đổi biến môi trường, để cửa sổ mở sau nhận PATH mới.
        $notice = 'PETO_AGENT_PATH_NOTICE_' + [guid]::NewGuid().ToString('N')
        [Environment]::SetEnvironmentVariable($notice, '1', 'User')
        [Environment]::SetEnvironmentVariable($notice, [NullString]::Value, 'User')
        return $true
    }

    function Install-Peto {
        if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) {
            Write-PetoError 'peto chỉ chạy trên Windows 64 bit.'
            Write-PetoOld
            return
        }
        # PowerShell chạy giả lập báo kiến trúc của chính nó; PROCESSOR_ARCHITEW6432 cho biết máy thật.
        if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
            Write-PetoError 'peto chưa hỗ trợ máy Windows dùng chip ARM.'
            Write-PetoOld
            return
        }
        $source = [uri]$PetoUrl
        if ($source.Scheme -ne 'https' -and -not $source.IsLoopback) {
            Write-PetoError 'Chỉ cài peto qua HTTPS.'
            return
        }

        $bin = Join-Path (Join-Path $env:LOCALAPPDATA 'PetoAgent') 'bin'
        Write-Host "Cài peto $PetoVersion"
        $temp = Join-Path ([IO.Path]::GetTempPath()) ('peto-install-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $temp | Out-Null
        $server = $env:PETO_SERVER
        try {
            # Windows PowerShell 5.1 trên máy cũ có thể chưa bật TLS 1.2.
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor
                [Net.SecurityProtocolType]::Tls12
            $program = Join-Path $temp 'peto-setup.exe'
            Invoke-WebRequest -Uri $PetoUrl -OutFile $program -UseBasicParsing
            if ((Get-FileHash -LiteralPath $program -Algorithm SHA256).Hash -ne $PetoSha256) {
                Write-PetoError 'Tệp tải về không khớp mã kiểm, có thể vừa có bản mới. Chạy lại lệnh cài nhé.'
                return
            }
            $env:PETO_SERVER = $PetoServer
            & $program setup
            if ($LASTEXITCODE -ne 0) {
                Write-PetoError 'Cài chưa xong. Chạy lại lệnh cài, phần đã tải sẽ được dùng tiếp.'
                return
            }
        } finally {
            $env:PETO_SERVER = $server
            Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
        }

        if ($env:PETO_AGENT_NO_MODIFY_PATH) {
            Write-Host "  Chưa thêm vào PATH vì có PETO_AGENT_NO_MODIFY_PATH; gọi bằng $(Join-Path $bin 'peto.exe')"
        } else {
            if (Add-PetoPath $bin) {
                Write-Host ('  Đã thêm peto vào PATH. Cửa sổ khác báo không nhận ra lệnh thì đóng hẳn ứng dụng terminal ' +
                    '(Windows Terminal, VS Code...) rồi mở lại.')
            }
            $session = @($env:Path -split ';' | ForEach-Object { $_.TrimEnd('\') })
            if ($session -notcontains $bin.TrimEnd('\')) { $env:Path = $env:Path.TrimEnd(';') + ';' + $bin }
        }
        if (Test-Path -LiteralPath (Join-Path $bin 'peto-cu.exe')) {
            Write-Host '  Bản peto cũ giờ mở bằng lệnh peto-cu, hội thoại cũ vẫn còn trong đó.'
        }
        # /update của peto cũ chạy bộ cài này rồi tự hỏi mở lại, nên không in bước tiếp theo.
        if ($env:PETO_AGENT_UPDATING) { return }
        Write-Host '✓ Xong. Vào thư mục dự án rồi gõ peto.' -ForegroundColor Green
    }

    try {
        Install-Peto
    } catch {
        Write-PetoError "Cài không xong: $($_.Exception.Message)"
    }
}
