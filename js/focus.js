// =====================================================================
//  FRONT WARRIOR — национальные фокусы и горячие точки мира
//  Эффекты фокуса (eff):
//    factories, money, gold, manpowerPct (доля населения), army {pct, min, max},
//    quality (+доля к качеству войск), attack, defense, income, build, org (модификаторы),
//    tension (изменение напряжённости), aaLevel (ПВО страны ИИ),
//    forts / aa / launchers / mines (бесплатные постройки), warBonus {target, v}
// =====================================================================
const FOCUS_GENERIC = [
  { id: 'ind1', name: 'Промышленный рывок', icon: '🏭', x: 1, y: 0, days: 35, req: [], eff: { factories: 2 } },
  { id: 'mil1', name: 'Военная реформа', icon: '🎖️', x: 3, y: 0, days: 35, req: [], eff: { quality: 0.05 } },
  { id: 'dip1', name: 'Дипломатическое наступление', icon: '🤝', x: 5, y: 0, days: 30, req: [], eff: { tension: -10, money: 5 } },
  { id: 'ind2', name: 'Гражданское строительство', icon: '🏗️', x: 0, y: 1, days: 40, req: ['ind1'], eff: { factories: 2, build: 0.15 } },
  { id: 'ind3', name: 'Золотая лихорадка', icon: '⛏️', x: 2, y: 1, days: 35, req: ['ind1'], eff: { gold: 15, mines: 2 } },
  { id: 'mil2', name: 'Мобилизация резервов', icon: '🪖', x: 3, y: 1, days: 45, req: ['mil1'], eff: { manpowerPct: 0.004, army: { pct: 0.15, min: 10000, max: 150000 } } },
  { id: 'dip2', name: 'Укрепление границ', icon: '🛡️', x: 5, y: 1, days: 35, req: ['dip1'], eff: { forts: 3 } },
  { id: 'ind4', name: 'Военная промышленность', icon: '⚙️', x: 1, y: 2, days: 50, req: ['ind2', 'ind3'], eff: { factories: 3, income: 0.1 } },
  { id: 'mil3', name: 'Танковые войска', icon: '🛞', x: 3, y: 2, days: 45, req: ['mil2'], eff: { attack: 0.1 } },
  { id: 'mil4', name: 'Глубокая оборона', icon: '🏰', x: 4, y: 2, days: 45, req: ['mil2', 'dip2'], eff: { defense: 0.1, forts: 2 } },
  { id: 'dip3', name: 'Щит ПВО', icon: '📡', x: 6, y: 2, days: 40, req: ['dip2'], eff: { aa: 2, aaLevel: 0.1 } },
  { id: 'ind5', name: 'Экономическое чудо', icon: '💰', x: 1, y: 3, days: 55, req: ['ind4'], eff: { income: 0.15, money: 10 } },
  { id: 'mil6', name: 'Генеральный штаб', icon: '🗺️', x: 3, y: 3, days: 45, req: ['mil3'], eff: { org: 0.3, quality: 0.05 } },
  { id: 'mil5', name: 'Ракетная программа', icon: '🚀', x: 5, y: 3, days: 50, req: ['mil3|mil4'], eff: { launchers: 2, gold: 10 } },
  { id: 'fin', name: 'Великая держава', icon: '👑', x: 3, y: 4, days: 70, req: ['ind5', 'mil5'], eff: { quality: 0.1, factories: 3, tension: 5 }, big: true },
];

// Национальные ветки (колонка справа)
const FOCUS_NATIONAL = {
  '643': [
    ['ru1', 'Курс на импортозамещение', '🏭', 40, { factories: 3, income: 0.05 }],
    ['ru2', 'Оборонный заказ', '🛠️', 45, { army: { pct: 0.1, min: 30000, max: 150000 }, launchers: 1 }],
    ['ru3', 'Северный морской путь', '🚢', 50, { income: 0.1, gold: 20 }],
  ],
  '840': [
    ['us1', 'Арсенал свободы', '🏭', 40, { factories: 4 }],
    ['us2', 'Глобальное присутствие', '🌐', 45, { quality: 0.08, launchers: 2 }],
    ['us3', 'Звёздные войны 2.0', '🛰️', 60, { aa: 3, aaLevel: 0.1, defense: 0.05 }],
  ],
  '156': [
    ['cn1', 'Сделано в Китае 2035', '🏭', 40, { factories: 5 }],
    ['cn2', 'Модернизация НОАК', '🎖️', 50, { quality: 0.1, attack: 0.05 }],
    ['cn3', 'Воссоединение родины', '🐉', 55, { warBonus: { target: '158', v: 0.3 }, army: { pct: 0.05, min: 50000, max: 150000 } }],
  ],
  '804': [
    ['ua1', 'Западная помощь', '🤝', 30, { money: 15, gold: 15, aa: 2, aaLevel: 0.1 }],
    ['ua2', 'Армия дронов', '🛩️', 40, { attack: 0.1, defense: 0.05 }],
    ['ua3', 'Территориальная оборона', '🛡️', 40, { forts: 4, army: { pct: 0.1, min: 30000, max: 100000 } }],
  ],
  '276': [
    ['de1', 'Цайтенвенде', '⚙️', 35, { money: 20, quality: 0.05 }],
    ['de2', 'Бундесвер 2030', '🪖', 45, { army: { pct: 0.25, min: 30000, max: 80000 }, defense: 0.05 }],
    ['de3', 'Промышленное сердце Европы', '🏭', 45, { factories: 4 }],
  ],
  '250': [
    ['fr1', 'Стратегическая автономия', '🗼', 35, { quality: 0.05, income: 0.05 }],
    ['fr2', 'Ядерное сдерживание', '☢️', 50, { launchers: 2, tension: -5 }],
    ['fr3', 'Иностранный легион', '⚔️', 40, { army: { pct: 0.15, min: 20000, max: 60000 }, attack: 0.05 }],
  ],
  '826': [
    ['uk1', 'Глобальная Британия', '🌐', 35, { income: 0.08, money: 10 }],
    ['uk2', 'Королевский флот', '⚓', 45, { defense: 0.08 }],
    ['uk3', 'Особые службы', '🎯', 40, { attack: 0.08, org: 0.2 }],
  ],
  '392': [
    ['jp1', 'Нормализация армии', '⛩️', 40, { quality: 0.08, army: { pct: 0.15, min: 20000, max: 60000 } }],
    ['jp2', 'Технологическое лидерство', '🤖', 45, { factories: 3, income: 0.08 }],
    ['jp3', 'Противоракетный щит', '📡', 45, { aa: 3, aaLevel: 0.1 }],
  ],
  '356': [
    ['in1', 'Сделай в Индии', '🏭', 40, { factories: 4 }],
    ['in2', 'Модернизация армии', '🎖️', 45, { quality: 0.1 }],
    ['in3', 'Проект «Агни»', '🚀', 50, { launchers: 2, gold: 10 }],
  ],
  '792': [
    ['tr1', 'Национальный ВПК', '🏭', 40, { factories: 2, quality: 0.05 }],
    ['tr2', 'Ударные беспилотники', '🛩️', 40, { attack: 0.1 }],
    ['tr3', 'Хозяин проливов', '⚓', 45, { defense: 0.1, income: 0.05 }],
  ],
  '364': [
    ['ir1', 'Экономика сопротивления', '🛢️', 40, { income: 0.08, gold: 15 }],
    ['ir2', 'Подземные ракетные базы', '🚀', 50, { launchers: 2, aaLevel: 0.05 }],
    ['ir3', 'Региональная сила', '⚔️', 45, { army: { pct: 0.1, min: 30000, max: 100000 }, attack: 0.05 }],
  ],
  '376': [
    ['il1', 'Железный купол', '🛡️', 35, { aa: 3, aaLevel: 0.15 }],
    ['il2', 'Стартап-нация', '💡', 40, { income: 0.1, factories: 2 }],
    ['il3', 'Длинная рука', '🎯', 45, { attack: 0.1, launchers: 1 }],
  ],
  '408': [
    ['kp1', 'Сонгун', '🎖️', 35, { army: { pct: 0.1, min: 50000, max: 150000 }, manpowerPct: 0.005 }],
    ['kp2', 'Чучхе', '🏭', 45, { factories: 2, gold: 10 }],
    ['kp3', 'Ракеты «Хвасон»', '🚀', 50, { launchers: 2 }],
  ],
  '616': [
    ['pl1', 'Щит Восток', '🛡️', 35, { forts: 4, defense: 0.05 }],
    ['pl2', 'Крупнейшая армия Европы', '🪖', 45, { army: { pct: 0.3, min: 30000, max: 90000 } }],
    ['pl3', 'Польское экономическое чудо', '🏭', 45, { factories: 3 }],
  ],
  '410': [
    ['kr1', 'Оборонный экспорт', '🏭', 40, { factories: 3, money: 10 }],
    ['kr2', 'Три оси обороны', '🛡️', 45, { aa: 2, defense: 0.08 }],
    ['kr3', 'Технологический гигант', '💡', 45, { income: 0.12 }],
  ],
  '158': [
    ['tw1', 'Стратегия дикобраза', '🦔', 35, { defense: 0.15, forts: 3 }],
    ['tw2', 'Кремниевый щит', '💽', 40, { income: 0.12, money: 10 }],
    ['tw3', 'Всеобщая оборона', '🪖', 40, { army: { pct: 0.5, min: 30000, max: 90000 }, manpowerPct: 0.005 }],
  ],
};

// Горячие точки: [агрессор, цель, вес]. ИИ иногда начинает здесь войны (режим «Живой мир»).
const FLASHPOINTS = [
  ['156', '158', 3], ['408', '410', 2], ['364', '376', 1.5], ['376', '364', 1.2],
  ['356', '586', 1.2], ['586', '356', 0.8], ['031', '051', 1.5], ['862', '328', 1.5],
  ['688', 'XK', 1], ['231', '232', 1], ['682', '887', 1], ['792', '760', 1],
  ['818', '231', 0.6], ['504', '012', 0.6], ['764', '116', 0.8], ['729', '728', 0.8],
  ['180', '646', 0.8], ['704', '116', 0.4], ['156', '356', 0.4], ['156', '608', 0.6],
];

// Крупнейшие державы — их новости показываются всем
const TOP_POWERS = ['840', '156', '643', '356', '826', '250', '276', '392'];

const _focusCache = {};
function focusTree(k) {
  const key = M.entities[k].key;
  if (_focusCache[key]) return _focusCache[key];
  const nat = (FOCUS_NATIONAL[key] || []).map((f, i) => ({
    id: f[0], name: f[1], icon: f[2], days: f[3], eff: f[4], x: 7.4, y: i * 1.35,
    req: i ? [FOCUS_NATIONAL[key][i - 1][0]] : [], national: true,
  }));
  return (_focusCache[key] = FOCUS_GENERIC.concat(nat));
}
function focusById(k, id) { return focusTree(k).find(f => f.id === id); }
function focusAvailable(k, f) {
  const s = G.ent[k], done = s.done || [];
  if (done.includes(f.id)) return false;
  return f.req.every(r => r.split('|').some(x => done.includes(x)));
}
function focusDesc(eff) {
  const L = [], pct = v => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  if (eff.factories) L.push(`+${eff.factories} заводов`);
  if (eff.money) L.push(`+${eff.money} млрд $`);
  if (eff.gold) L.push(`+${eff.gold} т золота`);
  if (eff.manpowerPct) L.push(`+${(eff.manpowerPct * 100).toFixed(1).replace('.', ',')}% населения в резервы`);
  if (eff.army) L.push(`Новая армия (~${Math.round(eff.army.pct * 100)}% армии страны)`);
  if (eff.quality) L.push(`Качество войск ${pct(eff.quality)}`);
  if (eff.attack) L.push(`Атака ${pct(eff.attack)}`);
  if (eff.defense) L.push(`Оборона ${pct(eff.defense)}`);
  if (eff.income) L.push(`Доход ${pct(eff.income)}`);
  if (eff.build) L.push(`Скорость стройки ${pct(eff.build)}`);
  if (eff.org) L.push(`Восстановление организации ${pct(eff.org)}`);
  if (eff.tension) L.push(`Мировая напряжённость ${eff.tension > 0 ? '+' : ''}${eff.tension}`);
  if (eff.forts) L.push(`${eff.forts} оборонительных пункта бесплатно`);
  if (eff.aa) L.push(`${eff.aa} ПВО бесплатно`);
  if (eff.launchers) L.push(`${eff.launchers} ПУ бесплатно`);
  if (eff.mines) L.push(`${eff.mines} золотые шахты бесплатно`);
  if (eff.aaLevel) L.push(`Национальная ПВО ${pct(eff.aaLevel)}`);
  if (eff.warBonus) { const t = M.byKey[eff.warBonus.target]; L.push(`Сила армий против «${t ? t.name : '?'}» ${pct(eff.warBonus.v)}`); }
  return L;
}
