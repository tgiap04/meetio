/**
 * Turns the demo's measurements into the three tables (Hiệu năng / Mạng / Bảo mật). Every verdict is derived from
 * the data: TỐT / KÉM when two single values differ by more than 5%, or when two measured ranges do not overlap;
 * NGANG otherwise; ĐẠT / LỖI for checks; BỎ QUA for what was not run. On-device rows are single runs and say so.
 * The only numbers not measured by this run come from evidence/device-results.json (measured 23/11/2026).
 */
const n = (x, d = 1) => Number(x).toLocaleString('vi-VN', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const pct = (before, after) => `${after <= before ? '−' : '+'}${n(Math.abs(((after - before) / before) * 100))}%`;
const ms = (x) => `${n(x)} ms`;
const mb = (x) => `${n(x, 1)} MB`;
const DEVICE = 'máy thật, 1 lần đo';

/** Single before/after values: a change under 5% is noise. */
const compare = (b, a, lowerIsBetter = true) => (Math.abs(a - b) / Math.max(Math.abs(b), 1e-9) < 0.05 ? 'NGANG' : (a < b) === lowerIsBetter ? 'TỐT' : 'KÉM');
/** Repeated measurements: only ranges that do not overlap count as a difference. */
const compareRanges = (b, a, lowerIsBetter = true) => (b.min <= a.max && a.min <= b.max ? 'NGANG' : (a.median < b.median) === lowerIsBetter ? 'TỐT' : 'KÉM');
const check = (ok) => (ok ? 'ĐẠT' : 'LỖI');

export function buildRows({ tests, vad, uplink, qa, batch, pii, device }) {
  const rec = device.recording;
  const scroll = device.scroll2h;
  const ran = (key) => tests[key] && !tests[key].skipped && !tests[key].error;
  const ok = (key) => ran(key) && tests[key].failed === 0 && tests[key].passed > 0;
  const testVerdict = (key) => (tests[key]?.skipped ? 'BỎ QUA' : check(ok(key)));
  const testSource = (label, key) => `${label} · ${tests[key]?.skipped ?? tests[key]?.error ?? `${tests[key]?.passed ?? 0}/${(tests[key]?.passed ?? 0) + (tests[key]?.failed ?? 0)} test`}`;
  /** A benchmark that was skipped or broke still gets its row, saying so. */
  const missing = (label, result) => [[label, '—', '—', result?.skipped ? 'BỎ QUA' : 'LỖI', result?.skipped ?? result?.error ?? 'không có kết quả']];
  const has = (result) => result && !result.skipped && !result.error;

  const performance = [
    ['Dòng transcript bị vẽ lại khi chỉ mức âm / đồng hồ đổi', 'vẽ lại theo màn hình', ok('renderIsolation') ? '0 lần' : '—', testVerdict('renderIsolation'), testSource('Jest render isolation', 'renderIsolation')],
    ['Khung hình giật khi ghi 10 phút', `${n(rec.jankyFramesPct.before, 2)}%`, `${n(rec.jankyFramesPct.after, 2)}%`, compare(rec.jankyFramesPct.before, rec.jankyFramesPct.after), `${DEVICE}, gfxinfo`],
    ['Thời gian khung hình p90', ms(rec.frameP90Ms.before), ms(rec.frameP90Ms.after), compare(rec.frameP90Ms.before, rec.frameP90Ms.after), `${DEVICE}, gfxinfo`],
    ['Thời gian khung hình p99', ms(rec.frameP99Ms.before), ms(rec.frameP99Ms.after), compare(rec.frameP99Ms.before, rec.frameP99Ms.after), `${DEVICE}, gfxinfo`],
    ['Bộ nhớ Java khi ghi', mb(rec.javaHeapMB.before), `${mb(rec.javaHeapMB.after)} (${pct(rec.javaHeapMB.before, rec.javaHeapMB.after)})`, compare(rec.javaHeapMB.before, rec.javaHeapMB.after), `${DEVICE}, meminfo`],
    ['Bộ nhớ khi cuộn transcript 2 giờ (FlashList)', mb(scroll.pssMB.before), `${mb(scroll.pssMB.after)} (${pct(scroll.pssMB.before, scroll.pssMB.after)})`, compare(scroll.pssMB.before, scroll.pssMB.after), `${DEVICE}, meminfo`],
    ['Màn hình trống khi vuốt nhanh 1.500 đoạn', `${scroll.blankCaptures.before}/${scroll.blankCaptures.of}`, `${scroll.blankCaptures.after}/${scroll.blankCaptures.of}`, scroll.blankCaptures.before === scroll.blankCaptures.after ? 'NGANG' : compare(scroll.blankCaptures.before + 1, scroll.blankCaptures.after + 1), `${DEVICE} (máy mạnh)`],
    ...(has(uplink)
      ? [
          ['Bộ đệm âm thanh — đầu ra giống mã cũ (mạng ổn định + chập chờn)', '—', uplink.stable.sameOutput && uplink.flaky.sameOutput ? `${n(uplink.stable.after.sentMB)} MB, giống hệt` : 'khác nhau', check(uplink.stable.sameOutput && uplink.flaky.sameOutput), 'Node: mã 851ada3 vs ring buffer'],
          ['Bộ đệm âm thanh — thời gian xử lý 60 phút PCM', `${ms(uplink.stable.before.ms)} (${uplink.stable.before.msRange.join('–')})`, `${ms(uplink.stable.after.ms)} (${uplink.stable.after.msRange.join('–')})`, compareRanges({ median: uplink.stable.before.ms, min: uplink.stable.before.msRange[0], max: uplink.stable.before.msRange[1] }, { median: uplink.stable.after.ms, min: uplink.stable.after.msRange[0], max: uplink.stable.after.msRange[1] }), `Node, trung vị ${uplink.rounds} vòng`],
        ]
      : missing('Bộ đệm âm thanh — mã 851ada3 vs ring buffer', uplink)),
    ['CPU của app khi ghi', `${rec.cpuPct.before}%`, `${rec.cpuPct.after}%`, compare(rec.cpuPct.before, rec.cpuPct.after), `${DEVICE}, cpuinfo`],
    ['Pin ước tính / 10 phút ghi', `${n(rec.batteryMah.before)} mAh`, `${n(rec.batteryMah.after)} mAh`, compare(rec.batteryMah.before, rec.batteryMah.after), `${DEVICE}, batterystats`],
  ];

  const burst = has(qa) ? qa['Giả lập sinh theo đợt'] : undefined;
  const plain = has(qa) ? qa['Không chèn trễ'] : undefined;
  const network = [
    ...(has(vad)
      ? vad.rows.map((r) => [`VAD — PCM gửi đi, 60 s tổng hợp: ${r.label}`, `${n(r.vadOff, 0)} B`, `${n(r.vadOn, 0)} B (−${n(r.reductionPct, 2)}%)`, ok('vad') ? compare(r.vadOff, r.vadOn) : 'LỖI', testSource('Jest vad-payload', 'vad')])
      : missing('VAD — PCM gửi đi, 60 s tổng hợp', vad)),
    ['VAD — byte gửi lên khi ghi 10 phút', mb(rec.uploadMB.before), `${mb(rec.uploadMB.after)} (${pct(rec.uploadMB.before, rec.uploadMB.after)})`, compare(rec.uploadMB.before, rec.uploadMB.after), `${DEVICE}, netstats`],
    ['VAD — giây âm thanh gửi Gemini', `${n(rec.geminiAudioSeconds.before)} s`, `${n(rec.geminiAudioSeconds.after)} s (${pct(rec.geminiAudioSeconds.before, rec.geminiAudioSeconds.after)})`, compare(rec.geminiAudioSeconds.before, rec.geminiAudioSeconds.after), `${DEVICE}, usage_records`],
    ['VAD — chữ transcript thu được', `${n(rec.transcriptChars.before, 0)} ký tự`, `${n(rec.transcriptChars.after, 0)} ký tự (${pct(rec.transcriptChars.before, rec.transcriptChars.after)})`, compare(rec.transcriptChars.before, rec.transcriptChars.after, false), `${DEVICE} → VAD TẮT mặc định`],
    ...(burst
      ? [
          ['Hỏi đáp — chữ đầu tiên (Gemini giả lập sinh theo đợt)', `${ms(burst.json.firstContentMs.median)} (JSON)`, `${ms(burst.sse.firstContentMs.median)} (SSE)`, compareRanges(burst.json.firstContentMs, burst.sse.firstContentMs), `API thật, trung vị ${qa.rounds} lượt`],
          ['Hỏi đáp — hoàn tất (Gemini giả lập sinh theo đợt)', ms(burst.json.doneMs.median), ms(burst.sse.doneMs.median), compareRanges(burst.json.doneMs, burst.sse.doneMs), `API thật, trung vị ${qa.rounds} lượt`],
          ['Hỏi đáp — chữ đầu tiên (Gemini giả lập, không trễ)', ms(plain.json.firstContentMs.median), ms(plain.sse.firstContentMs.median), compareRanges(plain.json.firstContentMs, plain.sse.firstContentMs), 'API thật, loopback'],
          ['Hỏi đáp — dung lượng thân phản hồi', `${n(burst.json.bodyBytes, 0)} B`, `${n(burst.sse.bodyBytes, 0)} B (${pct(burst.json.bodyBytes, burst.sse.bodyBytes)})`, compare(burst.json.bodyBytes, burst.sse.bodyBytes), 'SSE thêm các sự kiện delta'],
        ]
      : missing('Hỏi đáp — JSON vs SSE (Gemini giả lập)', qa)),
    ['Hỏi đáp — Gemini thật: trọn câu (JSON) vs chữ đầu (SSE)', `${n(device.qaRealGemini.plainWholeAnswerMedianS, 2)} s`, `${n(device.qaRealGemini.streamFirstWordsMedianS, 2)} s`, compare(device.qaRealGemini.plainWholeAnswerMedianS, device.qaRealGemini.streamFirstWordsMedianS), 'Gemini thật, 5 câu ngắn'],
    ...(device.qaRealGemini.longAnswers
      ? [['Hỏi đáp — Gemini thật, câu ~1.000 ký tự: xong vs chữ đầu (SSE, trải nghiệm)', `${n(device.qaRealGemini.longAnswers.streamWholeMedianS, 2)} s`, `${n(device.qaRealGemini.longAnswers.streamFirstWordsMedianS, 2)} s`, compare(device.qaRealGemini.longAnswers.streamWholeMedianS, device.qaRealGemini.longAnswers.streamFirstWordsMedianS), `Gemini thật, 10 câu; ${n(device.qaRealGemini.longAnswers.shareOfWaitBeforeFirstWords * 100, 0)}% thời gian chờ là trước chữ đầu`]]
      : []),
    ...(has(batch)
      ? [['Đồng bộ 120 đoạn: đối chứng từng đoạn vs một lô', `${batch.single.requests} request · ${ms(batch.single.ms.median)}`, `${batch.batch.requests} request · ${ms(batch.batch.ms.median)}`, compareRanges(batch.single.ms, batch.batch.ms), `API thật, đọc lại ${batch.batch.stored}/120 đúng thứ tự`]]
      : missing('Đồng bộ 120 đoạn: từng đoạn vs một lô', batch)),
    ['Hàng đợi ngoại tuyến: mất mạng, lỗi 500, đổi tài khoản', '—', 'giữ đủ, gửi lại đúng thứ tự', testVerdict('offline'), testSource('Jest sync-worker, SSE client', 'offline')],
    ['WebSocket STT + SSE hỏi đáp (e2e)', '—', 'xác thực, chủ sở hữu, ngắt giữa chừng không lưu', testVerdict('streamE2e'), testSource('Jest e2e', 'streamE2e')],
  ];

  const security = [
    ...(has(pii)
      ? [
          ['SĐT, email, CCCD, thẻ, STK trong văn bản gửi Gemini', `${pii.piiFound} giá trị gốc`, `${pii.piiLeaked} lọt qua`, check(pii.piiLeaked === 0 && pii.piiFound > 0), 'demo-pii-redaction, câu mẫu (tên người không che)'],
          ['Che nhầm số tiền "84.900.000.000"', '—', `${pii.falsePositivesOnPlainLine} mục bị che`, check(pii.falsePositivesOnPlainLine === 0), 'demo-pii-redaction'],
          ['Khôi phục giá trị gốc trong câu trả lời', '—', pii.allRestored ? 'đúng từng câu' : 'sai', check(pii.allRestored), 'demo-pii-redaction'],
          ['Cùng số → cùng mã; người khác → mã khác', '—', pii.samePhoneSamePlaceholder && pii.otherUserGetsOtherPlaceholder ? 'đúng' : 'sai', check(pii.samePhoneSamePlaceholder && pii.otherUserGetsOtherPlaceholder), 'HMAC theo chủ sở hữu'],
        ]
      : missing('Che SĐT, email, CCCD, thẻ, STK trước Gemini', pii)),
    ['Không giá trị mẫu nào tới Gemini: pipeline, hỏi đáp, tìm kiếm', 'gửi nguyên văn', 'chỉ mã giữ chỗ', testVerdict('piiE2e'), testSource('Jest e2e privacy', 'piiE2e')],
    ['Bộ nhận diện, che và khôi phục', '—', 'các ca biên đã viết test', testVerdict('pii'), testSource('Jest pii/*', 'pii')],
    ['Hàng đợi trên máy', 'SQLite dạng rõ', 'SQLCipher, khóa 256-bit trong Keychain', testVerdict('crypto'), testSource('Jest queue-db-*, ổ đĩa giả', 'crypto')],
    ['Chuyển DB cũ sang mã hóa khi app chết giữa chừng', '—', 'không mất dòng', testVerdict('crypto'), 'Jest, ổ đĩa giả — chưa kiểm file trên máy'],
    ['Cache offline lộ sang tài khoản khác', 'không có cache', 'xóa khi đổi người dùng', testVerdict('cacheIsolation'), testSource('Jest query cache', 'cacheIsolation')],
  ];
  return { performance, network, security };
}
