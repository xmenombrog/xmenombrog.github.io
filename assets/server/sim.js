// Server V2 and V3 in the browser: a simulation of each version's index.js and
// routes/search.js. Middleware order, search steps, status codes, response bodies,
// rate-limit headers and console messages follow the real code:
//   V2: express-rate-limit 7 on the whole app (legacy X-RateLimit-*, text 429),
//       questionId -> exact questionText -> AI or [].
//   V3: express-rate-limit 8 on /search only (standard RateLimit-*, JSON 429),
//       questionId -> answerIds overlap -> exact text -> fuzzy -> AI or 404, /health.
// The database is a few made-up sample documents in the real schema, V3's fuzzy
// search is a simplified version of searchUtils.js (Atlas Search isn't simulated),
// and no AI model is called.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  if (!$('sv-demo')) return;

  const LIMIT = 100;
  const WINDOW_MS = 60 * 1000;
  let version = 3;

  // ---------- Sample database ----------
  const oid = (n) => `6650a1f2c4e1b2a3d4e5${n.toString(16).padStart(4, '0')}`;
  let seq = 1;
  const doc = (n, title, question, qid, type, answers) => ({
    _id: oid(100 + n), Title: title, Question: question,
    Answer: answers.map(([text, correct], i) => ({
      Answer_Text: text, Answer_ID: `A-${qid}-${i + 1}`, Question_ID: qid, Question_Type: type, Correct: correct, _id: oid(seq++),
    })),
    __v: 0,
  });
  const DB = [
    doc(0, 'Sample set · Data structures', 'Which data structure processes items in first-in, first-out order?', '1001', 'multiple_choice',
      [['Queue', true], ['Stack', false], ['Binary tree', false]]),
    doc(1, 'Sample set · Web', 'What does the HTTP status code 404 mean?', '1002', 'multiple_choice',
      [['Not Found', true], ['Forbidden', false], ['Server error', false]]),
    doc(2, 'Sample set · JavaScript', 'Which keywords declare block-scoped variables in JavaScript?', '1003', 'multiple_answer',
      [['let', true], ['const', true], ['var', false]]),
  ];

  // ---------- Console ----------
  const consoleEl = $('sv-console');
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const raw = (html) => ({ __raw: html });
  function fmt(p) {
    if (typeof p === 'string') return esc(p);
    if (p && p.__raw) return p.__raw;
    return highlight(JSON.stringify(p, null, 2).replace(/"([^"]+)":/g, "'$1':").replace(/"/g, "'"), true);
  }
  function log(...parts) {
    const line = document.createElement('div');
    line.innerHTML = parts.map(fmt).join(' ');
    consoleEl.appendChild(line);
    while (consoleEl.childNodes.length > 250) consoleEl.removeChild(consoleEl.firstChild);
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }
  function highlight(json, loose) {
    return esc(json).replace(
      loose ? /('(?:[^'\\]|\\.)*'(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?)/g
            : /("(?:[^"\\]|\\.)*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?)/g,
      (m, str, colon) => (str && colon ? `<span class="t-key">${m}</span>` : str ? `<span class="t-str">${m}</span>` : `<span class="t-num">${m}</span>`)
    );
  }

  // ---------- Rate limiting ----------
  let windowStart = null;
  let hits = 0;
  function rateLimit(now) {
    if (windowStart === null || now - windowStart >= WINDOW_MS) { windowStart = now; hits = 0; }
    hits += 1;
    const remaining = Math.max(0, LIMIT - hits);
    const resetIn = Math.ceil((windowStart + WINDOW_MS - now) / 1000);
    const headers = version === 2
      ? { 'X-RateLimit-Limit': String(LIMIT), 'X-RateLimit-Remaining': String(remaining), 'X-RateLimit-Reset': String(Math.ceil((windowStart + WINDOW_MS) / 1000)) }
      : { 'RateLimit-Policy': `${LIMIT};w=60`, 'RateLimit-Limit': String(LIMIT), 'RateLimit-Remaining': String(remaining), 'RateLimit-Reset': String(resetIn) };
    return { blocked: hits > LIMIT, headers };
  }

  const PROMPT = 'You will answer the question only in the given choices of answers. If you think there is no correct answer, you will guess the best answer from the given choices. If asked to choose more than one answer, separate them by a newline\nQuestion: ';
  const pickBest = (docs) => docs.find((d) => d.Answer.some((a) => a.Correct === true)) || docs[0] || null;

  // ---------- V2: routes/search.js ----------
  function searchV2(q, provider, say) {
    const { questionText, questionId, answerChoice } = q;
    if (!questionText && !questionId) {
      say('Search request missing parameters');
      return { status: 400, body: { error: 'Provide questionText or questionId' } };
    }
    let result = null, searchMethod = null;
    if (questionId) {
      say('Searching by questionId:', { 'Answer.Question_ID': questionId });
      result = DB.find((d) => d.Answer.some((a) => a.Question_ID === questionId)) || null;
      if (result) searchMethod = 'questionId';
    }
    if (!result && questionText) {
      say('Searching by questionText:', { Question: questionText });
      result = DB.find((d) => d.Question === questionText) || null;
      if (result) searchMethod = 'questionText';
    }
    if (!result) {
      say('No result found for provided parameters.');
      if (provider === 'none') {
        say('AI provider is set to none. Returning no results.');
        return { status: 200, body: [] };
      }
      if (provider === 'ollama') {
        say('Calling Ollama for questionText:', questionText || 'undefined', 'and answerChoice:', answerChoice || 'undefined');
        say(raw('<span class="t-muted">connect ECONNREFUSED 127.0.0.1:11434</span>'));
        say('Ollama is not running or not installed. Returning no results.');
        return { status: 200, body: [] };
      }
      say('Calling Gemini with prompt:', PROMPT + (questionText || 'undefined') + (answerChoice ? `\nAnswer Choices: ${answerChoice}` : ''));
      say(raw('<span class="t-muted">[simulation] No model is called here; the reply is a placeholder in the real response shape.</span>'));
      return { status: 200, body: [{ answer_text: null, answer_id: null, question_id: questionId || null, question_text: questionText || null, question_type: null, searchMethod: 'ai', correct: null, aiAnswer: { answers: ["(Gemini's reply, one answer per line)"] } }] };
    }
    for (const a of result.Answer) { say('Search result:', a.Answer_Text); say('Question ID:', a.Question_ID); }
    return { status: 200, body: { ...result, searchMethod: searchMethod || 'unknown' } };
  }

  // ---------- V3: routes/searchUtils.js (simplified) ----------
  const normalize = (s) => (s || '').replace(/https?:\/\/\S+/g, '').replace(/[()]/g, ' ').replace(/[^\w\s_=/]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim().toLowerCase();
  function levenshtein(a, b) {
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: a.length + 1 }, (_, i) => i);
    for (let j = 1; j <= b.length; j++) {
      const cur = [j];
      for (let i = 1; i <= a.length; i++) cur[i] = Math.min(cur[i - 1] + 1, prev[i] + 1, prev[i - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[a.length];
  }
  const similarity = (a, b) => { const m = Math.max(a.length, b.length); return m === 0 ? 1 : (m - levenshtein(a, b)) / m; };

  function fuzzySearch(text, say) {
    const lower = text.toLowerCase();
    let r = pickBest(DB.filter((d) => d.Question.toLowerCase() === lower));
    if (r) return { method: 'exact', result: r };
    if (text.length >= 8) {
      r = pickBest(DB.filter((d) => d.Question.toLowerCase().includes(lower)));
      if (r) return { method: 'substring', result: r };
    }
    const nq = normalize(text);
    const scored = DB.map((d) => ({ d, sim: similarity(nq, normalize(d.Question)) })).sort((a, b) => b.sim - a.sim);
    say(raw(`<span class="t-muted">[fuzzy] best similarity ${(scored[0].sim * 100).toFixed(0)}% (needs 60%)</span>`));
    return scored[0].sim >= 0.6 ? { method: 'similarity', result: scored[0].d } : null;
  }

  function byAnswerIds(ids, text) {
    const set = new Set(ids);
    const nq = text ? normalize(text) : null;
    const scored = DB.map((d) => {
      const overlap = d.Answer.filter((a) => set.has(a.Answer_ID)).length;
      const textSim = nq ? similarity(nq, normalize(d.Question)) * 0.3 : 0;
      const hasCorrect = d.Answer.some((a) => a.Correct) ? 0.5 : 0;
      return { d, overlap, score: overlap + textSim + hasCorrect };
    }).filter((x) => x.overlap > 0 && x.score > 0).sort((a, b) => b.score - a.score);
    return scored.length ? scored[0].d : null;
  }

  function logResultV3(result, say) {
    say(raw('<span class="t-num">================ DB Search Result ================</span>'));
    result.Answer.forEach((a, i) => {
      say(raw(`<b>Question Text:</b> <span class="t-str">${esc(result.Question)}</span>`));
      say(raw(`<b>Question ID:</b> <span class="t-str">${esc(a.Question_ID)}</span>`));
      say(raw(`<b>Answer ${i + 1}:</b> <span class="t-str">${esc(a.Answer_Text)}</span>`));
      say(raw('<span class="t-num">--------------------------------------------------</span>'));
    });
  }

  // ---------- V3: routes/search.js ----------
  function searchV3(q, provider, say) {
    say('');
    say('Search route loaded');
    const { questionText, questionId } = q;
    const answerIds = q.answerIds ? q.answerIds.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (!questionText && !questionId && answerIds.length === 0) {
      return { status: 400, body: { error: 'Provide questionText, questionId, or answerIds' } };
    }
    let result = null, searchMethod = null;
    if (questionId) {
      result = pickBest(DB.filter((d) => d.Answer.some((a) => a.Question_ID === questionId)));
      if (result) searchMethod = 'questionId';
    }
    if (!result && answerIds.length) {
      result = byAnswerIds(answerIds, questionText);
      if (result) searchMethod = 'answerIds';
    }
    if (!result && questionText) {
      result = pickBest(DB.filter((d) => d.Question === questionText));
      if (result) searchMethod = 'questionText';
    }
    if (!result && questionText) {
      say('Atlas Search unavailable or errored: no search index in this simulation');
      const found = fuzzySearch(questionText, say);
      if (found) { result = found.result; searchMethod = 'questionText'; }
    }
    if (result) {
      logResultV3(result, say);
      const out = { ...result, searchMethod };
      if (questionText) out.originalQuestion = questionText;
      return { status: 200, body: { result: out } };
    }
    if (questionText) {
      if (provider === 'none') {
        say('AI provider not configured. Returning 404.');
        return { status: 404, body: { error: 'No matching question found and AI is not configured' } };
      }
      const model = provider === 'gemini' ? 'gemini-2.0-flash' : 'gemma3';
      say(`Using AI (${provider}) for: ${questionText}`);
      if (provider === 'ollama') {
        say(raw('<span class="t-err">AI provider error: connect ECONNREFUSED 127.0.0.1:11434</span>'));
        return { status: 502, body: { error: 'AI provider error', details: 'connect ECONNREFUSED 127.0.0.1:11434' } };
      }
      say(raw('<span class="t-muted">[simulation] No model is called here; the reply is a placeholder in the real response shape.</span>'));
      return { status: 200, body: [{ answer_text: null, answer_id: null, question_id: questionId || null, question_text: questionText, question_type: null, searchMethod: 'ai', correct: null, aiModel: model, aiProvider: provider, aiAnswer: { answers: ["(Gemini's reply, one answer per line)"] } }] };
    }
    return { status: 404, body: { error: 'No matching question found' } };
  }

  // ---------- index.js ----------
  function handle(path, q, provider, quiet) {
    const say = quiet ? () => {} : log;
    const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8' };
    const isSearch = path === '/search';
    // V2 limits every route; V3 only /search.
    if (version === 2 || isSearch) {
      const rl = rateLimit(Date.now());
      Object.assign(headers, rl.headers);
      if (rl.blocked) {
        if (version === 2) {
          headers['Content-Type'] = 'text/html; charset=utf-8';
          return { status: 429, headers, body: 'Too many requests, please try again later.' };
        }
        return { status: 429, headers, body: { error: 'Too many requests, please slow down.' } };
      }
    }
    if (path === '/health') {
      if (version === 2) {
        headers['Content-Type'] = 'text/html; charset=utf-8';
        return { status: 404, headers, body: '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>Cannot GET /health</pre>\n</body>\n</html>' };
      }
      return { status: 200, headers, body: { status: 'ok', uptime: +((performance.now() - bootedAt) / 1000).toFixed(3) } };
    }
    const res = version === 2 ? searchV2(q, provider, say) : searchV3(q, provider, say);
    return { status: res.status, headers, body: res.body };
  }

  // ---------- UI ----------
  const REASON = { 200: 'OK', 400: 'Bad Request', 404: 'Not Found', 429: 'Too Many Requests', 502: 'Bad Gateway', 503: 'Service Unavailable' };
  const inputs = { questionId: $('sv-qid'), questionText: $('sv-qtext'), answerIds: $('sv-aids'), answerChoice: $('sv-choices') };
  const providerEl = $('sv-provider');
  const bootedAt = performance.now();
  let busy = false;

  function currentQuery() {
    const q = {};
    for (const [k, inp] of Object.entries(inputs)) if (inp.value.trim()) q[k] = inp.value.trim();
    return q;
  }
  const urlFor = (q) => { const qs = new URLSearchParams(q).toString(); return `/search${qs ? '?' + qs : ''}`; };
  const updateUrl = () => ($('sv-url').textContent = `GET ${urlFor(currentQuery())}`);

  function showResponse(res, ms) {
    const ok = res.status < 400;
    $('sv-status').innerHTML = `<span class="${ok ? 't-ok' : 't-err'}">HTTP/1.1 ${res.status} ${REASON[res.status]}</span>  <span class="t-muted">V${version} · ${ms} ms</span>`;
    $('sv-headers').innerHTML = Object.entries(res.headers).map(([k, v]) => `<span class="t-key">${esc(k)}</span>: ${esc(v)}`).join('\n');
    $('sv-body').innerHTML = typeof res.body === 'string' ? esc(res.body) : highlight(JSON.stringify(res.body, null, 2));
    updateMeter();
  }

  function updateMeter() {
    const fresh = windowStart === null || Date.now() - windowStart >= WINDOW_MS;
    $('sv-meter-fill').style.width = `${fresh ? 0 : (Math.min(hits, LIMIT) / LIMIT) * 100}%`;
    $('sv-meter-text').textContent = fresh
      ? `${LIMIT} of ${LIMIT} requests left this minute`
      : `${Math.max(0, LIMIT - hits)} of ${LIMIT} requests left · window resets in ${Math.ceil((windowStart + WINDOW_MS - Date.now()) / 1000)} s`;
  }
  setInterval(updateMeter, 1000);

  const delay = () => new Promise((r) => setTimeout(r, 40 + Math.random() * 90));

  async function send(path = '/search') {
    if (busy) return;
    busy = true;
    const q = path === '/search' ? currentQuery() : {};
    log(raw(`<span class="t-muted">→ GET ${esc(path === '/search' ? urlFor(q) : path)}</span>`));
    const t0 = performance.now();
    await delay();
    const res = handle(path, q, providerEl.value, false);
    if (res.status === 429) log(raw('<span class="t-err">429 Too many requests (rate limit reached)</span>'));
    showResponse(res, Math.round(performance.now() - t0));
    busy = false;
  }

  async function burst() {
    if (busy) return;
    busy = true;
    const btn = $('sv-burst');
    btn.disabled = true;
    const q = currentQuery();
    const n = 110;
    log(raw(`<span class="t-muted">→ ${n} × GET ${esc(urlFor(q))} (logs for these are hidden)</span>`));
    let first = null, last;
    for (let i = 0; i < n; i++) {
      last = handle('/search', q, providerEl.value, true);
      if (last.status === 429 && first === null) first = { n: i + 1, total: hits };
      if (i % 10 === 9) {
        btn.textContent = `Sending… ${i + 1}/${n}`;
        updateMeter();
        await new Promise((r) => setTimeout(r, 16));
      }
    }
    log(raw(first
      ? `<span class="t-err">Request ${first.n} of this burst (the ${first.total}th this minute) and every one after it got 429 Too Many Requests.</span>`
      : `<span class="t-ok">All ${n} requests were answered.</span>`));
    showResponse(last, 0);
    btn.textContent = `Send ${n} requests`;
    btn.disabled = false;
    busy = false;
  }

  function startupLog() {
    log(raw(`<span class="t-muted">$ node index.js   # Server V${version}</span>`));
    if (version === 2) {
      log("Today's Bible Verse:");
      log(raw('<span class="t-muted">(fetched from beta.ourmanna.com at startup)</span>'));
      log('Server running on port 3000');
    } else {
      log('AI Provider from config: none');
      log('Connected to MongoDB');
      log('Starting Discord to Database process...');
      log('Server started on http://localhost:3000');
      log('Thanks be to God!');
    }
  }

  function setVersion(v) {
    version = v;
    document.querySelectorAll('#sv-version button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.v === v)));
    $('sv-aids').disabled = v === 2;
    $('sv-aids-note').textContent = v === 2 ? 'V3 only' : 'from the page, comma-separated';
    $('sv-qtext-note').textContent = v === 2 ? 'exact match only' : 'fuzzy matching';
    $('sv-health').title = v === 2 ? 'V2 has no /health route' : 'Liveness probe';
    windowStart = null;
    hits = 0;
    if (consoleEl.childNodes.length) log(raw(`<span class="t-muted">— switched to V${v}, server restarted —</span>`));
    startupLog();
    updateMeter();
  }

  $('sv-send').addEventListener('click', () => send('/search'));
  $('sv-health').addEventListener('click', () => send('/health'));
  $('sv-burst').addEventListener('click', burst);
  $('sv-reset').addEventListener('click', () => {
    windowStart = null;
    hits = 0;
    updateMeter();
    log(raw('<span class="t-muted">[simulation] Rate-limit window cleared.</span>'));
  });
  document.querySelectorAll('#sv-version button').forEach((b) => b.addEventListener('click', () => setVersion(+b.dataset.v)));
  Object.values(inputs).forEach((inp) => {
    inp.addEventListener('input', updateUrl);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') send('/search'); });
  });

  // Sample database list
  const list = $('sv-db');
  const fill = (vals) => { for (const k of Object.keys(inputs)) if (k !== 'answerChoice') inputs[k].value = vals[k] || ''; updateUrl(); send('/search'); };
  DB.forEach((d) => {
    const qid = d.Answer[0].Question_ID;
    const li = document.createElement('li');
    li.innerHTML = `<span class="mono sv-db-id">${qid}</span><span class="sv-db-q">${esc(d.Question)}</span>`;
    const actions = document.createElement('span');
    actions.className = 'sv-db-actions';
    const mk = (label, title, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    mk('ID', 'Search by question ID', () => fill({ questionId: qid }));
    mk('Text', 'Search by exact question text', () => fill({ questionText: d.Question }));
    mk('Typo', 'Search with a misspelled question (fuzzy in V3)', () => fill({ questionText: d.Question.toLowerCase().replace(/\?$/, '').replace(/e/, '').replace(/ the /, ' teh ') }));
    mk('Answer IDs', 'Search by the answer IDs on the page (V3)', () => fill({ answerIds: d.Answer.map((a) => a.Answer_ID).reverse().join(',') }));
    li.appendChild(actions);
    list.appendChild(li);
  });

  updateUrl();
  setVersion(3);
  send('/search'); // one example request so both panels start filled in
})();
