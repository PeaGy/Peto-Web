import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ProjectsPage from '../src/features/projects/ProjectsPage';
import MoveConversationDialog from '../src/features/projects/MoveConversationDialog';
import { useProjects } from '../src/features/projects/useProjects';
import * as projects from '../src/features/projects/projectApi';
import * as api from '../src/shared/api/api';

vi.mock('../src/features/projects/projectApi', async original => ({
  ...await original<typeof import('../src/features/projects/projectApi')>(),
  listProjects:vi.fn(),
}));
vi.mock('../src/shared/api/api', async original => ({...await original<typeof import('../src/shared/api/api')>(), listConversations:vi.fn()}));

const detail = (): projects.Project => ({id:'P',name:'Báo cáo',created_at:1,updated_at:1});
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(projects.listProjects).mockResolvedValue([detail()]);
  vi.mocked(api.listConversations).mockResolvedValue({conversations:[],has_more:false});
});

it('chưa có dự án thì tạo và chuyển ngay, lỗi chuyển không tạo trùng khi thử lại', async () => {
  const onCreate=vi.fn().mockResolvedValue(detail()),onSave=vi.fn();
  const props={item:{id:'A',title:'Chat cần chuyển',created_at:1,updated_at:1,message_count:2},projects:[],busy:false,loading:false,onRetry:vi.fn(),onCreate,onSave,onClose:vi.fn()};
  const view=render(<MoveConversationDialog {...props}/>);
  expect((screen.getByRole('button',{name:'Tạo và chuyển'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Tên dự án mới'),{target:{value:' Báo cáo '}});
  fireEvent.click(screen.getByRole('button',{name:'Tạo và chuyển'}));
  await waitFor(()=>expect(onSave).toHaveBeenCalledWith('P'));
  expect(onCreate).toHaveBeenCalledWith('Báo cáo');
  view.rerender(<MoveConversationDialog {...props} error="Chưa chuyển được hội thoại"/>);
  expect(screen.getByRole('combobox',{name:'Nơi lưu hội thoại'}).textContent).toBe('Báo cáo');
  fireEvent.click(screen.getByRole('button',{name:'Chuyển',exact:true}));
  expect(onSave).toHaveBeenCalledTimes(2);
  expect(onCreate).toHaveBeenCalledTimes(1);
});

it('không cho chuyển về đích cũ, báo tải lỗi và cho thử tải lại danh sách', () => {
  const props={item:{id:'A',title:'Chat',project_id:'P',created_at:1,updated_at:1,message_count:2},projects:[detail()],busy:false,loading:false,onRetry:vi.fn(),onCreate:vi.fn(),onSave:vi.fn(),onClose:vi.fn()};
  const view=render(<MoveConversationDialog {...props}/>);
  const button=screen.getByRole('button',{name:'Chuyển',exact:true}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByRole('combobox',{name:'Nơi lưu hội thoại'}));
  fireEvent.click(screen.getByRole('option',{name:'Ngoài dự án · Gần đây'}));
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(props.onSave).toHaveBeenCalledWith(null);
  view.rerender(<MoveConversationDialog {...props} projects={[]} loadError="Chưa tải được dự án."/>);
  expect(screen.getByRole('alert').textContent).toContain('Chưa tải được dự án');
  fireEvent.click(screen.getByRole('button',{name:'Thử tải lại'}));
  expect(props.onRetry).toHaveBeenCalledOnce();
});

const page = (extra: object = {}) => ({state:{projects:[] as projects.Project[],chats:{},loading:false,error:'',refresh:vi.fn(),refreshChats:vi.fn(),ensureChats:vi.fn(),...extra},
  projectId:null as string|null,disabled:false,onOpen:vi.fn(),onList:vi.fn(),onCreate:vi.fn(),onNewChat:vi.fn(),onChat:vi.fn(),onMenu:vi.fn(),onConversationMenu:vi.fn(),menuButton:null});

it('danh sách dự án: chờ bằng khối xám, trống thì mời tạo, lỗi thì thử lại, bấm hàng để mở', () => {
  const props=page({loading:true});
  const view=render(<ProjectsPage {...props}/>);
  expect(screen.getByRole('status',{name:'Đang tải dự án'})).toBeTruthy();
  expect(screen.queryByText(/Chưa có dự án/)).toBeNull();
  view.rerender(<ProjectsPage {...props} state={{...props.state,loading:false}}/>);
  expect(screen.getByText(/Chưa có dự án/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Dự án mới'}));
  expect(props.onCreate).toHaveBeenCalledOnce();
  view.rerender(<ProjectsPage {...props} state={{...props.state,loading:false,error:'Chưa tải được dự án.'}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Thử lại'}));
  expect(props.state.refresh).toHaveBeenCalledOnce();
  view.rerender(<ProjectsPage {...props} state={{...props.state,loading:false,projects:[{...detail(),conversation_count:3}]}}/>);
  fireEvent.click(screen.getByRole('button',{name:/^Báo cáo/}));
  expect(props.onOpen).toHaveBeenCalledWith('P');
  fireEvent.click(screen.getByRole('button',{name:'Tùy chọn dự án Báo cáo'}));
  expect(props.onMenu.mock.calls[0][0]).toMatchObject({id:'P'});
  expect(screen.getByText('3 cuộc trò chuyện')).toBeTruthy();
});

it('một dự án: tải các cuộc trò chuyện, mở, chat mới, xem cũ hơn; mã lạ thì về danh sách', () => {
  const chat={id:'A',title:'Hội thoại báo cáo',created_at:1,updated_at:1,message_count:2};
  const props={...page({projects:[detail()]}),projectId:'P'};
  const view=render(<ProjectsPage {...props}/>);
  expect(props.state.ensureChats).toHaveBeenCalledWith('P');
  expect(screen.getByRole('status',{name:'Đang tải dự án'})).toBeTruthy();
  view.rerender(<ProjectsPage {...props} state={{...props.state,chats:{P:{items:[chat],more:true,loading:false,loaded:true}}}}/>);
  fireEvent.click(screen.getByRole('button',{name:/^Hội thoại báo cáo/}));
  expect(props.onChat).toHaveBeenCalledWith('A');
  fireEvent.click(screen.getByRole('button',{name:'Cuộc trò chuyện mới'}));
  expect(props.onNewChat).toHaveBeenCalledWith('P');
  fireEvent.click(screen.getByRole('button',{name:'Xem hội thoại cũ hơn'}));
  expect(props.state.refreshChats).toHaveBeenCalledWith('P',true);
  fireEvent.click(screen.getByRole('button',{name:'Dự án',exact:true}));
  expect(props.onList).toHaveBeenLastCalledWith();
  view.rerender(<ProjectsPage {...props} projectId="khong-co"/>);
  expect(props.onList).toHaveBeenLastCalledWith(true);
});

it('từ lượt vẽ đầu sau khi đăng nhập đã tính là đang tải, để F5 ở trang một dự án không bị đẩy về danh sách', async () => {
  const seen:boolean[]=[];
  const unauthorized=vi.fn();
  const view=renderHook(({scope}:{scope:string|null})=>{const state=useProjects(scope,unauthorized);if(scope&&!state.projects.length)seen.push(state.loading);return state;},{initialProps:{scope:null as string|null}});
  expect(view.result.current.loading).toBe(false);
  view.rerender({scope:'account'});
  await waitFor(()=>expect(view.result.current.projects).toHaveLength(1));
  expect(seen.length).toBeGreaterThan(0);
  expect(seen).not.toContain(false);
  expect(view.result.current.loading).toBe(false);
});

it('không tải sẵn chat của dự án nào; mở một dự án mới tải và mở lại thì dùng dữ liệu đã có', async () => {
  const unauthorized=vi.fn();
  const {result}=renderHook(()=>useProjects('account',unauthorized));
  await waitFor(()=>expect(result.current.projects).toHaveLength(1));
  expect(api.listConversations).not.toHaveBeenCalled();
  await act(async()=>{await result.current.ensureChats('P');});
  await act(async()=>{await result.current.ensureChats('P');});
  expect(api.listConversations).toHaveBeenCalledOnce();
});

it('cập nhật nền giữ chat và không bật lại trạng thái tải danh sách dự án', async () => {
  const chat={id:'A',title:'Chat đã tải',created_at:1,updated_at:1,message_count:1};
  vi.mocked(api.listConversations).mockResolvedValue({conversations:[chat],has_more:true});
  const unauthorized=vi.fn();
  const {result}=renderHook(()=>useProjects('account',unauthorized));
  await act(async()=>{await result.current.ensureChats('P');});
  expect(result.current.chats.P?.loaded).toBe(true);
  let projectReply!:(items:projects.Project[])=>void;
  let chatReply!:(page:Awaited<ReturnType<typeof api.listConversations>>)=>void;
  vi.mocked(projects.listProjects).mockImplementationOnce(()=>new Promise(resolve=>{projectReply=resolve;}));
  vi.mocked(api.listConversations).mockImplementationOnce(()=>new Promise(resolve=>{chatReply=resolve;}));
  act(()=>{void result.current.refresh();void result.current.refreshChats('P');});
  expect(result.current.loading).toBe(false);
  expect(result.current.projects).toEqual([detail()]);
  expect(result.current.chats.P).toMatchObject({items:[chat],more:true,loading:true,loaded:true});
  await act(async()=>{projectReply([detail()]);chatReply({conversations:[{...chat,title:'Chat mới cập nhật'}],has_more:false});});
  expect(result.current.chats.P.items[0].title).toBe('Chat mới cập nhật');
  expect(result.current.chats.P.loading).toBe(false);
});

it('hội thoại trả về muộn từ phiên cũ không đi vào tài khoản mới', async () => {
  let resolve!:(value:Awaited<ReturnType<typeof api.listConversations>>)=>void;
  vi.mocked(api.listConversations).mockImplementationOnce(()=>new Promise(yes=>{resolve=yes;}));
  const unauthorized=vi.fn();
  function Harness({scope}:{scope:string|null}) {
    const state=useProjects(scope,unauthorized);
    return <><button onClick={()=>void state.refreshChats('P')}>Tải</button><span>{state.chats.P?.items.map(c=>c.title).join(',')}</span></>;
  }
  const view=render(<Harness scope="account"/>);
  fireEvent.click(screen.getByText('Tải'));
  view.rerender(<Harness scope={null}/>);
  view.rerender(<Harness scope="account"/>);
  fireEvent.click(screen.getByText('Tải'));
  await act(async()=>{resolve({conversations:[{id:'old',title:'Chat phiên cũ',created_at:1,updated_at:1,message_count:1}],has_more:false});});
  expect(screen.queryByText('Chat phiên cũ')).toBeNull();
});
