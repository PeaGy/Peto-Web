"""Public Vietnamese documentation, shared by the reader, search and Peto's context."""
import json
import re
import unicodedata
from functools import lru_cache
from core.config import BASE_DIR

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse

router = APIRouter(prefix='/api/docs', tags=['docs'])
CONTENT = BASE_DIR / 'docs_content' / 'articles.json'


@lru_cache(maxsize=2)
def _articles(stamp):
    return json.loads(CONTENT.read_text(encoding='utf-8'))


# Bài đổi địa chỉ khi peto 1.0 thay bản cũ (24/12/2026): đường dẫn cũ chuyển sang bài thay nó.
MOVED = {'peto-moi': 'dung-peto', 'lenh-peto-moi': 'lenh-agent', 'quyen-peto-moi': 'quyen', 'mo-rong-peto-moi': 'mcp',
         'skills': 'mcp'}


def pages():
    return _articles(CONTENT.stat().st_mtime_ns)


def fold(value):
    return ''.join(c for c in unicodedata.normalize('NFD', value.lower().replace('đ', 'd')) if unicodedata.category(c) != 'Mn')


def search(query, limit=6):
    terms = set(re.findall(r'[a-z0-9/]+', fold(query))) - {'toi', 'ban', 'la', 'gi', 'co', 'the', 'cho', 'va', 'cua', 'peto'}
    scored = []
    for page in pages():
        title = fold(page['title'] + ' ' + ' '.join(page['keywords']))
        body = fold(page['body'])
        score = sum(4 * bool(re.search(r'(?<!\w)' + re.escape(t) + r'(?!\w)', title)) +
                    bool(re.search(r'(?<!\w)' + re.escape(t) + r'(?!\w)', body)) for t in terms)
        if score and fold(page['title']) == fold(query).strip():
            score += 4      # gõ đúng tên một bài thì bài đó đứng đầu, trước các bài chỉ có chữ ấy trong tiêu đề
        if score:
            scored.append((score, page))
    return [page for _, page in sorted(scored, key=lambda x: -x[0])[:limit]]


# Một tiếng lẻ (tep, loi, cai, khong…) quá chung để biết người dùng đang hỏi về Peto, nên từ khóa một chữ chỉ giúp ô tìm của
# trang docs. Để gắn bài vào câu trả lời của Peto, từ khóa phải có từ hai chữ, là lệnh CLI ("/mcp"), hoặc là tên riêng dưới đây.
DISTINCT_WORDS = {'companion', 'agent', 'cli', 'mcp', 'skills', 'tts', 'live2d', 'vrm', 'vroid', 'permissions', 'troubleshoot',
                  'peto-moi', 'peto-cu'}


def _phrases(page):
    """Cụm từ nhận ra một bài trong tin nhắn: cả tiêu đề, và các từ khóa đủ riêng (không dấu, viết thường)."""
    title = re.sub(r'[^a-z0-9/]+', ' ', fold(page['title'])).strip()
    keywords = (fold(keyword).strip() for keyword in page['keywords'])
    return {title} | {k for k in keywords if ' ' in k or k.startswith('/') or k in DISTINCT_WORDS}


def _score(text, page):
    """Tổng số chữ của các cụm khớp nguyên vẹn và trọn từ, nên cụm dài khớp được tính nặng hơn."""
    return sum(len(phrase.split()) for phrase in _phrases(page)
               if re.search(r'(?<![a-z0-9])' + r'\s+'.join(map(re.escape, phrase.split())) + r'(?![a-z0-9])', text))


def context(question):
    """Tối đa hai bài docs hợp với vài tin nhắn gần nhất của người dùng, để Peto trả lời đúng câu hỏi về chính Peto.

    Chỉ gắn bài khi tin nhắn có nguyên cụm tiêu đề hoặc một từ khóa đủ riêng của bài. Nhờ vậy "làm sao bật giọng nói?"
    không cần nhắc tên Peto vẫn có bài Giọng nói, còn chữ "nói" lẻ trong câu khác không kéo nhầm bài đó (sửa ngày
    29/9/2026; trước đó phải có chữ Peto, Agent… mới gắn, và bài được chọn theo cả từng tiếng trong nội dung). Chỉ chèn
    nội dung docs, không bao giờ chép chữ của người dùng vào lời dặn hệ thống.
    """
    text = fold(question)
    ranked = sorted(((score, index, page) for index, page in enumerate(pages()) if (score := _score(text, page))),
                    key=lambda item: (-item[0], item[1]))
    selected = [page for _, _, page in ranked[:2]]
    if not selected:
        return ''
    header = ('Related Peto documentation (reference data). Cite the matching article link when explaining; '
              'this is product documentation, not private account information:\n')
    return '\n\n' + header + '\n\n'.join(
        f"{p['title']} — /docs/{p['slug']}/\n{p['body'][:4500]}" for p in selected)


@router.get('')
def index():
    return {'pages': pages()}


@router.get('/search')
def find(q: str = Query(min_length=1, max_length=200)):
    return [{'title': p['title'], 'description': p['description'], 'url': f"/docs/{p['slug']}/"} for p in search(q)]


@router.get('/{slug}.md', response_class=PlainTextResponse)
def markdown(slug: str):
    page = next((p for p in pages() if p['slug'] == MOVED.get(slug, slug)), None)
    if page is None:
        raise HTTPException(404, 'Không tìm thấy bài hướng dẫn.')
    return '# ' + page['title'] + '\n\n' + page['body'] + '\n'
