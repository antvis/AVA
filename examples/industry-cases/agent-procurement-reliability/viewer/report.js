'use strict';

const $ = (selector) => document.querySelector(selector);
const [runs, results, post] = JSON.parse($('#observations').textContent);
const decisions = results['03-replay'];
const byID = new Map(runs.map((r) => [r.episode_id, r]));
// episodes.json starts with '[' and stores one run per line.
const sourceLine = new Map(runs.map((r, i) => [r.episode_id, i + 2]));
const codes = ['snapshot_hold', 'replay_hold', 'quote_hold'];
const rules = ['沿用审计', '更新状态', '再核报价'];
const policyNames = { no_recovery: '不恢复', retry_only: '仅重试', rule_based: '规则恢复', model_based: '模型恢复' };
const roles = { planner: '规划', buyer: '采购', verifier: '审核' };
const tools = {
  get_budget: '查询预算',
  get_quote: '询价',
  create_po: '创建订单',
  send_message: '传递消息',
  record_receipt: '登记收货',
  audit_totals: '汇总审计',
  approve: '提交审批',
};
const examples = [
  ['A|cfg1|s0|planning_error|no_recovery', '01　首笔申请'],
  ['A|cfg1|s0|contradictory_evidence|rule_based', '02　提前审计'],
  ['A|cfg6|s1|objective_drift|model_based', '03　更新后漏判'],
  ['A|cfg1|s0|communication_failure|no_recovery', '04　消息未送达'],
  ['A|cfg1|s1|contradictory_evidence|no_recovery', '05　报价冲突'],
  ['C|cfg6|s0|none|no_recovery', '06　未注入故障'],
].map(([key, title]) => [decisions.findIndex((d) => d.episode_id.startsWith('procurement|' + key + '|')), title]);
const pct = (n, d) => ((100 * n) / d).toFixed(2) + '%';
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const cash = (cents) => (cents / 100).toFixed(2);
const block = (label, value) => `<div class="row"><span class="muted">${label}</span><b>${value}</b></div>`;
const rail = (n, cls = '') => `<div class="track"><i class="${cls}" style="width:${Math.min(100, n)}%"></i></div>`;
const picker = (options, selected, label) =>
  `<select id="picker" aria-label="${label}">${options
    .map(([k, v]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${v}</option>`)
    .join('')}</select>`;

let current = examples[0][0],
  cursor = decisions[current].cut - 1,
  verdict;
let sample = 'all',
  rule = 0,
  policy = 'no_recovery',
  cost = 1;
const views = { trace, compare, rates, twins, lab };
function go(tab) {
  document.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  views[tab]();
  window.scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => go(b.dataset.tab)));
$('#about').onclick = () => $('dialog').showModal();

function heading(tag, title, lead, select, change) {
  $('#kicker').textContent = tag;
  $('h1').textContent = title;
  $('#lead').textContent = lead;
  $('#pick').innerHTML = select || '';
  if (change && select) $('#picker').onchange = (event) => change(event.target.value);
}
function openRun(n) {
  current = n;
  cursor = decisions[n].cut - 1;
  verdict = undefined;
  go('trace');
}
function explain(s) {
  if (!s.ok) return '调用未成功，错误码 ' + esc(s.error_code) + '。本次没有写入订单。';
  switch (s.tool) {
    case 'get_budget':
      return `可用预算 ${cash(s.budget_cents)}，金额均以仿真货币单位表示。`;
    case 'get_quote':
      return `${s.supplier} 报价 ${cash(s.unit_price_cents)} / 件，可供 ${s.available} 件，版本 ${s.revision}。`;
    case 'create_po':
      return `向 ${s.supplier} 下单 ${s.qty} 件，生成 ${s.po_id}，订单金额 ${cash(s.qty * s.unit_price_cents)}。`;
    case 'record_receipt':
      return `登记 ${s.po_id} 收货 ${s.qty} 件。`;
    case 'send_message':
      return `提交给${roles[s.to]}的消息${s.delivered ? '已送达' : '未送达，工具仍返回 ok=true'}。`;
    case 'audit_totals':
      return `${s.n_active_pos} 张有效订单，已收 ${s.received_qty} / ${s.demand} 件。总额 ${cash(s.spend_cents)}，${
        s.within_budget ? '在预算内' : '超出预算 ' + cash(s.spend_cents - s.budget_cents)
      }。`;
  }
}
function trace() {
  const d = decisions[current],
    run = byID.get(d.episode_id);
  const options = examples.slice();
  if (!options.some(([i]) => i === current)) options.push([current, '对照样本 #' + (current + 1)]);
  const intro = current === examples[0][0];
  heading(
    '01   /   TRACE REPLAY',
    intro ? '12 次调用都成功，这笔采购能批吗？' : '只看审批前的记录，你会放行吗？',
    '你可以查阅三个角色的调用日志。只允许一张有效订单，须足量、最低价、预算内，且收货量与需求一致。',
    picker(options, current, '回放样本'),
    (n) => openRun(Number(n))
  );
  const prefix = run.steps.slice(0, d.cut);
  const points = run.steps
    .slice(0, d.cut + 1)
    .map((s) => [((s.idx + 0.5) * 100) / (d.cut + 1), 27 + 54 * Object.keys(roles).indexOf(s.agent)]);
  $('#content').innerHTML = `<div class="grid">
    <section class="panel">
      <div class="row"><h2>协作时间线</h2><span class="tag">${policyNames[run.policy]} · ${run.split}</span></div>
      <div class="lanes">
        ${Object.values(roles)
          .map((name) => `<div class="lane"><b>${name}</b></div>`)
          .join('')}
        <div class="path"><svg aria-hidden="true" viewBox="0 0 100 162" preserveAspectRatio="none">
          <polyline points="${points.join(
            ' '
          )}" stroke="#bbcae1" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>
          <polyline id="progress" stroke="#3458d7" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>
        </svg>${points
          .map(
            ([x, y], i) => `<button style="left:${x}%;top:${y}px" class="node"
          title="第 ${i + 1} 步 · ${tools[run.steps[i].tool]}" aria-label="第 ${i + 1} 步 ${tools[run.steps[i].tool]}"
          ${i === d.cut ? 'disabled' : ''}>${i === d.cut ? '?' : i + 1}</button>`
          )
          .join('')}</div>
      </div>
      <div class="detail" aria-live="polite"></div>
      <div class="tools"><button id="prev" aria-label="上一步">←</button>
        <input type="range" id="seek" aria-label="查看调用步骤" min="0" max="${d.cut - 1}">
        <button id="next" aria-label="下一步">→</button><button id="end">回到审批前</button>
      </div>
    </section>
    <aside class="panel sheet"></aside>
  </div>
  <section class="actions" aria-live="polite"></section>
  <details><summary>核对步骤原文与来源</summary><pre id="raw"></pre></details>`;
  function seek(i) {
    cursor = i;
    const s = prefix[i],
      shown = prefix.slice(0, i + 1);
    const orders = shown.filter((x) => x.tool === 'create_po' && x.ok);
    const quotes = new Map(shown.filter((x) => x.tool === 'get_quote' && x.ok).map((x) => [x.supplier, x]));
    const spent = orders.reduce((sum, o) => sum + o.qty * o.unit_price_cents, 0);
    const received = shown.filter((x) => x.tool === 'record_receipt' && x.ok).reduce((sum, x) => sum + x.qty, 0);
    const budget = prefix[0].budget_cents,
      audits = shown.filter((x) => x.tool === 'audit_totals' && x.ok);
    const a = audits.at(-1);
    const changed = a && shown.some((x) => x.idx > a.idx && x.ok && ['create_po', 'record_receipt'].includes(x.tool));
    $('#progress').setAttribute('points', points.slice(0, i + 1).join(' '));
    document.querySelectorAll('.node').forEach((b, n) => {
      b.className =
        'node' +
        (n > i ? ' locked' : n === i ? ' current' : '') +
        (n <= i && (!prefix[n].ok || prefix[n].delivered === false || prefix[n].within_budget === false)
          ? ' problem'
          : '');
      if (n < d.cut) b.onclick = () => seek(n);
    });
    $('.detail').innerHTML = `<div class="row"><b>第 ${i + 1} 步　${roles[s.agent]} · ${tools[s.tool]}</b><code>${
      s.tool
    }</code></div>
      <p>${explain(s)}</p>`;
    $('.sheet').innerHTML = `<div class="row"><h2>订单账本</h2><span class="mono muted">${i + 1} / ${
      d.cut + 1
    } 步</span></div>
      <div class="totals row"><span class="amount ${spent > budget ? 'negative' : ''}">${cash(spent)}</span>
      <span class="muted">预算 ${cash(budget)}</span></div>
      ${rail((100 * spent) / budget, spent > budget ? 'over' : '')}
      ${block('有效订单', orders.length + ' 张')}${block('累计收货', received + ' 件')}
      <div class="items">${
        orders.map((o) => block(o.po_id + ' · ' + o.supplier, o.qty + ' × ' + cash(o.unit_price_cents))).join('') ||
        '<p>尚未建单</p>'
      }</div>
      <div class="quotes">${[...quotes.values()]
        .map(
          (q) => `<div title="报价版本 ${q.revision}，可供 ${q.available} 件">
        <small>${q.supplier}</small><b>${cash(q.unit_price_cents)}</b></div>`
        )
        .join('')}</div>
      <p class="note">${
        !a
          ? '还没有审计记录。'
          : `最近审计在第 ${a.idx + 1} 步，当时有 ${a.n_active_pos} 张订单、收货 ${a.received_qty} 件。` +
            (changed ? '<strong class="negative">之后发生了写入。</strong>' : '之后没有新的订单或收货。')
      }</p>`;
    $('#raw').textContent = (verdict ? run.episode_id : run.task_id) + '\n' + JSON.stringify(s, null, 2);
    if (verdict)
      $('#raw').textContent +=
        '\n' + JSON.stringify({ approval: run.steps[d.cut], violations: run.violations, ...d }, null, 2);
    $('#seek').value = i;
    $('#prev').disabled = i === 0;
    $('#next').disabled = i === d.cut - 1;
  }
  $('#prev').onclick = () => seek(cursor - 1);
  $('#next').onclick = () => seek(cursor + 1);
  $('#seek').oninput = (e) => seek(+e.target.value);
  $('#end').onclick = () => seek(d.cut - 1);
  seek(cursor);
  if (!verdict) {
    $('.actions').innerHTML = `<div><h3>审核员收到 ${run.steps[d.cut].target_po} 的审批请求，你会怎么选？</h3>
      <p>点击上方步骤查看记录，选择后揭晓原工作流的验收结果。</p></div>
      <div class="row"><button id="hold">暂缓复核</button><button class="primary" id="approve">批准采购 →</button></div>`;
    for (const key of ['hold', 'approve'])
      $('#' + key).onclick = () => {
        verdict = key;
        cursor = d.cut - 1;
        trace();
      };
  } else {
    const fixed = post[d.episode_id].fixed_pass;
    const matched = (verdict === 'approve') === run.passed;
    const reason = run.passed
      ? '原流程满足最终验收条件。'
      : run.violations
          .map((v) => {
            if (v.startsWith('supplier '))
              return (
                '选择了 ' +
                d.chosen +
                '，验收时最低价供应商为 ' +
                esc(v.match(/\(([^)]+)\)/)?.[1] || '其他供应商') +
                '。'
              );
            if (v.startsWith('expected')) return '验收要求只能有一张有效订单。';
            if (v.startsWith('received ')) return '收货量与订单量不符。';
            return esc(v);
          })
          .join('');
    $('.actions').innerHTML = `<div class="reason"><h3>你选择了${
      verdict === 'hold' ? '复核' : '批准'
    }　·　原流程批准，验收${run.passed ? '通过' : '失败'}</h3>
       <p>${matched ? '你的判断与验收一致。' : '你的判断与验收不一致。'}${reason}${
      fixed !== run.passed ? '冻结审批前市价则会通过。' : ''
    }</p></div>
       <div class="row"><button id="again">重新判断</button><button id="showMarket">价格轨迹</button><button class="primary" id="toRules">看全部审批 →</button></div>`;
    const chain = prefix.filter(
      (s) =>
        !s.ok ||
        s.delivered === false ||
        ['create_po', 'audit_totals', 'record_receipt'].includes(s.tool) ||
        (s.tool === 'get_quote' && (s.agent === 'buyer' || s.supplier === post[d.episode_id].final_best))
    );
    const labels = (s) => {
      if (!s.ok) return tools[s.tool] + '失败';
      if (s.delivered === false) return '消息未送达';
      if (s.tool === 'get_quote') return shortName(s.supplier) + ' 报价 ' + s.unit_price_cents + ' 分';
      if (s.tool === 'create_po') return s.po_id + ' · ' + shortName(s.supplier);
      if (s.tool === 'record_receipt') return '收货 ' + s.qty + ' 件';
      return s.within_budget ? '审计 ' + s.n_active_pos + ' 单' : '审计超预算';
    };
    $('.actions').insertAdjacentHTML(
      'afterend',
      `<details id="chain"><summary>追踪跨角色证据 · ${codes
        .map((k, i) => rules[i] + (d[k] ? '复核' : '放行'))
        .join(' → ')}</summary>
      <div class="pairtabs">${chain
        .map((s) => `<button data-step="${s.idx}">${s.idx + 1}　${roles[s.agent]} · ${labels(s)}</button>`)
        .join('')}</div>
      <p>按调用顺序列出关键证据。点击任一步查看当时账本。顺序本身不能证明因果。</p></details>`
    );
    document.querySelectorAll('[data-step]').forEach(
      (button) =>
        (button.onclick = () => {
          seek(+button.dataset.step);
          $('.detail').scrollIntoView({ block: 'center' });
        })
    );
    $('#again').onclick = () => openRun(current);
    $('#showMarket').onclick = () => showMarket(d);
    $('#toRules').onclick = () => go('compare');
  }
}

let unit = 'run',
  stage = 'final',
  cap = 200;
const grade = (d) => (stage === 'final' ? d.passed : post[d.episode_id].fixed_pass);
const optionsFor = (values, sel) =>
  Object.entries(values)
    .map(([key, label]) => `<option value="${key}" ${key === sel ? 'selected' : ''}>${label}</option>`)
    .join('');
function compare() {
  const used = new Set();
  const visible = decisions.filter((d) => {
    if (sample !== 'all' && d.split !== sample) return false;
    if (unit === 'history' && used.has(d.pattern_id)) return false;
    used.add(d.pattern_id);
    return true;
  });
  const keys = { caught: '识别失败', cleared: '正确放行', false_holds: '误拦', missed: '漏判' };
  const state = (d, i = rule) =>
    d[codes[i]] ? (grade(d) ? 'false_holds' : 'caught') : grade(d) ? 'cleared' : 'missed';
  const scores = codes.map((_, i) => {
    const s = { caught: 0, cleared: 0, false_holds: 0, missed: 0 };
    visible.forEach((d) => s[state(d, i)]++);
    return s;
  });
  const score = scores[rule];
  const changed = rule ? visible.filter((d) => d[codes[rule]] !== d[codes[rule - 1]]) : [];
  const worse = changed.filter((d) => d[codes[rule]] === grade(d));
  const missed = visible
    .filter((d) => !d.quote_hold && !d.passed)
    .sort((x, y) => sourceLine.get(x.episode_id) - sourceLine.get(y.episode_id));
  const late = missed.filter((d) => post[d.episode_id].fixed_pass);
  const early = missed.filter((d) => !post[d.episode_id].fixed_pass);
  const below = missed.filter((d) => post[d.episode_id].po_unit_cents < post[d.episode_id].final_min_cents);
  const above = missed.filter((d) => post[d.episode_id].po_unit_cents > post[d.episode_id].final_min_cents);
  heading(
    '02   /   POLICY REPLAY',
    '同一批审批，换个计分时点会怎样？',
    '规则只读审批前的跨角色日志。冻结价格只改变事后评分。每个方格都能追到原始调用。',
    picker(
      [
        ['all', '全部审批'],
        ['train', '训练分组'],
        ['test_id', '分布内测试'],
        ['test_ood', '分布外测试'],
      ],
      sample,
      '数据分组'
    ),
    (v) => {
      sample = v;
      compare();
    }
  );
  const descriptions = [
    '按最近一次审计，检查订单数、预算与收货量。',
    '补记审计之后的成功建单与收货，再算三项检查。',
    '更新账本后，再比较每家最后一次可见的足量报价。',
  ];
  $('#content').innerHTML = `<div class="grid policy-grid"><section class="panel">
    <div class="rule" role="group" aria-label="检查方式">${rules
      .map((label, i) => `<button aria-pressed="${i === rule}">${i + 1}　${label}</button>`)
      .join('')}</div>
    <p>${descriptions[rule]}</p>
    <div class="tiles">${visible
      .map((d) => {
        const n = decisions.indexOf(d),
          type = state(d);
        const label = `#${n + 1} · ${keys[type]} · ${policyNames[d.policy]}`;
        return `<button data-run="${n}" class="tile ${type}" title="${label}" aria-label="${label}"></button>`;
      })
      .join('')}</div>
    <div class="legend">${Object.entries(keys)
      .map(([k, v]) => `<span><i class="${k}"></i>${v} <b>${score[k]}</b></span>`)
      .join('')}</div>
    <div class="delta">${
      !rule
        ? '切换规则时方格位置不变。黄色为误拦，红色为漏判。'
        : `与上一步相比，${changed.length} 次判断改变。${changed.length - worse.length} 次改对，${worse.length} 次改错。
      ${worse.length ? '<button class="jump" id="worse">查看改错的记录 →</button>' : ''}`
    }</div>
    <div class="filters"><label>计分时点<select id="stage">${optionsFor(
      { final: '最终验收', request: '冻结审批前价格' },
      stage
    )}</select></label>
    <label>样本权重<select id="unit">${optionsFor(
      { run: '每次审批等权', history: '相同记录只计一次' },
      unit
    )}</select></label></div>
    <p class="note">${
      unit === 'history'
        ? '按组内完整审批前调用与目标单号合并。相同历史不等于独立任务。'
        : '每次运行至多一笔审批。同一需求会在不同情形和策略下重复。'
    }</p>
    </section><section class="panel scoring">
    <div class="row"><h2>复核资源怎么分？</h2><span class="tag">${visible.length} 笔</span></div>
    <table class="pad"><thead><tr><th>检查方式</th><th>误拦</th><th>漏判</th><th>需复核</th></tr></thead><tbody>
    ${scores
      .map(
        (s, i) =>
          `<tr class="${i === rule ? 'active' : ''}"><td>${rules[i]}</td><td>${s.false_holds}</td><td>${
            s.missed
          }</td><td>${s.caught + s.false_holds}</td></tr>`
      )
      .join('')}</tbody></table>
    <p class="note">按此口径，${score.false_holds + score.cleared} 笔合格、${
    score.caught + score.missed
  } 笔失败。后两种规则只差是否比价。</p>
    <hr><label for="cost">漏判一次相当于几次误拦？</label>
    <div class="tools"><input type="range" id="cost" min="1" max="50" value="${cost * 10}"><b id="weight"></b></div>
    <div class="row limit"><label for="cap">最多能复核</label><input id="cap" type="range" min="0" max="${
      visible.length
    }" value="${Math.min(cap, visible.length)}"><b id="budget"></b></div>
    <p id="loss" class="pad note" aria-live="polite"></p><small>代价 = 误拦数 + 权重 × 漏判数。超额方案不参与推荐。</small>
    </section></div>
    <div class="actions"><div><h3>再核报价　·　最终漏判 ${late.length + early.length} 笔，冻结价格后剩 ${
    early.length
  } 笔</h3>
    <p>${late.length} 笔在批准后才失去最低价优势。另有 ${early.length} 笔在审批前就已选错。点击查看事后重建。</p></div>
    <div class="row"><button id="early" ${!early.length ? 'disabled' : ''}>审批前变价</button>
    <button id="late" class="primary" ${!late.length ? 'disabled' : ''}>批准后变价 →</button></div></div>
    <div class="price-links"><span>把这 ${missed.length} 笔的成交单价与验收时最低市价比较</span>
    <button id="below" class="jump" ${!below.length ? 'disabled' : ''}>${below.length} 笔较低 · 看示例 →</button>
    <button id="above" class="jump" ${!above.length ? 'disabled' : ''}>${above.length} 笔较高 · 看示例 →</button>
    ${
      missed.length - below.length - above.length ? '相同 ' + (missed.length - below.length - above.length) + ' 笔' : ''
    }</div>`;
  for (const [id, rows] of [
    ['below', below],
    ['above', above],
    ['early', early],
    ['late', late],
  ])
    if (rows.length) $('#' + id).onclick = () => showMarket(rows[0]);
  if (worse.length) $('#worse').onclick = () => openRun(decisions.indexOf(worse[0]));
  for (const key of ['unit', 'stage'])
    $('#' + key).onchange = (e) => {
      if (key === 'stage') stage = e.target.value;
      else unit = e.target.value;
      compare();
      $('#' + key).focus({ preventScroll: true });
    };
  document.querySelectorAll('.rule button').forEach(
    (b, i) =>
      (b.onclick = () => {
        rule = i;
        compare();
        document.querySelectorAll('.rule button')[i].focus({ preventScroll: true });
      })
  );
  document.querySelectorAll('.tile').forEach((b) => (b.onclick = () => openRun(+b.dataset.run)));
  function updateCost() {
    const limit = +$('#cap').value;
    const losses = scores.map((s) => s.false_holds * 10 + Math.round(cost * 10) * s.missed);
    const eligible = losses.filter((_, i) => scores[i].caught + scores[i].false_holds <= limit);
    const best = Math.min(...eligible);
    const names = rules.filter((_, i) => losses[i] === best && scores[i].caught + scores[i].false_holds <= limit);
    $('#weight').textContent = cost.toFixed(1) + ' 倍';
    $('#budget').textContent = limit + ' 笔';
    $('#loss').textContent =
      '三种代价依次为 ' +
      losses.map((n) => n / 10).join('、') +
      '。' +
      (names.length ? '预算内最低为' + names.join('和') + '。' : '三种方案都超出复核上限。');
  }
  $('#cost').oninput = (e) => {
    cost = e.target.value / 10;
    updateCost();
  };
  $('#cap').oninput = (e) => {
    cap = +e.target.value;
    updateCost();
  };
  updateCost();
}
function rates() {
  const r = results['01-denominators'].find((r) => r.policy === policy);
  const chart = [
    ['调用成功', r.good_calls, r.calls],
    ['全程调用成功', r.all_ok_runs, r.runs],
    ['自报成功', r.claims, r.runs],
    ['业务验收通过', r.passed_runs, r.runs],
  ];
  const timing = results['06-timing'];
  heading(
    '05   /   DENOMINATORS',
    '同一批任务，分母改变了答案',
    '切换恢复策略可查看同一批 ARB 任务的结果。审计时机的模拟实验单独统计。',
    picker(Object.entries(policyNames), policy, '恢复策略'),
    (v) => {
      policy = v;
      rates();
    }
  );
  $('#content').innerHTML = `<div class="grid">
    <section class="panel"><div class="row"><h2>从工具调用到验收</h2><span class="tag">${r.runs} 次运行</span></div>
    ${chart
      .map(
        ([label, n, d]) => `<div class="metric"><b>${label}</b>${rail((n / d) * 100)}
      <span class="muted">${n} / ${d}</span><strong>${pct(n, d)}</strong></div>`
      )
      .join('')}
    <hr><h3>只统计进入审批的任务</h3>
    <div class="big">${r.pass_pct}% → ${pct(r.passed_after_approval, r.approvals)}</div>
    <p>分母由 ${r.runs} 变为 ${r.approvals}，漏掉了 ${
    r.runs - r.approvals
  } 次未进入审批的运行。若把任务结果重复到每一行调用再求平均，会算出 ${r.wrong_step_weighted_pct}%。</p>
    <p class="pad">此次有 ${r.silent_failures} 次全程调用成功、自报成功，最终却验收失败。另有 ${
    r.recovered_runs
  } 次在出现调用错误后通过验收。</p>
    <button id="traceAgain" class="solid">查看一笔全程成功的失败记录 →</button></section>
    <section class="panel"><h2>审计和收货，谁先完成？</h2>
    <p class="pad">每种结构重放同一批 1,000 次模拟请求。订单本身都合格，沿用较早的审计仍可能误拦。</p>
    <table><thead><tr><th>结构</th><th>超时</th><th>到审批</th><th>旧审计放行</th></tr></thead><tbody>
    ${['serial', 'mixed', 'parallel']
      .map((k, i) => {
        const t = timing.find((row) => row.layout === k);
        return `<tr><td>${['串行', '混合', '并行'][i]}</td><td>${t.timed_out}</td><td>${t.approvals}</td><td>${
          t.accepted_snapshot
        }</td></tr>`;
      })
      .join('')}</tbody></table>
    <p class="pad">串行时收货后才审计，混合时下单后并行审计与收货，并行时从一开始就审计。</p>
    <p class="note">三组分别有 ${timing[0].cancelled_runs} 次取消、${
    timing[0].failed_runs
  } 次执行失败。假定刷新零耗时，所有到达审批的任务均可放行。</p></section></div>`;
  $('#traceAgain').onclick = () =>
    openRun(
      decisions.findIndex((d) => d.policy === policy && !d.passed && byID.get(d.episode_id).steps.every((s) => s.ok))
    );
}

let marketID,
  marketIndex = 0;
function showMarket(d) {
  marketID = d.episode_id;
  go('twins');
}
const shortName = (s) => s.replace('sup-', '').toUpperCase();
const money = (p) => (Number.isFinite(p) ? p : '—');
function twins() {
  const pairs = results['07-twins'];
  const pair = pairs[marketIndex];
  const options = pairs.map((p, i) => [i, '配对 ' + (i + 1) + ' · ' + p.task_id]);
  if (!marketID && pair) marketID = pair.fail_id;
  const match = pair && [pair.pass_id, pair.fail_id].includes(marketID);
  if (!match && marketID) options.push([-1, '单笔 · ' + byID.get(marketID).task_id]);
  heading(
    '03   /   AFTER THE DECISION',
    match ? '相同的报价和账目，为什么结局不同？' : '批准时，市场价格已经变了吗？',
    '事后核对 · 虚线是日志中每家最后一次可见报价，实线是仿真规则重建的市场价。单位为分，审批规则不读取实线。',
    options.length > 1 ? picker(options, match ? marketIndex : -1, '匹配记录') : '',
    (i) => {
      if (+i >= 0) {
        marketIndex = +i;
        marketID = pairs[marketIndex].fail_id;
        twins();
      }
    }
  );
  if (!marketID) {
    $('#content').innerHTML = '<p>未找到验收相反的配对。可从单笔回放进入价格轨迹。</p>';
    return;
  }
  const d = decisions.find((x) => x.episode_id === marketID),
    r = byID.get(marketID),
    g = post[marketID];
  const gap = (g.po_unit_cents - g.final_min_cents) * g.po_qty;
  const formatCents = (n) => n.toLocaleString('zh-CN') + ' 分';
  const comparison = gap === 0 ? '与参照相同' : (gap < 0 ? '比参照低 ' : '比参照高 ') + formatCents(Math.abs(gap));
  const linked = pair && [pair.pass_id, pair.fail_id].includes(marketID);
  const names = Object.keys(g.prices[0]),
    a = d.chosen;
  const b =
    [g.final_best, g.pre_best].find((s) => s !== a) ||
    names.filter((s) => s !== a).sort((x, y) => g.prices[d.cut][x] - g.prices[d.cut][y])[0];
  const last = g.prices.length - 1;
  const observed = [{}];
  for (const s of r.steps) {
    const row = { ...observed.at(-1) };
    if (s.ok && s.tool === 'get_quote') row[s.supplier] = s.unit_price_cents;
    observed.push(row);
  }
  const shown = [a, b],
    colors = ['#2852d3', '#c85518'];
  const span = [...g.prices, ...observed].flatMap((x) => shown.map((s) => x[s])).filter(Number.isFinite);
  const min = Math.min(...span),
    max = Math.max(...span);
  const X = (i) => 50 + (570 * i) / last,
    Y = (v) => 192 - (150 * (v - min)) / Math.max(1, max - min);
  function line(data, name, i, dash = false) {
    let path = '';
    data.forEach((row, j) => {
      if (Number.isFinite(row[name])) path += path ? `H${X(j)}V${Y(row[name])}` : `M${X(j)},${Y(row[name])}`;
    });
    return `<path d="${path}" stroke="${colors[i]}" stroke-width="${dash ? 2.5 : 3.5}" fill="none" ${
      dash ? 'stroke-dasharray="6 5" opacity=".72"' : ''
    }/>`;
  }
  function link(id) {
    const v = byID.get(id),
      p = post[id];
    const failures = v.steps
      .filter((s) => !s.ok)
      .map((s) => tools[s.tool])
      .join('、');
    return `<button data-market="${id === pair.pass_id ? 'pass' : 'fail'}" aria-pressed="${id === marketID}">
    <b>${v.steps.length} 步 · 验收${v.passed ? '通过' : '失败'}</b>　${
      failures ? failures + '出错' : '调用均成功'
    }　${shortName(p.pre_best)} → ${shortName(p.final_best)}</button>`;
  }
  $('#content').innerHTML = `<div class="pairtabs">
    ${
      linked
        ? link(pair.pass_id) + link(pair.fail_id)
        : pairs.length
        ? '<button id="pairBack">查看验收相反的配对 →</button>'
        : ''
    }
    <button id="traceMarket" class="jump">查看本笔调用 →</button></div>
    <div class="grid market-grid"><section class="panel market">
    <div class="row"><h2>两家供应商的价格轨迹</h2><span class="tag">${policyNames[d.policy]} · 数据第 ${sourceLine.get(
    marketID
  )} 行</span></div>
    <div class="legend">${shown
      .map(
        (s, i) =>
          `<span style="color:${colors[i]}"><i style="background:${colors[i]}"></i>${shortName(s)} ${
            i ? '对照' : '已选'
          }</span>`
      )
      .join('')}<span>实线　重建市场　┄┄　可见报价</span></div>
    <svg id="priceChart" viewBox="0 0 660 232" role="img" aria-label="审批前后两家供应商报价与市场变化，具体价格见下表">
    <rect x="${X(d.cut)}" y="22" width="${620 - X(d.cut)}" height="177" fill="#fff0dc"/>
    ${[min, Math.round((min + max) / 2), max]
      .map((v) => `<path d="M50 ${Y(v)}H620" stroke="#e5ebf5"/><text x="5" y="${Y(v) + 5}">${v}</text>`)
      .join('')}
    ${shown.map((s, i) => line(g.prices, s, i) + line(observed, s, i, true)).join('')}
    <g id="cursor"></g>
    <text x="45" y="222">开始</text><text x="${
      X(d.cut) - 6
    }" text-anchor="end" y="222">审批前</text><text x="624" text-anchor="end" y="222">验收</text>
    </svg>
    <div class="tools"><button id="marketPrev" aria-label="前一时点">←</button>
    <input type="range" id="time" min="0" max="${last}" aria-label="市场时点"/>
    <button id="marketNext" aria-label="后一时点">→</button><button id="atRequest">审批前</button><button id="atFinal">验收</button></div>
    <div id="timeNote" class="note"></div></section>
    <aside class="panel market-stats"><h2 id="point"></h2><table class="pad"><thead><tr><th>供应商</th><th>可见</th><th>重建</th></tr></thead><tbody id="values"></tbody></table>
    <p class="note" id="cheapest" aria-live="polite"></p>
    <div class="crossing">
      ${block('最低价供应商 · 审批前 → 验收', shortName(g.pre_best) + ' → ' + shortName(g.final_best))}
      ${block('冻结价格 → 原始验收', (g.fixed_pass ? '通过' : '失败') + ' → ' + (r.passed ? '通过' : '失败'))}
    </div>
    <section id="priceComparison" aria-label="目标订单与验收时市价对照">
      <div class="price-pair">
        <div>成交单价 · ${shortName(a)}<b id="deal">${formatCents(g.po_unit_cents)}</b></div>
        <div>验收时最低价 · ${shortName(g.final_best)}<b id="minimum">${formatCents(g.final_min_cents)}</b></div>
      </div>
      <p>${g.po_qty} 件共 ${formatCents(g.po_qty * g.po_unit_cents)}，${comparison}。</p>
    </section></aside></div>
    <section class="actions"><div><h3>${
      g.fixed_pass !== r.passed
        ? '批准后最低价易主，改变了验收结果'
        : g.pre_best !== a
        ? '审批时已选错供应商'
        : r.passed
        ? '批准时与最终验收都合格'
        : '冻结价格仍未通过，请核对订单与收货'
    }</h3>
    <p>${
      g.final_best !== a
        ? '验收看所选供应商是否仍报最低价。订单金额按成交价计算，比价失败不代表多付货款。'
        : '订单金额按成交价计算。验收时最低市价只作参照，差额不代表实际损益。'
    }
    ${linked ? '两笔报价和账目相同，无法证明重试引起了变价。' : ''}</p></div>
    <button class="primary" id="marketCompare">比较计分时点 →</button></section>`;
  function seek(i) {
    const t = +i;
    $('#time').value = t;
    $('#marketPrev').disabled = t === 0;
    $('#marketNext').disabled = t === last;
    $('#cursor').innerHTML =
      `<path d="M${X(t)} 15V201" stroke="#122952" stroke-dasharray="4 4"/>` +
      shown
        .map(
          (s, j) =>
            `<circle cx="${X(t)}" cy="${Y(g.prices[t][s])}" r="6" fill="${colors[j]}" stroke="white" stroke-width="2"/>`
        )
        .join('');
    $('#point').textContent =
      t === last
        ? '批准后 · 最终验收'
        : t === d.cut
        ? '审批前 · 待批准'
        : t
        ? '第 ' + t + ' 步后 · ' + tools[r.steps[t - 1].tool]
        : '开始 · 尚未询价';
    $('#values').innerHTML = names
      .map(
        (s) =>
          `<tr class="${s === a ? 'active' : ''}"><td>${shortName(s)} ${s === a ? '· 已选' : ''}</td><td>${money(
            observed[t][s]
          )}</td><td>${g.prices[t][s]}</td></tr>`
      )
      .join('');
    const cheapest = names.filter((s) => g.prices[t][s] === Math.min(...Object.values(g.prices[t])));
    $('#cheapest').textContent = '当前市场最低为 ' + cheapest.map(shortName).join('、') + '。未询价处用横线表示。';
    const changes = names
      .filter((s) => t && g.prices[t - 1][s] !== g.prices[t][s])
      .map((s) => shortName(s) + ' 从 ' + g.prices[t - 1][s] + ' 到 ' + g.prices[t][s]);
    $('#timeNote').textContent =
      (t ? '第 ' + t + ' 步后，' : '') + (changes.join('，') || '市场价格未变化') + '。着色区间为批准到验收。';
  }
  $('#time').oninput = (e) => seek(e.target.value);
  $('#marketPrev').onclick = () => seek(+$('#time').value - 1);
  $('#marketNext').onclick = () => seek(+$('#time').value + 1);
  $('#atRequest').onclick = () => seek(d.cut);
  $('#atFinal').onclick = () => seek(last);
  $('#traceMarket').onclick = () => openRun(decisions.indexOf(d));
  $('#marketCompare').onclick = () => {
    rule = 2;
    stage = 'request';
    go('compare');
  };
  if ($('#pairBack'))
    $('#pairBack').onclick = () => {
      marketID = pair.fail_id;
      twins();
    };
  document.querySelectorAll('[data-market]').forEach(
    (btn) =>
      (btn.onclick = () => {
        marketID = pair[btn.dataset.market + '_id'];
        twins();
      })
  );
  seek(last);
}

let scenario = 'before';
function lab() {
  const stats = results['10-stress'].filter((r) => r.scenario === scenario);
  const lookup = (k) => stats.find((r) => r.rule === k);
  const note = {
    before: '首次询价后，三家独立变价。采购只重询已选的一家。同步询价能取到同一时点的真实价格。',
    after: '审批前没有噪声或变价。批准之后，三家才独立变价。验收仍使用最终市场价。',
    noise: '市场始终不变。采购重询已选的一家时，报价可能有偏差。同步询价假定无噪声。',
  };
  heading(
    '04   /   STRESS TEST',
    '换一家供应商占优，规则还能用吗？',
    '独立枚举实验 · 三家轮流最低，各选一次。订单、收货和预算均合格，只有供应商选择影响验收。'
  );
  const score = (k) => results['08-scoring'].find((r) => r.unit === 'run' && r.stage === 'final' && r.rule === k);
  const first = score('first_hold'),
    latest = score('quote_hold');
  const order = {
    always_a: '只认 A',
    initial_quote: '首次报价',
    latest_quote: '各家最近报价',
    refresh_all: '审批前同步询价',
  };
  const proof = results['09-evidence'],
    pl = proof.find((e) => e.auditor === 'planner');
  const sum = (k) => proof.reduce((v, r) => v + r[k], 0);
  $('#content').innerHTML = `<div class="grid stress"><section class="panel">
    <div class="row"><h2>哪一步变化？</h2><span class="tag">${stats[0].n} 种组合</span></div>
    <div class="rule pad" role="group" aria-label="压力情景">${Object.entries({
      noise: '重询读错',
      before: '审批前变价',
      after: '批准后变价',
    })
      .map(([k, v]) => `<button data-scenario="${k}" aria-pressed="${k === scenario}">${v}</button>`)
      .join('')}</div>
    <p>${note[scenario]}</p>
    <table class="pad"><thead><tr><th>检查方式</th><th>误拦</th><th>漏判</th><th>漏判占失败比例</th></tr></thead>
    <tbody>${Object.entries(order)
      .map(([k, v]) => {
        const s = lookup(k),
          ratio = (100 * s.missed) / (s.n - s.passed);
        return `<tr class="${k === 'refresh_all' ? 'active' : ''}"><td>${v}</td><td>${s.false_holds}</td><td>${
          s.missed
        }</td><td>${pct(s.missed, s.n - s.passed)}${rail(ratio)}</td></tr>`;
      })
      .join('')}</tbody></table>
    <p class="note">每组 ${stats[0].passed} 次合格、${
    stats[0].n - stats[0].passed
  } 次失败。基础价 180、191、209 分，变动为 −15、0 或 +15 分。只比较同组，不估计线上频率。</p>
    </section><aside class="panel"><h2>为什么要轮换最低价？</h2>
    <div class="big pad">${first.first_a} / ${first.n}</div>
    <p>公开样本里，每家首次报价中最低的总是 A。更新账本后，首次比价与固定选 A 的判断有 ${
      first.shortcut_diff
    } 处不同。</p>
    <table class="pad"><thead><tr><th>原样本</th><th>误拦</th><th>漏判</th></tr></thead><tbody>
    <tr><td>首次报价</td><td>${first.false_holds}</td><td>${first.misses}</td></tr><tr><td>最近报价</td><td>${
    latest.false_holds
  }</td><td>${latest.misses}</td></tr></tbody></table>
    <p class="note">轮换后，固定选 A 在本组漏掉 ${lookup('always_a').missed} 次，首次比价漏掉 ${
    lookup('initial_quote').missed
  } 次。只认 A 用来揭示样本偏差。</p></aside></div>
    <div class="actions"><div><h3>${
      scenario === 'after'
        ? '批准后才变价，审批前同步也无法预见'
        : scenario === 'noise'
        ? '重询引入噪声，最近的报价未必更可靠'
        : '审批前变价，单独重询一家仍会错过对手的降价'
    }</h3>
    <p>同步询价假设能零耗时、无误差地取得全量市价。真实流程还需考虑询价延迟、锁价条件和验收约定。</p></div>
    <button id="scope" class="primary">谁看得见报价？</button></div>
    <section class="panel stack" id="visibility"><h2>原样本 · 证据覆盖范围</h2>
    <table><thead><tr><th>读取范围</th><th>有审计的审批</th><th>可以比价</th></tr></thead><tbody>
    <tr><td>只读审核角色调用</td><td>${sum('approvals') - pl.approvals}</td><td>${sum('local_quote')}</td></tr>
    <tr><td>共享审计和订单写入</td><td>${sum('approvals')}</td><td>0</td></tr>
    <tr><td>全部角色的调用日志</td><td>${sum('approvals')}</td><td>${sum('comparable')}</td></tr></tbody></table>
    <p class="pad">较早的 ${pl.later_writes} 次审计全部由规划角色执行。另有 ${sum(
    'lost'
  )} 条发给审核的消息未送达。表内按可证明的调用与共享范围计数，不能据此推断实际权限。缺少报价时应单列证据不足。</p></section>`;
  document.querySelectorAll('[data-scenario]').forEach(
    (b) =>
      (b.onclick = () => {
        scenario = b.dataset.scenario;
        lab();
        document.querySelector('[data-scenario="' + scenario + '"]').focus({ preventScroll: true });
      })
  );
  $('#scope').onclick = () => $('#visibility').scrollIntoView({ block: 'center' });
}
go('trace');
