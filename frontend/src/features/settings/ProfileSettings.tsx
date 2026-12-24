import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { UnauthorizedError, getProfile, saveProfile, type Profile, type ProfileData, type AvatarInfo } from '../../shared/api/api';
import { Dropdown } from '../../shared/ui/Dropdown';
import ProfileAvatar from './ProfileAvatar';
import './profile.css';
import { LoadFailed, LoadingNote, Pending, SettingsGroup, SettingsRow } from './settingsUi';

const EMPTY: Profile = { full_name: '', nickname: '', occupation: '', instructions: '' };
const FIELDS = Object.keys(EMPTY) as (keyof Profile)[];

/**
 * Mục Cá nhân hóa trong Cài đặt (tới 24/12/2026 là mục Hồ sơ): tên, cách Peto gọi, công việc và hướng dẫn riêng.
 * Máy chủ ghép hồ sơ vào prompt ở mỗi lượt chat, nên lưu xong là tin nhắn kế
 * tiếp đã theo.
 *
 * Nhãn gắn với ô nhập bằng htmlFor chứ không bọc ô nhập: mọi <label> trong app
 * đang user-select: none, và iOS Safari có lỗi khiến ô nhập nằm trong phần tử
 * như vậy không gõ hay bôi chọn được chữ.
 */
export default function ProfileSettings({ open, avatar, customAvatar, onAvatarChanged, onUnauthorized, onSaved }: {
  /** Mục đang được xem: lúc đó mới tải hồ sơ. */
  open: boolean;
  avatar: ReactNode;
  customAvatar?: boolean;
  onAvatarChanged: (avatar: AvatarInfo) => void;
  onUnauthorized: () => void;
  /** Báo bản vừa lưu lên App, để lời chào ở màn hình trống đổi tên ngay. */
  onSaved?: (profile: Profile) => void;
}) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [form, setForm] = useState<Profile>(EMPTY);
  const [saved, setSaved] = useState<Profile>(EMPTY);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const loadVersion = useRef(0);
  const savedTimer = useRef<number | undefined>(undefined);
  const dirty = FIELDS.some((field) => form[field] !== saved[field]);
  const dirtyRef = useRef(dirty);

  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  // Mở mục là tải lại, vì hồ sơ có thể vừa được sửa ở máy khác. Riêng khi
  // còn thay đổi chưa lưu thì giữ nguyên, để sang mục khác hay đóng rồi mở lại không mất chữ.
  useEffect(() => {
    if (!open || dirtyRef.current) return;
    const version = ++loadVersion.current;
    setLoadFailed(false);
    getProfile()
      .then((result) => {
        if (version !== loadVersion.current) return;
        setData(result);
        setForm(result.profile);
        setSaved(result.profile);
        if (result.avatar) onAvatarChanged(result.avatar);
      })
      .catch((err: unknown) => {
        if (version !== loadVersion.current) return;
        if (err instanceof UnauthorizedError) { onUnauthorized(); return; }
        setLoadFailed(true);
      });
    return () => { loadVersion.current += 1; };
  }, [open, reloadKey, onUnauthorized]);

  function update(field: keyof Profile) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, [field]: value }));
      setJustSaved(false);
      setError(null);
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      // Máy chủ trả về bản đã chuẩn hóa (gộp khoảng trắng, bỏ ký tự lạ); hiện
      // đúng bản đó để người dùng thấy chính xác thứ Peto sẽ đọc.
      const next = await saveProfile(form);
      setForm(next);
      setSaved(next);
      onSaved?.(next);
      setJustSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setJustSaved(false), 2500);
    } catch (err) {
      if (err instanceof UnauthorizedError) { onUnauthorized(); return; }
      setError(err instanceof Error ? err.message : 'Chưa lưu được. Thử lại nhé.');
    } finally {
      setSaving(false);
    }
  }

  const limits = data?.limits ?? { full_name: 80, nickname: 40, instructions: 1500 };

  const waiting = !data;

  if (loadFailed) return <LoadFailed text="Chưa tải được hồ sơ." onRetry={() => setReloadKey((key) => key + 1)} />;
  return (
    <form className="profile-form" onSubmit={(event) => void save(event)}>
      <LoadingNote on={waiting} label="Đang tải hồ sơ" />
      <SettingsGroup title="Hồ sơ">
        <SettingsRow label="Ảnh đại diện">
          <ProfileAvatar avatar={avatar} custom={customAvatar ?? false} onChanged={onAvatarChanged} onUnauthorized={onUnauthorized} />
        </SettingsRow>
        <SettingsRow label="Họ và tên" htmlFor="profile-full-name">
          <Pending on={waiting} solid>
            <input id="profile-full-name" className="settings-input" value={form.full_name} maxLength={limits.full_name}
              placeholder="Chưa điền" autoComplete="name" disabled={waiting} onChange={update('full_name')} />
          </Pending>
        </SettingsRow>
        <SettingsRow label="Peto gọi bạn là" htmlFor="profile-nickname">
          <Pending on={waiting} solid>
            <input id="profile-nickname" className="settings-input" value={form.nickname} maxLength={limits.nickname}
              placeholder="Chưa điền" autoComplete="nickname" disabled={waiting} onChange={update('nickname')} />
          </Pending>
        </SettingsRow>
        <SettingsRow label="Công việc" htmlFor="profile-occupation" labelId="profile-occupation-label">
          <Pending on={waiting} width="72px">
            <div className="settings-choice profile-occupation">
              <Dropdown id="profile-occupation" value={form.occupation} placeholder="Chọn" options={[{ value: '', label: 'Chọn' }, ...(data?.occupations ?? [])]}
                onChange={value => { setForm(prev => ({ ...prev, occupation: value })); setJustSaved(false); setError(null); }} />
            </div>
          </Pending>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Hướng dẫn cho Peto" titleId="profile-instructions-title"
        desc="Peto nhớ những điều này trong mọi cuộc trò chuyện." descId="profile-instructions-hint">
        <Pending on={waiting} solid block>
          <textarea id="profile-instructions" className="settings-input settings-textarea" rows={4} value={form.instructions}
            maxLength={limits.instructions} aria-labelledby="profile-instructions-title" aria-describedby="profile-instructions-hint"
            placeholder="Ví dụ: giải thích ngắn gọn, đi thẳng vào vấn đề" disabled={waiting} onChange={update('instructions')} />
        </Pending>
        <div className="settings-actions">
          <span className="profile-count">{form.instructions.length}/{limits.instructions}</span>
          <span className={error ? 'profile-status error' : 'profile-status'} role={error ? 'alert' : 'status'}>
            {error ?? (justSaved ? 'Đã lưu' : '')}
          </span>
          <button type="submit" className="settings-button primary" disabled={!dirty || saving}>
            {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
        </div>
      </SettingsGroup>
    </form>
  );
}
