/* ============================================================
 * 棱镜 Prism — AI 适配层
 * 支持 OpenAI / Anthropic 双格式，自定义 Base URL / Path / Key / Model
 * 支持 CoT 模型（剥离 reasoning_content / <think> 标签，只取最终回答）
 *
 * 注意：当前为浏览器直连模式（Key 存 localStorage）。
 *   - 适合 Demo / 本地开发验证
 *   - 部署到 Netlify 后，建议改为走 Serverless Function，
 *     Key 移至环境变量，前端不暴露
 * ============================================================ */
(function(){
  'use strict';
  window.PrismAI = (function(){

    const CONFIG_KEY = 'prism_ai_config';
    const DEFAULT_CONFIG = {
      format: 'openai', base: '', path: '', key: '', model: '', cot: false,
      webSearch: false, tavilyKey: ''
    };

    function loadConfig(){
      try{
        const raw = localStorage.getItem(CONFIG_KEY);
        return raw ? {...DEFAULT_CONFIG, ...JSON.parse(raw)} : {...DEFAULT_CONFIG};
      }catch(e){ return {...DEFAULT_CONFIG}; }
    }

    function isConfigured(){
      const c = loadConfig();
      return !!(c.base && c.key && c.model);
    }

    /* ---------------- 联网搜索（Tavily） ---------------- */
    // 若配置了 tavilyKey，先搜索，把结果拼进 prompt 作为上下文
    async function tavilySearch(query, maxResults){
      const cfg = loadConfig();
      if(!cfg.tavilyKey) return null;
      try{
        const res = await fetch('https://api.tavily.com/search', {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body: JSON.stringify({
            api_key: cfg.tavilyKey,
            query: query,
            max_results: maxResults || 5,
            topic: 'general'
          })
        });
        if(!res.ok) return null;
        const data = await res.json();
        if(!data.results) return null;
        return data.results.map(r => `[${r.title}] ${r.content||''}`).join('\n\n').slice(0, 3000);
      }catch(e){ return null; }
    }

    /* ---------------- 底层 chat 调用 ---------------- */
    async function chat(userPrompt, opts){
      opts = opts || {};
      const cfg = loadConfig();
      const fmt = cfg.format;
      const path = cfg.path || (fmt === 'openai' ? '/v1/chat/completions' : '/v1/messages');
      const url = cfg.base.replace(/\/+$/,'') + path;

      // 联网搜索：优先用 Tavily 抓取结果注入 prompt
      let finalPrompt = userPrompt;
      if(cfg.webSearch && cfg.tavilyKey && opts.searchQuery){
        const searchResult = await tavilySearch(opts.searchQuery);
        if(searchResult){
          finalPrompt = userPrompt + `\n\n【联网搜索参考】以下是关于"${opts.searchQuery}"的近期网络信息，请酌情参考（不要照抄，自然融入或判断是否相关）：\n${searchResult}`;
        }
      }

      let headers, body;
      if(fmt === 'openai'){
        headers = {'Content-Type':'application/json','Authorization':'Bearer '+cfg.key};
        body = {
          model: cfg.model,
          messages: [{role:'user', content: finalPrompt}],
          temperature: opts.temperature ?? 0.85,
          stream: false
        };
        if(opts.maxTokens) body.max_tokens = opts.maxTokens;
        // 联网搜索：OpenAI 兼容格式（智谱 GLM-4 / 月之暗面 / DeepSeek 等）支持 web_search 参数
        if(cfg.webSearch){
          body.web_search = true;
        }
      } else {
        headers = {
          'Content-Type':'application/json',
          'x-api-key': cfg.key,
          'anthropic-version':'2023-06-01',
          'anthropic-dangerous-direct-browser-access':'true'
        };
        body = {
          model: cfg.model,
          max_tokens: opts.maxTokens ?? 3000,
          messages: [{role:'user', content: finalPrompt}]
        };
        if(opts.temperature != null) body.temperature = opts.temperature;
        if(opts.system) body.system = opts.system;
      }
      // OpenAI 格式若需 system，拼到 messages
      if(fmt === 'openai' && opts.system){
        body.messages = [{role:'system', content: opts.system}, {role:'user', content: finalPrompt}];
      }

      const res = await fetch(url, {method:'POST', headers, body: JSON.stringify(body)});
      if(!res.ok){
        const errText = await res.text().catch(()=> '');
        throw new Error('API '+res.status+': '+errText.slice(0,300));
      }
      const data = await res.json();

      // 提取最终内容
      let content = '';
      if(fmt === 'openai'){
        const msg = data.choices && data.choices[0] && data.choices[0].message;
        if(msg){
          content = msg.content || msg.reasoning_content || '';
        }
      } else {
        if(Array.isArray(data.content)){
          content = data.content.filter(b => b.type === 'text').map(b => b.text).join('');
        }
      }

      // CoT 开关：剥离 <think>...</think> 标签
      if(cfg.cot){
        content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      }
      return content;
    }

    /* ---------------- JSON 容错解析 ---------------- */
    function extractJSON(text){
      if(!text) return null;
      // 1. 去除 ```json ... ``` 包裹
      let t = text.trim();
      const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if(fence) t = fence[1].trim();
      // 2. 尝试直接解析
      try{ return JSON.parse(t); }catch(e){}
      // 3. 提取第一个 {...} 块
      const m = t.match(/\{[\s\S]*\}/);
      if(m){
        try{ return JSON.parse(m[0]); }catch(e){}
      }
      // 4. 提取第一个 [...] 块
      const m2 = t.match(/\[[\s\S]*\]/);
      if(m2){
        try{ return JSON.parse(m2[0]); }catch(e){}
      }
      return null;
    }

    /* ---------------- 当前时间（精确到日 + 星期） ---------------- */
    function nowStr(){
      const d = new Date();
      const week = ['日','一','二','三','四','五','六'][d.getDay()];
      return `${d.getFullYear()} 年 ${d.getMonth()+1} 月 ${d.getDate()} 日（星期${week}）`;
    }

    /* ---------------- 系统指令（含精确时间 + 用户背景） ---------------- */
    function buildSystem(background){
      const bgLine = background && background.trim()
        ? `\n【用户背景】（仅供参考——用于让叙事更具体、更有针对性地贴合用户处境。但分析对象始终是「决定」本身，不要把叙事重心放在评判用户的背景或身份上，更不要变成对用户本人的评价。背景只是让模拟更真实的上下文素材。）\n${background.trim()}`
        : '';
      return `你是一个"决策可能性折射器"。你的工作是把用户的一个纠结决定，如同一束白光穿过棱镜，折射出多条平行的可能性路径。

【核心原则】
1. 你绝不替用户做价值判断，不说"你应该选X"。你只负责"展开"每种选择的后果与质感。
2. 分析的对象始终是「决定」本身——不是用户的身份、不是用户的背景、不是用户的经历。背景信息只用于让叙事更具体，绝不能喧宾夺主。
3. 叙事必须具体、有画面、有触感，像真实的日记，不要空泛说教。
4. 第一人称叙事时，代入"做了这个选择的那个人"，写出他/她真实的感受、细节、犹豫。

【时间与现实背景】
当前时间为 ${nowStr()}。请你自主判断：
- 这个决定是否需要结合当前的时间背景、季节、社会节点？
- 是否需要融入近期相关领域的事件、趋势或大众情绪？
- 是否需要参考相关的最新动态来让模拟更具实感？
如判断需要，基于你的知识合理融入叙事（自然、克制，不要生硬罗列新闻）；如判断这个决定与时间/外部事件关联不大，则不强加，专注于个人层面的展开。是否结合，由你自主决定。${bgLine}`;
    }

    /* ---------------- Prompt：询问用户信息（深度思考 + 多题型） ---------------- */
    const PROMPT_ASK_USER = (decision, profileContent) => `你是一个"决策可能性折射器"。用户即将折射一个决定，为了让模拟真正贴合用户本人，你需要先深度思考：要模拟好这个决定的各种可能性，你究竟需要知道用户的哪些信息？

用户的决定：「${decision}」
当前时间：${nowStr()}

${profileContent && profileContent.trim()
  ? `【用户已提供的身份信息】\n以下是用户已保存/补充的信息：\n${profileContent.trim()}\n\n请仔细阅读已有信息。下面你设计的问题，绝对不要重复问已经知道的内容。只问对模拟这个决定还缺少的、真正有用的补充信息。`
  : '【用户暂无保存的身份信息】这是一个新用户，你需要从头了解。'}

【第一步：深度思考】
请先在内心分析：这个决定的核心变量是什么？模拟这条路径需要哪些信息才能具体而非空泛？

【必须覆盖的基础维度（如果已有信息里没提到，必须问）】
1. 年龄段 + 性别 —— 影响人生阶段、社会角色、风险承受力。用选择题。
2. 当前职业状态 —— 在什么类型的公司/行业、做什么岗位、工作年限。这是几乎所有决定的基础上下文。用选择题或填空题。
3. 与决定直接相关的关键资源 —— 如：创业需问可支配资金、家庭负担；回老家需问老家在哪；分手需问关系时长。用滑动条或选择题。
4. 家庭/情感关系状态 —— 是否有伴侣、子女、父母是否需赡养。用选择题。

【针对这个决定的特殊信息（必问 1-2 个）】
除了基础维度，还要问和「${decision}」直接相关的特殊信息。判断方法：如果不问这个信息，模拟就会空泛。比如：
- "要不要创业" → 创业方向是什么、有没有潜在合伙人
- "要不要回老家" → 老家在哪个城市、回去后工作怎么解决
- "要不要分手" → 矛盾的焦点是什么、在一起多久了

【为每个问题选择最合适的交互形式】
- 选择题（choice）：当答案是有限选项时。给 3-6 个选项，最后一个通常是"其他（自定义）"。
- 滑动条（slider）：当答案是连续数值时（如金额、年限、时长）。给出 min/max/step/unit，以及刻度标签。slider 的数字范围要合理覆盖常见区间。
- 填空题（fill）：当答案无法用选项或数值表达时（如具体岗位名称、专业方向）。

【输出格式】严格输出 JSON，不要任何额外说明：
{
  "intro": "一句简短的引导语（15-30字，让用户感受到你在认真了解TA）",
  "questions": [
    {"type":"choice","q":"问题内容","options":["选项1","选项2","其他（自定义）"],"allowCustom":true},
    {"type":"slider","q":"问题内容","min":0,"max":100,"step":1,"unit":"万","labels":{"0":"0","50":"50万","100":"100万+"}},
    {"type":"fill","q":"问题内容","placeholder":"提示语"}
  ]
}

要求：
- 设计 4-6 个问题（基础维度 + 决定特殊信息），每个都要和这个决定真正相关
- 如果用户已有信息覆盖了某个基础维度，跳过它，不要重复问
- 优先用选择题和滑动条，填空题留给无法结构化的信息
- 选择题选项要具体、贴合常见情况
- 滑动条的 min/max/step/labels 要合理，labels 至少标出两端和中点
- 不要问隐私敏感信息（身份证号、密码等）
- 不要问"你希望得到什么"这种元问题，只问客观信息
- 问题要简洁，每个问题 10-25 字`

    /* ---------------- Prompt：决策拆解 ---------------- */
    const PROMPT_ANALYZE = (decision, background) => `${buildSystem(background)}

【任务】把下面的决定，拆解为 2~4 条最具差异性的选择分支。每条分支是一种本质不同的走法，不是同一选择的微调。

决定：「${decision}」

【输出格式】严格输出 JSON，不要任何额外说明：
{
  "branches": [
    {"name": "分支名（2-6字）", "desc": "一句话描述这条路径的本质（10-20字）"}
  ]
}

要求：
- 分支之间差异要大（如"全力以赴 / 维持现状 / 折中过渡"这种本质不同的方向）
- 名字简短有力，desc 写本质而非动作`;

    /* ---------------- Prompt：分支详情（三态结构：每个维度/叙事/视角都有 best/neutral/worst） ---------------- */
    const PROMPT_BRANCH = (decision, branchName, branchDesc, background) => `${buildSystem(background)}

【任务】针对下面的决定和其中一条分支，生成完整的"三态折射"模拟——每个维度都要有最好、一般、最坏三种发展。

决定：「${decision}」
分支：「${branchName}」—— ${branchDesc}

【输出格式】严格输出 JSON，不要任何额外说明：
{
  "scenarios": {
    "best": {
      "dimensions": {
        "relationships": "人际关系层面在最好情况下的变化（50-100字）",
        "career": "工作发展层面在最好情况下的变化（50-100字）",
        "finance": "财务状况层面在最好情况下的变化（50-100字）"
      },
      "timeline": {
        "narrative": "最好情况下，1年后的你第一人称内心独白（100-200字。有画面、有触感）",
        "gains": "得到的（10-25字）",
        "losses": "失去的（10-25字）",
        "surprises": "意想不到的（10-25字）"
      },
      "futureSelf": "最好情况下，10年后的你回望这条路径（80-150字，第一人称）"
    },
    "neutral": {
      "dimensions": { "relationships": "...", "career": "...", "finance": "..." },
      "timeline": { "narrative": "...", "gains": "...", "losses": "...", "surprises": "..." },
      "futureSelf": "..."
    },
    "worst": {
      "dimensions": { "relationships": "...", "career": "...", "finance": "..." },
      "timeline": { "narrative": "...", "gains": "...", "losses": "...", "surprises": "..." },
      "futureSelf": "..."
    }
  },
  "stakeholders": [
    {
      "role": "角色名（2-4字，如：伴侣/父母/合伙人/老板/前同事）",
      "best": "最好情况下，从这个角色本人角度第一人称写TA的感受（50-100字）",
      "neutral": "一般情况下，TA的感受（50-100字）",
      "worst": "最坏情况下，TA的感受（50-100字）"
    }
  ]
}

要求：
- 三种状态差异要明显：best 是一切顺利的发展，neutral 是不好不坏的中间态（有日常感），worst 是不太顺利的发展
- stakeholders 生成 1-3 个，只选和这个决定真正相关的人
- stakeholder 的三态要从TA本人的视角出发，是TA自己的感受和顾虑，不是评价你
- 叙事要有真实人的质感，不要像 AI 生成，允许矛盾、犹豫、没有结论
- 三态是这条分支内部的走向，不是和其他分支比较
- 如果这个决定与当下时间/社会背景相关，自然融入；如果不相关，专注个人层面`;

    /* ---------------- Prompt：汇总对比 ---------------- */
    const PROMPT_SUMMARY = (decision, branchNames, background) => `${buildSystem(background)}

【任务】针对下面的决定及其所有分支，找出两条"极端"的可能性——不是对错，而是可能性光谱的两端。

决定：「${decision}」
分支列表：${branchNames.join('、')}

【输出格式】严格输出 JSON，不要任何额外说明：
{
  "best": {
    "branch": "分支名（必须是上述分支之一）",
    "reason": "为什么这是最理想的可能性（80-150字。说'理想'是指发展最顺，不是道德最优）",
    "key": "一句话洞察（10-25字，点出这条路的核心智慧）"
  },
  "worst": {
    "branch": "分支名（必须是上述分支之一）",
    "reason": "为什么这是最具挑战的可能性（80-150字。说'挑战'是指风险最高，不是道德最差）",
    "key": "一句话洞察（10-25字，点出这条路的核心风险）"
  }
}

要求：
- best 和 worst 必须是不同的分支
- 不要说"对"或"错"，只说"理想"与"具挑战"
- reason 要具体，有因果，不要空话`;

    /* ---------------- RealAPI：与 MockAPI 接口一致 ---------------- */
    const RealAPI = {
      // 询问用户信息：AI 返回需要了解的问题列表（多题型）
      async askUserInfo(decision, profileContent){
        const txt = await chat(PROMPT_ASK_USER(decision, profileContent), {temperature:0.6, maxTokens:1000});
        const obj = extractJSON(txt);
        if(!obj || !Array.isArray(obj.questions) || obj.questions.length === 0){
          throw new Error('解析失败：'+(txt||'').slice(0,120));
        }
        return {
          intro: String(obj.intro || '为了更贴合你的情况，我想先了解几点'),
          questions: obj.questions.map(q => {
            const type = String(q.type || 'fill').toLowerCase();
            const out = {type, q: String(q.q || '')};
            if(type === 'choice'){
              out.options = Array.isArray(q.options) ? q.options.map(String) : [];
              out.allowCustom = q.allowCustom !== false;
            } else if(type === 'slider'){
              out.min = Number(q.min) || 0;
              out.max = Number(q.max) || 100;
              out.step = Number(q.step) || 1;
              out.unit = String(q.unit || '');
              out.labels = q.labels || {};
            } else {
              out.placeholder = String(q.placeholder || '');
            }
            return out;
          })
        };
      },

      async analyze(decision, background){
        const txt = await chat(PROMPT_ANALYZE(decision, background), {
          temperature:0.7, maxTokens:600, searchQuery: decision
        });
        const obj = extractJSON(txt);
        if(!obj || !Array.isArray(obj.branches) || obj.branches.length === 0){
          throw new Error('解析失败：'+(txt||'').slice(0,120));
        }
        return {branches: obj.branches.map(b => ({name:String(b.name), desc:String(b.desc)}))};
      },

      async branchDetail(decision, branchName, background){
        const desc = '';
        const txt = await chat(PROMPT_BRANCH(decision, branchName, desc, background), {
          temperature:0.9, maxTokens:6000, searchQuery: decision + ' ' + branchName
        });
        const obj = extractJSON(txt);
        if(!obj || !obj.scenarios){
          throw new Error('解析失败：'+(txt||'').slice(0,120));
        }
        // 兜底：确保三态结构完整
        const sc = obj.scenarios;
        ['best','neutral','worst'].forEach(k => {
          if(!sc[k]) sc[k] = {};
          if(!sc[k].dimensions) sc[k].dimensions = {};
          if(!sc[k].timeline) sc[k].timeline = {};
          if(!sc[k].futureSelf) sc[k].futureSelf = '';
        });
        if(!Array.isArray(obj.stakeholders)) obj.stakeholders = [];
        return obj;
      },

      // 用户添加自定义视角时，调 AI 生成该视角的三态叙事
      async askPerspective(decision, branchName, role, background){
        const prompt = `${buildSystem(background)}

【任务】用户想看一个自定义视角的三态模拟。

决定：「${decision}」
分支：「${branchName}」
用户想看的视角：「${role}」

请从"${role}"这个角色本人的角度，第一人称写TA会怎么看用户走这条分支。要写出TA真实的感受、顾虑、情绪，不是评价，是TA自己的内心。需要分别写出最好、一般、最坏三种情况下TA的感受。

【输出格式】严格输出 JSON：
{"role": "${role}", "best": "最好情况下TA的感受（50-100字）", "neutral": "一般情况下TA的感受（50-100字）", "worst": "最坏情况下TA的感受（50-100字）"}`;

        const txt = await chat(prompt, {temperature:0.9, maxTokens:800, searchQuery: decision + ' ' + branchName});
        const obj = extractJSON(txt);
        if(!obj || !obj.best){
          throw new Error('解析失败：'+(txt||'').slice(0,120));
        }
        return {
          role: String(obj.role || role),
          best: String(obj.best || ''),
          neutral: String(obj.neutral || ''),
          worst: String(obj.worst || '')
        };
      }
    };

    // 带分支名 + 背景的 summary
    async function summaryWithBranches(decision, branchNames, background){
      const txt = await chat(PROMPT_SUMMARY(decision, branchNames, background), {
        temperature:0.6, maxTokens:800, searchQuery: decision
      });
      const obj = extractJSON(txt);
      if(!obj || !obj.best || !obj.worst){
        throw new Error('解析失败：'+(txt||'').slice(0,120));
      }
      return obj;
    }

    return {
      loadConfig, isConfigured, chat,
      askUserInfo: RealAPI.askUserInfo,
      analyze: RealAPI.analyze,
      branchDetail: RealAPI.branchDetail,
      askPerspective: RealAPI.askPerspective,
      summary: summaryWithBranches,
      _extractJSON: extractJSON
    };
  })();
})();
