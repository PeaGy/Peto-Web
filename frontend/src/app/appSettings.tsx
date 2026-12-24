import { Suspense, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import AccountSettings from '../features/settings/AccountDeletion';
import DiscordMemorySettings from '../features/settings/DiscordMemorySettings';
import IndicatorSettings from '../features/settings/IndicatorSettings';
import DataSettings from '../features/settings/DataSettings';
import type { SettingsSection, SettingsSubpage } from '../features/settings/SettingsDialog';
import { PendingRows, Segmented, SettingsGroup, SettingsIcon, SettingsRow } from '../features/settings/settingsUi';
import { isConversation, type AuthState } from '../shared/api/api';
import type { MotionChoice } from '../shared/motion';
import LazyBoundary from '../shared/ui/LazyBoundary';
import { AccountAvatar, accountLine } from './accountUi';
import { AgentDevices, ArchivedConversations, ConnectorSettings, MemorySettings, ProfileSettings, ShareLinks, UsageSettings } from './lazyViews';
import { MOTIONS, THEMES, type ThemeChoice } from './preferences';

// Nội dung từng mục của hộp Cài đặt chung. Tách khỏi App.tsx (G3.3, 13/11/2026): vẫn là hàm vẽ, không phải component,
// nên cây React giữ nguyên như trước.

export type AppSettingsContext = {
  auth: AuthState;
  connectorResult: string | null;
  handleUnauthorized: () => void;
  streaming: boolean;
  deleting: boolean;
  metadataBusy: boolean;
  closeSettings: () => void;
  /** Mở trang con của Dữ liệu và kết nối. */
  openSettingsPage: (page: SettingsSubpage) => void;
  openConversation: (id: string) => Promise<void>;
  removeConversationDraft: (id: string) => void;
  conversationIdRef: RefObject<string | null>;
  newConversation: () => void;
  setArchived: Dispatch<SetStateAction<boolean>>;
  refreshConversations: () => Promise<void>;
  activeProjectRef: RefObject<string | null>;
  refreshProjectChats: (id: string) => unknown;
  theme: ThemeChoice;
  setTheme: (value: ThemeChoice) => void;
  motion: MotionChoice;
  setMotion: (value: MotionChoice) => void;
  setAuth: Dispatch<SetStateAction<AuthState | null>>;
  signOut: () => Promise<void>;
  /** Tài khoản vừa bị xóa: về màn hình đăng nhập như khi đăng xuất. */
  accountDeleted: () => void;
};

// Mã các mục thường đã tải sẵn (loadSettings); lỡ chưa kịp thì hiện khối xám như lúc chờ dữ liệu, không hiện trang trống.
const settingsLoading = <PendingRows rows={3} />;
// Mỗi mục tải tệp riêng và có lớp chờ riêng: mục Giao diện không phải đợi tệp của mục Trí nhớ.
// `active`: mục đang được xem trong hộp đang mở; các mục chỉ tải dữ liệu lúc đó.
export function renderAppSettings(section: SettingsSection, active: boolean, ctx: AppSettingsContext): ReactNode {
  const { auth, connectorResult, handleUnauthorized, streaming, deleting, metadataBusy, closeSettings, openSettingsPage, openConversation, removeConversationDraft,
    conversationIdRef, newConversation, setArchived, refreshConversations, activeProjectRef, refreshProjectChats, theme, setTheme, motion, setMotion, setAuth, signOut, accountDeleted } = ctx;
  switch (section) {
    case 'du-lieu':
      return <>
        <LazyBoundary><Suspense fallback={settingsLoading}>
          <ConnectorSettings key={auth.user?.id} open={active} result={connectorResult} onUnauthorized={handleUnauthorized} />
        </Suspense></LazyBoundary>
        <DataSettings key={`data:${auth.user?.id}`} open={active} onOpenPage={openSettingsPage} onUnauthorized={handleUnauthorized} />
      </>;
    case 'luu-tru':
      return <LazyBoundary><Suspense fallback={settingsLoading}>
        <ArchivedConversations key={auth.user?.id} open={active} disabled={streaming || deleting || metadataBusy}
          onUnauthorized={handleUnauthorized} onOpen={id => {closeSettings(); void openConversation(id);}}
          onChanged={(item, deleted) => {
            if (deleted) for (const version of item.version_ids ?? [item.id]) removeConversationDraft(version);
            if (isConversation(item, conversationIdRef.current)) {
              if (deleted) newConversation();
              else setArchived(false);
            }
            void refreshConversations();
            if (item.project_id && item.project_id !== activeProjectRef.current) void refreshProjectChats(item.project_id);
          }}/>
      </Suspense></LazyBoundary>;
    case 'chia-se':
      return <LazyBoundary><Suspense fallback={settingsLoading}>
        <ShareLinks key={auth.user?.id} open={active} onUnauthorized={handleUnauthorized} />
      </Suspense></LazyBoundary>;
    case "giao-dien":
      return (
        <>
          <SettingsGroup title="Màu sắc">
            <SettingsRow label="Chủ đề"><Segmented label="Chủ đề" value={theme} options={THEMES} onChange={setTheme} /></SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="Chuyển động">
            <SettingsRow label="Hiệu ứng"><Segmented label="Hiệu ứng" value={motion} options={MOTIONS} onChange={setMotion} /></SettingsRow>
          </SettingsGroup>
          <IndicatorSettings />
        </>
      );
    case "ca-nhan-hoa":
      return (
        <LazyBoundary><Suspense fallback={settingsLoading}>
          <ProfileSettings
            key={auth.user?.id}
            open={active}
            avatar={<AccountAvatar user={auth.user} size={34} />}
            customAvatar={auth.user?.custom_avatar}
            onAvatarChanged={avatar => setAuth(prev => prev?.user ? { ...prev, user: { ...prev.user, ...avatar } } : prev)}
            onUnauthorized={handleUnauthorized}
            onSaved={(profile) => setAuth((prev) => (prev?.user
              ? { ...prev, user: { ...prev.user, nickname: profile.nickname } }
              : prev))}
          />
        </Suspense></LazyBoundary>
      );
    case "tai-khoan":
      return (
        <AccountSettings after={<LazyBoundary><Suspense fallback={settingsLoading}>
            <AgentDevices open={active} onUnauthorized={handleUnauthorized} />
          </Suspense></LazyBoundary>} key={auth.user?.id} user={auth.user} disabled={streaming || deleting} onUnauthorized={handleUnauthorized}
          onDeleted={() => { closeSettings(); accountDeleted(); }}>
          <div className="settings-row settings-account">
            <AccountAvatar user={auth.user} size={42} />
            <div className="account-name">
              <strong>{auth.user?.display_name}</strong>{" "}
              <span>{accountLine(auth.user)}</span>
            </div>
            <button type="button" className="settings-button" disabled={streaming}
              onClick={() => { closeSettings(); void signOut(); }}>
              Đăng xuất
            </button>
          </div>
          <SettingsRow label="Hướng dẫn dùng Peto">
            <a className="settings-button settings-link" href="/docs/" target="_blank" rel="noreferrer" aria-label="Mở hướng dẫn dùng Peto">
              Mở <SettingsIcon name="external" size={14} />
            </a>
          </SettingsRow>
        </AccountSettings>
      );
    case "muc-dung":
      return (
        <LazyBoundary><Suspense fallback={settingsLoading}>
          <UsageSettings open={active} onUnauthorized={handleUnauthorized} />
        </Suspense></LazyBoundary>
      );
    case "tri-nho":
      return (
        <LazyBoundary><Suspense fallback={settingsLoading}>
          <MemorySettings open={active} onUnauthorized={handleUnauthorized} companionUsesMemory={!auth.companion_airi}
            moreSources={auth.user?.provider === 'discord' && <DiscordMemorySettings key={`discord-memory:${auth.user.id}`} open={active} onUnauthorized={handleUnauthorized} />} />
        </Suspense></LazyBoundary>
      );
  }
}
