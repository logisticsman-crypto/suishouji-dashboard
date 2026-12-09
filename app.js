(() => {
  // ================= STATE =================
  const state = {
    rawPayload: null,      // { meta, records, other }
    records: [],
    filtered: [],
    currentPassword: '',
    remoteEnvelope: null,
    // Filters
    year: 'ALL',
    account: 'ALL',
    category: 'ALL',
    search: '',
    // Chart modes
    trendMode: 'bar',      // 'bar' | 'cum'
    habitMode: 'account',  // 'account' | 'weekday'
    expenseDrillCat: null, // null | top-level category name
    // Table
    tableType: 'all',      // 'all' | 'expense' | 'income'
    tableSort: 'date_desc',
    page: 1,
    pageSize: 25,
    // ECharts instances
    charts: {},
  };

  const LS_PWD = 'ssj_dash_pwd_v1';
  const LS_THEME = 'ssj_dash_theme_v1';
  const LS_GH_REPO = 'ssj_dash_gh_repo_v1';
  const LS_GH_BRANCH = 'ssj_dash_gh_branch_v1';
  const LS_GH_TOKEN = 'ssj_dash_gh_token_v1';

  const $ = (id) => document.getElementById(id);

  // ================= FORMATTERS =================
  const fmtMoney = (n, decimals = 2) => {
    const val = Number(n) || 0;
    return '¥' + val.toLocaleString('zh-CN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  };

  const fmtCompact = (n) => {
    const abs = Math.abs(n);
    if (abs >= 1e8) return (n / 1e8).toFixed(2) + '亿';
    if (abs >= 1e4) return (n / 1e4).toFixed(1) + '万';
    return Math.round(n).toLocaleString('zh-CN');
  };

  const escapeHtml = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    return {
      isDark,
      text: isDark ? '#e2e8f0' : '#0f172a',
      muted: isDark ? '#94a3b8' : '#64748b',
      split: isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipBorder: isDark ? '#334155' : '#e2e8f0',
      income: isDark ? '#10b981' : '#059669',
      expense: isDark ? '#f43f5e' : '#e11d48',
      net: isDark ? '#38bdf8' : '#0284c7',
      accent: isDark ? '#818cf8' : '#4f46e5',
      palette: [
        '#6366f1', '#10b981', '#f43f5e', '#f59e0b', '#06b6d4',
        '#a855f7', '#ec4899', '#14b8a6', '#84cc16', '#f97316',
        '#3b82f6', '#8b5cf6', '#eab308', '#64748b',
      ],
    };
  }

  // ================= REMOTE FETCH =================
  async function fetchRemoteEncrypted() {
    const banner = $('syncStatusBanner');
    const text = $('syncStatusText');
    banner.className = 'sync-banner';
    text.textContent = '正在拉取最新加密数据包 (data.enc.json)...';
    try {
      const res = await fetch(`./data.enc.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const env = await res.json();
      state.remoteEnvelope = env;
      banner.className = 'sync-banner ok';
      text.textContent = '已同步最新加密数据包 · 输入密码即可本地解密';
      return env;
    } catch (err) {
      state.remoteEnvelope = null;
      banner.className = 'sync-banner err';
      text.textContent = '未检测到云端 data.enc.json（可直接导入本地随手记文件查看）';
      return null;
    }
  }

  // ================= UNLOCK & LOCK =================
  async function handleUnlock(password) {
    const errBox = $('unlockError');
    errBox.classList.add('hidden');
    if (!state.remoteEnvelope) {
      await fetchRemoteEncrypted();
      if (!state.remoteEnvelope) {
        errBox.textContent = '未找到加密数据包 data.enc.json，请使用下方按钮直接导入本地文件。';
        errBox.classList.remove('hidden');
        return;
      }
    }
    const btn = $('unlockBtn');
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳ 正在本地 PBKDF2 解密...';
    try {
      const payload = await window.VaultCrypto.decryptEnvelope(state.remoteEnvelope, password);
      state.currentPassword = password;
      if ($('rememberPwd').checked) {
        localStorage.setItem(LS_PWD, password);
      } else {
        localStorage.removeItem(LS_PWD);
      }
      enterDashboard(payload);
    } catch (err) {
      errBox.textContent = err.message || '密码错误，无法解密';
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }

  function enterDashboard(payload) {
    state.rawPayload = payload;
    state.records = Array.isArray(payload.records) ? payload.records : [];
    state.year = 'ALL';
    state.account = 'ALL';
    state.category = 'ALL';
    state.search = '';
    state.expenseDrillCat = null;
    state.page = 1;

    $('lockScreen').classList.add('hidden');
    $('app').classList.remove('hidden');

    populateFilterOptions();
    updateMetaHeader();
    applyFiltersAndRender();
  }

  function lockDashboard() {
    $('app').classList.add('hidden');
    $('lockScreen').classList.remove('hidden');
    $('passwordInput').value = '';
    $('unlockError').classList.add('hidden');
  }

  // ================= META & FILTERS =================
  function updateMetaHeader() {
    const meta = state.rawPayload?.meta || {};
    const count = state.records.length;
    let minD = '', maxD = '';
    for (const r of state.records) {
      const d = (r.d || '').slice(0, 10);
      if (!d) continue;
      if (!minD || d < minD) minD = d;
      if (!maxD || d > maxD) maxD = d;
    }
    $('dataMetaText').textContent =
      `账本：${meta.ledger || '默认账本'} · 共 ${count.toLocaleString()} 条收支 · ${minD || '—'} 至 ${maxD || '—'} · 更新：${meta.exportedAt || '本地导入'}`;
  }

  function populateFilterOptions() {
    const years = new Set();
    const accounts = new Set();
    const cats = new Set();
    for (const r of state.records) {
      if (r.d && r.d.length >= 4) years.add(r.d.slice(0, 4));
      if (r.a) accounts.add(r.a);
      if (r.c1) cats.add(r.c1);
    }

    const yearSel = $('yearFilter');
    const sortedYears = [...years].sort((a, b) => b.localeCompare(a));
    yearSel.innerHTML =
      `<option value="ALL">全部年份 (${sortedYears[sortedYears.length - 1] || ''}–${sortedYears[0] || ''})</option>` +
      sortedYears.map((y) => `<option value="${y}">${y} 年</option>`).join('');
    yearSel.value = state.year;

    const acctSel = $('accountFilter');
    acctSel.innerHTML =
      `<option value="ALL">全部账户 (${accounts.size})</option>` +
      [...accounts].sort().map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
    acctSel.value = state.account;

    const catSel = $('categoryFilter');
    catSel.innerHTML =
      `<option value="ALL">全部分类 (${cats.size})</option>` +
      [...cats].sort().map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catSel.value = state.category;

    $('globalSearch').value = state.search;
  }

  function applyFiltersAndRender() {
    const kw = state.search.trim().toLowerCase();
    state.filtered = state.records.filter((r) => {
      if (state.year !== 'ALL' && !(r.d || '').startsWith(state.year)) return false;
      if (state.account !== 'ALL' && r.a !== state.account) return false;
      if (state.category !== 'ALL' && r.c1 !== state.category) return false;
      if (kw) {
        const hay = `${r.c1} ${r.c2} ${r.a} ${r.s || ''} ${r.n || ''} ${r.p || ''} ${r.d}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    state.page = 1;
    renderKPIs();
    renderAnnualChart();
    renderMonthlyChart();
    renderExpensePie();
    renderIncomePie();
    renderTopSubcats();
    renderHabitChart();
    renderTopLists();
    renderLedgerTable();
  }

  // ================= KPI CARDS =================
  function renderKPIs() {
    let inc = 0, exp = 0, incCnt = 0, expCnt = 0;
    const months = new Set();
    for (const r of state.filtered) {
      if (r.t === 'income') { inc += r.v; incCnt++; }
      else if (r.t === 'expense') { exp += r.v; expCnt++; }
      if (r.d && r.d.length >= 7) months.add(r.d.slice(0, 7));
    }
    const net = inc - exp;
    const rate = inc > 0 ? (net / inc) * 100 : 0;
    const mCnt = Math.max(months.size, 1);

    $('kpiIncome').textContent = fmtMoney(inc);
    $('kpiIncCount').textContent = `${incCnt.toLocaleString()} 笔`;
    $('kpiIncSub').textContent = `月均收入 ${fmtMoney(inc / mCnt, 0)} · 覆盖 ${months.size} 个月`;

    $('kpiExpense').textContent = fmtMoney(exp);
    $('kpiExpCount').textContent = `${expCnt.toLocaleString()} 笔`;
    $('kpiExpSub').textContent = `月均支出 ${fmtMoney(exp / mCnt, 0)} · 单笔均额 ${fmtMoney(expCnt ? exp / expCnt : 0, 0)}`;

    $('kpiNet').textContent = fmtMoney(net);
    $('kpiSaveRate').textContent = `储蓄率 ${rate.toFixed(1)}%`;
    $('kpiNetSub').textContent = net >= 0 ? '收支健康，净储蓄为正' : '该周期支出高于收入';

    const meta = state.rawPayload?.meta || {};
    if (meta.netAssets != null) {
      $('kpiAssets').textContent = fmtMoney(meta.netAssets);
      $('kpiAssetsSub').textContent = `总资产 ${fmtMoney(meta.totalAssets || meta.netAssets, 0)} · 负债 ${fmtMoney(meta.totalLiabilities || 0, 0)}`;
    } else {
      $('kpiAssets').textContent = fmtMoney(net);
      $('kpiAssetsSub').textContent = '按当前流水累计净结余估算';
    }
  }

  // ================= CHART HELPER =================
  function getChart(domId) {
    if (!state.charts[domId]) {
      state.charts[domId] = echarts.init($(domId));
    }
    return state.charts[domId];
  }

  // 1. Annual Chart
  function renderAnnualChart() {
    const c = getThemeColors();
    const kw = state.search.trim().toLowerCase();
    const map = {};
    for (const r of state.records) {
      if (state.account !== 'ALL' && r.a !== state.account) continue;
      if (state.category !== 'ALL' && r.c1 !== state.category) continue;
      if (kw) {
        const hay = `${r.c1} ${r.c2} ${r.a} ${r.s || ''} ${r.n || ''} ${r.d}`.toLowerCase();
        if (!hay.includes(kw)) continue;
      }
      const y = (r.d || '').slice(0, 4);
      if (!y) continue;
      if (!map[y]) map[y] = { inc: 0, exp: 0 };
      if (r.t === 'income') map[y].inc += r.v;
      else map[y].exp += r.v;
    }
    const years = Object.keys(map).sort();
    const incData = years.map((y) => +map[y].inc.toFixed(2));
    const expData = years.map((y) => +map[y].exp.toFixed(2));
    const netData = years.map((y) => +(map[y].inc - map[y].exp).toFixed(2));
    const rateData = years.map((y) => map[y].inc > 0 ? +(((map[y].inc - map[y].exp) / map[y].inc) * 100).toFixed(1) : 0);

    $('annualSpanBadge').textContent = state.year === 'ALL' ? `共 ${years.length} 年` : `已筛选：${state.year} 年（点击重置）`;

    const chart = getChart('chartAnnual');
    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text },
        formatter: (params) => {
          const y = params[0]?.axisValue || '';
          const lines = [`<strong>${y} 年</strong>`];
          params.forEach((p) => {
            const val = p.seriesName === '储蓄率' ? `${p.value}%` : fmtMoney(p.value);
            lines.push(`${p.marker} ${p.seriesName}: <strong>${val}</strong>`);
          });
          return lines.join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: c.muted } },
      grid: { left: 60, right: 52, top: 38, bottom: 30 },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: c.muted },
        axisLine: { lineStyle: { color: c.split } },
      },
      yAxis: [
        {
          type: 'value',
          axisLabel: { color: c.muted, formatter: (v) => fmtCompact(v) },
          splitLine: { lineStyle: { color: c.split } },
        },
        {
          type: 'value',
          axisLabel: { color: c.muted, formatter: '{value}%' },
          splitLine: { show: false },
        },
      ],
      series: [
        { name: '收入', type: 'bar', data: incData, itemStyle: { color: c.income, borderRadius: [4, 4, 0, 0] } },
        { name: '支出', type: 'bar', data: expData, itemStyle: { color: c.expense, borderRadius: [4, 4, 0, 0] } },
        { name: '净结余', type: 'line', smooth: true, data: netData, itemStyle: { color: c.net }, lineStyle: { width: 2.5 } },
        { name: '储蓄率', type: 'line', yAxisIndex: 1, smooth: true, data: rateData, itemStyle: { color: '#f59e0b' }, lineStyle: { type: 'dashed', width: 2 } },
      ],
    }, true);

    chart.off('click');
    chart.on('click', (params) => {
      if (!params.name) return;
      state.year = state.year === params.name ? 'ALL' : params.name;
      $('yearFilter').value = state.year;
      applyFiltersAndRender();
    });
  }

  // 2. Monthly Trend Chart
  function renderMonthlyChart() {
    const c = getThemeColors();
    const map = {};
    for (const r of state.filtered) {
      const m = (r.d || '').slice(0, 7);
      if (!m) continue;
      if (!map[m]) map[m] = { inc: 0, exp: 0 };
      if (r.t === 'income') map[m].inc += r.v;
      else map[m].exp += r.v;
    }
    const months = Object.keys(map).sort();
    const incData = months.map((m) => +map[m].inc.toFixed(2));
    const expData = months.map((m) => +map[m].exp.toFixed(2));
    let running = 0;
    const cumData = months.map((m) => {
      running += map[m].inc - map[m].exp;
      return +running.toFixed(2);
    });

    const chart = getChart('chartMonthly');
    const isCum = state.trendMode === 'cum';
    const startPct = months.length > 36 && !isCum ? Math.max(0, 100 - (36 / months.length) * 100) : 0;

    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text },
        formatter: (params) => {
          const m = params[0]?.axisValue || '';
          const lines = [`<strong>${m}</strong>`];
          params.forEach((p) => lines.push(`${p.marker} ${p.seriesName}: <strong>${fmtMoney(p.value)}</strong>`));
          return lines.join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: c.muted } },
      grid: { left: 62, right: 20, top: 38, bottom: 56 },
      dataZoom: [
        { type: 'inside', start: startPct, end: 100 },
        { type: 'slider', bottom: 8, height: 22, start: startPct, end: 100, textStyle: { color: c.muted } },
      ],
      xAxis: {
        type: 'category',
        data: months,
        axisLabel: { color: c.muted },
        axisLine: { lineStyle: { color: c.split } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: c.muted, formatter: (v) => fmtCompact(v) },
        splitLine: { lineStyle: { color: c.split } },
      },
      series: isCum
        ? [
            {
              name: '累计净结余',
              type: 'line',
              smooth: true,
              data: cumData,
              itemStyle: { color: c.net },
              areaStyle: {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: 'rgba(56,189,248,0.38)' },
                  { offset: 1, color: 'rgba(56,189,248,0.02)' },
                ]),
              },
              lineStyle: { width: 2.5 },
            },
          ]
        : [
            { name: '月度收入', type: 'bar', data: incData, itemStyle: { color: c.income } },
            { name: '月度支出', type: 'bar', data: expData, itemStyle: { color: c.expense } },
          ],
    }, true);
  }

  // 3. Expense Category Pie with Drilldown
  function renderExpensePie() {
    const c = getThemeColors();
    const drill = state.expenseDrillCat;
    const map = {};
    for (const r of state.filtered) {
      if (r.t !== 'expense') continue;
      if (drill && r.c1 !== drill) continue;
      const key = drill ? r.c2 : r.c1;
      map[key] = (map[key] || 0) + r.v;
    }
    const items = Object.entries(map)
      .map(([name, value]) => ({ name, value: +value.toFixed(2) }))
      .sort((a, b) => b.value - a.value);

    $('expPieTitle').textContent = drill ? `支出明细：${drill}` : '支出分类占比';
    $('expPieDesc').textContent = drill ? '二级分类占比（点击左上按钮返回）' : '点击扇区可下钻查看二级分类';
    $('expPieBackBtn').classList.toggle('hidden', !drill);

    const chart = getChart('chartExpensePie');
    chart.setOption({
      backgroundColor: 'transparent',
      color: c.palette,
      tooltip: {
        trigger: 'item',
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text },
        formatter: (p) => `<strong>${p.name}</strong><br/>${fmtMoney(p.value)} (${p.percent}%)`,
      },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 4,
        top: 'middle',
        textStyle: { color: c.muted, fontSize: 12 },
      },
      series: [
        {
          type: 'pie',
          radius: ['42%', '72%'],
          center: ['38%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: c.isDark ? '#151e31' : '#fff', borderWidth: 2 },
          label: { show: false },
          emphasis: { label: { show: true, fontSize: 13, fontWeight: 'bold', color: c.text } },
          data: items,
        },
      ],
    }, true);

    chart.off('click');
    if (!drill) {
      chart.on('click', (p) => {
        if (p.name) {
          state.expenseDrillCat = p.name;
          renderExpensePie();
        }
      });
    }
  }

  // 4. Income Structure Pie
  function renderIncomePie() {
    const c = getThemeColors();
    const map = {};
    for (const r of state.filtered) {
      if (r.t !== 'income') continue;
      const key = r.c2 && r.c2 !== '其他' ? r.c2 : r.c1;
      map[key] = (map[key] || 0) + r.v;
    }
    const items = Object.entries(map)
      .map(([name, value]) => ({ name, value: +value.toFixed(2) }))
      .sort((a, b) => b.value - a.value);

    const chart = getChart('chartIncomePie');
    chart.setOption({
      backgroundColor: 'transparent',
      color: ['#10b981', '#06b6d4', '#6366f1', '#f59e0b', '#a855f7', '#ec4899', '#84cc16', '#3b82f6'],
      tooltip: {
        trigger: 'item',
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text },
        formatter: (p) => `<strong>${p.name}</strong><br/>${fmtMoney(p.value)} (${p.percent}%)`,
      },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 4,
        top: 'middle',
        textStyle: { color: c.muted, fontSize: 12 },
      },
      series: [
        {
          type: 'pie',
          radius: ['42%', '72%'],
          center: ['38%', '50%'],
          itemStyle: { borderRadius: 6, borderColor: c.isDark ? '#151e31' : '#fff', borderWidth: 2 },
          label: { show: false },
          emphasis: { label: { show: true, fontSize: 13, fontWeight: 'bold', color: c.text } },
          data: items,
        },
      ],
    }, true);
  }

  // 5. Top 12 Expense Subcategories
  function renderTopSubcats() {
    const c = getThemeColors();
    const map = {};
    for (const r of state.filtered) {
      if (r.t !== 'expense') continue;
      const key = `${r.c1}·${r.c2}`;
      map[key] = (map[key] || 0) + r.v;
    }
    const top = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .reverse();

    const chart = getChart('chartTopSubcats');
    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text },
        formatter: (p) => `<strong>${p[0].name}</strong><br/>${fmtMoney(p[0].value)}`,
      },
      grid: { left: 118, right: 24, top: 10, bottom: 24 },
      xAxis: {
        type: 'value',
        axisLabel: { color: c.muted, formatter: (v) => fmtCompact(v) },
        splitLine: { lineStyle: { color: c.split } },
      },
      yAxis: {
        type: 'category',
        data: top.map((x) => x[0]),
        axisLabel: { color: c.muted, fontSize: 11.5 },
        axisLine: { lineStyle: { color: c.split } },
      },
      series: [
        {
          type: 'bar',
          data: top.map((x) => +x[1].toFixed(2)),
          itemStyle: {
            borderRadius: [0, 5, 5, 0],
            color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
              { offset: 0, color: '#6366f1' },
              { offset: 1, color: '#f43f5e' },
            ]),
          },
        },
      ],
    }, true);
  }

  // 6. Account Distribution / Weekday Spending Habit
  function renderHabitChart() {
    const c = getThemeColors();
    const chart = getChart('chartHabit');

    if (state.habitMode === 'weekday') {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      const sums = [0, 0, 0, 0, 0, 0, 0];
      const cnts = [0, 0, 0, 0, 0, 0, 0];
      for (const r of state.filtered) {
        if (r.t !== 'expense' || !r.d) continue;
        const dt = new Date(r.d.slice(0, 10) + 'T00:00:00');
        if (!isNaN(dt.getTime())) {
          const wd = dt.getDay();
          sums[wd] += r.v;
          cnts[wd]++;
        }
      }
      const order = [1, 2, 3, 4, 5, 6, 0];
      chart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: c.tooltipBg,
          borderColor: c.tooltipBorder,
          textStyle: { color: c.text },
          formatter: (ps) => {
            const idx = order[ps[0].dataIndex];
            return `<strong>${names[idx]}</strong><br/>累计支出：${fmtMoney(sums[idx])}<br/>消费笔数：${cnts[idx]} 笔`;
          },
        },
        grid: { left: 56, right: 18, top: 20, bottom: 28 },
        xAxis: {
          type: 'category',
          data: order.map((i) => names[i]),
          axisLabel: { color: c.muted },
          axisLine: { lineStyle: { color: c.split } },
        },
        yAxis: {
          type: 'value',
          axisLabel: { color: c.muted, formatter: (v) => fmtCompact(v) },
          splitLine: { lineStyle: { color: c.split } },
        },
        series: [
          {
            name: '累计支出',
            type: 'bar',
            data: order.map((i) => +sums[i].toFixed(2)),
            itemStyle: { color: c.accent, borderRadius: [6, 6, 0, 0] },
          },
        ],
      }, true);
    } else {
      const map = {};
      for (const r of state.filtered) {
        const a = r.a || '未知账户';
        if (!map[a]) map[a] = { inc: 0, exp: 0 };
        if (r.t === 'income') map[a].inc += r.v;
        else map[a].exp += r.v;
      }
      const top = Object.entries(map)
        .sort((a, b) => (b[1].inc + b[1].exp) - (a[1].inc + a[1].exp))
        .slice(0, 8);
      chart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: c.tooltipBg,
          borderColor: c.tooltipBorder,
          textStyle: { color: c.text },
          formatter: (ps) => {
            const lines = [`<strong>${ps[0].axisValue}</strong>`];
            ps.forEach((p) => lines.push(`${p.marker} ${p.seriesName}: <strong>${fmtMoney(p.value)}</strong>`));
            return lines.join('<br/>');
          },
        },
        legend: { top: 0, textStyle: { color: c.muted } },
        grid: { left: 60, right: 18, top: 34, bottom: 42 },
        xAxis: {
          type: 'category',
          data: top.map((x) => x[0]),
          axisLabel: { color: c.muted, interval: 0, rotate: top.length > 5 ? 20 : 0, fontSize: 11 },
          axisLine: { lineStyle: { color: c.split } },
        },
        yAxis: {
          type: 'value',
          axisLabel: { color: c.muted, formatter: (v) => fmtCompact(v) },
          splitLine: { lineStyle: { color: c.split } },
        },
        series: [
          { name: '收入', type: 'bar', data: top.map((x) => +x[1].inc.toFixed(2)), itemStyle: { color: c.income } },
          { name: '支出', type: 'bar', data: top.map((x) => +x[1].exp.toFixed(2)), itemStyle: { color: c.expense } },
        ],
      }, true);
    }
  }

  // ================= TOP 10 LISTS =================
  function renderTopLists() {
    const build = (list, type, containerId) => {
      const top = list
        .filter((r) => r.t === type)
        .sort((a, b) => b.v - a.v)
        .slice(0, 10);
      const el = $(containerId);
      if (!top.length) {
        el.innerHTML = '<div class="hint">当前筛选范围暂无记录</div>';
        return;
      }
      el.innerHTML = top
        .map(
          (r, i) => `
        <div class="rank-item">
          <div class="rank-left">
            <div class="rank-num">${i + 1}</div>
            <div style="min-width:0">
              <div class="rank-title">${escapeHtml(r.c1)} · ${escapeHtml(r.c2)}${r.n ? ' — ' + escapeHtml(r.n) : ''}</div>
              <div class="rank-sub">${escapeHtml((r.d || '').slice(0, 16))} · ${escapeHtml(r.a)}${r.s ? ' · ' + escapeHtml(r.s) : ''}</div>
            </div>
          </div>
          <div class="rank-amt ${type === 'expense' ? 'exp' : 'inc'}">${type === 'expense' ? '-' : '+'}${fmtMoney(r.v)}</div>
        </div>`
        )
        .join('');
    };
    build(state.filtered, 'expense', 'topExpensesList');
    build(state.filtered, 'income', 'topIncomesList');
  }

  // ================= LEDGER TABLE =================
  function getTableRows() {
    let rows = state.filtered;
    if (state.tableType !== 'all') {
      rows = rows.filter((r) => r.t === state.tableType);
    }
    const sorted = [...rows];
    switch (state.tableSort) {
      case 'date_asc': sorted.sort((a, b) => (a.d || '').localeCompare(b.d || '')); break;
      case 'amt_desc': sorted.sort((a, b) => b.v - a.v); break;
      case 'amt_asc': sorted.sort((a, b) => a.v - b.v); break;
      default: sorted.sort((a, b) => (b.d || '').localeCompare(a.d || '')); break;
    }
    return sorted;
  }

  function renderLedgerTable() {
    const rows = getTableRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * state.pageSize;
    const slice = rows.slice(start, start + state.pageSize);

    $('tableCountInfo').textContent = `共 ${rows.length.toLocaleString()} 条记录`;
    $('pageInfo').textContent = `第 ${state.page} / ${totalPages} 页`;
    $('prevPageBtn').disabled = state.page <= 1;
    $('nextPageBtn').disabled = state.page >= totalPages;

    $('ledgerTbody').innerHTML = slice.length
      ? slice
          .map(
            (r) => `
          <tr>
            <td>${escapeHtml((r.d || '').slice(0, 16))}</td>
            <td><span class="pill ${r.t === 'expense' ? 'exp' : 'inc'}">${r.t === 'expense' ? '支出' : '收入'}</span></td>
            <td>${escapeHtml(r.c1)}</td>
            <td>${escapeHtml(r.c2)}</td>
            <td>${escapeHtml(r.a)}</td>
            <td class="num" style="color:var(${r.t === 'expense' ? '--expense' : '--income'})">${r.t === 'expense' ? '-' : '+'}${fmtMoney(r.v)}</td>
            <td>${escapeHtml([r.n, r.s, r.p].filter(Boolean).join(' · ') || '—')}</td>
          </tr>`
          )
          .join('')
      : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px">暂无匹配记录</td></tr>';
  }

  function exportFilteredCsv() {
    const rows = getTableRows();
    const header = ['日期', '类型', '一级分类', '二级分类', '账户', '金额', '成员', '商家', '项目', '备注'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([
        r.d, r.t === 'expense' ? '支出' : '收入', r.c1, r.c2, r.a, r.v, r.m || '', r.s || '', r.p || '', r.n || '',
      ].map(esc).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `suishouji_filtered_${new Date().toISOString().slice(0, 10)}.csv`);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ================= LOCAL FILE IMPORT (XLS / XLSX / CSV / JSON) =================
  function parseSuishoujiWorkbook(wb) {
    const records = [];
    const parseNum = (v) => {
      if (typeof v === 'number') return v;
      const n = parseFloat(String(v || '0').replace(/,/g, '').trim());
      return isNaN(n) ? 0 : n;
    };

    const handleSheet = (sheetName, forcedType) => {
      const ws = wb.Sheets[sheetName];
      if (!ws) return;
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false });
      if (rows.length < 2) return;
      const hdr = rows[0].map((h) => String(h || '').trim());
      const idx = (names, fallback) => {
        for (const n of names) {
          const i = hdr.findIndex((h) => h.includes(n));
          if (i !== -1) return i;
        }
        return fallback;
      };
      const iType = idx(['交易类型', '类型'], 0);
      const iDate = idx(['日期', '时间'], 1);
      const iC1 = idx(['一级分类', '分类'], 2);
      const iC2 = idx(['二级分类', '子分类'], 3);
      const iAcct = idx(['支出账户', '收入账户', '账户'], 4);
      const iAmt = idx(['金额'], 5);
      const iMem = idx(['成员'], 6);
      const iMer = idx(['商家'], 7);
      const iProj = idx(['项目'], 8);
      const iNote = idx(['备注'], 9);

      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 4) continue;
        const dt = String(row[iDate] || '').trim();
        if (!dt) continue;
        const rawType = String(row[iType] || '').trim();
        let t = forcedType;
        if (!t) {
          if (rawType.includes('收入')) t = 'income';
          else if (rawType.includes('支出')) t = 'expense';
          else continue;
        }
        const v = Math.round(Math.abs(parseNum(row[iAmt])) * 100) / 100;
        records.push({
          t,
          d: dt,
          c1: String(row[iC1] || '').trim() || '未分类',
          c2: String(row[iC2] || '').trim() || '其他',
          a: String(row[iAcct] || '').trim() || '未知账户',
          v,
          m: String(row[iMem] || '').trim(),
          s: String(row[iMer] || '').trim(),
          p: String(row[iProj] || '').trim(),
          n: String(row[iNote] || '').trim(),
        });
      }
    };

    if (wb.Sheets['支出'] || wb.Sheets['收入']) {
      handleSheet('支出', 'expense');
      handleSheet('收入', 'income');
    } else {
      handleSheet(wb.SheetNames[0], null);
    }
    return records;
  }

  function mergeRecords(oldRecs, newRecs) {
    const keyOf = (r) => `${r.t}|${r.d}|${r.c1}|${r.c2}|${r.a}|${r.v}|${r.n || ''}`;
    const seen = new Set(oldRecs.map(keyOf));
    const merged = [...oldRecs];
    let added = 0;
    for (const r of newRecs) {
      const k = keyOf(r);
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(r);
        added++;
      }
    }
    return { merged, added };
  }

  async function importLocalFile(file, mode = 'merge', fromLockScreen = false) {
    const statusBox = $('importResult');
    if (statusBox) {
      statusBox.className = 'status-box';
      statusBox.textContent = `正在本地解析 ${file.name}...`;
      statusBox.classList.remove('hidden');
    }
    try {
      let newRecords = [];
      let importedMeta = null;

      if (file.name.toLowerCase().endsWith('.json')) {
        const text = await file.text();
        const obj = JSON.parse(text);
        if (obj.ct && obj.salt && obj.iv) {
          throw new Error('这是加密后的 data.enc.json 文件，请直接输入密码解锁，或导入未加密的 .xls/.xlsx/.csv 账单。');
        }
        newRecords = Array.isArray(obj) ? obj : (obj.records || []);
        importedMeta = obj.meta || null;
      } else {
        if (typeof XLSX === 'undefined') {
          throw new Error('SheetJS 解析库未加载，请检查网络连接后刷新页面');
        }
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        newRecords = parseSuishoujiWorkbook(wb);
      }

      if (!newRecords.length) {
        throw new Error('未在文件中识别到有效的随手记收入/支出记录，请确认文件格式。');
      }

      let finalRecords = newRecords;
      let msg = `成功解析 ${newRecords.length.toLocaleString()} 条记录！`;
      if (!fromLockScreen && mode === 'merge' && state.records.length) {
        const { merged, added } = mergeRecords(state.records, newRecords);
        finalRecords = merged;
        msg = `智能合并完成：解析 ${newRecords.length.toLocaleString()} 条，新增 ${added.toLocaleString()} 条，当前共 ${finalRecords.length.toLocaleString()} 条。`;
      }

      const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
      const payload = {
        meta: {
          ...(state.rawPayload?.meta || {}),
          ...(importedMeta || {}),
          source: `本地导入 (${file.name})`,
          exportedAt: nowStr,
        },
        records: finalRecords,
        other: state.rawPayload?.other || [],
      };

      enterDashboard(payload);
      if (statusBox) {
        statusBox.className = 'status-box';
        statusBox.textContent = msg;
        statusBox.classList.remove('hidden');
      }
    } catch (err) {
      if (fromLockScreen) {
        $('unlockError').textContent = err.message || '导入失败';
        $('unlockError').classList.remove('hidden');
      } else if (statusBox) {
        statusBox.className = 'status-box err';
        statusBox.textContent = err.message || '导入失败';
        statusBox.classList.remove('hidden');
      }
    }
  }

  // ================= DOWNLOAD ENCRYPTED & GITHUB SYNC =================
  async function downloadEncryptedFile() {
    if (!state.rawPayload) return;
    let pwd = state.currentPassword;
    if (!pwd) {
      pwd = prompt('请设置用于加密 data.enc.json 的访问密码：');
      if (!pwd) return;
      state.currentPassword = pwd;
    }
    const env = await window.VaultCrypto.encryptPayload(state.rawPayload, pwd);
    const blob = new Blob([JSON.stringify(env)], { type: 'application/json' });
    downloadBlob(blob, 'data.enc.json');
  }

  function detectDefaultRepo() {
    const saved = localStorage.getItem(LS_GH_REPO);
    if (saved) return saved;
    if (location.hostname.endsWith('.github.io')) {
      const owner = location.hostname.replace('.github.io', '');
      const repo = location.pathname.split('/').filter(Boolean)[0] || '';
      if (owner && repo) return `${owner}/${repo}`;
    }
    return '';
  }

  async function pushEncryptedToGithub() {
    const statusBox = $('syncModalStatus');
    const repo = $('ghRepoInput').value.trim();
    const branch = $('ghBranchInput').value.trim() || 'main';
    const token = $('ghTokenInput').value.trim();
    const newPwd = $('ghEncryptPwdInput').value.trim() || state.currentPassword;

    statusBox.classList.remove('hidden');
    if (!repo || !repo.includes('/')) {
      statusBox.className = 'status-box err';
      statusBox.textContent = '请填写正确的 GitHub 仓库名，格式为 用户名/仓库名';
      return;
    }
    if (!token) {
      statusBox.className = 'status-box err';
      statusBox.textContent = '请填写具备 Contents 写权限的 GitHub Personal Access Token';
      return;
    }
    if (!newPwd) {
      statusBox.className = 'status-box err';
      statusBox.textContent = '请填写数据加密密码';
      return;
    }

    localStorage.setItem(LS_GH_REPO, repo);
    localStorage.setItem(LS_GH_BRANCH, branch);
    localStorage.setItem(LS_GH_TOKEN, token);

    const btn = $('pushToGithubBtn');
    btn.disabled = true;
    statusBox.className = 'status-box';
    statusBox.textContent = '1/3 正在浏览器本地进行 AES-256-GCM 加密...';

    try {
      const env = await window.VaultCrypto.encryptPayload(state.rawPayload, newPwd);
      const jsonStr = JSON.stringify(env);
      const bytes = new TextEncoder().encode(jsonStr);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      const b64Content = btoa(bin);

      statusBox.textContent = '2/3 正在检查仓库现有 data.enc.json...';
      const apiUrl = `https://api.github.com/repos/${repo}/contents/data.enc.json`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      };

      let sha = undefined;
      const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (getRes.ok) {
        const info = await getRes.json();
        sha = info.sha;
      }

      statusBox.textContent = '3/3 正在推送加密数据包到 GitHub...';
      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: `chore: update encrypted ledger data (${new Date().toISOString().slice(0, 16)})`,
          content: b64Content,
          branch,
          ...(sha ? { sha } : {}),
        }),
      });
      if (!putRes.ok) {
        const errData = await putRes.json().catch(() => ({}));
        throw new Error(errData.message || `GitHub API 错误 (${putRes.status})`);
      }

      state.currentPassword = newPwd;
      state.remoteEnvelope = env;
      statusBox.className = 'status-box';
      statusBox.textContent = '✅ 同步成功！GitHub Pages 通常在 30–60 秒内完成自动更新，所有设备打开即可获取最新数据。';
    } catch (err) {
      statusBox.className = 'status-box err';
      statusBox.textContent = '同步失败：' + (err.message || err);
    } finally {
      btn.disabled = false;
    }
  }

  // ================= MODAL & UI WIRING =================
  function openModal(id) {
    $(id).classList.remove('hidden');
    if (id === 'syncModal') {
      $('ghRepoInput').value = detectDefaultRepo();
      $('ghBranchInput').value = localStorage.getItem(LS_GH_BRANCH) || 'main';
      $('ghTokenInput').value = localStorage.getItem(LS_GH_TOKEN) || '';
      $('ghEncryptPwdInput').value = '';
      $('syncModalStatus').classList.add('hidden');
    }
  }
  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function initTheme() {
    const saved = localStorage.getItem(LS_THEME) || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(LS_THEME, next);
    if (state.rawPayload) applyFiltersAndRender();
  }

  function bindEvents() {
    $('togglePwdBtn').addEventListener('click', () => {
      const inp = $('passwordInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    $('unlockForm').addEventListener('submit', (e) => {
      e.preventDefault();
      handleUnlock($('passwordInput').value);
    });

    $('lockFileInput').addEventListener('change', (e) => {
      if (e.target.files[0]) importLocalFile(e.target.files[0], 'replace', true);
      e.target.value = '';
    });

    $('themeToggleBtn').addEventListener('click', toggleTheme);
    $('lockBtn').addEventListener('click', lockDashboard);
    $('openImportBtn').addEventListener('click', () => openModal('importModal'));
    $('openSyncBtn').addEventListener('click', () => openModal('syncModal'));
    $('refreshRemoteBtn').addEventListener('click', async () => {
      const env = await fetchRemoteEncrypted();
      if (env && state.currentPassword) {
        try {
          const payload = await window.VaultCrypto.decryptEnvelope(env, state.currentPassword);
          enterDashboard(payload);
        } catch {
          lockDashboard();
        }
      }
    });

    $('yearFilter').addEventListener('change', (e) => { state.year = e.target.value; applyFiltersAndRender(); });
    $('accountFilter').addEventListener('change', (e) => { state.account = e.target.value; applyFiltersAndRender(); });
    $('categoryFilter').addEventListener('change', (e) => { state.category = e.target.value; state.expenseDrillCat = null; applyFiltersAndRender(); });
    let searchTimer;
    $('globalSearch').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = e.target.value;
        applyFiltersAndRender();
      }, 220);
    });
    $('resetFiltersBtn').addEventListener('click', () => {
      state.year = 'ALL'; state.account = 'ALL'; state.category = 'ALL'; state.search = ''; state.expenseDrillCat = null;
      $('yearFilter').value = 'ALL'; $('accountFilter').value = 'ALL'; $('categoryFilter').value = 'ALL'; $('globalSearch').value = '';
      applyFiltersAndRender();
    });

    $('trendModeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      $('trendModeGroup').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.trendMode = btn.dataset.mode;
      renderMonthlyChart();
    });

    $('habitModeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      $('habitModeGroup').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.habitMode = btn.dataset.mode;
      renderHabitChart();
    });

    $('expPieBackBtn').addEventListener('click', () => {
      state.expenseDrillCat = null;
      renderExpensePie();
    });

    $('tableTypeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      $('tableTypeGroup').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.tableType = btn.dataset.type;
      state.page = 1;
      renderLedgerTable();
    });
    $('tableSortSelect').addEventListener('change', (e) => {
      state.tableSort = e.target.value;
      state.page = 1;
      renderLedgerTable();
    });
    $('prevPageBtn').addEventListener('click', () => { if (state.page > 1) { state.page--; renderLedgerTable(); } });
    $('nextPageBtn').addEventListener('click', () => { state.page++; renderLedgerTable(); });
    $('exportCsvBtn').addEventListener('click', exportFilteredCsv);

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.dataset.close));
    });

    const dz = $('dropZone');
    const fi = $('modalFileInput');
    dz.addEventListener('click', () => fi.click());
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) {
        const mode = document.querySelector('input[name="importMode"]:checked')?.value || 'merge';
        importLocalFile(file, mode, false);
      }
    });
    fi.addEventListener('change', (e) => {
      if (e.target.files[0]) {
        const mode = document.querySelector('input[name="importMode"]:checked')?.value || 'merge';
        importLocalFile(e.target.files[0], mode, false);
      }
      e.target.value = '';
    });

    $('downloadEncBtn').addEventListener('click', downloadEncryptedFile);
    $('goToSyncFromImportBtn').addEventListener('click', () => {
      closeModal('importModal');
      openModal('syncModal');
    });
    $('pushToGithubBtn').addEventListener('click', pushEncryptedToGithub);

    window.addEventListener('resize', () => {
      Object.values(state.charts).forEach((ch) => ch && ch.resize());
    });
  }

  // ================= BOOT =================
  async function boot() {
    initTheme();
    bindEvents();
    const env = await fetchRemoteEncrypted();
    const savedPwd = localStorage.getItem(LS_PWD);
    if (savedPwd) {
      $('passwordInput').value = savedPwd;
      $('rememberPwd').checked = true;
      if (env) {
        handleUnlock(savedPwd);
      }
    }
  }

  boot();
})();
