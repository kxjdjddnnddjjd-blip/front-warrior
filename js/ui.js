// =====================================================================
//  FRONT WARRIOR — интерфейс, управление, отрисовка юнитов
// =====================================================================
const $ = id => document.getElementById(id);
const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const UI = {
  state: 'loading', selMode: 'single', panel: null, mode: null, buildType: null,
  selCountry: -1, difficulty: 1, optAlliances: true, optConflicts: true, optLiving: true, focusOpen: false,
  mouse: { x: 0, y: 0 }, pan: null, drag: null, drawing: null, box: null,
  infoEnt: -1, drift: 1, lastPanelRender: 0, tickCount: 0,
};

function flagImg(e, cls = 'flag') {
  if (!e) return '';
  return e.iso2
    ? `<img class="${cls}" src="https://flagcdn.com/w160/${e.iso2}.png" alt="" onerror="this.style.visibility='hidden'">`
    : `<div class="${cls}" style="background:${e.color}"></div>`;
}
function factionBadge(f) { return f ? `<span class="badge ${f.toLowerCase()}">${FACTIONS[f].name}</span>` : ''; }
function speedMs() { return (NET.mode === 'mp' ? SPEED_MS_MP : SPEED_MS)[G.speed]; }

// ---------- журнал / уведомления / события ----------
UI.log = function (msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'lg ' + kind;
  el.innerHTML = (UI.state === 'game' ? `<b>${G.dateStr()}</b>` : '') + msg;
  const box = $('log');
  box.prepend(el);
  while (box.children.length > 7) box.lastChild.remove();
  setTimeout(() => { el.style.transition = 'opacity 1s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 1000); }, 14000);
};
UI.toast = function (msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = msg;
  $('toasts').append(el);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  setTimeout(() => { el.style.transition = 'opacity .5s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 500); }, 2600);
};
const evQueue = [];
UI.event = function (ev) {
  // события из симуляции — простые данные; кнопки строим здесь
  if (!ev.buttons) {
    if (ev.peaceFrom !== undefined) {
      const from = ev.peaceFrom;
      ev.buttons = [['Принять мир', () => sendCommand({ type: 'peaceReply', from, accept: true }), 'green'], ['Отклонить', () => sendCommand({ type: 'peaceReply', from, accept: false })]];
    } else if (ev.conference !== undefined) {
      const t = ev.conference;
      ev.buttons = [
        ['Аннексировать', () => sendCommand({ type: 'conference', target: t, choice: 'annex' }), 'red'],
        ['Сделать вассалом', () => sendCommand({ type: 'conference', target: t, choice: 'puppet' }), 'gold'],
        ['Только занятые земли', () => sendCommand({ type: 'conference', target: t, choice: 'occupied' })],
        ['Решить позже', null],
      ];
    } else if (ev.callToArms !== undefined) {
      const t = ev.callToArms;
      ev.buttons = [['Вступить в войну', () => sendCommand({ type: 'joinWar', target: t }), 'red'], ['Остаться в стороне', null]];
    } else if (ev.news) {
      ev.buttons = [[pick(['Интересно…', 'Мир уже не будет прежним', 'Это изменит всё', 'Понятно', 'Тревожные новости']), null, 'gold']];
    } else if (ev.gameOver) {
      ev.buttons = NET.mode === 'mp' ? [['Наблюдать', null], ['Выйти в меню', () => leaveGame(), 'red']] : [['Главное меню', () => UI.toMenu()]];
    } else ev.buttons = [['OK', null]];
  }
  evQueue.push(ev);
  if (NET.mode === 'single' && UI.state === 'game') G.paused = true;
  if (evQueue.length === 1) showEvent();
  UI.updateTop();
};
function showEvent() {
  const ev = evQueue[0]; if (!ev) return;
  $('modal').classList.toggle('news', !!ev.news);
  if (ev.news) {
    const n = ev.news;
    $('evTitle').innerHTML = '<span class="np-mast">ВЕСТИ МИРА</span>';
    $('evPic').textContent = n.i || '📰';
    $('evText').innerHTML = `<div class="np-date">${esc(n.d || '')} · экстренный выпуск · цена 5 коп.</div>
      <div class="np-head">${n.h}</div><div class="np-sub">${n.s || ''}</div><div class="np-body">${n.t || ''}</div>`;
  } else {
    $('evTitle').textContent = ev.title;
    $('evPic').textContent = ev.icon || '📜';
    $('evText').innerHTML = ev.text;
  }
  const bb = $('evBtns'); bb.innerHTML = '';
  ev.buttons.forEach(([label, fn, cls], i) => {
    const b = document.createElement('button');
    b.className = 'btn ' + (cls || (i === 0 ? 'gold' : ''));
    b.textContent = label;
    b.onclick = () => closeEvent(fn);
    bb.append(b);
  });
  $('modalWrap').classList.remove('hidden');
}
function closeEvent(fn) {
  evQueue.shift();
  $('modalWrap').classList.add('hidden');
  if (fn) fn();
  if (evQueue.length) showEvent();
}

// ---------- газета ----------
UI.newsArchive = [];
UI.news = function (n, popup, log) {
  UI.newsArchive.unshift(n);
  if (UI.newsArchive.length > 60) UI.newsArchive.pop();
  if (log) UI.log(`📰 <b style="color:#e3c878">${n.h}</b> — ${n.s || ''}`, 'info');
  if (popup && UI.state === 'game') UI.event({ news: n });
  if (UI.panel === 'news') renderPanel();
};

// ---------- чат ----------
UI.chat = function (name, text) {
  const line = `<div class="ch"><b>${esc(name)}:</b> ${esc(text)}</div>`;
  for (const id of ['roomChat', 'chatLog']) {
    const box = $(id); if (!box) continue;
    box.insertAdjacentHTML('beforeend', line);
    while (box.children.length > 40) box.firstChild.remove();
    box.scrollTop = box.scrollHeight;
  }
  if (UI.state === 'game') { $('chatBox').classList.add('active'); clearTimeout(UI.chatT); UI.chatT = setTimeout(() => { if (document.activeElement !== $('chatInput')) $('chatBox').classList.remove('active'); }, 8000); }
};
function sendChat(input) {
  const t = input.value.trim();
  if (t) NET.send({ t: 'chat', text: t });
  input.value = '';
}

// ---------- верхняя панель ----------
UI.updateTop = function () {
  if (UI.state !== 'game' || G.me < 0) return;
  const P = G.me, s = me();
  const net = s.income - s.upkeep;
  const pers = personnelOf(P), nArm = G.armies.filter(a => a.owner === P).length;
  const queued = G.buildings.filter(b => b.owner === P && !b.done).length;
  const nWars = G.foes[P] ? G.foes[P].size : 0;
  const res = [
    ['💵', `${fmtB(s.money)} млрд $`, `<span class="delta ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${fmtB(net)}/день</span>`, 'Бюджет: доход от промышленности минус содержание армии'],
    ['🪙', `${s.gold.toFixed(1).replace('.', ',')} т`, `<span class="delta pos">+${(builtCount(P, 'mine') * 0.25).toFixed(2).replace('.', ',')}/день</span>`, 'Золотой запас: нужен для ПВО, ПУ и крупных армий'],
    ['🏭', `${s.factories + builtCount(P, 'factory')}`, 'заводы', 'Промышленность: базовые + построенные заводы'],
    ['👥', fmtPeople(s.manpower), 'резервы', 'Людские резервы для пополнения и новых армий'],
    ['🪖', fmtPeople(pers), `${nArm} арм. · ${Math.round(pers / 10000)} див.`, 'Вооружённые силы (активный личный состав)'],
    ['🔨', `${queued}`, `слотов ${buildSlots(P)}`, 'Стройки в очереди / одновременно строится'],
    ['🌡️', `${Math.round(s.tension)}%`, 'напряжённость', 'Мировая напряжённость: чем выше, тем вероятнее, что соседи нападут на вас'],
    ['⚔️', `${nWars}`, 'войн', 'Количество противников'],
  ];
  const cf = s.focus && focusById(P, s.focus.id);
  res.unshift(['🎯', cf ? cf.name : 'Нет фокуса', cf ? `${s.focus.days - s.focus.p} дн.` : '<span class="delta neg">выберите (N)</span>', 'Национальный фокус — нажмите, чтобы открыть дерево (N)']);
  $('tbRes').innerHTML = res.map((r, i) => `<div class="res ${i === 0 ? 'focus-res' : ''}" title="${r[3]}"><span class="ic">${r[0]}</span><div><div class="val">${r[1]}</div><div class="lbl">${r[2]}</div></div></div>`).join('');
  if (UI.focusOpen) renderFocus();
  $('tbDate').textContent = G.dateStr();
  $('dateBox').classList.toggle('paused', G.paused);
  [...$('speedPips').children].forEach((p, i) => p.classList.toggle('on', i < G.speed));
  const pb = $('btnPause');
  pb.textContent = G.paused ? '▶' : '❚❚';
  pb.classList.toggle('paused', G.paused);
  $('pausedBanner').classList.toggle('hidden', !G.paused || G.over);
  $('tbFaction').innerHTML = (NET.mode === 'mp' ? `👤 ${esc(NET.name)} · ` : '') + (s.faction ? `Альянс: ${FACTIONS[s.faction].name}` : 'Без альянса');
  $('tbName').textContent = M.entities[P].name;
};

function togglePause() {
  if (G.over || UI.state !== 'game') return;
  sendCommand({ type: 'pause' });
}
function setSpeed(s) {
  if (NET.mode === 'mp' && !NET.isHost) return UI.toast('Скоростью управляет хост', 'warn');
  sendCommand({ type: 'speed', s: clamp(s, 1, 5) });
}

UI.afterTick = function (n) {
  if (UI.state !== 'game') return;
  UI.tickCount += n;
  UI.updateTop();
  updateArmyBar();
  const t = performance.now();
  if (UI.panel && (n === 0 || t - UI.lastPanelRender > 400)) { renderPanel(); UI.lastPanelRender = t; }
  if (UI.infoEnt >= 0 && (n === 0 || UI.tickCount % 3 === 0)) renderInfo();
};

// ---------- режимы ----------
function setMode(m, buildType) {
  if (m && UI.mode === m && (m !== 'build' || UI.buildType === buildType)) m = null;
  UI.mode = m; UI.buildType = m === 'build' ? buildType : null;
  UI.drawing = null;
  document.querySelectorAll('#leftbar .tool').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  const hint = $('modeHint');
  const texts = {
    build: () => `Строительство: ${BUILD[UI.buildType].name} — ЛКМ по своей территории · ПКМ/Esc — отмена`,
    arrow: () => 'СТРЕЛКА НАСТУПЛЕНИЯ: зажмите ЛКМ и ведите от своих войск вглубь врага. Пойдут выбранные армии (или ближайшие)',
    front: () => 'ЛИНИЯ ФРОНТА: проведите линию ЛКМ — армии распределятся вдоль неё и займут оборону',
    missile: () => `РАКЕТНЫЙ УДАР: ЛКМ по вражеской территории в радиусе ПУ (${MISSILE_RANGE}°) · 0,3 млрд $ за пуск`,
  };
  if (m) { hint.textContent = texts[m](); hint.classList.remove('hidden'); } else hint.classList.add('hidden');
  M.canvas.classList.toggle('cross', !!m);
  if (UI.panel === 'build') renderPanel();
}

// ---------- боковые панели ----------
function togglePanel(name) {
  if (name === 'focus') return toggleFocus();
  UI.panel = UI.panel === name ? null : name;
  document.querySelectorAll('#leftbar [data-panel]').forEach(b => { if (b.dataset.panel !== 'focus') b.classList.toggle('on', b.dataset.panel === UI.panel); });
  $('sidePanel').classList.toggle('hidden', !UI.panel);
  if (UI.panel) renderPanel();
}

function renderPanel() {
  if (!UI.panel || UI.state !== 'game' || G.me < 0) return;
  const sp = $('sidePanel');
  const oldBody = sp.querySelector('.side-body');
  const st = oldBody ? oldBody.scrollTop : 0;
  const titles = { build: 'Строительство', army: 'Вооружённые силы', war: 'Войны и дипломатия', eco: 'Экономика', news: 'Вести мира' };
  let h = '';
  const P = G.me, s = me();
  if (UI.panel === 'build') {
    const slots = buildSlots(P);
    h += `<div class="sec-title">Новая постройка</div>`;
    for (const [t, d] of Object.entries(BUILD)) {
      const ok = s.money >= d.cost && s.gold >= d.gold;
      h += `<div class="bcard ${UI.mode === 'build' && UI.buildType === t ? 'on' : ''} ${ok ? '' : 'na'}" data-act="build" data-t="${t}">
        <div class="bi">${d.icon}</div>
        <div><div class="bn">${d.name}</div>
        <div class="bc">${fmtB(d.cost)} млрд $${d.gold ? ` · ${d.gold} т золота` : ''} · ${d.days} дн.</div>
        <div class="bd">${d.desc}</div></div></div>`;
    }
    const q = G.buildings.filter(b => b.owner === P && !b.done);
    h += `<div class="sec-title">Очередь строительства (одновременно: ${slots})</div>`;
    if (!q.length) h += `<div class="note">Очередь пуста. Выберите постройку и нажмите на свою территорию.</div>`;
    q.forEach((b, i) => {
      const d = BUILD[b.type], pct = b.progress / d.days * 100;
      h += `<div class="qrow"><span>${d.icon}</span><div>${d.name}${i >= slots ? ' <span class="note">(ожидает)</span>' : ''}<div class="pbar"><i style="width:${pct}%"></i></div></div><span class="note">${Math.ceil(d.days - b.progress)} дн.</span></div>`;
    });
    h += `<div class="sec-title">Построено</div>`;
    h += Object.entries(BUILD).map(([t, d]) => `<div class="kv"><span>${d.icon} ${d.name}</span><span>${builtCount(P, t)}</span></div>`).join('');
    const ready = G.buildings.filter(b => b.owner === P && b.type === 'launcher' && b.done);
    if (ready.length) h += `<div class="note" style="margin-top:6px">ПУ готовы к пуску: ${ready.filter(b => b.cd <= 0).length} из ${ready.length}</div>`;
  } else if (UI.panel === 'army') {
    const mine = G.armies.filter(a => a.owner === P);
    h += `<div class="btn-row"><button class="btn" data-act="selall">Выбрать все (Q)</button><button class="btn" data-act="front">На фронт</button><button class="btn" data-act="clearplans">Сбросить планы</button></div>`;
    h += `<div class="sec-title">Формирование новых армий</div>`;
    h += `<div class="btn-row"><button class="btn" data-act="rec10">10 тыс. · 0,6 млрд $</button><button class="btn" data-act="rec50">50 тыс. · 2,5 млрд $ · 2 т</button></div>`;
    G.training.filter(t => t.owner === P).forEach(t => {
      h += `<div class="qrow"><span>🪖</span><div>Формируется ${fmtPeople(t.size)}<div class="pbar"><i style="width:${(1 - t.days / t.total) * 100}%"></i></div></div><span class="note">${t.days} дн.</span></div>`;
    });
    h += `<div class="sec-title">Армии (${mine.length}) · ${fmtPeople(personnelOf(P))}</div>`;
    if (!mine.length) h += `<div class="note">У вас нет армий.</div>`;
    for (const a of mine) {
      const status = (a.sup === false ? '⛔ Окружена · ' : '') + (a.retreating ? 'Отступает' : a.target ? 'В бою' : a.path.length ? (a.planId ? 'По плану' : 'На марше') : 'Оборона');
      h += `<div class="arow ${G.selected.has(a.id) ? 'sel' : ''}" data-act="selarmy" data-id="${a.id}">
        <div><div class="an">${a.name}</div><div class="as">${status} · ${fmtPeople(a.str)}</div>
        <div class="pbar org"><i style="width:${a.org * 100}%"></i></div><div class="pbar str"><i style="width:${a.str / a.maxStr * 100}%"></i></div></div>
        <div class="ad">${Math.max(1, Math.round(a.str / 10000))} див.</div></div>`;
    }
  } else if (UI.panel === 'war') {
    const foes = enemiesOfMe();
    h += `<div class="sec-title">Мировая напряжённость — ${Math.round(s.tension)}%</div><div class="pbar ws"><i style="width:${s.tension}%"></i></div>
      <div class="note" style="margin-top:4px">Растёт при объявлении войн и завоеваниях. Выше 25% соседи могут напасть.</div>`;
    if (NET.mode === 'mp') {
      h += `<div class="sec-title">Игроки</div>`;
      for (const k of Object.keys(G.humans)) {
        const hm = G.humans[k], e = M.entities[k];
        const st2 = hm.left ? 'вышел (ИИ)' : hm.defeated ? 'разгромлен' : +k === P ? 'вы' : atWar(P, +k) ? '<span class="neg">война</span>' : 'мир';
        h += `<div class="kv"><span>${flagImg(e, 'flag mini')} ${esc(hm.name)} — ${e.name}</span><span>${st2}</span></div>`;
      }
    }
    h += `<div class="sec-title">Текущие войны (${foes.length})</div>`;
    if (!foes.length) h += `<div class="note">Вы ни с кем не воюете. Нажмите на страну на карте, чтобы открыть её карточку и объявить войну.</div>`;
    const tl = foes.length ? warTallies(P) : null;
    for (const x of foes) {
      const e = M.entities[x], sc = warScore(P, x, tl);
      const human = isHuman(x);
      h += `<div class="wrow"><div class="wh">${flagImg(e)}<b>${e.name}</b>${human ? ` <span class="badge me">👤 ${esc(G.humans[x].name)}</span>` : ''}</div>
        <div class="ws">Счёт войны: <b style="color:${sc >= 12 ? '#84d468' : sc < 0 ? '#e0503d' : '#e3c878'}">${sc}</b> · армия: ${fmtPeople(personnelOf(x))} · контроль: ${Math.round(G.ownCtrl[x] / Math.max(1, G.ownedCount[x]) * 100)}%</div>
        <div class="btn-row"><button class="btn green" data-act="peace" data-id="${x}">Предложить мир</button><button class="btn" data-act="show" data-id="${x}">Показать</button></div></div>`;
    }
    if (foes.length > 1) h += `<button class="btn wide" data-act="peaceall">Предложить мир всем</button>`;
    h += `<div class="note" style="margin-top:6px">ИИ соглашается на мир при счёте войны ≥ 12. Игрок решает сам. Занятые земли остаются за тем, кто их контролирует.</div>`;
    h += `<div class="sec-title">Альянс</div>`;
    if (s.faction) {
      const mem = M.entities.filter(e => G.ent[e.idx].faction === s.faction && e.idx !== P && !G.ent[e.idx].capitulated);
      h += `<div class="note">${factionBadge(s.faction)} Членов: ${mem.length + 1}. Союзники дают военный доступ через свою территорию.</div>`;
    } else h += `<div class="note">Вы не состоите в альянсе.</div>`;
    const conflicts = G.worldWars.map(w => w.slice());
    for (const key of G.wars) { const [a, b] = key.split(':').map(Number); if (a !== P && b !== P) conflicts.push([a, b]); }
    if (conflicts.length) {
      h += `<div class="sec-title">Конфликты в мире (${conflicts.length})</div>`;
      for (const [a, b] of conflicts.slice(0, 20)) h += `<div class="kv"><span>${M.entities[a].name} ⚔ ${M.entities[b].name}</span><span class="neg">война</span></div>`;
      if (conflicts.length > 20) h += `<div class="note">…и ещё ${conflicts.length - 20}</div>`;
    }
    const puppets = puppetsOf(P);
    if (puppets.length) {
      h += `<div class="sec-title">Наши вассалы (${puppets.length})</div>`;
      for (const p of puppets) h += `<div class="kv"><span>${flagImg(M.entities[p], 'flag mini')} ${M.entities[p].name}</span><span class="pos">+${fmtB(G.ent[p].factories * 0.075 * 0.3)}/день</span></div>`;
    }
    const conf = G.ent.map((v, k) => k).filter(k => G.ent[k].conference === P);
    if (conf.length) {
      h += `<div class="sec-title">Ожидают решения конференции</div>`;
      for (const k of conf) h += `<div class="kv"><span>🖋️ ${M.entities[k].name}</span><button class="btn small" data-act="show" data-id="${k}">Решить</button></div>`;
    }
  } else if (UI.panel === 'news') {
    if (!UI.newsArchive.length) h += `<div class="note">Пока новостей нет. Здесь появятся войны, капитуляции, аннексии и национальные фокусы со всего мира.</div>`;
    UI.newsArchive.forEach((n, i) => {
      h += `<div class="news-row" data-act="readnews" data-id="${i}"><span class="ni">${n.i || '📰'}</span><div><div class="nh">${n.h}</div><div class="ns">${n.s || ''}</div><div class="nd">${esc(n.d || '')}</div></div></div>`;
    });
  } else if (UI.panel === 'eco') {
    const bf = builtCount(P, 'factory'), bm = builtCount(P, 'mine');
    const net = s.income - s.upkeep;
    h += `<div class="sec-title">Бюджет в день</div>
      <div class="kv"><span>Базовая промышленность (${s.factories} зав.)</span><span class="pos">+${fmtB(s.factories * 0.075 + 0.05)}</span></div>
      <div class="kv"><span>Построенные заводы (${bf})</span><span class="pos">+${fmtB(bf * 0.12)}</span></div>
      <div class="kv"><span>Завоёванные земли</span><span class="pos">+${fmtB(G.conq ? G.conq[P] : 0)}</span></div>
      <div class="kv"><span>Содержание армии</span><span class="neg">−${fmtB(s.upkeep)}</span></div>
      <div class="kv"><span><b>Итого</b></span><span class="${net >= 0 ? 'pos' : 'neg'}"><b>${net >= 0 ? '+' : ''}${fmtB(net)} млрд $</b></span></div>
      <div class="sec-title">Ресурсы</div>
      <div class="kv"><span>Казна</span><span>${fmtB(s.money)} млрд $</span></div>
      <div class="kv"><span>Золото (шахт: ${bm})</span><span>${s.gold.toFixed(1).replace('.', ',')} т · +${(bm * 0.25).toFixed(2).replace('.', ',')}/день</span></div>
      <div class="kv"><span>Людские резервы</span><span>${fmtPeople(s.manpower)}</span></div>
      <div class="kv"><span>Прирост резервов</span><span>+${fmtPeople(M.entities[P].pop * 1e6 * 0.000015)}/день</span></div>
      <div class="sec-title">Продажа золота (0,12 млрд $ за тонну)</div>
      <div class="btn-row"><button class="btn gold" data-act="sell5">Продать 5 т</button><button class="btn gold" data-act="sell20">Продать 20 т</button><button class="btn gold" data-act="sellall">Продать всё</button></div>
      <div class="note" style="margin-top:8px">Заводы увеличивают доход, ускоряют стройку (больше слотов) и пополнение армий. Шахты дают золото, которое нужно для ПВО, ПУ и крупных армий.</div>`;
  }
  sp.innerHTML = `<div class="panel-h">${titles[UI.panel]}</div><button class="side-close" data-act="close">✕</button><div class="side-body">${h}</div>`;
  sp.querySelector('.side-body').scrollTop = st;
}

$('sidePanel').addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-act]'); if (!el || e.button !== 0) return;
  const act = el.dataset.act, id = el.dataset.id !== undefined ? +el.dataset.id : null;
  switch (act) {
    case 'close': togglePanel(UI.panel); return;
    case 'build': setMode('build', el.dataset.t); break;
    case 'selall': selectAllArmies(); break;
    case 'front': sendCommand({ type: 'deploy' }); break;
    case 'clearplans': sendCommand({ type: 'clearplans' }); break;
    case 'rec10': sendCommand({ type: 'recruit', size: 10000 }); break;
    case 'rec50': sendCommand({ type: 'recruit', size: 50000 }); break;
    case 'selarmy': {
      const a = armyById(id); if (!a) break;
      if (e.shiftKey) { G.selected.has(id) ? G.selected.delete(id) : G.selected.add(id); }
      else { G.selected.clear(); G.selected.add(id); centerOn(a.lon, a.lat); }
      updateArmyBar(); break;
    }
    case 'peace': sendCommand({ type: 'peace', target: id }); break;
    case 'peaceall': sendCommand({ type: 'peaceall' }); break;
    case 'show': { const e2 = M.entities[id]; centerOn(e2.label ? e2.label.lon : e2.capLon, e2.label ? e2.label.lat : e2.capLat); openInfo(id); break; }
    case 'readnews': { const n = UI.newsArchive[id]; if (n) UI.event({ news: n }); return; }
    case 'sell5': sendCommand({ type: 'sell', t: 5 }); break;
    case 'sell20': sendCommand({ type: 'sell', t: 20 }); break;
    case 'sellall': sendCommand({ type: 'sell', t: Math.floor(me().gold) }); break;
  }
  setTimeout(renderPanel, 0);
});

// ---------- национальные фокусы (дерево как в HOI4) ----------
function toggleFocus(force) {
  UI.focusOpen = force !== undefined ? force : !UI.focusOpen;
  $('focusPanel').classList.toggle('hidden', !UI.focusOpen);
  document.querySelectorAll('#leftbar [data-panel="focus"]').forEach(b => b.classList.toggle('on', UI.focusOpen));
  if (UI.focusOpen) renderFocus();
}
function renderFocus() {
  if (!UI.focusOpen || G.me < 0) return;
  const P = G.me, s = me(), tree = focusTree(P);
  const W = 150, H = 112, X0 = 18, Y0 = 16;
  const pos = f => [X0 + f.x * W, Y0 + f.y * H];
  let lines = '';
  for (const f of tree) for (const r of f.req) for (const alt of r.split('|')) {
    const pf = tree.find(t => t.id === alt); if (!pf) continue;
    const [x1, y1] = pos(pf), [x2, y2] = pos(f);
    const done = (s.done || []).includes(alt);
    lines += `<path d="M${x1 + 60},${y1 + 78} C${x1 + 60},${y1 + 98} ${x2 + 60},${y2 - 20} ${x2 + 60},${y2}" class="${done ? 'done' : ''} ${r.includes('|') ? 'alt' : ''}"/>`;
  }
  let nodes = '';
  const cur = s.focus;
  for (const f of tree) {
    const [x, y] = pos(f);
    const done = (s.done || []).includes(f.id);
    const active = cur && cur.id === f.id;
    const avail = !done && !active && focusAvailable(P, f);
    const cls = done ? 'done' : active ? 'active' : avail ? (cur ? 'avail wait' : 'avail') : 'locked';
    const tip = `${f.name}\n${f.days} дней\n\n${focusDesc(f.eff).join('\n')}${f.req.length ? '\n\nТребует: ' + f.req.map(r => r.split('|').map(id => (tree.find(t => t.id === id) || {}).name).join(' или ')).join(', ') : ''}`;
    nodes += `<div class="fnode ${cls} ${f.national ? 'nat' : ''}" style="left:${x}px;top:${y}px" data-focus="${f.id}" title="${esc(tip)}">
      <div class="fi">${f.icon}</div><div class="fn">${f.name}</div>
      <div class="fd">${done ? '✓ выполнен' : active ? `${cur.days - cur.p} дн.` : `${f.days} дн.`}</div>
      ${active ? `<div class="pbar"><i style="width:${cur.p / cur.days * 100}%"></i></div>` : ''}</div>`;
  }
  const curF = cur && focusById(P, cur.id);
  const hasNat = tree.some(f => f.national);
  $('focusPanel').innerHTML = `<div class="panel-h">Национальные фокусы — ${M.entities[P].name}</div><button class="side-close" data-act="fclose">✕</button>
    <div class="focus-top">${curF ? `Сейчас: <b>${curF.icon} ${curF.name}</b> — осталось ${cur.days - cur.p} дн.` : '<span class="neg">Фокус не выбран — нажмите на доступный (яркий) фокус</span>'} · выполнено: ${(s.done || []).length} из ${tree.length}</div>
    <div class="focus-scroll"><div class="focus-tree" style="width:${X0 + (hasNat ? 8.6 : 7) * W}px;height:${Y0 + 5 * H}px">
      ${hasNat ? `<div class="nat-label" style="left:${X0 + 7.4 * W - 6}px">Национальная ветка</div>` : ''}
      <svg class="flines" width="100%" height="100%">${lines}</svg>${nodes}</div></div>`;
}
$('focusPanel').addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  if (e.target.closest('[data-act="fclose"]')) return toggleFocus(false);
  const n = e.target.closest('[data-focus]'); if (!n || G.over) return;
  if (!n.classList.contains('avail')) return;
  if (me().focus) return UI.toast('Сначала дождитесь завершения текущего фокуса', 'warn');
  sendCommand({ type: 'focus', id: n.dataset.focus });
  setTimeout(renderFocus, 50);
});

// ---------- карточка страны ----------
function countryStatsHTML(k) {
  const e = M.entities[k], s = G.ent[k] || {};
  const gdppc = Math.round(e.gdp / Math.max(0.001, e.pop) * 1000);
  const strs = armyStrengths(e.armyK * 1000);
  const rows = [
    ['Столица', e.capName],
    ['Население', e.pop >= 1 ? `${e.pop.toLocaleString('ru-RU')} млн` : `${Math.round(e.pop * 1000)} тыс.`],
    ['ВВП', `${e.gdp.toLocaleString('ru-RU')} млрд $`],
    ['ВВП на душу', `${gdppc.toLocaleString('ru-RU')} $`],
    ['Армия (2026)', e.armyK ? fmtPeople(e.armyK * 1000) : 'нет'],
    ['Армий / дивизий', `${strs.length} / ${Math.round(e.armyK / 10)}`],
    ['Качество войск', s.q ? `${Math.round(s.q * 100)}%` : '—'],
    ['ПВО', s.aa ? `${Math.round(s.aa * 100)}%` : '—'],
  ];
  return `<div class="stats">${rows.map(r => `<div class="k">${r[0]}</div><div class="v">${r[1]}</div>`).join('')}</div>`;
}

function openInfo(k) {
  UI.infoEnt = k; M.selEnt = k; M.layerDirty = true;
  renderInfo();
  $('infoPanel').classList.remove('hidden');
}
function closeInfo() { UI.infoEnt = -1; M.selEnt = -1; M.layerDirty = true; $('infoPanel').classList.add('hidden'); }

function renderInfo() {
  const k = UI.infoEnt; if (k < 0) return;
  const e = M.entities[k], P = G.me, mine = k === P;
  const warNow = atWar(P, k), cap = G.ent[k].capitulated || G.ownedCount[k] === 0;
  const ctrlPct = Math.round(G.ownCtrl[k] / Math.max(1, G.ownedCount[k]) * 100);
  let badges = factionBadge(G.ent[k].faction);
  const ovl = G.ent[k].overlord;
  if (ovl != null && ovl >= 0) badges += `<span class="badge war" style="color:#f0d08a;border-color:#b49a55;background:rgba(180,154,85,.15)">⛓️ вассал: ${M.entities[ovl].name}</span>`;
  if (isHuman(k) && !mine) badges += `<span class="badge me">👤 ${esc(G.humans[k].name)}</span>`;
  if (mine) badges += '<span class="badge me">ВЫ</span>';
  else if (cap) badges += '<span class="badge war">КАПИТУЛИРОВАЛА</span>';
  else badges += warNow ? '<span class="badge war">ВОЙНА</span>' : '<span class="badge peace">МИР</span>';
  let h = `<button class="side-close" data-act="close">✕</button>
    <div class="ci-head">${flagImg(e, 'flag mid')}<div><div class="ci-name">${e.name}</div><div>${badges}</div></div></div>`;
  h += countryStatsHTML(k);
  h += `<div class="stats" style="padding-top:0"><div class="k">Контроль своей территории</div><div class="v">${ctrlPct}%</div>`;
  if (!mine && warNow) h += `<div class="k">Счёт войны</div><div class="v">${warScore(P, k)}</div><div class="k">Армия сейчас</div><div class="v">${fmtPeople(personnelOf(k))}</div>`;
  const fc = G.ent[k].focus && focusById(k, G.ent[k].focus.id);
  if (fc) h += `<div class="k">Нац. фокус</div><div class="v">${fc.icon} ${fc.name}</div>`;
  const theirWars = [...(G.foes[k] || [])].filter(x => x !== P);
  if (theirWars.length) h += `<div class="k">Воюет с</div><div class="v" style="color:#ffb09e">${theirWars.slice(0, 4).map(x => M.entities[x].name).join(', ')}${theirWars.length > 4 ? ` +${theirWars.length - 4}` : ''}</div>`;
  h += `</div><div class="ci-sect">`;
  if (mine) {
    h += `<div class="note">Это ваше государство. Стройте заводы, шахты, укрепления и ПВО на своей территории.</div>`;
  } else if (G.ent[k].conference === P) {
    h += `<div class="ok-note">🖋️ Мирная конференция: решите судьбу страны</div>
      <button class="btn red wide" data-act="conf" data-c="annex">Аннексировать</button>
      <button class="btn gold wide" data-act="conf" data-c="puppet">Сделать вассалом</button>
      <button class="btn wide" data-act="conf" data-c="occupied">Только занятые земли</button>`;
  } else if (cap) {
    h += `<div class="note">${G.ent[k].conference != null ? `Капитулировала. Судьбу решает ${M.entities[G.ent[k].conference].name}.` : 'Государство более не существует как самостоятельная сила.'}</div>`;
  } else if (G.over) {
    h += `<div class="note">Вы наблюдаете за игрой.</div>`;
  } else if (warNow) {
    h += `<button class="btn green wide" data-act="peace">🕊️ Предложить мир</button>`;
  } else {
    const f = G.ent[k].faction;
    const allies = (G.opts.alliances && f) ? M.entities.filter(x => G.ent[x.idx].faction === f && x.idx !== k && x.idx !== P && !isHuman(x.idx) && !G.ent[x.idx].capitulated) : [];
    h += `<button class="btn red wide" data-act="declare">⚔️ Объявить войну</button>`;
    if (allies.length) h += `<div class="warn-note">⚠ ${e.name} — член ${FACTIONS[f].name}. В войну вступят союзники: ${allies.length} стран(ы)${allies.length <= 6 ? ` (${allies.map(x => x.name).join(', ')})` : ''}.</div>`;
    if (me().faction && f === me().faction) h += `<div class="warn-note">Это ваш союзник — объявив войну, вы покинете альянс.</div>`;
  }
  h += `<button class="btn wide" data-act="center">⌖ Показать на карте</button></div>`;
  $('infoPanel').innerHTML = h;
}

$('infoPanel').addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-act]'); if (!el || e.button !== 0) return;
  const k = UI.infoEnt, en = M.entities[k];
  switch (el.dataset.act) {
    case 'close': closeInfo(); return;
    case 'center': centerOn(en.label ? en.label.lon : en.capLon, en.label ? en.label.lat : en.capLat); break;
    case 'peace': sendCommand({ type: 'peace', target: k }); break;
    case 'conf': sendCommand({ type: 'conference', target: k, choice: el.dataset.c }); setTimeout(renderInfo, 300); break;
    case 'declare': {
      const f = G.ent[k].faction;
      UI.event({
        icon: '⚔️', title: 'ОБЪЯВИТЬ ВОЙНУ?',
        text: `Вы собираетесь объявить войну государству <b>${en.name}</b>${isHuman(k) ? ` (игрок <b>${esc(G.humans[k].name)}</b>)` : ''}.<br><br>Армия противника: <b>${fmtPeople(en.armyK * 1000)}</b>.` +
          (G.opts.alliances && f ? `<br>Альянс <b>${FACTIONS[f].name}</b> выступит на его стороне!` : '') +
          `<br><br>Мировая напряжённость вырастет.`,
        buttons: [['Объявить войну', () => { sendCommand({ type: 'war', target: k }); setTimeout(renderInfo, 300); }, 'red'], ['Отмена', null]],
      });
      return;
    }
  }
  setTimeout(renderInfo, 0);
});

// ---------- выбор армий ----------
function selectAllArmies() {
  G.selected.clear();
  for (const a of G.armies) if (a.owner === G.me) G.selected.add(a.id);
  updateArmyBar();
}
function updateArmyBar() {
  const bar = $('armyBar');
  for (const id of [...G.selected]) if (!armyById(id)) G.selected.delete(id);
  if (!G.selected.size || UI.state !== 'game') { bar.classList.add('hidden'); return; }
  const arr = [...G.selected].map(armyById);
  const str = arr.reduce((s, a) => s + a.str, 0), org = arr.reduce((s, a) => s + a.org, 0) / arr.length;
  bar.innerHTML = `<div><div class="ab-t">ВЫБРАНО АРМИЙ: ${arr.length}</div><div class="ab-s">${fmtPeople(str)} · ${Math.round(str / 10000)} див. · организация ${Math.round(org * 100)}%</div></div>
    <div class="ab-s">ПКМ — двигаться · перетащите на город · F — стрелка · G — фронт</div>
    <button class="btn" data-act="stop">■ Стоп</button><button class="btn" data-act="desel">Снять выбор</button>`;
  bar.classList.remove('hidden');
}
$('armyBar').addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'stop') { sendCommand({ type: 'stop', ids: [...G.selected] }); UI.toast('Армии остановлены'); }
  if (el.dataset.act === 'desel') G.selected.clear();
  updateArmyBar(); renderPanel();
});

// ---------- главное меню ----------
function buildMainMenu() {
  const arr = M.entities.filter(e => COUNTRY_DATA[e.key]).sort((a, b) => b.armyK - a.armyK).slice(0, 15);
  const max = arr[0].armyK;
  $('menuArmies').innerHTML = arr.map((e, i) => `<div class="ma-row"><span class="n">${i + 1}</span>${flagImg(e)}<span>${e.name}</span><span class="v">${fmtPeople(e.armyK * 1000)}</span><div></div><div></div><div class="ma-bar"><i style="width:${e.armyK / max * 100}%"></i></div></div>`).join('');
  $('btnContinue').disabled = !hasSave();
}

function resetWorld() {
  G.me = -1; G.humans = {}; G.wars = new Set(); G.armies = []; G.buildings = []; G.plans = []; G.paused = true; G.over = false;
  M.changed = null;
  M.owner.set(M.owner0); M.ctrl.set(M.owner0); rebuildOverlay();
  initEntState(); recount();
  M.selEnt = -1; M.hoverEnt = -1;
}

UI.toMenu = function () {
  UI.state = 'menu';
  evQueue.length = 0; $('modalWrap').classList.add('hidden');
  ['hud', 'selectScreen', 'pauseMenu', 'mpScreen', 'roomPanel', 'focusPanel'].forEach(id => $(id).classList.add('hidden'));
  UI.focusOpen = false;
  $('mainMenu').classList.remove('hidden');
  $('tooltip').classList.add('hidden');
  M.canvas.classList.add('menu-bg');
  NET.mode = 'single'; NET.isHost = true;
  resetWorld();
  M.z = minZoom() * 1.6; centerOn(30, 35);
  buildMainMenu();
};

function leaveGame() {
  if (NET.mode === 'mp') { NET.send({ t: 'leave' }); NET.room = null; }
  UI.toMenu();
}

// ---------- мультиплеер: список комнат ----------
UI.mpStatus = function (txt, bad) {
  const el = $('mpStatus'); if (!el) return;
  el.textContent = txt; el.classList.toggle('bad', !!bad);
};
UI.openMP = function () {
  UI.state = 'mp';
  ['mainMenu', 'selectScreen', 'roomPanel', 'hud'].forEach(id => $(id).classList.add('hidden'));
  $('mpScreen').classList.remove('hidden');
  M.canvas.classList.add('menu-bg');
  NET.mode = 'single'; NET.isHost = true;
  $('mpName').value = NET.name;
  if (!NET.connected) NET.connect(); else { UI.mpStatus('Сервер подключён'); NET.send({ t: 'list' }); }
  UI.renderRooms();
};
UI.renderRooms = function () {
  const box = $('mpRooms'); if (!box) return;
  if (!NET.connected) { box.innerHTML = '<div class="note pad">Нет подключения к серверу.</div>'; return; }
  if (!NET.rooms.length) { box.innerHTML = '<div class="note pad">Пока нет комнат. Создайте свою — друзья увидят её здесь.</div>'; return; }
  box.innerHTML = NET.rooms.map(r => `<div class="room-row">
      <div><div class="rn">${esc(r.name)}</div><div class="rs">Хост: ${esc(r.hostName)} · игроков: ${r.players}/8</div></div>
      ${r.started ? '<span class="badge war">ИДЁТ ИГРА</span>' : `<button class="btn green" data-join="${r.id}">Войти</button>`}
    </div>`).join('');
};

// ---------- выбор страны (одиночная игра и комната) ----------
function featuredHTML(keys) {
  const taken = UI.selMode === 'room' && NET.room ? Object.fromEntries(NET.room.players.filter(p => p.country).map(p => [p.country, p.name])) : {};
  return keys.map(key => M.byKey[key]).filter(Boolean).map(e =>
    `<div class="c-item ${UI.selCountry === e.idx ? 'sel' : ''} ${taken[e.key] ? 'taken' : ''}" data-k="${e.idx}">${flagImg(e)}<span>${e.name}</span><span class="ca">${taken[e.key] ? '👤 ' + esc(taken[e.key]) : fmtPeople(e.armyK * 1000)}</span></div>`).join('');
}

function openSelect(mode = 'single') {
  UI.state = 'select'; UI.selMode = mode;
  ['mainMenu', 'mpScreen'].forEach(id => $(id).classList.add('hidden'));
  $('selectScreen').classList.remove('hidden');
  $('roomPanel').classList.toggle('hidden', mode !== 'room');
  M.canvas.classList.remove('menu-bg');
  resetWorld();
  $('featuredList').innerHTML = featuredHTML(FEATURED);
  $('countrySearch').value = ''; $('searchResults').innerHTML = '';
  $('selBack').textContent = mode === 'room' ? '← Покинуть комнату' : '← Главное меню';
  $('selTitle').textContent = mode === 'room' ? `КОМНАТА «${NET.room ? NET.room.name : ''}»` : 'ВЫБЕРИТЕ ГОСУДАРСТВО';
  if (UI.selCountry >= 0) selectCountry(UI.selCountry, true);
  else { $('selInfo').innerHTML = '<div class="sel-empty">Выберите страну на карте</div>'; M.z = minZoom() * 1.3; centerOn(40, 30); }
  if (mode === 'room') UI.renderRoom();
}
UI.openRoom = function () { UI.selCountry = -1; openSelect('room'); };

function myRoomPlayer() { return NET.room ? NET.room.players.find(p => p.id === NET.id) : null; }

function selectCountry(k, noCenter) {
  UI.selCountry = k; M.selEnt = k; M.layerDirty = true;
  const e = M.entities[k];
  document.querySelectorAll('.c-item').forEach(el => el.classList.toggle('sel', +el.dataset.k === k));
  let h = `<div class="ci-head">${flagImg(e, 'flag big')}<div><div class="ci-name">${e.name}</div><div>${factionBadge(e.faction)}</div><div class="ci-sub">Столица: ${e.capName}</div></div></div>`;
  h += countryStatsHTML(k);
  if (e.key === '643' || e.key === '804') h += `<div class="ci-sect"><div class="warn-note">⚔ Страна начинает игру в состоянии войны (${e.key === '643' ? 'с Украиной' : 'с Россией'}), если включены текущие конфликты.</div></div>`;
  if (!e.armyK) h += `<div class="ci-sect"><div class="warn-note">У этой страны нет регулярной армии — будет непросто!</div></div>`;
  if (UI.selMode === 'room') {
    const owner = NET.room && NET.room.players.find(p => p.country === e.key);
    if (owner && owner.id === NET.id) h += `<div class="ci-sect"><div class="ok-note">✓ Это ваша страна</div><button class="btn wide" id="btnUnpick">Отменить выбор</button></div>`;
    else if (owner) h += `<div class="ci-sect"><div class="warn-note">Страну уже выбрал игрок ${esc(owner.name)}</div></div>`;
    else h += `<div class="ci-sect"><button class="btn gold sel-start" id="btnPick">ВЫБРАТЬ ЭТУ СТРАНУ</button></div>`;
  } else {
    h += `<div class="ci-sect"><h4>Сложность</h4><div class="seg">${['Лёгкая', 'Нормальная', 'Тяжёлая'].map((t, i) => `<button class="btn ${UI.difficulty === i ? 'on' : ''}" data-diff="${i}">${t}</button>`).join('')}</div></div>`;
    h += `<div class="ci-sect"><h4>Правила</h4>
      <label class="chk"><input type="checkbox" id="optAll" ${UI.optAlliances ? 'checked' : ''}> Альянсы (НАТО, ОДКБ) вступают в войну</label>
      <label class="chk"><input type="checkbox" id="optCon" ${UI.optConflicts ? 'checked' : ''}> Текущие конфликты 2026 (Россия — Украина)</label>
      <label class="chk"><input type="checkbox" id="optLiv" ${UI.optLiving ? 'checked' : ''}> Живой мир (ИИ воюет и мирится сам)</label></div>`;
    h += `<div class="ci-sect"><button class="btn gold sel-start" id="btnStart">НАЧАТЬ ИГРУ</button></div>`;
  }
  $('selInfo').innerHTML = h;
  if (UI.selMode === 'room') {
    if ($('btnPick')) $('btnPick').onclick = () => NET.send({ t: 'pick', country: e.key });
    if ($('btnUnpick')) $('btnUnpick').onclick = () => NET.send({ t: 'pick', country: null });
  } else {
    $('selInfo').querySelectorAll('[data-diff]').forEach(b => b.onclick = () => { UI.difficulty = +b.dataset.diff; selectCountry(k, true); });
    $('optAll').onchange = ev => UI.optAlliances = ev.target.checked;
    $('optCon').onchange = ev => UI.optConflicts = ev.target.checked;
    $('optLiv').onchange = ev => UI.optLiving = ev.target.checked;
    $('btnStart').onclick = () => startGame(k);
  }
  if (!noCenter && e.label) {
    const bw = Math.min(150, e.label.w), bh = e.label.h;
    const z = clamp(Math.min(M.W * 0.4 / Math.max(bw, 4), M.H * 0.5 / (Math.max(bh, 4) * VS)), minZoom(), 50);
    centerOn(e.label.lon + bw * 0.12, e.label.lat, z);
  }
}

UI.renderRoom = function () {
  if (UI.state !== 'select' || UI.selMode !== 'room' || !NET.room) return;
  const r = NET.room, host = NET.isHost;
  $('selTitle').textContent = `КОМНАТА «${r.name}»`;
  $('featuredList').innerHTML = featuredHTML(FEATURED);
  const allPicked = r.players.every(p => p.country);
  let h = `<div class="panel-h">Комната «${esc(r.name)}» · игроков: ${r.players.length}/8</div><div class="rp-body"><div class="rp-left">`;
  for (const p of r.players) {
    const e = p.country ? M.byKey[p.country] : null;
    h += `<div class="pl-row ${p.id === NET.id ? 'me' : ''}">${p.id === r.host ? '<span title="Хост">👑</span>' : '<span>🪖</span>'}
      <span class="pn">${esc(p.name)}${p.id === NET.id ? ' (вы)' : ''}</span>
      ${e ? `${flagImg(e, 'flag mini')}<span class="pc">${e.name}</span>` : '<span class="pc wait">выбирает страну…</span>'}</div>`;
  }
  const o = r.opts;
  h += `<div class="sec-title">Настройки ${host ? '' : '(задаёт хост)'}</div>`;
  if (host) {
    h += `<div class="seg">${['Лёгкая', 'Нормальная', 'Тяжёлая'].map((t, i) => `<button class="btn ${o.difficulty === i ? 'on' : ''}" data-rdiff="${i}">${t}</button>`).join('')}</div>
      <label class="chk"><input type="checkbox" id="rAll" ${o.alliances ? 'checked' : ''}> Альянсы вступают в войну</label>
      <label class="chk"><input type="checkbox" id="rCon" ${o.conflicts ? 'checked' : ''}> Текущие конфликты 2026</label>
      <label class="chk"><input type="checkbox" id="rLiv" ${o.living !== false ? 'checked' : ''}> Живой мир (ИИ воюет сам)</label>
      <button class="btn gold sel-start" id="btnRoomStart" ${allPicked ? '' : 'disabled'}>НАЧАТЬ ИГРУ</button>
      ${allPicked ? '' : '<div class="note">Все игроки должны выбрать страну</div>'}`;
  } else {
    h += `<div class="note">Сложность: ${['лёгкая', 'нормальная', 'тяжёлая'][o.difficulty]} · альянсы: ${o.alliances ? 'да' : 'нет'} · конфликты 2026: ${o.conflicts ? 'да' : 'нет'} · живой мир: ${o.living !== false ? 'да' : 'нет'}</div>
      <div class="ok-note" style="margin-top:8px">⏳ Ожидание начала игры хостом…</div>`;
  }
  h += `</div><div class="rp-right"><div class="sec-title">Чат</div><div id="roomChat" class="chat-log"></div>
    <input id="roomChatInput" class="chat-in" placeholder="Сообщение и Enter…" maxlength="200"></div></div>`;
  const oldChat = $('roomChat') ? $('roomChat').innerHTML : '';
  $('roomPanel').innerHTML = h;
  $('roomChat').innerHTML = oldChat; $('roomChat').scrollTop = 1e6;
  $('roomChatInput').onkeydown = ev => { if (ev.key === 'Enter') sendChat(ev.target); };
  if (host) {
    const sendOpts = () => NET.send({ t: 'opts', opts: { difficulty: +($('roomPanel').querySelector('[data-rdiff].on') || { dataset: { rdiff: o.difficulty } }).dataset.rdiff, alliances: $('rAll').checked, conflicts: $('rCon').checked, living: $('rLiv').checked } });
    $('roomPanel').querySelectorAll('[data-rdiff]').forEach(b => b.onclick = () => { NET.send({ t: 'opts', opts: { difficulty: +b.dataset.rdiff, alliances: $('rAll').checked, conflicts: $('rCon').checked, living: $('rLiv').checked } }); });
    $('rAll').onchange = sendOpts; $('rCon').onchange = sendOpts; $('rLiv').onchange = sendOpts;
    $('btnRoomStart').onclick = () => NET.send({ t: 'start' });
  }
  if (UI.selCountry >= 0) selectCountry(UI.selCountry, true);
  else {
    const mine = myRoomPlayer();
    if (mine && mine.country && M.byKey[mine.country]) selectCountry(M.byKey[mine.country].idx, true);
  }
};

function startGame(k) {
  NET.mode = 'single'; NET.isHost = true;
  G.me = k;
  newGame([{ idx: k, name: NET.name }], { difficulty: UI.difficulty, alliances: UI.optAlliances, conflicts: UI.optConflicts, living: UI.optLiving });
  enterGame(false);
}

function enterGame(loaded) {
  UI.state = 'game';
  ['mainMenu', 'selectScreen', 'pauseMenu', 'mpScreen', 'roomPanel'].forEach(id => $(id).classList.add('hidden'));
  $('hud').classList.remove('hidden');
  $('chatBox').classList.toggle('hidden', NET.mode !== 'mp');
  if (NET.mode === 'mp' && $('roomChat')) $('chatLog').innerHTML = $('roomChat').innerHTML;
  M.canvas.classList.remove('menu-bg');
  $('log').innerHTML = '';
  if (G.me < 0) { UI.toast('Вы наблюдаете за игрой', 'warn'); G.over = true; G.me = +Object.keys(G.humans)[0]; }
  const e = M.entities[G.me];
  $('tbFlag').src = e.iso2 ? `https://flagcdn.com/w160/${e.iso2}.png` : '';
  M.selEnt = -1; M.hoverEnt = -1; UI.infoEnt = -1;
  $('infoPanel').classList.add('hidden');
  UI.panel = null; $('sidePanel').classList.add('hidden');
  UI.newsArchive = []; toggleFocus(false);
  document.querySelectorAll('#leftbar .lbtn').forEach(b => b.classList.remove('on'));
  setMode(null);
  $('pmSave').classList.toggle('hidden', NET.mode === 'mp');
  $('pmLoad').classList.toggle('hidden', NET.mode === 'mp');
  const cc = me().capCell >= 0 ? me().capCell : G.ent[G.me].capCell;
  centerOn(cellLon(cc), cellLat(cc), M.W / 42);
  M.frontsDirty = true; M.layerDirty = true;
  UI.updateTop(); updateArmyBar();
  if (loaded) { UI.log('Игра загружена', 'good'); return; }
  UI.log(`Вы управляете государством ${e.name}`, 'info');
  const atWarNow = G.foes[G.me] && G.foes[G.me].size > 0;
  let others = '';
  if (NET.mode === 'mp') {
    const list = Object.keys(G.humans).filter(k => +k !== G.me).map(k => `${esc(G.humans[k].name)} — ${M.entities[k].name}`);
    others = list.length ? `<br><br><b>Другие игроки:</b> ${list.join('; ')}.` : '';
    others += NET.isHost ? '<br>Вы — хост: время и скорость в ваших руках (пробел запускает игру).' : '<br>Пробел ставит паузу для всех. Скоростью управляет хост.';
  }
  UI.event({
    icon: '🎖️', title: `${e.name.toUpperCase()} · 2026`,
    text: `Вы — глава государства <b>${e.name}</b>. В вашем распоряжении <b>${fmtPeople(personnelOf(G.me))}</b> активного личного состава.` +
      (atWarNow ? `<br><br><b>Ваша страна уже находится в состоянии войны!</b> Армии развёрнуты на линии фронта.` : '') + others +
      `<ul><li><b>Пробел</b> — пауза / продолжить время</li>
      <li><b>Стройка</b> (слева) — заводы, укрепления, ПВО, ПУ, золотые шахты</li>
      <li><b>Нажмите на страну</b> — карточка и кнопка «Объявить войну»</li>
      <li><b>Перетащите армию</b> на город или нарисуйте <b>стрелку наступления (F)</b></li></ul>`,
    buttons: [['Начать', null]],
  });
}

// ---------- меню паузы ----------
function showPause() {
  if (UI.state !== 'game') return;
  if (NET.mode === 'single') { G.paused = true; UI.updateTop(); }
  $('pauseMenu').classList.remove('hidden');
}
function hidePause() { $('pauseMenu').classList.add('hidden'); }

function showHelp() {
  UI.event({
    icon: '📖', title: 'КАК ИГРАТЬ',
    text: `<ul>
      <li><b>Цель:</b> развивайте страну, стройте армию и расширяйте влияние. Победа — контроль 45% суши мира.</li>
      <li><b>Время:</b> Пробел — пауза/старт, 1–5 или +/− — скорость.</li>
      <li><b>Карта:</b> колесо — масштаб, перетаскивание ЛКМ по карте — перемещение.</li>
      <li><b>Стройка (B):</b> выберите постройку и щёлкните по своей территории. Заводы — деньги, шахты — золото, укрепления — оборона, ПВО — защита от ракет, ПУ — ракетные удары (R).</li>
      <li><b>Война:</b> нажмите на страну → «Объявить войну». Армии выйдут на линию границы.</li>
      <li><b>Армии:</b> ЛКМ — выбрать (Shift — несколько, Shift+рамка, Q — все). Перетащите армию на вражеский город или ПКМ по карте — приказ движения.</li>
      <li><b>Стрелка наступления (F):</b> нарисуйте вектор — армии пойдут по нему, захватывая территорию.</li>
      <li><b>Линия фронта (G):</b> нарисуйте линию — армии распределятся вдоль неё.</li>
      <li><b>Национальные фокусы (N):</b> выберите цель развития — через N дней страна получит бонусы. Выполненные фокусы попадают в газету.</li>
      <li><b>Окружения:</b> армия, отрезанная от своих городов и портов, теряет снабжение (красный «!»), людей и организацию.</li>
      <li><b>Капитуляция:</b> победитель решает — аннексировать, сделать вассалом или забрать только занятые земли.</li>
      <li><b>Газета (M):</b> новости со всего мира. В режиме «Живой мир» ИИ сам начинает и заканчивает войны.</li>
      <li><b>Мультиплеер:</b> создайте комнату, друзья увидят её в списке и войдут. Каждый выбирает страну, хост начинает игру. Enter — чат.</li></ul>`,
    buttons: [['Понятно', null]],
  });
}

// ---------- ввод ----------
function armyAt(x, y) {
  let best = null;
  for (const a of G.armies) {
    if (a._sx === undefined || a._sx < -900) continue;
    if (Math.abs(a._sx - x) <= 25 && Math.abs(a._sy - y) <= 13) {
      if (!best || (a.owner === G.me && best.owner !== G.me)) best = a;
    }
  }
  return best;
}
function cityNear(x, y, R = 14) {
  let best = null, bd = R * R;
  if (M.z < 5) return null;
  for (const c of M.cities) {
    if (!c.capital && M.z < 9) continue;
    const [cx, cy] = toScreen(c.lon, c.lat);
    const d = (cx - x) ** 2 + (cy - y) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
function snapGeo(x, y) {
  const c = cityNear(x, y);
  return c ? [c.lon, c.lat] : toGeo(x, y);
}

function onDown(e) {
  const x = e.clientX, y = e.clientY;
  hideTooltip();
  if (UI.state === 'menu' || UI.state === 'loading' || UI.state === 'mp') return;
  if (UI.state === 'select') { UI.pan = { x, y, ox: M.ox, oy: M.oy, moved: false, btn: e.button }; return; }
  if (e.button === 1) { UI.pan = { x, y, ox: M.ox, oy: M.oy, moved: false, btn: 1 }; return; }
  if (e.button === 2) {
    if (UI.drawing) { UI.drawing = null; return; }
    if (UI.mode) { setMode(null); return; }
    if (G.selected.size && !G.over) {
      const [lon, lat] = snapGeo(x, y);
      sendCommand({ type: 'move', ids: [...G.selected], lon, lat });
      G.fx.push({ lon, lat, t0: performance.now(), kind: 'order' });
      return;
    }
    UI.pan = { x, y, ox: M.ox, oy: M.oy, moved: false, btn: 2 };
    return;
  }
  if (e.button !== 0) return;
  if (UI.mode === 'build') { const [lon, lat] = toGeo(x, y); sendCommand({ type: 'build', b: UI.buildType, lon, lat }); return; }
  if (UI.mode === 'missile') { const [lon, lat] = toGeo(x, y); sendCommand({ type: 'missile', lon, lat }); return; }
  if (UI.mode === 'arrow' || UI.mode === 'front') { UI.drawing = { pts: [toGeo(x, y)], scr: [[x, y]] }; return; }
  const a = armyAt(x, y);
  if (a && a.owner === G.me && !G.over) { UI.drag = { a, x, y, moved: false, shift: e.shiftKey }; return; }
  if (e.shiftKey) { UI.box = { x0: x, y0: y, x1: x, y1: y }; return; }
  UI.pan = { x, y, ox: M.ox, oy: M.oy, moved: false, btn: 0 };
}

function onMove(e) {
  const x = e.clientX, y = e.clientY;
  UI.mouse.x = x; UI.mouse.y = y;
  if (UI.pan) {
    const dx = x - UI.pan.x, dy = y - UI.pan.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) UI.pan.moved = true;
    if (UI.pan.moved) {
      M.ox = UI.pan.ox + dx; M.oy = UI.pan.oy + dy; clampView(); M.layerDirty = true;
      M.canvas.classList.add('grab');
    }
    return;
  }
  if (UI.drag) { if (Math.abs(x - UI.drag.x) + Math.abs(y - UI.drag.y) > 6) UI.drag.moved = true; hideTooltip(); return; }
  if (UI.drawing) {
    const l = UI.drawing.scr[UI.drawing.scr.length - 1];
    if (Math.hypot(x - l[0], y - l[1]) > 8) { UI.drawing.scr.push([x, y]); UI.drawing.pts.push(toGeo(x, y)); }
    return;
  }
  if (UI.box) { UI.box.x1 = x; UI.box.y1 = y; return; }
  if (e.target !== M.canvas) { hideTooltip(); return; }
  if (UI.state === 'select' || UI.state === 'game') {
    const k = entityAt(x, y);
    if (k !== M.hoverEnt) { M.hoverEnt = k; M.layerDirty = true; }
    updateTooltip(x, y, k);
  }
}

function onUp(e) {
  const x = e.clientX, y = e.clientY;
  if (UI.pan) {
    const p = UI.pan; UI.pan = null; M.canvas.classList.remove('grab');
    if (!p.moved && p.btn === 0 && e.target === M.canvas) clickMap(x, y, e.shiftKey);
    return;
  }
  if (UI.drag) {
    const d = UI.drag; UI.drag = null;
    if (!d.moved) {
      if (d.shift) { G.selected.has(d.a.id) ? G.selected.delete(d.a.id) : G.selected.add(d.a.id); }
      else { G.selected.clear(); G.selected.add(d.a.id); }
    } else {
      const ids = G.selected.has(d.a.id) ? [...G.selected] : [d.a.id];
      const [lon, lat] = snapGeo(x, y);
      sendCommand({ type: 'move', ids, lon, lat });
      G.fx.push({ lon, lat, t0: performance.now(), kind: 'order' });
    }
    updateArmyBar(); renderPanel();
    return;
  }
  if (UI.drawing) {
    const dr = UI.drawing; UI.drawing = null;
    if (dr.pts.length >= 2 && polyLen(dr.pts) > 0.8) {
      const pts = simplifyPts(dr.pts);
      sendCommand({ type: UI.mode === 'arrow' ? 'arrow' : 'front', pts, ids: [...G.selected] });
      setMode(null);
    }
    return;
  }
  if (UI.box) {
    const b = UI.box; UI.box = null;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    for (const a of G.armies) if (a.owner === G.me && a._sx >= x0 && a._sx <= x1 && a._sy >= y0 && a._sy <= y1) G.selected.add(a.id);
    updateArmyBar(); renderPanel();
  }
}

function simplifyPts(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const l = out[out.length - 1];
    if (geoDist(l[0], l[1], pts[i][0], pts[i][1]) >= 0.4) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out.map(p => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
}

function clickMap(x, y, shift) {
  const k = entityAt(x, y);
  if (UI.state === 'select') { if (k >= 0) selectCountry(k, true); return; }
  if (!shift && G.selected.size) { G.selected.clear(); updateArmyBar(); renderPanel(); }
  if (k >= 0) openInfo(k); else closeInfo();
}

function hideTooltip() { $('tooltip').classList.add('hidden'); }
function updateTooltip(x, y, k) {
  const tt = $('tooltip');
  let h = '';
  if (UI.state === 'game') {
    const a = armyAt(x, y);
    if (a) {
      const e = M.entities[a.owner];
      const status = a.retreating ? 'отступает' : a.target ? 'ведёт бой' : a.path.length ? 'на марше' : 'в обороне';
      h = `<div class="tt-h">${a.name}</div><div>${e.name}${isHuman(a.owner) && a.owner !== G.me ? ` · 👤 ${esc(G.humans[a.owner].name)}` : ''}</div>
        <div>Личный состав: <b>${fmtPeople(a.str)}</b> (${Math.max(1, Math.round(a.str / 10000))} див.)</div>
        <div>Организация: <b>${Math.round(a.org * 100)}%</b> · сила ${Math.round(a.str / a.maxStr * 100)}%</div>
        <div class="tt-d">Статус: ${status}</div>` +
        (a.sup === false ? `<div class="tt-r">⛔ В окружении: нет снабжения — теряет людей и организацию, атака −35%</div>` : '');
      if (a.owner === G.me) h += `<div class="tt-g">Перетащите на город, чтобы отдать приказ</div>`;
    }
    if (!h && UI.mode === 'build') {
      const [lon, lat] = toGeo(x, y);
      const err = canBuild(G.me, UI.buildType, lon, lat);
      h = `<div class="tt-h">${BUILD[UI.buildType].icon} ${BUILD[UI.buildType].name}</div>` + (err ? `<div class="tt-r">${err}</div>` : '<div class="tt-g">Нажмите, чтобы построить</div>');
    }
  }
  if (!h && k >= 0) {
    const e = M.entities[k];
    const [lon, lat] = toGeo(x, y);
    const i = cellOf(lon, lat);
    h = `<div class="tt-h">${e.name}</div>`;
    if (isHuman(k)) h += `<div class="tt-g">👤 Игрок: ${esc(G.humans[k].name)}</div>`;
    const c = cityNear(x, y, 10);
    if (c) h += `<div>${c.capital ? '★ ' : '• '}${c.name}</div>`;
    if (i >= 0 && M.ctrl[i] >= 0 && M.ctrl[i] !== M.owner[i]) h += `<div class="tt-r">Оккупировано: ${M.entities[M.ctrl[i]].name}</div>`;
    if (UI.state === 'game') {
      if (atWar(G.me, k)) h += `<div class="tt-r">⚔ В состоянии войны с вами</div>`;
      else if (k === G.me) h += `<div class="tt-g">Ваше государство</div>`;
      h += `<div class="tt-d">Армия: ${e.armyK ? fmtPeople(e.armyK * 1000) : 'нет'}</div>`;
    } else h += `<div class="tt-d">Армия: ${e.armyK ? fmtPeople(e.armyK * 1000) : 'нет'} · ВВП ${e.gdp.toLocaleString('ru-RU')} млрд $</div>`;
  }
  if (!h) { hideTooltip(); return; }
  tt.innerHTML = h;
  tt.classList.remove('hidden');
  const w = tt.offsetWidth, hh = tt.offsetHeight;
  tt.style.left = Math.min(window.innerWidth - w - 8, x + 16) + 'px';
  tt.style.top = Math.min(window.innerHeight - hh - 8, y + 16) + 'px';
}

// ---------- отрисовка динамики ----------
function armyPos(a, prog) {
  return toScreen(a.plon + dLon(a.plon, a.lon) * prog, a.plat + (a.lat - a.plat) * prog);
}

function drawPolyArrow(c, sp, color, width, head) {
  if (sp.length < 2) return;
  c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath(); sp.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
  c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = width + 4; c.stroke();
  c.strokeStyle = color; c.lineWidth = width; c.stroke();
  if (head) {
    const a = sp[sp.length - 1];
    let b = sp[sp.length - 2];
    for (let i = sp.length - 2; i >= 0; i--) { b = sp[i]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 10) break; }
    const ang = Math.atan2(a[1] - b[1], a[0] - b[0]), s = width * 2.2 + 6;
    c.beginPath();
    c.moveTo(a[0] + Math.cos(ang) * s * 0.6, a[1] + Math.sin(ang) * s * 0.6);
    c.lineTo(a[0] + Math.cos(ang + 2.5) * s, a[1] + Math.sin(ang + 2.5) * s);
    c.lineTo(a[0] + Math.cos(ang - 2.5) * s, a[1] + Math.sin(ang - 2.5) * s);
    c.closePath();
    c.fillStyle = color; c.fill(); c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 2; c.stroke();
  }
}

function drawPlans(c) {
  const pc = M.entities[G.me].color;
  for (const p of G.plans) {
    if (p.owner !== G.me) continue;
    const sp = p.pts.map(q => toScreen(q[0], q[1]));
    if (p.type === 'arrow') drawPolyArrow(c, sp, 'rgba(205,45,30,0.78)', 9, true);
    else { c.setLineDash([10, 6]); drawPolyArrow(c, sp, shade(pc, 0.35), 5, false); c.setLineDash([]); }
  }
  if (UI.drawing && UI.drawing.scr.length > 1) {
    if (UI.mode === 'arrow') drawPolyArrow(c, UI.drawing.scr, 'rgba(235,70,45,0.6)', 9, true);
    else { c.setLineDash([10, 6]); drawPolyArrow(c, UI.drawing.scr, 'rgba(255,225,130,0.75)', 5, false); c.setLineDash([]); }
  }
}

function drawBuildings(c) {
  const z = M.z;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const b of G.buildings) {
    const [x, y] = toScreen(b.lon, b.lat);
    if (x < -30 || y < -30 || x > M.W + 30 || y > M.H + 30) continue;
    const mine = b.owner === G.me;
    if (z < 5) {
      c.fillStyle = b.done ? (mine ? '#e3c878' : '#c9c9c9') : '#888'; c.fillRect(x - 2.5, y - 2.5, 5, 5);
      c.strokeStyle = '#000'; c.lineWidth = 1; c.strokeRect(x - 2.5, y - 2.5, 5, 5);
      continue;
    }
    const s = 22;
    c.globalAlpha = b.done ? 1 : 0.65;
    c.fillStyle = 'rgba(18,18,14,0.92)'; c.fillRect(x - s / 2, y - s / 2, s, s);
    c.strokeStyle = atWar(G.me, b.owner) ? '#e0503d' : b.done ? (mine ? '#c9ad62' : M.entities[b.owner].color) : '#6b6b60';
    c.lineWidth = 1.5; c.strokeRect(x - s / 2 + 0.5, y - s / 2 + 0.5, s - 1, s - 1);
    c.font = `14px ${EMOJI_FONT}`;
    c.fillStyle = '#fff'; c.fillText(BUILD[b.type].icon, x, y + 1);
    c.globalAlpha = 1;
    if (!b.done) {
      const pct = b.progress / BUILD[b.type].days;
      c.fillStyle = '#000'; c.fillRect(x - s / 2, y + s / 2 + 1, s, 4);
      c.fillStyle = '#b5d460'; c.fillRect(x - s / 2 + 1, y + s / 2 + 2, (s - 2) * pct, 2);
    } else if (mine && b.type === 'launcher' && b.cd > 0) {
      c.font = '600 10px Oswald'; c.fillStyle = '#ffb09e'; c.fillText(b.cd + 'д', x + s / 2 + 8, y - s / 2 + 2);
    }
  }
}

function drawOrders(c, prog) {
  for (const a of G.armies) {
    if (a.owner !== G.me || !a.path.length) continue;
    const [x, y] = armyPos(a, prog);
    const sp = [[x, y], ...a.path.map(p => toScreen(a.lon + dLon(a.lon, p[0]), p[1]))];
    c.setLineDash([6, 5]);
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 3.5;
    c.beginPath(); sp.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke();
    c.strokeStyle = a.retreating ? 'rgba(255,170,60,0.9)' : 'rgba(140,240,110,0.9)'; c.lineWidth = 1.8; c.stroke();
    c.setLineDash([]);
    const l = sp[sp.length - 1];
    c.beginPath(); c.arc(l[0], l[1], 3.5, 0, Math.PI * 2); c.fillStyle = a.retreating ? '#ffaa3c' : '#8cf06e'; c.fill();
  }
}

function drawArmies(c, prog) {
  const items = [];
  for (const a of G.armies) {
    const [x, y] = armyPos(a, prog);
    if (x < -60 || x > M.W + 60 || y < -60 || y > M.H + 60) { a._sx = -999; continue; }
    items.push({ a, x, y, y0: y });
  }
  items.sort((p, q) => p.y - q.y || p.a.id - q.a.id);
  const placed = [];
  for (const it of items) {
    let t = 0;
    while (t < 8 && placed.some(p => Math.abs(p.x - it.x) < 48 && Math.abs(p.y - it.y) < 24)) { it.y += 25; t++; }
    placed.push(it);
  }
  const W = 48, H = 20;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const it of items) {
    const a = it.a, e = M.entities[a.owner];
    const mine = a.owner === G.me, hostile = atWar(G.me, a.owner), sel = G.selected.has(a.id), human = isHuman(a.owner);
    const x0 = Math.round(it.x - W / 2), y0 = Math.round(it.y - H / 2);
    if (it.y !== it.y0) {
      c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(it.x, it.y0); c.lineTo(it.x, y0); c.stroke();
      c.beginPath(); c.arc(it.x, it.y0, 2.5, 0, Math.PI * 2); c.fillStyle = e.color; c.fill(); c.stroke();
    }
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x0 + 2, y0 + 3, W, H + 6);
    c.fillStyle = e.color; c.fillRect(x0, y0, 18, H);
    c.strokeStyle = '#fff'; c.lineWidth = 1.2;
    c.strokeRect(x0 + 3.5, y0 + 4.5, 11, H - 9);
    c.beginPath(); c.moveTo(x0 + 3.5, y0 + 4.5); c.lineTo(x0 + 14.5, y0 + H - 4.5); c.moveTo(x0 + 14.5, y0 + 4.5); c.lineTo(x0 + 3.5, y0 + H - 4.5); c.stroke();
    c.fillStyle = mine ? '#1e2a18' : hostile ? '#2e1512' : '#1b1c17';
    c.fillRect(x0 + 18, y0, W - 18, H);
    c.font = '600 13px Oswald, sans-serif';
    c.fillStyle = mine ? '#f4f0dc' : hostile ? '#ffc2b4' : '#ddd';
    c.fillText(String(Math.max(1, Math.round(a.str / 10000))), x0 + 18 + (W - 18) / 2, y0 + H / 2 + 1);
    c.lineWidth = sel ? 2.2 : 1.4;
    c.strokeStyle = sel ? '#8df06b' : hostile ? '#e0503d' : mine ? '#c9ad62' : '#000';
    c.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
    if (human && !mine) { c.font = `10px ${EMOJI_FONT}`; c.fillText('👤', x0 + W + 6, y0 + H - 3); }
    c.fillStyle = '#000'; c.fillRect(x0, y0 + H, W, 6);
    c.fillStyle = a.org > 0.3 ? '#5fd04a' : '#d0a040'; c.fillRect(x0 + 1, y0 + H + 1, (W - 2) * a.org, 2);
    c.fillStyle = '#d9c060'; c.fillRect(x0 + 1, y0 + H + 3.5, (W - 2) * Math.min(1, a.str / a.maxStr), 1.8);
    if (a.retreating) { c.font = '700 12px Oswald'; c.fillStyle = '#ffaa3c'; c.fillText('↩', x0 + W + 7, y0 + 7); }
    if (a.sup === false) { // окружение
      c.fillStyle = '#e0503d'; c.beginPath(); c.arc(x0 - 6, y0 + 4, 6, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#000'; c.lineWidth = 1; c.stroke();
      c.font = '700 10px Oswald'; c.fillStyle = '#fff'; c.fillText('!', x0 - 6, y0 + 4.5);
    }
    a._sx = it.x; a._sy = it.y;
  }
}

function drawBattles(c) {
  const now = performance.now();
  for (const [ia, ib] of G.battles) {
    const a = armyById(ia), b = armyById(ib);
    if (!a || !b || a._sx === undefined || b._sx === undefined || a._sx < -900 || b._sx < -900) continue;
    const x = (a._sx + b._sx) / 2, y = (a._sy + b._sy) / 2 - 18;
    const pA = power(a), pB = power(b);
    const mineP = a.owner === G.me ? pA : b.owner === G.me ? pB : pA;
    const share = mineP / Math.max(1, pA + pB);
    const r = 12 * (1 + 0.08 * Math.sin(now / 140));
    c.beginPath(); c.arc(x, y, r + 3, 0, Math.PI * 2); c.fillStyle = 'rgba(0,0,0,0.75)'; c.fill();
    c.lineWidth = 3;
    c.beginPath(); c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2); c.strokeStyle = '#6fd44f'; c.stroke();
    c.beginPath(); c.arc(x, y, r, -Math.PI / 2 + share * Math.PI * 2, Math.PI * 1.5); c.strokeStyle = '#e0503d'; c.stroke();
    c.font = `13px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#fff'; c.fillText('⚔️', x, y + 1);
  }
}

function drawMissiles(c) {
  const now = performance.now();
  for (let i = G.missiles.length - 1; i >= 0; i--) {
    const m = G.missiles[i];
    const t = (now - m.t0) / m.dur, tEnd = m.intercepted ? 0.85 : 1;
    if (t >= tEnd) {
      G.missiles.splice(i, 1);
      const pt = m.intercepted ? [m.from[0] + dLon(m.from[0], m.to[0]) * 0.85, m.from[1] + (m.to[1] - m.from[1]) * 0.85] : m.to;
      G.fx.push({ lon: pt[0], lat: pt[1], t0: now, kind: m.intercepted ? 'flash' : 'boom' });
      continue;
    }
    const [x0, y0] = toScreen(m.from[0], m.from[1]);
    const [x1, y1] = toScreen(m.from[0] + dLon(m.from[0], m.to[0]), m.to[1]);
    const hgt = Math.min(160, Math.hypot(x1 - x0, y1 - y0) * 0.35);
    const pos = tt => [x0 + (x1 - x0) * tt, y0 + (y1 - y0) * tt - hgt * Math.sin(Math.PI * tt)];
    const col = m.owner === G.me ? '255,211,90' : '255,90,58';
    for (let k = 0; k < 14; k++) {
      const t1 = Math.max(0, t - k * 0.012), t2 = Math.max(0, t - (k + 1) * 0.012);
      const p1 = pos(t1), p2 = pos(t2);
      c.strokeStyle = `rgba(${col},${0.9 - k * 0.06})`; c.lineWidth = 3 - k * 0.15;
      c.beginPath(); c.moveTo(p1[0], p1[1]); c.lineTo(p2[0], p2[1]); c.stroke();
    }
    const p = pos(t);
    c.beginPath(); c.arc(p[0], p[1], 3.5, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();
    c.beginPath(); c.arc(x1, y1, 6 + 3 * Math.sin(now / 90), 0, Math.PI * 2); c.strokeStyle = `rgba(${col},0.6)`; c.lineWidth = 1.5; c.stroke();
  }
}

function drawFx(c) {
  const now = performance.now();
  G.fx = G.fx.filter(f => {
    const dur = f.kind === 'boom' ? 1100 : f.kind === 'flash' ? 600 : 500;
    const t = (now - f.t0) / dur; if (t >= 1) return false;
    const [x, y] = toScreen(f.lon, f.lat);
    if (f.kind === 'boom') {
      const r = 5 + 34 * t;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,240,180,${1 - t})`); g.addColorStop(0.4, `rgba(255,130,40,${0.9 * (1 - t)})`); g.addColorStop(1, 'rgba(120,20,0,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    } else if (f.kind === 'flash') {
      c.strokeStyle = `rgba(200,230,255,${1 - t})`; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 4 + 16 * t, 0, Math.PI * 2); c.stroke();
    } else {
      c.strokeStyle = `rgba(140,240,110,${1 - t})`; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 18 * (1 - t) + 4, 0, Math.PI * 2); c.stroke();
    }
    return true;
  });
}

function drawInteraction(c) {
  const { x, y } = UI.mouse;
  if (UI.mode === 'missile') {
    for (const b of G.buildings) {
      if (b.owner !== G.me || b.type !== 'launcher' || !b.done) continue;
      const [cx, cy] = toScreen(b.lon, b.lat);
      const rx = MISSILE_RANGE / Math.max(0.2, Math.cos(b.lat * Math.PI / 180)) * M.z, ry = MISSILE_RANGE * M.z * VS;
      c.setLineDash([8, 6]); c.strokeStyle = b.cd > 0 ? 'rgba(160,160,160,0.5)' : 'rgba(255,120,80,0.8)'; c.lineWidth = 1.5;
      c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
    }
    c.strokeStyle = 'rgba(255,80,60,0.9)'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(x, y, 12, 0, Math.PI * 2); c.moveTo(x - 18, y); c.lineTo(x + 18, y); c.moveTo(x, y - 18); c.lineTo(x, y + 18); c.stroke();
  }
  if (UI.mode === 'build' && UI.buildType) {
    const [lon, lat] = toGeo(x, y);
    const ok = !canBuild(G.me, UI.buildType, lon, lat);
    c.globalAlpha = 0.85;
    c.fillStyle = ok ? 'rgba(40,80,30,0.9)' : 'rgba(90,25,20,0.9)';
    c.fillRect(x - 13, y - 13, 26, 26);
    c.strokeStyle = ok ? '#8df06b' : '#e0503d'; c.lineWidth = 2; c.strokeRect(x - 13, y - 13, 26, 26);
    c.font = `16px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
    c.fillText(BUILD[UI.buildType].icon, x, y + 1);
    c.globalAlpha = 1;
    if (UI.buildType === 'aa' || UI.buildType === 'fort') {
      const R = UI.buildType === 'aa' ? 7 : 1.5;
      c.setLineDash([6, 5]); c.strokeStyle = 'rgba(160,220,255,0.6)'; c.lineWidth = 1.2;
      c.beginPath(); c.ellipse(x, y, R / Math.max(0.2, Math.cos(lat * Math.PI / 180)) * M.z, R * M.z * VS, 0, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
    }
  }
  if (UI.drag && UI.drag.moved) {
    const ids = G.selected.has(UI.drag.a.id) ? [...G.selected] : [UI.drag.a.id];
    const cn = cityNear(x, y);
    const tx = cn ? toScreen(cn.lon, cn.lat)[0] : x, ty = cn ? toScreen(cn.lon, cn.lat)[1] : y;
    for (const id of ids) {
      const a = armyById(id); if (!a || a._sx === undefined) continue;
      drawPolyArrow(c, [[a._sx, a._sy], [tx, ty]], 'rgba(140,240,110,0.85)', 3, true);
    }
    if (cn) {
      c.strokeStyle = '#8df06b'; c.lineWidth = 2; c.beginPath(); c.arc(tx, ty, 11, 0, Math.PI * 2); c.stroke();
      c.font = '600 13px Oswald'; c.textAlign = 'left'; c.lineWidth = 3; c.strokeStyle = '#000'; c.strokeText(cn.name, tx + 14, ty - 10); c.fillStyle = '#d9ffc8'; c.fillText(cn.name, tx + 14, ty - 10);
    }
  }
  if (UI.box) {
    const b = UI.box;
    c.fillStyle = 'rgba(140,240,110,0.08)'; c.strokeStyle = 'rgba(140,240,110,0.8)'; c.lineWidth = 1;
    c.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); c.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0, b.y1 - b.y0);
  }
}

function drawFrame() {
  const c = M.ctx, dpr = M.dpr;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(M.layer, 0, 0);
  if (UI.state !== 'game' || G.me < 0) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const prog = NET.hostLike() ? (G.paused ? 1 : Math.min(1, G.acc / speedMs())) : NET.clientProg();
  drawPlans(c);
  drawBuildings(c);
  drawOrders(c, prog);
  drawArmies(c, prog);
  drawBattles(c);
  drawMissiles(c);
  drawFx(c);
  drawInteraction(c);
}

// ---------- циклы: симуляция (таймер, работает и в фоне) и отрисовка ----------
let simLast = performance.now();
function simLoop() {
  const now = performance.now();
  const dt = Math.min(3000, now - simLast); simLast = now;
  if (UI.state !== 'game' || !NET.hostLike()) return;
  let n = 0;
  if (!G.paused && !G.over) {
    G.acc += dt;
    const ms = speedMs();
    while (G.acc >= ms && n < 8 && !G.paused) { G.acc -= ms; tick(); n++; }
    if (n >= 8) G.acc = 0;
  }
  if (n) UI.afterTick(n);
  if (NET.mode === 'mp' && (n || NET.dirty) && now - NET.lastSend >= 90) NET.sendState();
}

let lastT = performance.now();
function frame(t) {
  const dt = Math.min(250, t - lastT); lastT = t;
  if (UI.state === 'menu' || UI.state === 'mp') {
    M.ox -= dt * 0.012 * UI.drift;
    const before = M.ox; clampView();
    if (M.ox !== before) UI.drift = -UI.drift;
    M.layerDirty = true;
  }
  if (M.layerDirty || M.overlayDirty || M.frontsDirty) renderLayer();
  drawFrame();
  requestAnimationFrame(frame);
}

// ---------- привязка событий ----------
function bindUI() {
  const cv = M.canvas;
  cv.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    if (UI.state === 'menu' || UI.state === 'mp') return;
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.2 : 1 / 1.2);
  }, { passive: false });
  cv.addEventListener('pointerleave', () => { hideTooltip(); if (M.hoverEnt >= 0) { M.hoverEnt = -1; M.layerDirty = true; } });
  window.addEventListener('resize', () => { resizeCanvas(); });
  document.addEventListener('pointerup', () => { const ae = document.activeElement; if (ae && ae.tagName === 'BUTTON') ae.blur(); });

  window.addEventListener('keyup', e => { if (e.code === 'Space' && e.target.tagName !== 'INPUT') e.preventDefault(); });
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') {
      if (e.target.id === 'chatInput') {
        if (e.key === 'Enter') { sendChat(e.target); e.target.blur(); $('chatBox').classList.remove('typing'); }
        if (e.key === 'Escape') { e.target.blur(); $('chatBox').classList.remove('typing'); }
      }
      return;
    }
    if (!$('modalWrap').classList.contains('hidden')) {
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape') {
        e.preventDefault();
        const ev = evQueue[0];
        const btn = ev && ev.buttons && ev.buttons.length > 1 && e.code === 'Escape' ? ev.buttons[ev.buttons.length - 1] : ev && ev.buttons && ev.buttons[0];
        closeEvent(btn ? btn[1] : null);
      }
      return;
    }
    if (UI.state === 'select') { if (e.code === 'Escape') $('selBack').click(); return; }
    if (UI.state !== 'game') return;
    if (!$('pauseMenu').classList.contains('hidden')) { if (e.code === 'Escape') { e.preventDefault(); hidePause(); } return; }
    switch (e.code) {
      case 'Enter': case 'NumpadEnter':
        if (NET.mode === 'mp') { e.preventDefault(); $('chatBox').classList.add('active', 'typing'); $('chatInput').focus(); }
        break;
      case 'Space': e.preventDefault(); togglePause(); break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5': setSpeed(+e.code.slice(5)); break;
      case 'Numpad1': case 'Numpad2': case 'Numpad3': case 'Numpad4': case 'Numpad5': setSpeed(+e.code.slice(6)); break;
      case 'Equal': case 'NumpadAdd': setSpeed(G.speed + 1); break;
      case 'Minus': case 'NumpadSubtract': setSpeed(G.speed - 1); break;
      case 'KeyB': togglePanel('build'); break;
      case 'KeyA': togglePanel('army'); break;
      case 'KeyW': togglePanel('war'); break;
      case 'KeyE': togglePanel('eco'); break;
      case 'KeyN': toggleFocus(); break;
      case 'KeyM': togglePanel('news'); break;
      case 'KeyF': setMode('arrow'); break;
      case 'KeyG': setMode('front'); break;
      case 'KeyR': setMode('missile'); break;
      case 'KeyQ': selectAllArmies(); renderPanel(); break;
      case 'KeyS': case 'Delete': if (G.selected.size) sendCommand({ type: 'stop', ids: [...G.selected] }); break;
      case 'Escape':
        if (UI.drawing) UI.drawing = null;
        else if (UI.mode) setMode(null);
        else if (G.selected.size) { G.selected.clear(); updateArmyBar(); renderPanel(); }
        else if (UI.focusOpen) toggleFocus(false);
        else if (UI.infoEnt >= 0) closeInfo();
        else if (UI.panel) togglePanel(UI.panel);
        else showPause();
        break;
    }
  });

  document.querySelectorAll('#leftbar [data-panel]').forEach(b => b.onclick = () => togglePanel(b.dataset.panel));
  document.querySelectorAll('#leftbar [data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('btnPause').onclick = togglePause;
  $('btnFaster').onclick = () => setSpeed(G.speed + 1);
  $('btnSlower').onclick = () => setSpeed(G.speed - 1);
  $('dateBox').onclick = togglePause;
  $('tbCountry').onclick = () => openInfo(G.me);
  $('tbRes').addEventListener('click', e => { if (e.target.closest('.focus-res')) toggleFocus(); });

  $('btnNew').onclick = () => { UI.selCountry = -1; openSelect('single'); };
  $('btnMP').onclick = () => UI.openMP();
  $('btnContinue').onclick = () => { NET.mode = 'single'; NET.isHost = true; if (loadGame()) enterGame(true); };
  $('btnHelp').onclick = showHelp;
  $('btnCredits').onclick = () => UI.event({
    icon: '🎖️', title: 'FRONT WARRIOR',
    text: `Глобальная военная стратегия в духе классических варгеймов. Мир на 1 января 2026 года.<br><br>
      <b>Карта:</b> Natural Earth / world-atlas (d3, topojson).<br><b>Флаги:</b> flagcdn.com.<br>
      <b>Армии:</b> активный личный состав по открытым оценкам 2025–2026 гг. (округлено).<br><br>
      Все события в игре вымышлены и являются игровой условностью.`,
    buttons: [['Закрыть', null]],
  });
  $('selBack').onclick = () => {
    if (UI.selMode === 'room') { NET.send({ t: 'leave' }); NET.room = null; UI.openMP(); }
    else UI.toMenu();
  };
  $('featuredList').addEventListener('click', e => { const it = e.target.closest('.c-item'); if (it) selectCountry(+it.dataset.k); });
  $('searchResults').addEventListener('click', e => { const it = e.target.closest('.c-item'); if (it) selectCountry(+it.dataset.k); });
  $('countrySearch').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) { $('searchResults').innerHTML = ''; return; }
    const res = M.entities.filter(x => x.name.toLowerCase().includes(q)).sort((a, b) => b.armyK - a.armyK).slice(0, 12);
    $('searchResults').innerHTML = res.length ? featuredHTML(res.map(x => x.key)) : '<div class="note" style="padding:8px 12px">Ничего не найдено</div>';
  });

  // мультиплеер
  $('mpBack').onclick = () => UI.toMenu();
  $('mpRefresh').onclick = () => { if (!NET.connected) NET.connect(); else NET.send({ t: 'list' }); };
  $('mpName').addEventListener('change', e => NET.setName(e.target.value));
  $('mpCreate').onclick = () => {
    if (!NET.connected) return UI.toast('Нет подключения к серверу', 'bad');
    NET.setName($('mpName').value);
    NET.send({ t: 'create', name: $('mpRoomName').value.trim() || `Комната ${NET.name}` });
  };
  $('mpRooms').addEventListener('click', e => {
    const b = e.target.closest('[data-join]'); if (!b) return;
    NET.setName($('mpName').value);
    NET.send({ t: 'join', id: b.dataset.join });
  });

  $('pmResume').onclick = hidePause;
  $('pmSave').onclick = () => { saveGame(); };
  $('pmLoad').onclick = () => { if (loadGame()) { hidePause(); enterGame(true); } };
  $('pmHelp').onclick = () => { hidePause(); showHelp(); };
  $('pmExit').onclick = () => {
    hidePause();
    if (NET.mode === 'mp') {
      UI.event({ icon: '🚪', title: 'ПОКИНУТЬ ИГРУ?', text: NET.isHost ? 'Вы хост: если вы выйдете, игра закончится для всех.' : 'Вашей страной продолжит управлять ИИ.', buttons: [['Выйти', () => leaveGame(), 'red'], ['Отмена', null]] });
    } else {
      UI.event({ icon: '🚪', title: 'ВЫЙТИ В МЕНЮ?', text: 'Несохранённый прогресс будет потерян.', buttons: [['Сохранить и выйти', () => { saveGame(); UI.toMenu(); }], ['Выйти без сохранения', () => UI.toMenu(), 'red'], ['Отмена', null]] });
    }
  };
}

// ---------- запуск ----------
(async function boot() {
  const setLoad = (txt, pct) => { $('loadText').textContent = txt; if (pct) $('loadFill').style.width = pct + '%'; };
  try {
    if (typeof d3 === 'undefined' || typeof topojson === 'undefined') throw new Error('Не удалось загрузить библиотеки карты (d3/topojson). Проверьте интернет.');
    let step = 15;
    await initMap(txt => setLoad(txt, step += 25));
    setLoad('Готово', 100);
    bindUI();
    requestAnimationFrame(frame);
    setInterval(simLoop, 20);
    await new Promise(r => setTimeout(r, 250));
    $('loading').classList.add('hidden');
    UI.toMenu();
  } catch (err) {
    console.error(err);
    $('loadText').innerHTML = `<span style="color:#ff9b85">${esc(err.message)}</span><br><br><button class="btn" onclick="location.reload()">Повторить</button>`;
  }
})();
