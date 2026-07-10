/* ============================================================
 * 棱镜 Prism — Demo 前端逻辑
 * 视图路由 / 棱镜 SVG 生成 / 决策树交互 / 分支详情 / 汇总
 * 数据源：mock.js 的 MockAPI（后续替换为真实 fetch 即可）
 * ============================================================ */
(function(){
  'use strict';

  /* ---------------- 状态 ---------------- */
  const state = {
    decision: '',
    background: '',        // 用户信息（由 AI 询问收集或从档案选择）
    branches: [],          // [{name, desc}]
    branchColors: {},      // name -> "r,g,b"
    branchDetail: {},      // name -> detail（缓存）
    currentBranch: null,
    summary: null,
    currentView: 'input',
    currentPerspective: '当事人',
    askQuestions: [],      // AI 返回的问题列表
    askPhase: 0,           // 0=未开始 1=档案选择 2=AI提问
    selectedProfileId: null,  // 当前选中的档案 id（null 表示未选）
    profileEdited: false   // 编辑后标记，用于同步回档案
  };

  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const VIEWS = ['input','ask','loading','tree','detail','summary'];

  /* ---------------- Demo 模式 ---------------- */
  // 默认体验模式（用预设数据），可切换到正式模式（用真实 AI）
  const DEMO_MODE_KEY = 'prism_demo_mode';
  function loadDemoMode(){
    try{
      const v = localStorage.getItem(DEMO_MODE_KEY);
      return v === null ? true : v === 'true';
    }catch(e){ return true; }
  }
  function saveDemoMode(v){
    try{ localStorage.setItem(DEMO_MODE_KEY, String(v)); }catch(e){}
  }
  let demoMode = loadDemoMode();
  function isUsingRealAI(){
    return !demoMode && PrismAI.isConfigured();
  }
  function syncDemoBar(){
    const bar = $('demoBar');
    const text = $('demoBarText');
    const btn = $('demoModeSwitch');
    bar.classList.add('show');
    if(demoMode){
      bar.classList.remove('real-mode');
      text.textContent = '体验模式 · 预设数据，无需配置即可使用';
      btn.textContent = '切换到正式模式';
    } else {
      const configured = PrismAI.isConfigured();
      bar.classList.add('real-mode');
      if(configured){
        text.textContent = '正式模式 · 已接入 AI，将实时生成';
      } else {
        text.textContent = '正式模式 · 尚未配置 AI，点击左下角设置按钮配置';
      }
      btn.textContent = '切换到体验模式';
    }
  }

  /* ---------------- 色调管理 ---------------- */
  function setTint(rgbStr, strength){
    const [r,g,b] = rgbStr.split(',').map(s => parseInt(s.trim(),10));
    root.style.setProperty('--tint-r', r);
    root.style.setProperty('--tint-g', g);
    root.style.setProperty('--tint-b', b);
    root.style.setProperty('--tint-strength', (strength ?? 0.06).toFixed(3));
  }
  // 默认中性色调（输入页用极淡的冷灰）
  const NEUTRAL_TINT = '160,180,210';

  /* ---------------- 棱镜 SVG 生成 ---------------- */
  // 真正的三棱柱（triangular prism）：前三角面 + 后三角面 + 三个矩形侧面
  // 视角：从左前方斜视，能看到前三角面 + 左侧面（入射面）+ 下斜面
  // 入射白光从左射入左侧面，折射彩色光从下斜面（右下）扇形射出
  function prismSVG(opts){
    const animated = opts && opts.animated;
    const swayCls = animated ? 'prism-sway' : '';
    const pulseCls = animated ? 'beam-pulse' : '';

    // 前三角形顶点（主视面）
    const A1 = [110, 90];   // 顶
    const B1 = [110, 270];  // 底左
    const C1 = [250, 180];  // 右尖
    // 后三角形顶点（向右偏移表示深度）
    const DX = 42, DY = -8;
    const A2 = [A1[0]+DX, A1[1]+DY];
    const B2 = [B1[0]+DX, B1[1]+DY];
    const C2 = [C1[0]+DX, C1[1]+DY];
    // 入射点（左侧面中点）& 出射点（下斜面靠右）
    const entry = [(A1[0]+B1[0])/2, (A1[1]+B1[1])/2];  // 110,180
    const exit = C1;  // 250,180

    return `
    <svg viewBox="0 0 360 360" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="pf-front" x1="0" y1="0" x2="1" y2="0.6">
          <stop offset="0%" stop-color="rgba(250,252,255,0.85)"/>
          <stop offset="60%" stop-color="rgba(225,232,248,0.5)"/>
          <stop offset="100%" stop-color="rgba(190,200,222,0.2)"/>
        </linearGradient>
        <linearGradient id="pf-left-face" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="rgba(140,150,175,0.75)"/>
          <stop offset="100%" stop-color="rgba(90,100,125,0.25)"/>
        </linearGradient>
        <linearGradient id="pf-bottom-face" x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stop-color="rgba(170,180,200,0.6)"/>
          <stop offset="100%" stop-color="rgba(120,130,155,0.2)"/>
        </linearGradient>
        <linearGradient id="pf-top-face" x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stop-color="rgba(255,255,255,0.9)"/>
          <stop offset="100%" stop-color="rgba(210,220,240,0.3)"/>
        </linearGradient>
        <radialGradient id="pf-entry" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(255,255,255,0.95)"/>
          <stop offset="40%" stop-color="rgba(140,190,255,0.5)"/>
          <stop offset="100%" stop-color="rgba(80,140,255,0)"/>
        </radialGradient>
        <radialGradient id="pf-exit" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(255,255,255,0.85)"/>
          <stop offset="60%" stop-color="rgba(200,225,255,0.2)"/>
          <stop offset="100%" stop-color="rgba(175,215,255,0)"/>
        </radialGradient>
        <filter id="pf-blur"><feGaussianBlur stdDeviation="6"/></filter>
        <filter id="pf-blur-sm"><feGaussianBlur stdDeviation="2.5"/></filter>
        ${beamGrad('r','255,59,59')}
        ${beamGrad('o','255,140,26')}
        ${beamGrad('y','255,214,10')}
        ${beamGrad('g','52,199,89')}
        ${beamGrad('b','0,122,255')}
        ${beamGrad('p','175,82,222')}
      </defs>

      <!-- 整体摆动组：入射光 + 棱镜 + 折射光 一起轻摆 -->
      <g class="${swayCls}" style="transform-origin:center;transform-box:fill-box">

        <!-- 入射白光（从左水平射向左侧面） -->
        <g class="${pulseCls}">
          <ellipse cx="30" cy="180" rx="85" ry="34" fill="rgba(120,170,255,0.16)" filter="url(#pf-blur)"/>
          <ellipse cx="65" cy="180" rx="55" ry="18" fill="rgba(170,210,255,0.4)" filter="url(#pf-blur)"/>
          <ellipse cx="92" cy="180" rx="30" ry="8" fill="rgba(230,245,255,0.85)" filter="url(#pf-blur-sm)"/>
        </g>
        <!-- 入射点高光 -->
        <circle cx="${entry[0]}" cy="${entry[1]}" r="22" fill="url(#pf-entry)" filter="url(#pf-blur)"/>
        <circle cx="${entry[0]}" cy="${entry[1]}" r="6" fill="rgba(255,255,255,0.95)" filter="url(#pf-blur-sm)"/>

        <!-- ===== 三棱柱本体（由后向前绘制） ===== -->
        <!-- 后三角面（被遮挡，极淡） -->
        <polygon points="${A2.join(',')} ${B2.join(',')} ${C2.join(',')}" fill="rgba(190,200,220,0.22)" opacity="0.5"/>
        <!-- 下斜面（B1-C1-C2-B2）：较暗 -->
        <polygon points="${B1.join(',')} ${C1.join(',')} ${C2.join(',')} ${B2.join(',')}" fill="url(#pf-bottom-face)" opacity="0.85"/>
        <!-- 左侧面（A1-B1-B2-A2，入射面）：中等暗 -->
        <polygon points="${A1.join(',')} ${B1.join(',')} ${B2.join(',')} ${A2.join(',')}" fill="url(#pf-left-face)" opacity="0.8"/>
        <!-- 上斜面（A1-C1-C2-A2）：最亮（受光面） -->
        <polygon points="${A1.join(',')} ${C1.join(',')} ${C2.join(',')} ${A2.join(',')}" fill="url(#pf-top-face)" opacity="0.88"/>
        <!-- 前三角面（主视面，玻璃质感） -->
        <polygon points="${A1.join(',')} ${B1.join(',')} ${C1.join(',')}" fill="url(#pf-front)" opacity="0.72"/>

        <!-- 棱线（前三角形） -->
        <line x1="${A1[0]}" y1="${A1[1]}" x2="${B1[0]}" y2="${B1[1]}" stroke="rgba(35,40,55,0.62)" stroke-width="1.5"/>
        <line x1="${A1[0]}" y1="${A1[1]}" x2="${C1[0]}" y2="${C1[1]}" stroke="rgba(35,40,55,0.55)" stroke-width="1.4"/>
        <line x1="${B1[0]}" y1="${B1[1]}" x2="${C1[0]}" y2="${C1[1]}" stroke="rgba(35,40,55,0.58)" stroke-width="1.5"/>
        <!-- 深度棱线（前→后） -->
        <line x1="${A1[0]}" y1="${A1[1]}" x2="${A2[0]}" y2="${A2[1]}" stroke="rgba(35,40,55,0.5)" stroke-width="1.2"/>
        <line x1="${B1[0]}" y1="${B1[1]}" x2="${B2[0]}" y2="${B2[1]}" stroke="rgba(35,40,55,0.45)" stroke-width="1.2"/>
        <line x1="${C1[0]}" y1="${C1[1]}" x2="${C2[0]}" y2="${C2[1]}" stroke="rgba(35,40,55,0.5)" stroke-width="1.2"/>
        <!-- 后三角可见棱线 -->
        <line x1="${A2[0]}" y1="${A2[1]}" x2="${C2[0]}" y2="${C2[1]}" stroke="rgba(35,40,55,0.3)" stroke-width="1"/>
        <line x1="${B2[0]}" y1="${B2[1]}" x2="${C2[0]}" y2="${C2[1]}" stroke="rgba(35,40,55,0.28)" stroke-width="1"/>

        <!-- 出射点光晕 -->
        <circle cx="${exit[0]}" cy="${exit[1]}" r="28" fill="url(#pf-exit)" filter="url(#pf-blur)"/>
        <circle cx="${exit[0]}" cy="${exit[1]}" r="6" fill="rgba(255,255,255,0.85)" filter="url(#pf-blur-sm)"/>

        <!-- 折射彩色光束（从出射点向右扇形展开） -->
        <g class="${pulseCls}">
          ${beam('r',-32)}
          ${beam('o',-19)}
          ${beam('y',-6.5)}
          ${beam('g',6.5)}
          ${beam('b',19)}
          ${beam('p',32)}
        </g>
      </g>
    </svg>`;

    function beamGrad(id, rgb){
      return `
        <linearGradient id="pf-bm-${id}" x1="0" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stop-color="rgba(${rgb},0.7)"/>
          <stop offset="30%" stop-color="rgba(${rgb},0.35)"/>
          <stop offset="100%" stop-color="rgba(${rgb},0)"/>
        </linearGradient>`;
    }
    function beam(id, deg){
      const ex = exit[0], ey = exit[1];
      return `
        <g transform="rotate(${deg}, ${ex}, ${ey})">
          <ellipse cx="${ex+95}" cy="${ey}" rx="100" ry="16" fill="url(#pf-bm-${id})" filter="url(#pf-blur)" opacity="0.5"/>
          <ellipse cx="${ex+90}" cy="${ey}" rx="95" ry="6" fill="url(#pf-bm-${id})" filter="url(#pf-blur-sm)" opacity="0.75"/>
          <ellipse cx="${ex+85}" cy="${ey}" rx="85" ry="2" fill="url(#pf-bm-${id})" opacity="0.95"/>
        </g>`;
    }
  }

  /* ---------------- 视图路由 ---------------- */
  function showView(name){
    state.currentView = name;
    VIEWS.forEach(v => {
      const el = $('view-' + v);
      if(v === name) el.classList.add('active');
      else el.classList.remove('active');
    });
    // 顶栏：除输入页外都显示
    const showTop = name !== 'input' && name !== 'loading';
    $('topbar').classList.toggle('show', showTop);
    // 进度条
    const progMap = {input:5, ask:18, loading:35, tree:55, detail:75, summary:100};
    $('progress').style.width = progMap[name] + '%';
    // 滚动复位
    const view = $('view-' + name);
    if(view) view.scrollTop = 0;
  }

  /* ---------------- 数据源 dispatcher ---------------- */
  // 体验模式：始终用 MockAPI；正式模式：配了 key 才用 RealAPI
  const API = {
    askUserInfo: (d, profiles) => isUsingRealAI()
      ? PrismAI.askUserInfo(d, profiles)
      : MockAPI.askUserInfo(d, profiles),
    analyze: (d, bg) => isUsingRealAI() ? PrismAI.analyze(d, bg) : MockAPI.analyze(d),
    branchDetail: (d, name, bg) => isUsingRealAI() ? PrismAI.branchDetail(d, name, bg) : MockAPI.branchDetail(d, name),
    askPerspective: (d, name, role, bg) => isUsingRealAI()
      ? PrismAI.askPerspective(d, name, role, bg)
      : MockAPI.askPerspective(d, name, role),
    summary: (d, bg) => isUsingRealAI()
      ? PrismAI.summary(d, state.branches.map(b => b.name), bg)
      : MockAPI.summary(d)
  };

  /* ---------------- 文本工具 ---------------- */
  function escapeHTML(s){
    return String(s).replace(/[&<>"']/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[c]));
  }
  // SVG 文本按字数断行
  function wrapText(text, perLine){
    const lines = [];
    for(let i = 0; i < text.length; i += perLine){
      lines.push(text.slice(i, i + perLine));
    }
    return lines;
  }
  function truncate(s, n){
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /* ---------------- 输入页 ---------------- */
  function initInput(){
    const input = $('decisionInput');
    const startBtn = $('startBtn');
    const charCount = $('charCount');

    function syncBtn(){
      const v = input.dataset.text || '';
      startBtn.disabled = !v;
      charCount.textContent = v ? '已选择预设场景' : '体验版仅支持预设场景';
    }

    document.querySelectorAll('.example-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        // 取消之前的选中
        document.querySelectorAll('.example-chip').forEach(c => c.classList.remove('selected'));
        chip.classList.add('selected');
        input.dataset.text = chip.dataset.text;
        input.dataset.bg = chip.dataset.bg || '';
        input.textContent = chip.dataset.text;
        input.classList.add('selected');
        syncBtn();
      });
    });

    startBtn.addEventListener('click', startAnalysis);
    syncBtn();

    $('prismBg').innerHTML = prismSVG({animated:false});
  }

  /* ---------------- 主流程：开始拆解（两阶段信息收集） ---------------- */
  // 阶段 1：选择已有档案（可选）→ 阶段 2：AI 基于档案上下文提问 + 自由补充
  // 体验模式下，若决策匹配预设场景，直接用预设背景，跳过 ask
  const PRESET_SCENARIOS = {
    '要不要辞职创业': '30岁，男，在某互联网大厂做产品经理5年。考虑做AI方向创业，有合伙人。可支配资金约80万，单身，父母健康。',
    '要不要离开北京回老家': '28岁，女，在北京做设计师3年。老家在二线城市，回老家可进体制内。有男友在北京，父母希望她回去。',
    '要不要和对方分手': '26岁，女，和男友在一起4年。近期矛盾增多，主要在消费观和未来规划上。男友想结婚，她犹豫。'
  };

  async function startAnalysis(){
    const decision = $('decisionInput').dataset.text || '';
    if(!decision) return;
    const presetBg = $('decisionInput').dataset.bg || '';
    state.decision = decision;
    state.selectedProfileId = null;
    state.profileEdited = false;
    state.askQuestions = [];
    Object.keys(askAnswers).forEach(k => delete askAnswers[k]);
    $('decisionTag').textContent = '“' + truncate(decision, 24) + '”';

    // 体验模式 + 匹配预设场景：进入 ask 阶段（用预设问题），不跳过
    if(demoMode && (presetBg || PRESET_SCENARIOS[decision])){
      state.background = presetBg || PRESET_SCENARIOS[decision];
      // 不再跳过 ask，让用户体验完整流程
    }

    showView('ask');
    setTint(NEUTRAL_TINT, 0.05);
    $('askDecisionText').textContent = decision;

    const profiles = loadProfiles();
    if(profiles.length > 0){
      enterAskPhase1();
    } else {
      enterAskPhase2('');
    }
  }

  // 阶段 1：档案选择
  function enterAskPhase1(){
    state.askPhase = 1;
    $('askIntro').textContent = '选择一个已保存的身份（可选），或直接让 AI 了解你';
    $('askQuestions').innerHTML = '';
    $('askSupplement').style.display = 'none';
    renderProfileChips();
    // 按钮变为"让 AI 了解我"
    const btn = $('askStart');
    btn.querySelector('span').textContent = '让 AI 了解我';
    btn.disabled = false;
  }

  // 阶段 2：AI 提问（传入选中档案的 content 作为上下文）
  async function enterAskPhase2(profileContent){
    state.askPhase = 2;
    $('askIntro').textContent = '正在思考需要了解你什么…';
    $('askQuestions').innerHTML = '<div class="loading-dots" style="justify-content:flex-start"><span></span><span></span><span></span></div>';
    $('askSupplement').style.display = 'none';
    // 阶段 2 禁用按钮，等 AI 返回
    const btn = $('askStart');
    btn.querySelector('span').textContent = '开始折射';
    btn.disabled = true;

    try{
      const res = await API.askUserInfo(state.decision, profileContent);
      state.askQuestions = res.questions;
      $('askIntro').textContent = res.intro;
      renderAskQuestions(res.questions);
      // 显示自由补充框
      $('askSupplement').style.display = '';
      $('askSupplementInput').value = '';
      btn.disabled = false;
    }catch(err){
      console.error(err);
      $('askIntro').textContent = '暂时无法获取问题，可以直接跳过开始折射。';
      $('askQuestions').innerHTML = '';
      $('askSupplement').style.display = 'none';
      btn.disabled = false;
    }
  }

  /* ---------------- 身份档案系统（localStorage） ---------------- */
  const PROFILES_KEY = 'prism_profiles';
  function loadProfiles(){
    try{
      const raw = localStorage.getItem(PROFILES_KEY);
      return raw ? JSON.parse(raw) : [];
    }catch(e){ return []; }
  }
  function saveProfiles(profiles){
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  }
  function genId(){
    return 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2,7);
  }
  function upsertProfile(profile){
    // 有 id 则更新，无 id 则新建
    const profiles = loadProfiles();
    if(profile.id){
      const idx = profiles.findIndex(p => p.id === profile.id);
      if(idx >= 0) profiles[idx] = profile;
      else profiles.push(profile);
    } else {
      profile.id = genId();
      profile.createdAt = new Date().toISOString();
      profiles.push(profile);
    }
    profile.updatedAt = new Date().toISOString();
    saveProfiles(profiles);
    return profile;
  }
  function deleteProfile(id){
    const profiles = loadProfiles().filter(p => p.id !== id);
    saveProfiles(profiles);
  }

  /* ---------------- 信息收集视图渲染（多题型） ---------------- */
  function renderAskQuestions(questions){
    $('askQuestions').innerHTML = questions.map((q, i) => {
      const type = q.type || 'fill';
      let body = '';
      if(type === 'choice'){
        const opts = q.options || [];
        const allowCustom = q.allowCustom !== false;
        body = `<div class="ask-options" data-qidx="${i}">
          ${opts.map((o, oi) => `
            <button class="ask-option" data-qidx="${i}" data-val="${escapeHTML(o)}">${escapeHTML(o)}</button>
          `).join('')}
        </div>`;
        if(allowCustom){
          body += `<div class="ask-custom-wrap" data-qidx="${i}">
            <input type="text" class="ask-custom-input" data-qidx="${i}" maxlength="60" placeholder="其他（自定义）…">
          </div>`;
        }
      } else if(type === 'slider'){
        const min = q.min ?? 0, max = q.max ?? 100, step = q.step ?? 1, unit = q.unit || '';
        const labels = q.labels || {};
        body = `<div class="ask-slider-wrap" data-qidx="${i}">
          <div class="ask-slider-value">
            <span class="ask-slider-num" data-qidx="${i}">${min}</span><span class="ask-slider-unit">${escapeHTML(unit)}</span>
            <input type="number" class="ask-slider-custom" data-qidx="${i}" min="${min}" step="${step}" value="${min}" placeholder="精确值">
          </div>
          <input type="range" class="ask-slider" data-qidx="${i}" min="${min}" max="${max}" step="${step}" value="${min}">
          <div class="ask-slider-labels">
            ${Object.keys(labels).sort((a,b)=>Number(a)-Number(b)).map(k => `
              <span class="ask-slider-tick" style="left:${(Number(k)-min)/(max-min)*100}%">${escapeHTML(String(labels[k]))}</span>
            `).join('')}
          </div>
        </div>`;
      } else {
        body = `<textarea class="ask-question-input" data-qidx="${i}" data-type="fill" rows="2" maxlength="200"
          placeholder="${escapeHTML(q.placeholder || '请输入…')}"></textarea>`;
      }
      return `<div class="ask-question" data-qidx="${i}" data-type="${type}">
        <div class="ask-question-label">
          <span class="ask-question-num">Q${i+1}</span>
          <span>${escapeHTML(q.q)}</span>
        </div>
        ${body}
      </div>`;
    }).join('');

    // 绑定交互
    bindAskQuestionEvents();
  }

  function bindAskQuestionEvents(){
    // 选择题
    $('askQuestions').querySelectorAll('.ask-option').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.qidx;
        const val = btn.dataset.val;
        const wrap = btn.closest('.ask-options');
        wrap.querySelectorAll('.ask-option').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        // 清掉同题的自定义输入
        const customInp = $('askQuestions').querySelector(`.ask-custom-input[data-qidx="${idx}"]`);
        if(customInp) customInp.value = '';
        // 记录答案
        setAskAnswer(idx, val, 'choice');
      });
    });
    // 自定义输入（选择题的"其他"）
    $('askQuestions').querySelectorAll('.ask-custom-input').forEach(inp => {
      inp.addEventListener('input', () => {
        const idx = inp.dataset.qidx;
        const val = inp.value.trim();
        if(val){
          // 取消选中所有选项
          const wrap = $('askQuestions').querySelector(`.ask-options[data-qidx="${idx}"]`);
          if(wrap) wrap.querySelectorAll('.ask-option').forEach(b => b.classList.remove('selected'));
          setAskAnswer(idx, val, 'custom');
        } else {
          // 清空则删除答案
          setAskAnswer(idx, '', '');
        }
      });
    });
    // 滑动条
    $('askQuestions').querySelectorAll('.ask-slider').forEach(slider => {
      slider.addEventListener('input', () => {
        const idx = slider.dataset.qidx;
        const val = slider.value;
        const numEl = $('askQuestions').querySelector(`.ask-slider-num[data-qidx="${idx}"]`);
        const customInp = $('askQuestions').querySelector(`.ask-slider-custom[data-qidx="${idx}"]`);
        if(numEl) numEl.textContent = val;
        if(customInp) customInp.value = val;
        setAskAnswer(idx, val, 'slider');
      });
    });
    // 滑动条自定义输入框（双向联动）
    // 自定义输入框可超出 slider 的 max（如积蓄上亿），slider 停在端点但保留真实值
    $('askQuestions').querySelectorAll('.ask-slider-custom').forEach(inp => {
      inp.addEventListener('input', () => {
        const idx = inp.dataset.qidx;
        let val = inp.value.trim();
        const slider = $('askQuestions').querySelector(`.ask-slider[data-qidx="${idx}"]`);
        const numEl = $('askQuestions').querySelector(`.ask-slider-num[data-qidx="${idx}"]`);
        const q = state.askQuestions[idx] || {};
        const min = q.min ?? 0, max = q.max ?? 100;
        if(val === ''){ setAskAnswer(idx, '', 'slider'); return; }
        let n = Number(val);
        if(isNaN(n)) return;
        // 滑动条 clamp 到 [min, max]，但自定义值不限制上限
        if(slider){
          slider.value = Math.max(min, Math.min(max, n));
        }
        // 显示真实值（可能超过 max）
        if(numEl) numEl.textContent = n;
        setAskAnswer(idx, String(n), 'slider');
      });
    });
    // 填空题
    $('askQuestions').querySelectorAll('.ask-question-input').forEach(inp => {
      inp.addEventListener('input', () => {
        setAskAnswer(inp.dataset.qidx, inp.value, 'fill');
      });
    });
  }

  // 收集答案的临时存储
  const askAnswers = {};
  function setAskAnswer(idx, value, type){
    askAnswers[idx] = {value, type};
    state.profileEdited = true;
  }

  function renderProfileChips(){
    const profiles = loadProfiles();
    const list = $('askProfilesList');
    if(profiles.length === 0){
      $('askProfiles').style.display = 'none';
      return;
    }
    $('askProfiles').style.display = '';
    list.innerHTML = profiles.map(p => `
      <div class="profile-chip ${state.selectedProfileId === p.id ? 'active' : ''}" data-id="${p.id}">
        <span class="profile-chip-name">${escapeHTML(p.name)}</span>
        <span class="profile-chip-preview">${escapeHTML(p.content)}</span>
        <span class="profile-chip-delete" data-del="${p.id}" title="删除">×</span>
      </div>`).join('');

    // 点击选择档案
    list.querySelectorAll('.profile-chip').forEach(chip => {
      chip.addEventListener('click', e => {
        if(e.target.dataset.del) return; // 点删除按钮不触发选择
        selectProfile(chip.dataset.id);
      });
    });
    // 删除
    list.querySelectorAll('.profile-chip-delete').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const id = btn.dataset.del;
        deleteProfile(id);
        if(state.selectedProfileId === id) state.selectedProfileId = null;
        renderProfileChips();
      });
    });
  }

  // 选择/取消选择档案（toggle）。档案内容作为上下文传给 AI，不机械填回答案。
  function selectProfile(id){
    if(state.selectedProfileId === id){
      // 再次点击取消选中
      state.selectedProfileId = null;
    } else {
      state.selectedProfileId = id;
    }
    renderProfileChips();
  }

  // 获取当前选中档案的 content 文本
  function getSelectedProfileContent(){
    if(!state.selectedProfileId) return '';
    const p = loadProfiles().find(x => x.id === state.selectedProfileId);
    return p ? (p.content || '') : '';
  }

  // 收集当前问题答案 + 自由补充，拼成 background 文本
  function collectBackground(){
    const questions = state.askQuestions;
    const parts = [];
    // 选中的档案已有信息（作为基础上下文）
    const profileContent = getSelectedProfileContent();
    if(profileContent) parts.push(profileContent);
    // 本次 AI 提问的答案
    questions.forEach((q, i) => {
      const ans = askAnswers[i];
      if(ans && ans.value && String(ans.value).trim()){
        parts.push((q.q || '') + '：' + String(ans.value).trim());
      }
    });
    // 自由补充
    const supp = $('askSupplementInput');
    if(supp){
      const sv = supp.value.trim();
      if(sv) parts.push('补充信息：' + sv);
    }
    return parts.join('\n');
  }

  /* ---------------- 信息收集视图：按钮绑定 ---------------- */
  function initAskView(){
    // 跳过：直接折射，不带背景
    $('askSkip').onclick = () => {
      state.background = '';
      state.selectedProfileId = null;
      doRefract();
    };
    // 主按钮：阶段 1 → 进入阶段 2；阶段 2 → 开始折射
    $('askStart').onclick = async () => {
      if(state.askPhase === 1){
        // 阶段 1 → 阶段 2：带着选中档案内容去问 AI
        const profileContent = getSelectedProfileContent();
        await enterAskPhase2(profileContent);
      } else if(state.askPhase === 2){
        // 阶段 2 → 折射
        const background = collectBackground();
        state.background = background;
        // 同步/保存档案
        if(state.selectedProfileId){
          // 选了档案：把新问答追加到档案 content
          if(state.profileEdited && background){
            const profiles = loadProfiles();
            const p = profiles.find(x => x.id === state.selectedProfileId);
            if(p){
              // 用本次收集的完整 background 更新（已含原档案内容 + 新问答）
              p.content = background;
              upsertProfile(p);
            }
          }
        } else if(background){
          // 没选档案但有信息：提示保存
          const name = await promptSaveProfile();
          if(name){
            upsertProfile({ name, content: background });
          }
        }
        doRefract();
      }
    };

    // 保存档案浮层
    $('saveProfileClose').onclick = () => closeSaveProfile();
    $('saveProfileCancel').onclick = () => closeSaveProfile(false);
    $('saveProfileOverlay').addEventListener('click', e => {
      if(e.target === $('saveProfileOverlay')) closeSaveProfile(false);
    });
  }

  // 弹出保存档案浮层，返回 Promise<string|null>（档案名）
  let _saveProfileResolve = null;
  function promptSaveProfile(){
    return new Promise(resolve => {
      _saveProfileResolve = resolve;
      $('saveProfileName').value = '';
      $('saveProfileOverlay').classList.add('show');
      setTimeout(() => $('saveProfileName').focus(), 100);
    });
  }
  function closeSaveProfile(confirmed){
    $('saveProfileOverlay').classList.remove('show');
    if(_saveProfileResolve){
      const name = confirmed ? $('saveProfileName').value.trim() : null;
      _saveProfileResolve(name && name.length > 0 ? name : null);
      _saveProfileResolve = null;
    }
  }

  // 初始化保存确认按钮（在 init 中调用一次）
  function initSaveProfileBtn(){
    $('saveProfileConfirm').onclick = () => {
      if($('saveProfileName').value.trim()) closeSaveProfile(true);
    };
    $('saveProfileName').addEventListener('keydown', e => {
      if(e.key === 'Enter' && $('saveProfileName').value.trim()) closeSaveProfile(true);
    });
  }

  /* ---------------- 真正开始折射（加载页 → 决策树） ---------------- */
  async function doRefract(){
    showView('loading');
    $('loadingPrism').innerHTML = prismSVG({animated:true});

    const usingReal = isUsingRealAI();
    const subs = usingReal ? [
      '一束白光，正在分裂成多条平行的可能…',
      'AI 正在折射每一条选择分支…',
      '正在生成平行时间线，这可能需要十几秒…'
    ] : [
      '一束白光，正在分裂成多条平行的可能…',
      '正在折射每一条选择分支…',
      '平行时间线正在生成…'
    ];
    let si = 0;
    const subEl = $('loadingSub');
    const subTimer = setInterval(() => {
      si = (si + 1) % subs.length;
      subEl.style.opacity = 0;
      setTimeout(() => { subEl.textContent = subs[si]; subEl.style.opacity = 1; }, 280);
    }, 1400);

    try{
      const res = await API.analyze(state.decision, state.background);
      clearInterval(subTimer);
      state.branches = res.branches;
      const palette = ['255,59,59','255,140,26','255,214,10','52,199,89','0,122,255','175,82,222'];
      state.branchColors = {};
      const n = state.branches.length;
      state.branches.forEach((b, i) => {
        const idx = n > 1 ? Math.round(i * (palette.length - 1) / (n - 1)) : 0;
        state.branchColors[b.name] = palette[idx];
      });

      renderTree();
      showView('tree');
      setTint(NEUTRAL_TINT, 0.05);
    }catch(err){
      clearInterval(subTimer);
      const msg = (err && err.message) ? err.message : String(err);
      let hint = '折射出了点问题，请重试。';
      if(/Failed to fetch|NetworkError|CORS/i.test(msg)){
        hint = '网络请求失败——可能是 API 地址不支持浏览器直连（CORS），或地址/Key 有误。请检查左下角配置。';
      } else if(/401|403|Unauthorized/i.test(msg)){
        hint = 'API Key 无效或无权限，请检查左下角配置。';
      } else if(/解析失败/i.test(msg)){
        hint = 'AI 返回内容无法解析，请重试或换一个模型。';
      } else if(msg){
        hint = '折射失败：' + msg.slice(0,100);
      }
      subEl.textContent = hint;
      console.error(err);
    }
  }

  /* ---------------- 决策树渲染（上下布局：问题在顶部，分支在下方） ---------------- */
  function renderTree(){
    const canvas = $('treeCanvas');
    const branches = state.branches;
    const n = branches.length;

    // 上下布局：根节点在顶部居中，分支在下方水平排列
    const W = 860;
    const rootX = W / 2, rootY = 80, rootR = 56;
    const branchY = 270, branchR = 46;
    // 分支水平分布
    const branchXs = branches.map((_, i) => {
      const gap = 240;
      const start = W/2 - ((n-1) * gap) / 2;
      return start + i * gap;
    });

    let svg = `<svg viewBox="0 0 ${W} 420" xmlns="http://www.w3.org/2000/svg">`;

    // 连线（从根节点底部到分支节点顶部，贝塞尔曲线）
    branches.forEach((b, i) => {
      const rgb = state.branchColors[b.name];
      const x1 = rootX, y1 = rootY + rootR;
      const x2 = branchXs[i], y2 = branchY - branchR;
      const my = (y1 + y2) / 2;
      svg += `<path class="tree-link" data-branch="${escapeHTML(b.name)}"
        d="M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}"
        stroke="rgba(${rgb},0.65)" />`;
    });

    // 根节点（顶部）—— 圆内显示决策原文（换行），不再单独显示"决定"标签
    const decLines = wrapText(state.decision, 6);
    const decLineH = 18;
    const decStartY = rootY - (decLines.length - 1) * decLineH / 2 + 5;
    svg += `<g>
      <circle class="node-root-circle" cx="${rootX}" cy="${rootY}" r="${rootR}"/>
      ${decLines.map((line, i) =>
        `<text class="node-root-label" x="${rootX}" y="${decStartY + i * decLineH}">${escapeHTML(line)}</text>`
      ).join('')}
    </g>`;

    // 分支节点（下方）—— 圆内显示分支名，圆下方完整显示 desc（不截断）
    branches.forEach((b, i) => {
      const rgb = state.branchColors[b.name];
      const bx = branchXs[i];
      // desc 按字数换行，完整显示
      const descLines = wrapText(b.desc || '', 10);
      const descStartY = branchY + branchR + 22;
      svg += `<g class="node-branch" data-branch="${escapeHTML(b.name)}" style="cursor:pointer">
        <circle class="node-branch-circle" cx="${bx}" cy="${branchY}" r="${branchR}"
          stroke="rgb(${rgb})" style="color:rgb(${rgb})"/>
        <text class="node-branch-label" x="${bx}" y="${branchY + 5}" fill="rgb(${rgb})">${escapeHTML(b.name)}</text>
        ${descLines.map((line, di) =>
          `<text class="node-branch-desc" x="${bx}" y="${descStartY + di * 16}">${escapeHTML(line)}</text>`
        ).join('')}
      </g>`;
    });

    svg += `</svg>`;
    canvas.innerHTML = svg;

    // 分支数
    $('branchCount').textContent = n;

    // 点击分支（SVG 节点可点）
    canvas.querySelectorAll('.node-branch').forEach(g => {
      g.addEventListener('click', () => openBranch(g.dataset.branch));
    });

    // 汇总按钮
    $('summaryBtn').onclick = openSummary;

    // 自定义分支按钮
    $('addBranchBtn').onclick = openAddBranch;
  }

  /* ---------------- 自定义分支 ---------------- */
  function openAddBranch(){
    $('customBranchName').value = '';
    $('customBranchDesc').value = '';
    $('customBranchAdd').disabled = true;
    $('addBranchOverlay').classList.add('show');
    setTimeout(() => $('customBranchName').focus(), 100);
  }
  function closeAddBranch(){
    $('addBranchOverlay').classList.remove('show');
  }

  function initAddBranch(){
    $('addBranchClose').onclick = closeAddBranch;
    $('customBranchCancel').onclick = closeAddBranch;
    $('addBranchOverlay').addEventListener('click', e => {
      if(e.target === $('addBranchOverlay')) closeAddBranch();
    });
    // 输入时启用按钮
    const syncAddBtn = () => {
      $('customBranchAdd').disabled = !$('customBranchName').value.trim();
    };
    $('customBranchName').addEventListener('input', syncAddBtn);
    $('customBranchDesc').addEventListener('input', syncAddBtn);

    $('customBranchAdd').onclick = async () => {
      const name = $('customBranchName').value.trim();
      const desc = $('customBranchDesc').value.trim() || '用户自定义的分支';
      if(!name) return;
      // 重名检查
      if(state.branches.some(b => b.name === name)){
        alert('已存在同名分支，请换个名字');
        return;
      }
      closeAddBranch();
      await addCustomBranch(name, desc);
    };
  }

  async function addCustomBranch(name, desc){
    // 加入 state.branches 并重新分配颜色、重渲染树
    state.branches.push({name, desc});
    // 重新分配颜色（保持原有分支颜色不变，新分支取下一个色）
    const palette = ['255,59,59','255,140,26','255,214,10','52,199,89','0,122,255','175,82,222'];
    const usedCount = state.branches.length - 1;
    // 简单：按当前数量从调色板取一个未用色，或循环
    const usedColors = new Set(Object.values(state.branchColors));
    let newColor = palette.find(c => !usedColors.has(c)) || palette[usedCount % palette.length];
    state.branchColors[name] = newColor;

    // 清掉旧的 summary（分支变了，需要重新生成）
    state.summary = null;

    renderTree();
    // 提示用户：新分支已加入，可以点击查看
    // 同时若用的是真实 AI，可在点击时才生成详情（懒加载，已在 openBranch 中处理）
  }

  /* ---------------- 分支详情 ---------------- */
  // in-flight 请求缓存：避免退出再进时重复发起请求
  const branchDetailPromises = {};
  // 请求 token：防止过期请求的渲染覆盖当前页面
  let branchDetailToken = 0;

  async function openBranch(name){
    state.currentBranch = name;
    const myToken = ++branchDetailToken;
    showView('detail');
    const rgb = state.branchColors[name] || NEUTRAL_TINT;
    setTint(rgb, 0.07);

    // 先占位
    $('detailContent').innerHTML = `
      <div class="detail-hero">
        <div class="eyebrow"><span class="eyebrow-line"></span>BRANCH · 平行时间线</div>
        <h2 class="detail-branch-name">${escapeHTML(name)}</h2>
        <div class="detail-branch-colorbar"></div>
        <p class="detail-branch-desc">正在折射这条路径…</p>
      </div>`;

    try{
      let detail = state.branchDetail[name];
      if(!detail){
        // 复用进行中的请求，不重复发起
        if(!branchDetailPromises[name]){
          branchDetailPromises[name] = API.branchDetail(state.decision, name, state.background);
        }
        detail = await branchDetailPromises[name];
        state.branchDetail[name] = detail;
        delete branchDetailPromises[name];
      }
      // token 校验：如果用户已退出或切换到其他分支，不渲染
      if(myToken !== branchDetailToken || state.currentBranch !== name) return;
      renderDetail(name, detail);
    }catch(err){
      console.error(err);
      delete branchDetailPromises[name];
      if(myToken !== branchDetailToken || state.currentBranch !== name) return;
      $('detailContent').innerHTML = `<p class="loading-sub">这条时间线折射失败，请返回重试。</p>`;
    }
  }

  function renderDetail(name, d){
    const sc = (d.scenarios) || {};
    const best = sc.best || {};
    const neutral = sc.neutral || {};
    const worst = sc.worst || {};
    const stakeholders = d.stakeholders || [];

    // 构建行列表：每行有 label + best/neutral/worst 三栏内容
    const rows = [];

    // 维度行
    const dimDefs = [
      {key:'relationships', label:'人际关系', en:'Relationships'},
      {key:'career', label:'工作发展', en:'Career'},
      {key:'finance', label:'财务状况', en:'Finance'}
    ];
    dimDefs.forEach(dm => {
      rows.push({
        num: String(rows.length + 1).padStart(2,'0'),
        label: dm.label, en: dm.en,
        type: 'text',
        best: (best.dimensions || {})[dm.key] || '',
        neutral: (neutral.dimensions || {})[dm.key] || '',
        worst: (worst.dimensions || {})[dm.key] || ''
      });
    });

    // 1年后的你（timeline）
    rows.push({
      num: String(rows.length + 1).padStart(2,'0'),
      label: '1年后的你', en: '1 Year Later',
      type: 'timeline',
      best: best.timeline || {},
      neutral: neutral.timeline || {},
      worst: worst.timeline || {}
    });

    // 10年后的你（futureSelf）
    rows.push({
      num: String(rows.length + 1).padStart(2,'0'),
      label: '10年后的你', en: '10 Years Later',
      type: 'text',
      best: best.futureSelf || '',
      neutral: neutral.futureSelf || '',
      worst: worst.futureSelf || ''
    });

    // 每个其他当事人
    stakeholders.forEach(s => {
      rows.push({
        num: String(rows.length + 1).padStart(2,'0'),
        label: s.role, en: 'Perspective',
        type: 'text',
        best: s.best || '',
        neutral: s.neutral || '',
        worst: s.worst || ''
      });
    });

    // 渲染单个 cell
    function renderCell(content, type, stateClass){
      if(type === 'timeline'){
        const t = content || {};
        return `<div class="triptych-cell-inner">
          ${t.narrative ? `<div class="triptych-narrative">${escapeHTML(t.narrative)}</div>` : ''}
          ${(t.gains || t.losses || t.surprises) ? `<div class="triptych-tags">
            ${t.gains ? `<span class="tag gain"><span class="tag-label">得到</span><span class="tag-value">${escapeHTML(t.gains)}</span></span>` : ''}
            ${t.losses ? `<span class="tag loss"><span class="tag-label">失去</span><span class="tag-value">${escapeHTML(t.losses)}</span></span>` : ''}
            ${t.surprises ? `<span class="tag surprise"><span class="tag-label">意外</span><span class="tag-value">${escapeHTML(t.surprises)}</span></span>` : ''}
          </div>` : ''}
        </div>`;
      }
      return `<div class="triptych-cell-inner"><div class="triptych-text">${escapeHTML(content || '')}</div></div>`;
    }

    const html = `
      <div class="detail-hero reveal-up visible">
        <div class="eyebrow"><span class="eyebrow-line"></span>BRANCH · 平行时间线</div>
        <h2 class="detail-branch-name">${escapeHTML(name)}</h2>
        <div class="detail-branch-colorbar"></div>
        <p class="detail-branch-desc">${escapeHTML(state.branches.find(b=>b.name===name)?.desc || '')}</p>
      </div>

      <!-- 三栏表头（sticky） -->
      <div class="triptych-header">
        <div class="triptych-col-header best">
          <span class="triptych-col-tag">BEST</span>
          <span class="triptych-col-label">最好</span>
        </div>
        <div class="triptych-col-header neutral">
          <span class="triptych-col-tag">NEUTRAL</span>
          <span class="triptych-col-label">一般</span>
        </div>
        <div class="triptych-col-header worst">
          <span class="triptych-col-tag">WORST</span>
          <span class="triptych-col-label">最坏</span>
        </div>
      </div>

      <!-- 每行：label + 三栏内容 -->
      ${rows.map(row => `
        <div class="triptych-row reveal-up visible">
          <div class="triptych-row-label">
            <span class="triptych-row-num">${row.num}</span>
            <span class="triptych-row-name">${escapeHTML(row.label)}</span>
            <span class="triptych-row-en">${escapeHTML(row.en)}</span>
          </div>
          <div class="triptych-row-cells">
            <div class="triptych-cell best">${renderCell(row.best, row.type)}</div>
            <div class="triptych-cell neutral">${renderCell(row.neutral, row.type)}</div>
            <div class="triptych-cell worst">${renderCell(row.worst, row.type)}</div>
          </div>
        </div>
      `).join('')}

      <!-- 添加视角按钮 -->
      <div class="triptych-add-persp">
        <button class="btn-secondary" id="perspAddBtn">
          <span class="add-plus">+</span>
          <span>添加视角</span>
        </button>
      </div>
    `;
    $('detailContent').innerHTML = html;

    // 添加自定义视角
    $('perspAddBtn').onclick = openAddPerspective;

    // 返回
    $('detailBack').onclick = () => {
      showView('tree');
      setTint(NEUTRAL_TINT, 0.05);
    };
  }

  /* ---------------- 添加自定义视角 ---------------- */
  function openAddPerspective(){
    $('addPerspName').value = '';
    $('addPerspOverlay').classList.add('show');
    setTimeout(() => $('addPerspName').focus(), 100);
  }
  function closeAddPerspective(){
    $('addPerspOverlay').classList.remove('show');
  }

  function initAddPerspective(){
    $('addPerspClose').onclick = closeAddPerspective;
    $('addPerspCancel').onclick = closeAddPerspective;
    $('addPerspOverlay').addEventListener('click', e => {
      if(e.target === $('addPerspOverlay')) closeAddPerspective();
    });
    $('addPerspName').addEventListener('input', () => {
      $('addPerspAdd').disabled = !$('addPerspName').value.trim();
    });
    $('addPerspAdd').onclick = async () => {
      const role = $('addPerspName').value.trim();
      if(!role) return;
      closeAddPerspective();
      // 在详情页底部显示加载提示
      const addBtn = $('perspAddBtn');
      if(addBtn){
        addBtn.disabled = true;
        addBtn.innerHTML = '<span>正在模拟 ' + escapeHTML(role) + ' 的视角…</span>';
      }
      try{
        const res = await API.askPerspective(state.decision, state.currentBranch, role, state.background);
        // 存入 detail
        const detail = state.branchDetail[state.currentBranch];
        if(detail){
          if(!Array.isArray(detail.stakeholders)) detail.stakeholders = [];
          detail.stakeholders.push(res);
        }
        // 重新渲染详情页
        renderDetail(state.currentBranch, detail);
      }catch(err){
        console.error(err);
        if(addBtn){
          addBtn.disabled = false;
          addBtn.innerHTML = '<span class="add-plus">+</span><span>添加视角（失败，重试）</span>';
        }
      }
    };
  }

  /* ---------------- 汇总对比 ---------------- */
  async function openSummary(){
    showView('summary');
    setTint(NEUTRAL_TINT, 0.05);

    try{
      if(!state.summary){
        state.summary = await API.summary(state.decision, state.background);
      }
      const s = state.summary;
      const bestColor = state.branchColors[s.best.branch] || '52,199,89';
      const worstColor = state.branchColors[s.worst.branch] || '255,59,59';

      $('compareCards').innerHTML = `
        <div class="compare-card best reveal-up visible">
          <div class="compare-tag">BEST · 最理想的可能</div>
          <div class="compare-branch">${escapeHTML(s.best.branch)}</div>
          <div class="compare-reason">${escapeHTML(s.best.reason)}</div>
          <div class="compare-key">
            <span class="compare-key-label">关键洞察</span>
            ${escapeHTML(s.best.key)}
          </div>
        </div>
        <div class="compare-card worst reveal-up visible">
          <div class="compare-tag">WORST · 最具挑战的可能</div>
          <div class="compare-branch">${escapeHTML(s.worst.branch)}</div>
          <div class="compare-reason">${escapeHTML(s.worst.reason)}</div>
          <div class="compare-key">
            <span class="compare-key-label">关键风险</span>
            ${escapeHTML(s.worst.key)}
          </div>
        </div>`;

    }catch(err){
      console.error(err);
      $('compareCards').innerHTML = `<p class="loading-sub">汇总折射失败，请返回重试。</p>`;
    }
  }

  /* ---------------- 重新开始 ---------------- */
  function restart(){
    state.decision = '';
    state.background = '';
    state.branches = [];
    state.branchColors = {};
    state.branchDetail = {};
    Object.keys(branchDetailPromises).forEach(k => delete branchDetailPromises[k]);
    branchDetailToken++;
    state.currentBranch = null;
    state.summary = null;
    state.currentPerspective = '当事人';
    state.askQuestions = [];
    state.askPhase = 0;
    state.selectedProfileId = null;
    state.profileEdited = false;
    $('decisionInput').value = '';
    $('decisionInput').dataset.text = '';
    $('decisionInput').dataset.bg = '';
    $('decisionInput').textContent = '从下方预设场景中选择一个开始';
    $('decisionInput').classList.remove('selected');
    document.querySelectorAll('.example-chip').forEach(c => c.classList.remove('selected'));
    $('charCount').textContent = '0 / 60';
    $('startBtn').disabled = true;
    $('decisionTag').textContent = '';
    setTint(NEUTRAL_TINT, 0.03);
    showView('input');
  }

  /* ---------------- 模型配置面板 ---------------- */
  const CONFIG_KEY = 'prism_ai_config';
  const DEFAULT_CONFIG = {
    format: 'openai',
    base: '',
    path: '',
    key: '',
    model: '',
    cot: false,
    webSearch: false,
    tavilyKey: ''
  };

  function loadConfig(){
    try{
      const raw = localStorage.getItem(CONFIG_KEY);
      if(!raw) return {...DEFAULT_CONFIG};
      return {...DEFAULT_CONFIG, ...JSON.parse(raw)};
    }catch(e){ return {...DEFAULT_CONFIG}; }
  }
  function saveConfig(cfg){
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  }

  function openConfig(){
    const cfg = loadConfig();
    $('cfgBase').value = cfg.base;
    $('cfgPath').value = cfg.path;
    $('cfgKey').value = cfg.key;
    $('cfgModel').value = cfg.model;
    $('cfgCot').checked = cfg.cot;
    $('cfgWebSearch').checked = cfg.webSearch;
    $('cfgTavilyKey').value = cfg.tavilyKey || '';
    // 格式
    document.querySelectorAll('#formatSeg .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.format === cfg.format);
    });
    $('cfgStatus').textContent = '';
    $('cfgStatus').className = 'config-status';
    $('configOverlay').classList.add('show');
  }
  function closeConfig(){
    $('configOverlay').classList.remove('show');
  }

  function initConfig(){
    // 入口按钮
    $('configEntry').addEventListener('click', openConfig);
    $('configClose').addEventListener('click', closeConfig);
    $('configOverlay').addEventListener('click', e => {
      if(e.target === $('configOverlay')) closeConfig();
    });
    // 格式切换
    $('formatSeg').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if(!btn) return;
      document.querySelectorAll('#formatSeg .seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
    // 保存
    $('cfgSave').addEventListener('click', () => {
      const cfg = {
        format: document.querySelector('#formatSeg .seg-btn.active').dataset.format,
        base: $('cfgBase').value.trim(),
        path: $('cfgPath').value.trim(),
        key: $('cfgKey').value.trim(),
        model: $('cfgModel').value.trim(),
        cot: $('cfgCot').checked,
        webSearch: $('cfgWebSearch').checked,
        tavilyKey: $('cfgTavilyKey').value.trim()
      };
      if(!cfg.base || !cfg.key || !cfg.model){
        $('cfgStatus').textContent = '请填写 Base URL、API Key 和模型名';
        $('cfgStatus').className = 'config-status error';
        return;
      }
      saveConfig(cfg);
      updateConfigEntryMark();
      $('cfgStatus').textContent = '已保存。当前仍用 Mock 数据演示，接入真实 AI 后生效。';
      $('cfgStatus').className = 'config-status success';
    });
    // 恢复默认
    $('cfgReset').addEventListener('click', () => {
      $('cfgBase').value = '';
      $('cfgPath').value = '';
      $('cfgKey').value = '';
      $('cfgModel').value = '';
      $('cfgCot').checked = false;
      $('cfgWebSearch').checked = false;
      $('cfgTavilyKey').value = '';
      document.querySelectorAll('#formatSeg .seg-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.format === 'openai');
      });
      saveConfig({...DEFAULT_CONFIG});
      updateConfigEntryMark();
      $('cfgStatus').textContent = '已恢复默认';
      $('cfgStatus').className = 'config-status';
    });
    updateConfigEntryMark();
  }
  function updateConfigEntryMark(){
    const cfg = loadConfig();
    $('configEntry').classList.toggle('configured', !!(cfg.base && cfg.key && cfg.model));
  }

  /* ---------------- 初始化 ---------------- */
  function init(){
    setTint(NEUTRAL_TINT, 0.03);
    syncDemoBar();
    initInput();
    initConfig();
    initAddBranch();
    initAskView();
    initSaveProfileBtn();
    initAddPerspective();

    // 模式切换
    $('demoModeSwitch').addEventListener('click', () => {
      demoMode = !demoMode;
      saveDemoMode(demoMode);
      syncDemoBar();
      // 切换后回到输入页（避免数据源不一致）
      if(state.currentView !== 'input') restart();
    });

    $('restartBtn').addEventListener('click', restart);
    $('restartBtn2').addEventListener('click', restart);
    $('summaryBack').onclick = () => {
      showView('tree');
      setTint(NEUTRAL_TINT, 0.05);
    };
    $('brandHome').addEventListener('click', () => {
      if(state.currentView !== 'input') restart();
    });
  }

  init();
})();
