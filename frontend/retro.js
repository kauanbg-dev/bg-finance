// Retrospectiva do ano: lê os lançamentos do painel e monta as telas. ?ano=2025 abre outro ano.
(() => {
  const TZ = 'America/Sao_Paulo';
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  // cada tela tem a cor de uma cédula do real
  const NOTE = {
    's-msg': ['#1d5c9e', '#f2f8ff'], 's-open': ['#1d5c9e', '#f2f8ff'], 's-left': ['#5b3f86', '#f8f3ff'],
    's-months': ['#a8323a', '#fff3f1'], 's-cats': ['#f0bd3a', '#2b1f00'], 's-place': ['#8c4a22', '#fff4ea'],
    's-sim': ['#0f6f7d', '#effcff'], 's-end': ['#4a4f57', '#f7f5ef'],
  };
  const SAVED = 'Dinheiro guardado';
  const WITHDRAW = 'Resgate';
  const $ = (id) => document.getElementById(id);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const money = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const sum = (list) => list.reduce((s, t) => s + t.amount, 0);
  const short = (s, n = 28) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayOf = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dayFmt.format(new Date(value)));
  const today = dayFmt.format(new Date());

  function group(list, keyOf) {
    const map = new Map();
    for (const t of list) {
      const key = keyOf(t);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(t);
    }
    return map;
  }
  const ranking = (list) => [...group(list, (t) => t.category)].map(([name, items]) => ({ name, total: sum(items) })).sort((a, b) => b.total - a.total);

  let preview = new URLSearchParams(location.search).get('preview') === '1';
  try {
    preview = preview || sessionStorage.getItem('bg-preview') === '1';
  } catch {
    /* sem storage, vale só o endereço */
  }
  const asked = new URLSearchParams(location.search).get('ano');
  const thisYear = Number(today.slice(0, 4));
  // em janeiro e fevereiro a retrospectiva ainda é a do ano que passou
  const year = /^20\d{2}$/.test(asked || '') ? Number(asked) : Number(today.slice(5, 7)) <= 2 ? thisYear - 1 : thisYear;

  function message(title, text) {
    $('msg-title').textContent = title;
    $('msg-text').textContent = text;
  }

  // ---------- contas ----------
  function summarize(rows) {
    const all = rows
      .map((t) => ({ day: dayOf(String(t.date)), description: String(t.description || '').trim(), category: t.category_name || 'Outros', amount: Number(t.amount), type: t.type }))
      .filter((t) => t.day.startsWith(`${year}-`) && t.day <= today && Number.isFinite(t.amount));
    // guardar na caixinha não é gasto e resgatar não é renda: os dois entram separados
    const spent = all.filter((t) => t.type === 'expense' && t.category !== SAVED);
    const earned = all.filter((t) => t.type === 'income' && t.category !== WITHDRAW);
    const kept = sum(all.filter((t) => t.type === 'expense' && t.category === SAVED)) - sum(all.filter((t) => t.type === 'income' && t.category === WITHDRAW));
    if (!spent.length) return null;

    const months = MONTHS.map((_, m) => sum(spent.filter((t) => Number(t.day.slice(5, 7)) === m + 1)));
    const used = all.map((t) => Number(t.day.slice(5, 7)));
    const last = year === thisYear ? Number(today.slice(5, 7)) : 12;
    const span = last - Math.min(...used) + 1;

    // "PADARIA 123" e "Padaria" são o mesmo lugar; conta fixa e fatura não são passeio
    const visits = spent.filter((t) => !['Moradia', 'Contas', 'Assinaturas', 'Impostos'].includes(t.category) && !/^fatura\b/i.test(t.description));
    const placeKey = (t) => t.description.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const place = [...group(visits, placeKey)].filter(([key]) => key.length > 1).map(([, items]) => items).sort((a, b) => b.length - a.length || sum(b) - sum(a))[0];

    const income = sum(earned);
    const out = sum(spent);
    return { all, spent, months, span, kept, income, out, left: income - out, cats: ranking(spent), place: place && place.length >= 3 ? place : null };
  }

  // ---------- telas ----------
  function big(el, value) {
    el.textContent = money(value);
    const n = el.textContent.length;
    el.style.fontSize = n > 9 ? `min(${Math.floor(138 / n)}vw, ${Math.floor(610 / n)}px)` : '';
  }

  function fill(d) {
    const screens = ['s-open', 's-left', 's-months', 's-cats'];
    const running = year === thisYear && today.slice(5) !== '12-31';
    const untilDay = `${Number(today.slice(8))} de ${MONTHS[Number(today.slice(5, 7)) - 1]}`;
    $('open-title').textContent = `Seu ${year}, em dinheiro.`;
    $('open-count').textContent = `${d.all.length === 1 ? 'Foi 1 lançamento' : `Foram ${d.all.length} lançamentos`}${running ? ` até ${untilDay}` : ''}.`;

    const short0 = d.left < 0;
    $('left-label').textContent = short0 ? 'Saiu mais do que entrou. A diferença foi de' : 'De tudo que entrou, sobrou';
    $('inc').textContent = money(d.income);
    $('out').textContent = money(d.out);
    $('kept').textContent = money(d.kept);
    $('kept-row').hidden = d.kept < 1;
    big($('left'), Math.abs(d.left));

    const top = Math.max(...d.months);
    const hot = d.months.indexOf(top);
    $('mh').textContent = `${cap(MONTHS[hot])} foi o mês que mais pesou.`;
    const pick = (m) => {
      [...$('months').children].forEach((b, i) => {
        b.classList.toggle('sel', i === m);
        b.setAttribute('aria-pressed', String(i === m));
      });
      const lead = ranking(d.spent.filter((t) => Number(t.day.slice(5, 7)) === m + 1))[0];
      const partial = running && m + 1 === Number(today.slice(5, 7)) ? ` até dia ${Number(today.slice(8))}` : '';
      $('mp').textContent = lead
        ? `${cap(MONTHS[m])}: ${money(d.months[m])}${partial}. A maior parte foi em ${short(lead.name)}, com ${money(lead.total)}.`
        : `${cap(MONTHS[m])}: nenhum gasto anotado.`;
    };
    d.months.forEach((value, m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `${MONTHS[m]}, ${money(value)}`);
      const bar = document.createElement('span');
      bar.style.height = `${Math.max(1, (value / top) * 86)}%`;
      b.append(bar, MONTHS[m][0].toUpperCase());
      b.addEventListener('click', () => pick(m));
      $('months').append(b);
    });
    pick(hot);

    $('ch').textContent = `${short(d.cats[0].name, 22)} levou ${Math.round((d.cats[0].total / d.out) * 100)}% do que você gastou.`;
    for (const c of d.cats.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'cat';
      const line = document.createElement('div');
      const name = document.createElement('span');
      name.className = 'k';
      name.textContent = c.name;
      const total = document.createElement('b');
      total.textContent = money(c.total);
      line.append(name, total);
      const bar = document.createElement('span');
      bar.style.width = `${(c.total / d.cats[0].total) * 100}%`;
      row.append(line, bar);
      $('cats').append(row);
    }

    if (d.place) {
      screens.push('s-place');
      $('ph').textContent = `${short(d.place[0].description, 24)}: ${d.place.length} vezes no ano.`;
      $('pp').textContent = `Cada ponto é um dia de ${year}. Os acesos são os dias em que esse gasto apareceu. Somando tudo, ${money(sum(d.place))}.`;
      const hits = new Set(d.place.map((t) => t.day));
      for (let day = new Date(Date.UTC(year, 0, 1)); day.getUTCFullYear() === year; day.setUTCDate(day.getUTCDate() + 1)) {
        const iso = day.toISOString().slice(0, 10);
        const dot = document.createElement('i');
        dot.className = hits.has(iso) ? 'h' : iso > today ? 'f' : '';
        $('year').append(dot);
      }
    }

    // só o que dá para cortar; com menos de 12 meses anotados, projeta para o ano inteiro
    const flexible = d.cats.filter((c) => !['Moradia', 'Contas', 'Impostos', 'Outros'].includes(c.name)).slice(0, 4);
    if (flexible.length) {
      screens.push('s-sim');
      $('sim-title').textContent = `E se ${year + 1} fosse um pouco diferente?`;
      let chosen = flexible[0];
      const simulate = () => {
        const cut = Number($('cut').value);
        const saved = (chosen.total / d.span) * 12 * (cut / 100);
        $('sl').textContent = `Gastando ${cut}% menos em ${short(chosen.name)}`;
        big($('sim'), saved);
        $('simp').textContent = `Dá ${money(saved / 12)} por mês.`;
        [...$('chips').children].forEach((b, i) => {
          b.classList.toggle('sel', flexible[i] === chosen);
          b.setAttribute('aria-pressed', String(flexible[i] === chosen));
        });
      };
      for (const c of flexible) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = short(c.name, 22);
        b.addEventListener('click', () => {
          chosen = c;
          simulate();
        });
        $('chips').append(b);
      }
      $('cut').addEventListener('input', simulate);
      simulate();
    }

    screens.push('s-end');
    $('end-label').textContent = short0 ? `Em ${year}, faltou` : `Em ${year}, sobrou`;
    big($('fl'), Math.abs(d.left));
    const facts = [['Gasto médio por mês', money(d.out / d.span)], ['Mês mais caro', cap(MONTHS[hot])], ['Maior categoria', short(d.cats[0].name)]];
    if (d.kept >= 1) facts.push(['Nas caixinhas', money(d.kept)]);
    else if (d.place) facts.push(['Gasto mais repetido', short(d.place[0].description, 22)]);
    for (const [label, value] of facts) {
      const box = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      box.append(dt, dd);
      $('fd').append(box);
    }
    $('fp').textContent = short0 || d.income <= 0 ? '' : `Isso é ${Math.round((d.left / d.income) * 100)}% de tudo que entrou.`;
    return screens;
  }

  // ---------- desenho de cédula feito com os gastos de cada mês ----------
  let frame = 0;
  function draw(first, turn, months) {
    cancelAnimationFrame(frame);
    const canvas = $('ros');
    const g = canvas.getContext('2d');
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const dpr = devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    g.scale(dpr, dpr);
    const low = Math.min(...months);
    const range = Math.max(...months) - low || 1;
    const level = (angle) => {
      const x = (angle / (2 * Math.PI)) * 12;
      const i = Math.floor(x) % 12;
      const s = (1 - Math.cos((x - Math.floor(x)) * Math.PI)) / 2;
      return (months[i] * (1 - s) + months[(i + 1) % 12] * s - low) / range;
    };
    const cx = first ? w * 0.5 : w * 0.92;
    const cy = first ? h * 0.25 : h * 0.14;
    const radius = first ? Math.min(w * 0.4, h * 0.2) : w * 0.5;
    const lines = 26;
    g.strokeStyle = getComputedStyle($('app')).getPropertyValue('--ink');
    g.globalAlpha = first ? 0.55 : 0.13;
    g.lineWidth = 0.8;
    const line = (n) => {
      g.beginPath();
      for (let s = 0; s <= 720; s += 1) {
        const a = (s / 720) * 2 * Math.PI;
        const r = radius * (0.42 + 0.4 * level(a) * (n / lines) + (0.2 * n) / lines) + radius * 0.1 * Math.sin(a * (7 + turn) + n * 0.24);
        g.lineTo(cx + r * Math.sin(a), cy - r * Math.cos(a));
      }
      g.stroke();
    };
    let k = 0;
    const step = () => {
      line(k);
      k += 1;
      if (k < lines) frame = requestAnimationFrame(step);
    };
    if (calm) while (k < lines) line(k++);
    else step();
  }

  // ---------- navegação ----------
  function start(screens, data) {
    let current = 0;
    let counting = 0;
    $('bars').innerHTML = '<i></i>'.repeat(screens.length);
    $('nav').hidden = false;

    const countUp = () => {
      const el = $('left');
      const target = Math.abs(data.left);
      cancelAnimationFrame(counting);
      if (calm) return;
      const t0 = performance.now();
      const tick = (t) => {
        const p = Math.min(1, Math.max(0, (t - t0) / 900));
        el.textContent = money(target * (1 - (1 - p) ** 3));
        if (p < 1) counting = requestAnimationFrame(tick);
      };
      counting = requestAnimationFrame(tick);
    };

    const go = (i) => {
      current = Math.max(0, Math.min(screens.length - 1, i));
      const id = screens[current];
      document.querySelectorAll('section').forEach((s) => s.classList.toggle('on', s.id === id));
      [...$('bars').children].forEach((b, k) => b.classList.toggle('on', k <= current));
      const [bg, ink] = NOTE[id];
      const style = $('app').style;
      style.setProperty('--bg', bg);
      style.setProperty('--ink', ink);
      style.setProperty('--soft', `${ink}38`);
      document.querySelector('meta[name="theme-color"]').content = bg;
      $('prev').disabled = current === 0;
      $('next').textContent = current === screens.length - 1 ? 'Ver de novo' : 'Continuar';
      if (id === 's-left') countUp();
      draw(current === 0, current, data.months);
    };

    $('next').addEventListener('click', () => go(current === screens.length - 1 ? 0 : current + 1));
    $('prev').addEventListener('click', () => go(current - 1));
    addEventListener('keydown', (e) => {
      if (e.target.type === 'range') return;
      if (e.key === 'ArrowRight') go(current + 1);
      if (e.key === 'ArrowLeft') go(current - 1);
    });
    let from = null;
    $('app').addEventListener('touchstart', (e) => {
      from = e.target.type === 'range' ? null : e.touches[0].clientX;
    }, { passive: true });
    $('app').addEventListener('touchend', (e) => {
      if (from === null) return;
      const moved = e.changedTouches[0].clientX - from;
      if (Math.abs(moved) > 60) go(current + (moved < 0 ? 1 : -1));
    });
    addEventListener('resize', () => draw(current === 0, current, data.months));
    go(0);
  }

  // ---------- conta demo ----------
  function sample() {
    let seed = 2026;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const rows = [];
    for (let m = 1; m <= 12; m += 1) {
      const add = (d, description, category_name, amount, type = 'expense') => rows.push({ date: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, description, category_name, amount, type });
      add(5, 'Salário', 'Salário', 4200, 'income');
      add(8, 'Aluguel', 'Moradia', 1150);
      add(12, 'Luz e internet', 'Contas', 215 + rnd() * 50);
      add(15, 'Streaming', 'Assinaturas', 44.9);
      add(6, 'Caixinha', SAVED, 300);
      if (m === 7) add(10, 'Viagem', 'Lazer', 980);
      for (let d = 1; d <= new Date(Date.UTC(year, m, 0)).getUTCDate(); d += 1) {
        const w = new Date(Date.UTC(year, m - 1, d)).getUTCDay();
        if (w === 6 && rnd() < 0.85) add(d, 'Mercado', 'Alimentação', 110 + rnd() * 90);
        if (rnd() < (w === 0 ? 0.55 : 0.3)) add(d, 'Padaria', 'Alimentação', 9 + rnd() * 17);
        if (w > 0 && w < 6 && rnd() < 0.38) add(d, 'Corrida de app', 'Transporte', 12 + rnd() * 18);
        if (w > 4 && rnd() < (m === 7 ? 0.95 : 0.4)) add(d, 'Bar e cinema', 'Lazer', 45 + rnd() * (m === 7 ? 190 : 80));
      }
    }
    return rows;
  }

  async function load() {
    if (preview) {
      $('tag').textContent = 'Dados de exemplo';
      $('close').href = '/?preview=1';
      return sample();
    }
    const response = await fetch('/transactions', { credentials: 'include', cache: 'no-store' });
    if (response.status === 401 || response.status === 403) {
      location.replace('/login.html');
      return null;
    }
    if (!response.ok) throw new Error('falhou');
    return response.json();
  }

  document.title = `Retrospectiva ${year} | BG Finance`;
  load()
    .then((rows) => {
      if (!rows) return;
      const data = summarize(rows);
      if (!data) {
        message(`Ainda não há gastos em ${year}.`, 'Quando você lançar despesas no Painel, a retrospectiva aparece aqui.');
        return;
      }
      start(fill(data), data);
    })
    .catch(() => message('Não deu para carregar.', 'Confira a internet, feche e abra a retrospectiva de novo.'));
})();
