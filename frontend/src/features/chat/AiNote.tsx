/**
 * Dòng nhắc Peto là AI (27/12/2026), theo Claude: cột chat đủ rộng thì nằm dưới ô nhắn, bên trái nút chọn model; hẹp
 * (điện thoại, đang mở khung bên phải) thì nằm dưới câu trả lời cuối và cuộn theo tin nhắn. Mỗi lúc chỉ hiện một chỗ.
 */
export default function AiNote() {
  return <a className="ai-note" href="/docs/dieu-khoan/#cau-tra-loi-cua-ai" target="_blank" rel="noreferrer">
    Peto là AI và có thể trả lời sai.
  </a>;
}
