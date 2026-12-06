import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ResearchCard, { researchDuration } from '../src/features/chat/ResearchCard';
import { ChatMessage } from '../src/features/chat/ChatMessage';
import type { ResearchState } from '../src/shared/api/api';

// Thẻ Nghiên cứu sâu (5/12/2026, mẫu "Duyệt kế hoạch").
const base = (patch: Partial<ResearchState> = {}): ResearchState => ({
  phase: 'awaiting', title: 'So sánh VF 5 và xe xăng', request_id: 'abc123',
  steps: [{ text: 'Tra giá lăn bánh.', status: 'wait' }, { text: 'Tra chi phí điện.', status: 'wait' },
    { text: 'Tổng hợp.', status: 'wait' }],
  deadline: Date.now() / 1000 + 42, can_revise: true, sources: 0, searches: 0, started_at: null, finished_at: null,
  partial: false, ...patch,
});

function mockFetch(status = 200, body: object = { ok: true }) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const sent = (fetch: ReturnType<typeof mockFetch>) => JSON.parse(String((fetch.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('ResearchCard', () => {
  it('lúc lập kế hoạch chỉ hiện dòng chữ chạy', () => {
    render(<ResearchCard research={base({ phase: 'planning', steps: [] })} live />);
    expect(screen.getByText(/Đang tìm hiểu câu hỏi/)).toBeTruthy();
  });

  it('chờ duyệt: kế hoạch, Sửa / Hủy / Bắt đầu với đếm ngược; Bắt đầu gửi lệnh start', async () => {
    const fetch = mockFetch();
    render(<ResearchCard research={base()} live />);
    expect(screen.getByRole('heading', { name: 'So sánh VF 5 và xe xăng' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    const start = screen.getByRole('button', { name: /Bắt đầu nghiên cứu, tự bắt đầu sau (41|42) giây/ });
    fireEvent.click(start);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(sent(fetch)).toEqual({ request_id: 'abc123', action: 'start', feedback: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    await waitFor(() => expect(sent(fetch).action).toBe('cancel'));
  });

  it('Sửa mở ô góp ý và gửi lệnh revise', async () => {
    const fetch = mockFetch();
    render(<ResearchCard research={base()} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    const box = screen.getByRole('textbox', { name: 'Bạn muốn đổi gì trong kế hoạch?' });
    expect((screen.getByRole('button', { name: 'Cập nhật kế hoạch' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: 'so với Honda City' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật kế hoạch' }));
    await waitFor(() => expect(sent(fetch)).toEqual({ request_id: 'abc123', action: 'revise', feedback: 'so với Honda City' }));
  });

  it('hết lượt sửa thì không còn nút Sửa; bước mới sau khi sửa được tô khác', () => {
    const { container } = render(<ResearchCard research={base({ can_revise: false,
      steps: [{ text: 'Thêm: Honda City', status: 'wait', added: true }, { text: 'Tổng hợp.', status: 'wait' }] })} live />);
    expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
    expect(container.querySelector('li.added')?.textContent).toContain('Honda City');
  });

  it('đang tra: tiến độ, số nguồn, nút dừng gửi lệnh stop; lỗi của máy chủ hiện trong thẻ', async () => {
    const fetch = mockFetch(409, { detail: 'Lượt nghiên cứu không nhận lệnh này lúc này.' });
    render(<ResearchCard research={base({ phase: 'searching', sources: 7, searches: 3, started_at: Date.now() / 1000 - 75,
      steps: [{ text: 'Tra giá.', status: 'done', sources: 4 }, { text: 'Tra điện.', status: 'live' }, { text: 'Tổng hợp.', status: 'wait' }] })} live />);
    expect(screen.getByText('Đang nghiên cứu…')).toBeTruthy();
    expect(screen.getByText(/7 nguồn · 1 phút 1[45] giây/)).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('33');
    fireEvent.click(screen.getByRole('button', { name: 'Dừng nghiên cứu và viết bản ngắn' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Lượt nghiên cứu không nhận lệnh này lúc này.'));
    expect(sent(fetch).action).toBe('stop');
  });

  it('đang viết báo cáo thì không còn nút dừng', () => {
    render(<ResearchCard research={base({ phase: 'writing', started_at: Date.now() / 1000 - 5 })} live />);
    expect(screen.getByText('Đang viết báo cáo…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Dừng nghiên cứu/ })).toBeNull();
  });

  it('xong: một dòng gọn, bấm mở lại kế hoạch', () => {
    render(<ResearchCard research={base({ phase: 'done', sources: 31, searches: 18, started_at: 1000, finished_at: 1372, partial: true,
      steps: [{ text: 'Tra giá.', status: 'done', sources: 4 }] })} live={false} />);
    const summary = screen.getByRole('button', { name: /Đã nghiên cứu xong trong 6 phút 12 giây · 31 nguồn · 18 lần tìm · đã dừng giữa chừng/ });
    expect(screen.queryByRole('listitem')).toBeNull();
    fireEvent.click(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Tra giá/)).toBeTruthy();
  });

  it('lượt bị ngắt (không còn chạy mà chưa xong) báo dừng giữa chừng; lượt đã hủy không vẽ gì', () => {
    render(<ResearchCard research={base({ phase: 'searching' })} live={false} />);
    expect(screen.getByRole('button', { name: /Lượt nghiên cứu đã dừng giữa chừng/ })).toBeTruthy();
    const { container } = render(<ResearchCard research={base({ phase: 'cancelled' })} live />);
    expect(container.innerHTML).toBe('');
  });

  it('đếm thời lượng gọn', () => {
    expect(researchDuration(45)).toBe('45 giây');
    expect(researchDuration(372)).toBe('6 phút 12 giây');
  });
});

describe('tin nhắn Nghiên cứu sâu', () => {
  it('câu hỏi có nhãn Nghiên cứu sâu, câu trả lời có thẻ thay cho nhật ký', () => {
    const { container } = render(<>
      <ChatMessage message={{ role: 'user', content: 'So sánh VF 5' }} live={false} writing={false} researchLabel
        onPreview={() => {}} onEdit={() => {}} />
      <ChatMessage message={{ role: 'assistant', content: '', work: { ms: 0, steps: [], research: base() } }} live writing
        onPreview={() => {}} onEdit={() => {}} />
    </>);
    expect(container.querySelector('.research-label')?.textContent).toBe('Nghiên cứu sâu');
    expect(container.querySelector('.research-card')).not.toBeNull();
    expect(container.querySelector('.work-timeline')).toBeNull();
  });
});

describe('thẻ báo cáo (giai đoạn 3)', () => {
  const artifact = { id: 'doc1', title: 'So sánh VF 5', version: 2, style: 'classic', format: 'docx' as const,
    filename: 'So-sanh-VF-5.docx', pages: 3 };
  const reply = (patch: object = {}) => ({ role: 'assistant' as const, content: '# So sánh VF 5\n\n**Tóm tắt:** Sạc rẻ hơn.',
    artifacts: [artifact], work: { ms: 0, steps: [], research: base({ phase: 'done', started_at: 1, finished_at: 100,
      document: { id: 'doc1', version: 2 } }) }, ...patch });

  it('báo cáo nằm trong thẻ: tải Word, PDF, ⤢ mở bảng bên; thẻ tài liệu thường không hiện thêm', () => {
    // jsdom không đo chiều cao: giả một báo cáo dài hơn khung để có nút "Xem toàn bộ".
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
    const onPreview = vi.fn();
    const { container } = render(<ChatMessage message={reply()} live={false} writing={false} onPreview={onPreview} onEdit={() => {}} />);
    const card = container.querySelector('.research-report')!;
    expect(card.querySelector('h1')?.textContent).toBe('So sánh VF 5');
    expect(screen.getByRole('link', { name: 'Tải báo cáo dạng Word' }).getAttribute('href')).toBe('/api/documents/doc1/export/docx?version=2');
    expect(screen.getByRole('link', { name: 'Tải báo cáo dạng PDF' }).getAttribute('download')).toBe('So-sanh-VF-5.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Mở báo cáo ở bảng bên' }));
    expect(onPreview).toHaveBeenCalledWith(artifact);
    expect(container.querySelector('.document-artifact')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem toàn bộ trong chat' }));
    expect(container.querySelector('.research-report-body.expanded')).not.toBeNull();
  });

  it('báo cáo ngắn vừa khung: không làm mờ, không có nút Xem toàn bộ', () => {
    const { container } = render(<ChatMessage message={reply()} live={false} writing={false} onPreview={() => {}} onEdit={() => {}} />);
    expect(container.querySelector('.research-report-body.expanded')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Xem toàn bộ trong chat' })).toBeNull();
  });

  it('đang viết, hay chưa có tài liệu: báo cáo là chữ thường như trước', () => {
    const { container } = render(<ChatMessage message={reply()} live writing onPreview={() => {}} onEdit={() => {}} />);
    expect(container.querySelector('.research-report')).toBeNull();
    const plain = render(<ChatMessage message={reply({ artifacts: [] })} live={false} writing={false} onPreview={() => {}} onEdit={() => {}} />);
    expect(plain.container.querySelector('.research-report')).toBeNull();
    expect(plain.container.querySelector('[data-message-content] h1')?.textContent).toBe('So sánh VF 5');
  });
});
