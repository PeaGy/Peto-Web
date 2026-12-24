"""Bản phát hành của peto mới: đọc peto-cli.json ở GitHub (giả bằng httpx.MockTransport, không gọi mạng) và script cài."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys

import httpx
import pytest

from core import config
from features.agent import cli_release, desktop_release, desktop_update
from features.agent import install as agent_install

REPO = "PeaGy/peto-harness"
ORIGIN = "https://peto.example"
SHA = "ab" * 32
ENGINE = "0.2.2-rc.5-c40336f38f"
PROGRAM_SIZE, ENGINE_SIZE = 9_000_000, 120_000_000


def manifest(version: str) -> dict:
    return {"version": version, "commit": "f" * 40,
            "peto": {"url": f"peto-{version}-win-x64.exe", "size": PROGRAM_SIZE, "sha256": SHA},
            "engine": {"id": ENGINE, "url": f"peto-engine-{ENGINE}-win-x64.tar.zst", "size": ENGINE_SIZE, "sha256": SHA}}


def release(version: str, **extra) -> dict:
    base = f"https://github.com/{REPO}/releases/download/cli-v{version}"
    sizes = {f"peto-{version}-win-x64.exe": PROGRAM_SIZE, f"peto-engine-{ENGINE}-win-x64.tar.zst": ENGINE_SIZE,
             "peto-cli.json": 500}
    assets = [{"name": name, "browser_download_url": f"{base}/{name}", "size": size, "state": "uploaded"}
              for name, size in sizes.items()]
    return {"tag_name": f"cli-v{version}", "draft": False, "prerelease": True, "published_at": "2026-12-14T02:00:00Z",
            "html_url": f"https://github.com/{REPO}/releases/tag/cli-v{version}", "assets": assets, **extra}


@pytest.fixture
def github(monkeypatch):
    state: dict = {"calls": [], "releases": [release("1.0.0")], "files": {}}

    def handler(request: httpx.Request) -> httpx.Response:
        state["calls"].append(request)
        if request.url.host == "api.github.com":
            return httpx.Response(200, json=state["releases"])
        if request.url.host == "github.com" and request.url.path.endswith("/peto-cli.json"):
            version = request.url.path.split("/")[-2].removeprefix("cli-v")
            return httpx.Response(200, json=state["files"].get(version, manifest(version)))
        return httpx.Response(404)

    monkeypatch.setattr(config, "DESKTOP_RELEASES_REPO", REPO)
    monkeypatch.setattr(desktop_release, "_TRANSPORT", httpx.MockTransport(handler))
    for module in (cli_release, desktop_release, desktop_update):
        module._cache.clear()
    yield state
    for module in (cli_release, desktop_release, desktop_update):
        module._cache.clear()


async def test_release_points_at_github(anon_client, github):
    response = await anon_client.get("/api/agent/cli/release")
    assert response.status_code == 200
    base = f"https://github.com/{REPO}/releases/download/cli-v1.0.0"
    assert response.json() == {
        "available": True, "version": "1.0.0",
        "peto": {"url": f"{base}/peto-1.0.0-win-x64.exe", "size": PROGRAM_SIZE, "sha256": SHA},
        "engine": {"id": ENGINE, "url": f"{base}/peto-engine-{ENGINE}-win-x64.tar.zst", "size": ENGINE_SIZE,
                   "sha256": SHA}}
    await anon_client.get("/api/agent/cli/release")
    assert len(github["calls"]) == 2, "kết quả được nhớ"


async def test_nothing_released_yet(anon_client, github):
    github["releases"] = [release("1.0.0-dev.2", draft=True), {"tag_name": "v0.2.2", "draft": False, "assets": []}]
    assert (await anon_client.get("/api/agent/cli/release")).json() == {"available": False}
    script = (await anon_client.get(f"{ORIGIN}/install.ps1")).text
    assert "Chưa lấy được bản phát hành" in script and "Invoke-WebRequest" not in script


async def test_a_trial_version_is_not_installed_as_peto(anon_client, github):
    """Bản 1.0.0-dev tự cài ra peto-moi.exe, nên script bảo gõ peto thì sai: thà báo chưa có."""
    github["releases"] = [release("1.0.0-dev.9")]
    script = (await anon_client.get(f"{ORIGIN}/install.ps1")).text
    assert "Chưa lấy được bản phát hành" in script and "Invoke-WebRequest" not in script


async def test_the_old_cli_is_offered_the_new_one(github, monkeypatch):
    assert await cli_release.old_cli_version() == "1.0.0"

    async def slow():
        await asyncio.sleep(5)
    monkeypatch.setattr(cli_release, "latest", slow)
    monkeypatch.setattr(cli_release, "GITHUB_PATIENCE_SECONDS", 0.01)
    assert await cli_release.old_cli_version() == agent_install.cli_version()


@pytest.mark.parametrize("broken", [
    {"version": "9.9.9"},
    {"engine": {"id": "../x", "url": f"peto-engine-{ENGINE}-win-x64.tar.zst", "size": ENGINE_SIZE, "sha256": SHA}},
    {"peto": {"url": "https://evil.example/peto.exe", "size": PROGRAM_SIZE, "sha256": SHA}},
    {"peto": {"url": "peto-1.0.0-dev.3-win-x64.exe", "size": 1, "sha256": SHA}},
    {"peto": {"url": "peto-1.0.0-dev.3-win-x64.exe", "size": PROGRAM_SIZE, "sha256": "x"}},
    {"peto": None},
])
async def test_a_broken_release_falls_back_to_the_one_before(anon_client, github, broken):
    github["releases"] = [release("1.0.0-dev.3"), release("1.0.0-dev.2")]
    github["files"]["1.0.0-dev.3"] = manifest("1.0.0-dev.3") | broken
    assert (await anon_client.get("/api/agent/cli/release")).json()["version"] == "1.0.0-dev.2"


async def test_the_desktop_app_never_sees_a_cli_release(anon_client, github):
    assert (await anon_client.get("/api/agent/desktop/release")).json()["available"] is False
    assert (await anon_client.get("/api/agent/desktop/update/win-x64/stable.yml")).status_code == 404


async def test_script_is_filled_and_needs_https(anon_client, github):
    response = await anon_client.get(f"{ORIGIN}/install.ps1")
    assert (await anon_client.get(f"{ORIGIN}/install-moi.ps1")).text == response.text, "địa chỉ thời chạy thử vẫn dùng được"
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    script = response.text
    assert "__PETO_" not in script and f"$PetoServer = '{ORIGIN}'" in script and f"$PetoSha256 = '{SHA}'" in script
    assert "cli-v1.0.0/peto-1.0.0-win-x64.exe'" in script
    plain = (await anon_client.get("http://peto.example/install.ps1")).text
    assert plain == agent_install._error_script(agent_install.NOT_HTTPS)


@pytest.mark.skipif(sys.platform != "win32", reason="cần Windows PowerShell")
def test_template_parses_in_windows_powershell(tmp_path):
    script = tmp_path / "install.ps1"
    script.write_text(cli_release.TEMPLATE.read_text(encoding="utf-8"), encoding="utf-8-sig")
    check = ("$errors = $null; [void][Management.Automation.Language.Parser]::ParseFile("
             f"'{script}', [ref]$null, [ref]$errors); $errors | ConvertTo-Json; exit $errors.Count")
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", check],
                            capture_output=True, timeout=60)
    assert result.returncode == 0, json.dumps(result.stdout.decode(errors="replace"))
