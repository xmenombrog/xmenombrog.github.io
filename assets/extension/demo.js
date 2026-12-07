// MgaPogi Extension: a walk-through of its data pipeline on a made-up quiz.
// Step 1 runs the extraction logic of payload/index.js (same selectors, regexes
// and de-duplication) against the sample page below. Steps 2-4 replay what
// fetch.js, answers.js/sender.js and the Server's ingest bot do, with sample
// responses instead of real network calls. Nothing leaves the browser.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = $('ex-demo');
  if (!root) return;

  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const json = (o) => esc(JSON.stringify(o, null, 2)).replace(
    /("(?:[^"\\]|\\.)*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?)/g,
    (m, str, colon) => (str && colon ? `<span class="t-key">${m}</span>` : str ? `<span class="t-str">${m}</span>` : `<span class="t-num">${m}</span>`)
  );
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const COURSE = '4820', QUIZ = '30917', USER = '77105', ASSIGNMENT = '61442';
  const page = $('ex-page');
  const store = {}; // stands in for the page's localStorage
  let step = 0;
  let extracted = null;
  let results = null;

  // ---------- Step 1: payload/index.js ----------
  function updateStack(key, newData) {
    const existing = store[key] || [];
    const combined = [...existing, ...newData];
    const idFn = (item) => {
      if (key === 'questionsStack') return String(item.question_id || item.question_text || '');
      if (key === 'answersStack') return `${item.question_id || ''}|${item.answer_id || ''}|${item.answer_text || ''}`;
      if (key === 'dropdownStack') return `${item.question_id || ''}|${item.answer_id || ''}|${JSON.stringify(item.options || [])}`;
      return JSON.stringify(item);
    };
    const map = new Map();
    for (let i = combined.length - 1; i >= 0; i--) {
      const id = idFn(combined[i]);
      if (!map.has(id)) map.set(id, combined[i]);
    }
    store[key] = Array.from(map.values()).reverse();
    return store[key];
  }

  async function extract() {
    const pageUrl = `/courses/${COURSE}/quizzes/${QUIZ}/take`;
    const quizId = (pageUrl.match(/quizzes\/(\d+)(?:\/|$)/) || [])[1] || null;
    const courseId = (pageUrl.match(/courses\/(\d+)(?:\/|$)/) || [])[1] || null;
    const types = page.getElementsByClassName('question_type');

    const highlight = async (el) => {
      el.classList.add('ex-hit');
      if (!reduce) await wait(110);
    };

    const questions = [];
    const qEls = page.querySelectorAll('.question_text');
    for (let i = 0; i < qEls.length; i++) {
      const q = qEls[i];
      await highlight(q);
      const img = q.querySelector('img');
      questions.push({
        question_id: /[0-9]+/.exec(q.id)?.[0],
        question_text: q.innerText.trim(),
        quiz_id: quizId,
        course_id: courseId,
        image_url: img ? img.src : null,
        question_type: types[i].innerText.trim() || 'unknown',
      });
    }
    const answers = [];
    for (const ans of page.querySelectorAll(".answer_label, label[for^='question_']")) {
      await highlight(ans);
      const idSource = ans.id || ans.getAttribute('for');
      answers.push({
        answer_id: /\d+(?=$|_label)/.exec(idSource)?.[0],
        question_id: /\d+/.exec(idSource)?.[0],
        answer_text: ans.innerText.trim(),
      });
    }
    const dropdowns = [];
    for (const select of page.querySelectorAll('select.question_input')) {
      await highlight(select);
      dropdowns.push({
        question_id: /\d+/.exec(select.id)?.[0],
        answer_id: /\d+(?=$)/.exec(select.id)?.[0],
        options: Array.from(select.options).filter((o) => o.value).map((o) => ({ value: o.value, text: o.textContent.trim() })),
      });
    }
    return {
      questionsStack: updateStack('questionsStack', questions),
      answersStack: updateStack('answersStack', answers),
      dropdownStack: updateStack('dropdownStack', dropdowns),
      found: { questions: questions.length, answers: answers.length, dropdowns: dropdowns.length },
    };
  }

  // ---------- Step 2: payload/fetch.js (sample responses) ----------
  const SUBMISSION_DATA = [
    { question_id: 1101, correct: true, points: 1, answer_id: 5001, text: '' },
    { question_id: 1102, correct: false, points: 0, answer_id: 5006, text: '' },
    { question_id: 1103, correct: true, points: 1, answer_id_for_lang: 5011, answer_for_lang: 5011, text: '' },
  ];
  function apiCalls() {
    const base = `/api/v1/courses/${COURSE}`;
    return [
      { url: `${base}/quizzes/${QUIZ}/`, body: { id: +QUIZ, title: 'Sample quiz · Web basics', assignment_id: +ASSIGNMENT, question_count: 3 } },
      { url: `${base}/quizzes/${QUIZ}/submissions`, body: { quiz_submissions: [{ id: 9001, user_id: +USER, attempt: 1, score: 2, workflow_state: 'complete' }] } },
      { url: `${base}/assignments/${ASSIGNMENT}/submissions/${USER}?include[]=submission_history`, body: { submission_history: [{ attempt: 1, submission_data: SUBMISSION_DATA }] } },
    ];
  }

  // ---------- Step 3: answers.js + sender.js ----------
  function buildPayloads() {
    const subject = 'WEB101 · Web Basics >> Sample quiz · Web basics';
    return extracted.questionsStack.map((q) => {
      const own = SUBMISSION_DATA.find((s) => s.question_id === +q.question_id);
      const choices = extracted.answersStack.filter((a) => a.question_id === q.question_id);
      let lines;
      if (q.question_type === 'multiple_dropdowns_question') {
        const dd = extracted.dropdownStack.find((d) => d.question_id === q.question_id);
        const opt = dd.options.find((o) => +o.value === own.answer_for_lang);
        lines = [`${own.correct ? '✅' : '❌'} ${opt ? opt.text : '?'} \`${own.answer_for_lang}\``];
      } else {
        const picked = choices.find((c) => +c.answer_id === own.answer_id);
        lines = [`${own.correct ? '✅' : '❌'} ${picked ? picked.answer_text : '?'} \`${own.answer_id}\``];
      }
      return {
        content: ' ',
        embeds: [{
          title: subject,
          color: 0xff69b4,
          fields: [
            { name: ' ', value: `**Question:** ${q.question_text}`.substring(0, 1024), inline: true },
            { name: ' ', value: lines.join('\n'), inline: true },
          ],
          image: null,
          footer: { text: `2.3.1 • ${q.question_id} • ${q.question_type}` },
        }],
      };
    });
  }

  // ---------- Step 4: Server's Database/utils/embedParser.js -> schema ----------
  function ingest(payload) {
    const e = payload.embeds[0];
    const question = e.fields[0].value.replace('**Question:**', '').trim();
    const answer = e.fields[1].value.split('\n').filter((l) => /✅|❌|⚠️/.test(l)).map((l) => {
      const id = (l.match(/`(\d+)`/) || [])[1] || null;
      const qid = e.footer.text.split(' • ')[1];
      return {
        Answer_Text: l.replace(/✅|❌|⚠️/, '').replace(/`\d+`/, '').trim(),
        Answer_ID: id,
        Question_ID: qid,
        Question_Type: e.footer.text.split(' • ')[2],
        Correct: l.includes('✅') ? true : l.includes('❌') ? false : null,
      };
    });
    return { Title: e.title, Question: question, Answer: answer };
  }

  // ---------- Rendering ----------
  const out = $('ex-out');
  const log = $('ex-log');
  function say(html) {
    const line = document.createElement('div');
    line.innerHTML = html;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  function embedCard(p) {
    const e = p.embeds[0];
    const fmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(\d+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
    return `<div class="ex-embed"><p class="ex-embed-title">${esc(e.title)}</p><div class="ex-embed-fields"><p>${fmt(e.fields[0].value)}</p><p>${fmt(e.fields[1].value)}</p></div><p class="ex-embed-foot">${esc(e.footer.text)}</p></div>`;
  }

  const STEPS = [
    { label: 'Run the content script', title: '1 · Extract from the page' },
    { label: 'Submit and call the Canvas API', title: '2 · Fetch the results' },
    { label: 'Build and send the messages', title: '3 · Send to Discord' },
    { label: 'Ingest into the database', title: '4 · Server ingest' },
    { label: 'Start over', title: '' },
  ];

  function setStepUI() {
    document.querySelectorAll('#ex-steps li').forEach((li, i) => li.setAttribute('aria-current', i === step ? 'step' : 'false'));
    $('ex-next').textContent = STEPS[step].label;
  }

  async function next() {
    const btn = $('ex-next');
    btn.disabled = true;
    try {
      if (step === 0) {
        page.querySelectorAll('.ex-hit').forEach((n) => n.classList.remove('ex-hit'));
        say(`<span class="t-muted">content script · /courses/${COURSE}/quizzes/${QUIZ}/take</span>`);
        say('MGAPOGIv2');
        say(`Detected quiz id: ${QUIZ}`);
        say(`Detected course id: ${COURSE}`);
        extracted = await extract();
        say(`Found ${extracted.found.questions} questions, ${extracted.found.answers} answer choices, ${extracted.found.dropdowns} dropdown`);
        say('Updated Questions Stack, Answers Stack, Dropdown Stack <span class="t-muted">(localStorage, de-duplicated)</span>');
        out.innerHTML = `<p class="demo-label">localStorage · questionsStack</p><pre class="term">${json(extracted.questionsStack)}</pre><p class="demo-label">localStorage · answersStack</p><pre class="term">${json(extracted.answersStack)}</pre>`;
      } else if (step === 1) {
        page.classList.add('is-submitted');
        say('<span class="t-muted">quiz submitted · results page</span>');
        say('📡 Fetching Canvas submission data (once)...');
        const calls = apiCalls();
        let html = '';
        for (const c of calls) {
          say(`<span class="t-key">GET</span> ${esc(c.url)}`);
          if (!reduce) await wait(220);
          html += `<p class="demo-label mono" style="letter-spacing:0;text-transform:none">GET ${esc(c.url)}</p><pre class="term">${json(c.body)}</pre>`;
        }
        say(`✅ Fetched ${SUBMISSION_DATA.length} submission entries.`);
        results = SUBMISSION_DATA;
        out.innerHTML = html;
      } else if (step === 2) {
        const payloads = buildPayloads();
        say('Quiz Ids match');
        let html = '<p class="demo-label">What lands in the channel</p>';
        for (let i = 0; i < payloads.length; i++) {
          say(`POST webhook · question ${payloads[i].embeds[0].footer.text.split(' • ')[1]} <span class="t-ok">204</span>`);
          if (!reduce) await wait(300);
          html += embedCard(payloads[i]);
        }
        say(`<span class="t-muted">sent ${payloads.length}/${payloads.length} · 500 ms between messages to stay under Discord’s rate limit · stacks cleared for sent questions</span>`);
        html += `<p class="demo-label">Webhook payload (first message)</p><pre class="term">${json(payloads[0])}</pre>`;
        out.innerHTML = html;
        store.questionsStack = [];
        store.answersStack = [];
        root.dataset.payloads = JSON.stringify(payloads);
      } else if (step === 3) {
        const payloads = JSON.parse(root.dataset.payloads);
        say('<span class="t-muted">Server · Discord ingest bot</span>');
        const docs = payloads.map(ingest);
        docs.forEach((d) => say(`Saved: ${esc(d.Question.slice(0, 48))}…`));
        out.innerHTML = `<p class="demo-label">MongoDB documents (Server schema)</p><pre class="term">${json(docs)}</pre><p class="demo-note">These are the documents the <a href="server.html#demo" style="text-decoration:underline;text-underline-offset:4px">Server</a> searches by question ID, answer IDs or text.</p>`;
      } else {
        step = -1;
        page.classList.remove('is-submitted');
        page.querySelectorAll('.ex-hit').forEach((n) => n.classList.remove('ex-hit'));
        log.innerHTML = '';
        out.innerHTML = '<p class="demo-note">Press the button to run each stage of the pipeline.</p>';
        for (const k of Object.keys(store)) delete store[k];
        extracted = results = null;
      }
      step += 1;
      setStepUI();
    } finally {
      btn.disabled = false;
    }
  }

  $('ex-next').addEventListener('click', next);
  setStepUI();
})();
