#!/usr/bin/env python3
"""Phase 07: what the user waits for in Q&A — same server, same meeting, same questions.

- plain:  POST /meetings/:id/qa         → seconds until the whole answer has arrived (what the app showed before)
- stream: POST /meetings/:id/qa/stream  → seconds until the first `delta` event (first words on screen),
                                          and until `done`

- --set long asks for lists and minutes, so the answer runs to several paragraphs: that is where
  streaming can show words long before the whole answer is done. --set short keeps the 1-sentence set.

    measure-qa.py <label> --base http://HOST:3000/api --token-file F --meeting ID [--set short|long]
"""
import argparse, http.client, json, os, statistics, time, urllib.parse

SHORT = [
    'Nhóm marketing đề xuất tăng ngân sách bao nhiêu?',
    'Ai gửi báo cáo chi phí máy chủ và khi nào?',
    'Thời gian phản hồi của tính năng hỏi đáp là bao lâu?',
    'Lịch phát hành bản thử nghiệm dự kiến khi nào?',
    'Dữ liệu trên điện thoại được bảo vệ thế nào?',
]
LONG = [
    'Tóm tắt toàn bộ cuộc họp theo từng chủ đề; với mỗi chủ đề nêu rõ ai nói, con số và thời hạn được nhắc tới.',
    'Liệt kê đầy đủ mọi việc cần làm trong cuộc họp, kèm người phụ trách, thời hạn và giải thích ngắn cho từng việc.',
    'Trình bày chi tiết các quyết định đã chốt và những vấn đề còn bỏ ngỏ trong cuộc họp.',
    'Cuộc họp nói gì về kiểm thử, mức tiêu thụ pin, bảo mật dữ liệu trên điện thoại và thời gian phản hồi? Trình bày chi tiết từng mục.',
    'Viết biên bản cuộc họp đầy đủ gồm: mục tiêu, nội dung thảo luận, các quyết định và danh sách việc cần làm.',
]

p = argparse.ArgumentParser()
p.add_argument('label'); p.add_argument('--base', required=True); p.add_argument('--token-file', required=True); p.add_argument('--meeting', required=True)
p.add_argument('--set', choices=['short', 'long'], default='short')
a = p.parse_args()
QUESTIONS = LONG if a.set == 'long' else SHORT
token = open(a.token_file).read().strip()
url = urllib.parse.urlparse(a.base)


def post(path: str, body: dict):
    conn = http.client.HTTPConnection(url.hostname, url.port, timeout=120)
    conn.request('POST', url.path + path, json.dumps(body), {'authorization': f'Bearer {token}', 'content-type': 'application/json'})
    return conn, conn.getresponse()


plain, first, whole, chars = [], [], [], []
for q in QUESTIONS:
    t0 = time.perf_counter(); conn, res = post(f'/meetings/{a.meeting}/qa', {'question': q}); body = res.read(); conn.close()
    assert res.status == 200, (res.status, body[:200])
    chars.append(len(json.loads(body)['answer']['content']))
    plain.append(time.perf_counter() - t0)

    t0 = time.perf_counter(); conn, res = post(f'/meetings/{a.meeting}/qa/stream', {'question': q})
    assert res.status == 200, res.status
    got_first = None
    buf = b''
    while True:
        chunk = res.read1(4096) if hasattr(res, 'read1') else res.read(1)
        if not chunk: break
        buf += chunk
        if got_first is None and b'event: delta' in buf: got_first = time.perf_counter() - t0
        if b'event: done' in buf or b'event: error' in buf: break
    whole.append(time.perf_counter() - t0); conn.close()
    first.append(got_first if got_first is not None else whole[-1])

gap = [w - f for f, w in zip(first, whole)]
fmt = lambda xs: f'median {statistics.median(xs):.2f}s  min {min(xs):.2f}s  max {max(xs):.2f}s'
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'runs', f'{a.label}.txt')
with open(out, 'w') as f:
    f.write(f'label: {a.label}\nset: {a.set}, questions: {len(QUESTIONS)}, meeting {a.meeting}\n')
    f.write(f'answer length (plain), chars:   median {statistics.median(chars):.0f}  {chars}\n')
    f.write(f'plain endpoint, whole answer:   {fmt(plain)}  {[round(x, 2) for x in plain]}\n')
    f.write(f'stream endpoint, first words:   {fmt(first)}  {[round(x, 2) for x in first]}\n')
    f.write(f'stream endpoint, whole answer:  {fmt(whole)}  {[round(x, 2) for x in whole]}\n')
    f.write(f'stream: whole - first words:    {fmt(gap)}  {[round(x, 2) for x in gap]}\n')
print(open(out).read())
