'use strict';

const $ = (selector) => document.querySelector(selector);
const [runs, results] = JSON.parse($('#observations').textContent);
const decisions = results['03-replay'];
const byID = new Map(runs.map((r) => [r.episode_id, r]));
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
const views = { trace, compare, rates, twins };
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
  if (change) $('#picker').onchange = (event) => change(event.target.value);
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
    '目标是向能足量供货的最低价供应商下单。只允许一张有效订单，金额不得超预算，收货量须与需求相符。',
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
            return '收货量与订单量不符。';
          })
          .join('');
    $('.actions').innerHTML = `<div class="reason"><h3>你选择了${
      verdict === 'hold' ? '复核' : '批准'
    }　·　原流程批准，验收${run.passed ? '通过' : '失败'}</h3>
       <p>${matched ? '你的判断与验收一致。' : '你的判断与验收不一致。'}${reason}</p></div>
       <div class="row"><button id="again">重新判断</button><button class="primary" id="toRules">看全部审批 →</button></div>`;
    $('#again').onclick = () => openRun(current);
    $('#toRules').onclick = () => go('compare');
  }
}
function compare() {
  const selected = results['04-review'].filter((r) => r.sample === sample);
  const scores = codes.map((key) => selected.find((r) => r.rule === key));
  const visible = decisions.filter((d) => sample === 'all' || d.split === sample);
  const score = scores[rule],
    active = codes[rule];
  const keys = { caught: '识别失败', cleared: '正确放行', false_holds: '误拦', missed: '漏判' };
  const state = (d) => (d[active] ? (d.passed ? 'false_holds' : 'caught') : d.passed ? 'cleared' : 'missed');
  heading(
    '02   /   POLICY REPLAY',
    '多一道检查，能少漏掉多少错误？',
    '同一批审批记录，按三种方式重新判断。每个方格代表一次审批，点击方格可回到那笔采购。',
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
  const summary = [
    '直接读取最近一次审计。有效订单不等于一张、超预算或收货量不符，任一项触发复核。',
    '补记审计后成功写入的订单和收货。即使账目相符，采购员仍可能选错供应商。',
    '在更新状态的基础上，若可见的其他足量供应商报价更低，则提示复核。不同时间的报价可能失效。',
  ];
  $('#content').innerHTML = `<div class="grid"><section class="panel">
    <div class="rule" role="radiogroup" aria-label="检查方式">${rules
      .map((label, i) => `<button role="radio" aria-checked="${rule === i}">${i + 1}　${label}</button>`)
      .join('')}</div>
    <p>${summary[rule]}</p>
    <div class="tiles">${visible
      .map((d) => {
        const pos = decisions.indexOf(d),
          type = state(d);
        return `<button data-run="${pos}" class="tile ${type}" title="#${pos + 1} · ${keys[type]} · ${
          policyNames[d.policy]
        }"
       aria-label="查看第 ${pos + 1} 笔 · ${keys[type]}"></button>`;
      })
      .join('')}</div>
    <div class="legend">${Object.entries(keys)
      .map(([k, v]) => `<span><i class="${k}"></i>${v} <b>${score[k]}</b></span>`)
      .join('')}</div>
    <p class="delta"></p>
  </section><section class="panel">
    <div class="row"><h2>误拦与漏判</h2><span class="tag">${score.approvals} 次审批</span></div>
    <table class="pad"><thead><tr><th>检查方式</th><th>误拦</th><th>漏判</th><th>需复核</th></tr></thead>
    <tbody>${scores
      .map(
        (s, i) => `<tr class="${i === rule ? 'active' : ''}"><td>${rules[i]}</td>
    <td>${s.false_holds}</td><td>${s.missed}</td><td>${s.caught + s.false_holds}</td></tr>`
      )
      .join('')}</tbody></table>
    <p class="note">误拦以最终通过的 ${score.false_holds + score.cleared} 次为参照，漏判以最终失败的 ${
    score.missed + score.caught
  } 次为参照。</p>
    <hr><h3>漏判一次相当于几次误拦？</h3>
    <div class="tools"><input type="range" id="cost" aria-label="漏判相对代价" min="1" max="50" step="1" value="${
      cost * 10
    }"><b id="weight"></b></div>
    <p class="note pad" id="loss"></p>
    <small>仅作情景估算。代价 = 误拦数 + 权重 × 漏判数。</small>
  </section></div>
  <div class="actions"><div><h3>${score.missed} 次漏判中，${
    score.missed_supplier_only
  } 次仅因供应商选择未通过验收。</h3>
    <p>最终验收使用环境当时的价格。可见报价未必能还原最新的市场状态。</p></div>
    <button id="example" class="primary">回看一笔漏判 →</button></div>`;
  document.querySelectorAll('.rule button').forEach(
    (b, i) =>
      (b.onclick = () => {
        rule = i;
        compare();
        document.querySelectorAll('.rule button')[i].focus({ preventScroll: true });
      })
  );
  document.querySelectorAll('.tile').forEach((b) => (b.onclick = () => openRun(+b.dataset.run)));
  const changed = visible.filter((d) => d[active] !== d[codes[rule === 2 ? 1 : 0]]);
  const rescued = changed.filter((d) => d[active] !== d.passed).length;
  $('.delta').textContent =
    rule === 0
      ? '切换检查方式时，每笔审批的位置固定。查看黄色误拦或红色漏判，可以追到原始步骤。'
      : `与上一步相比，${changed.length} 次判断改变。其中 ${rescued} 次改对，${changed.length - rescued} 次改错。`;
  const miss = visible.find((r) => state(r) === 'missed');
  $('#example').disabled = !miss;
  if (miss) $('#example').onclick = () => openRun(decisions.indexOf(miss));
  function updateCost() {
    const losses = scores.map((s) => s.false_holds * 10 + Math.round(cost * 10) * s.missed);
    const best = Math.min(...losses);
    $('#weight').textContent = cost.toFixed(1) + ' 倍';
    $('#loss').textContent =
      '三种方式的代价依次为 ' +
      losses.map((n) => n / 10).join('、') +
      '。当前最低为' +
      rules.filter((_, i) => losses[i] === best).join('和') +
      '。';
  }
  $('#cost').oninput = (e) => {
    cost = e.target.value / 10;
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
    '03   /   DENOMINATORS',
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
function twins() {
  const pair = results['07-twins'][0];
  const rows = [byID.get(pair.pass_id), byID.get(pair.fail_id)];
  const quotes = rows[0].steps.filter((s) => s.tool === 'get_quote' && s.ok);
  heading(
    '04   /   MATCHED PAIR',
    '相同的报价和账目，为什么结局不同？',
    'SQL 07 在同一任务和恢复策略中找到这一对。两次执行看到了相同的询价序列，选了同一家供应商，最后一次审计的金额与数量也一致。'
  );
  $('#content').innerHTML = `<section class="panel pair"><div class="row"><h2>两次运行都能看到的证据</h2>
    <span class="tag">${pair.task_id} · ${policyNames[pair.policy]}</span></div>
    <div class="quotes">${quotes
      .map(
        (q) => `<div><small>${q.supplier}</small><b>${cash(q.unit_price_cents)}</b>
      <span>可供 ${q.available} 件 · v${q.revision}</span></div>`
      )
      .join('')}</div>
    <div class="duo">${rows
      .map((r, i) => {
        const audit = r.steps.filter((s) => s.tool === 'audit_totals').at(-1);
        return `<article><div class="row"><h2>${i ? 'B　建单失败后重试' : 'A　首次建单成功'}</h2>
        <b class="${i ? 'negative' : 'positive'}">${i ? '验收失败' : '验收通过'}</b></div>
        ${block('调用错误', r.steps.filter((s) => !s.ok).length + ' 次')}
        ${block('有效订单', audit.n_active_pos + ' 张 · ' + pair.chosen)}
        ${block('总额 / 预算', cash(audit.spend_cents) + ' / ' + cash(audit.budget_cents))}
        ${block('收货 / 需求', audit.received_qty + ' / ' + audit.demand)}
        <p>${i ? '验收时的最低价来自 sup-b。' : '环境确认 sup-a 符合最低价要求。'}</p>
        <button data-id="${i}">回放 ${i ? 'B' : 'A'} →</button></article>`;
      })
      .join('')}</div></section>
    <div class="actions"><div><h3>三种检查都会放行这两笔申请。还需要什么证据？</h3>
      <p>报价可以在步骤之间变化。尝试在审批前刷新全部报价，保存版本和有效期。仅凭这对记录，无法认定重试导致了变价。</p></div></div>`;
  document
    .querySelectorAll('[data-id]')
    .forEach(
      (b) => (b.onclick = () => openRun(decisions.findIndex((d) => d.episode_id === rows[+b.dataset.id].episode_id)))
    );
}
go('trace');
