/* Алгоритм составления расписания (эвристика + проверки).
   Важно: учитываем российские праздники через ввод пользователя.
*/
function parseDate(str){ const [y,m,d] = str.split('-').map(Number); return new Date(y, m-1, d); }
function fmt(d){ return d.toISOString().slice(0,10); }
function isWeekend(d){ const w = d.getDay(); return w === 0 || w === 6; } // вс=0, сб=6
function isFriday(d){ return d.getDay() === 5; }

function buildDays(year, month, holidays){
  const days = [];
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const holidaySet = new Set(holidays);
  for(let d = new Date(start); d <= end; d.setDate(d.getDate()+1)){
    const id = fmt(d);
    const holiday = holidaySet.has(id);
    const weekend = isWeekend(d);
    const friday = isFriday(d);
    days.push({
      id, date: new Date(d),
      isHoliday: holiday,
      isWeekend: weekend,
      isFriday: friday,
      demand: demandForDay(holiday, weekend, friday),
      assignments: [] // {post, doctorId, type:'full'|'partial', hours, start:'08:00', end:'08:00|..'}
    });
  }
  return days;
}

function demandForDay(isHoliday, isWeekend, isFriday){
  // Посты 1,2,4: по 1 человеку всегда. Пост 3: 1 будни / 3 пт-выходные-праздники.
  const base = [{post:1, need:1},{post:2, need:1},{post:4, need:1},{post:3, need:1}];
  const isBusy = isHoliday || isWeekend || isFriday;
  if(isBusy){ base.find(p=>p.post===3).need = 3; }
  return base;
}

function workingDays(year, month, holidays){
  const days = buildDays(year, month, holidays);
  return days.filter(d => !(d.isWeekend || d.isHoliday)).length;
}

function hoursNorm(workdays){ return 7.2 * workdays; }

function computeTargets(doctors, workdays, options){
  const norm = hoursNorm(workdays);
  // Разрешение 1.5 ставки: не более 2*vacancies + vacationers_count
  const vacationers = doctors.filter(d => d.vacation && d.vacation.length>0).length;
  const limit15 = 2*(options.vacancies||0) + vacationers;
  let cnt15 = 0;

  return doctors.map((d, idx) => {
    let stake = d.stake || 1;
    if(stake === 1.5){
      if(cnt15 < limit15){
        cnt15++;
      } else {
        stake = 1; // авто-снижение до 1, если превышен лимит
      }
    }
    const hoursBase = (d.vacation && d.vacation.length>0) ? hoursNorm(workdays) : hoursNorm(workdays); // вне отпуска: считаем по рабочим дням
    let hours = hoursBase * stake;
    // Для 1.5 ставки добавляем до половины нормы, чтобы делилось на 24 без остатка
    if(stake === 1.5){
      const addMax = hoursBase * 0.5;
      const need = (24 - (hours % 24)) % 24;
      if(need <= addMax) hours += need;
    }
    const full = Math.floor(hours/24);
    const rem = Math.round((hours - full*24)*10)/10;
    return {...d, idx, stake, hoursTarget: hours, fullTarget: full, remTarget: rem, fullDone:0, remDone:0, lastDayAssigned: null};
  });
}

function preferScore(doctor, post){
  let s = 0;
  if(doctor.pref && doctor.pref.includes(post)) s += 3;
  if(doctor.ban && doctor.ban.includes(post)) s -= 10;
  if(post === 3) s += 1; // пост 3 допускает лишние дежурства
  return s;
}

function canWork(doctor, dayIdx, days, post, options){
  const day = days[dayIdx];
  const id = day.id;
  if(doctor.cantDays && doctor.cantDays.includes(id)) return false;
  if(doctor.ban && doctor.ban.includes(post)) return false;
  // несовместимости: если несовм. врач уже стоит в d-1, d, d+1
  const name = doctor.name;
  const enemies = (options.incompatMap[name]||[]);
  for(let off = -1; off <= 1; off++){
    const k = dayIdx + off;
    if(k<0 || k>=days.length) continue;
    for(const a of days[k].assignments){
      if(enemies.includes(a.doctorName)) return false;
    }
  }
  // дистанция >= 1 сутки (желательно ≥2)
  if(doctor.lastDayAssigned != null){
    const dist = Math.abs(dayIdx - doctor.lastDayAssigned);
    if(dist < 1) return false;
    if(dist < 2 && Math.random() < 0.6) return false; // мягкое стремление к 2
  }
  // отпуск — просто запретим отмеченные дни в cantDays/ vacation ranges
  return true;
}

function shuffle(arr){ return arr.map(v=>[Math.random(),v]).sort((a,b)=>a[0]-b[0]).map(v=>v[1]); }

function assignFullDays(days, doctors, options){
  // По дням и постам, заполняем сначала обязательные посты (1,2,4, и 3 по базовой потребности).
  for(let di=0; di<days.length; di++){
    const day = days[di];
    for(const dem of day.demand){
      const need = dem.need;
      const post = dem.post;
      let assigned = day.assignments.filter(a=>a.post===post && a.type==='full').length;
      while(assigned < need){
        // найдем врача с максимальным остатком fullTarget-fullDone и подходящего по ограничениям/предпочтениям
        const candidates = doctors
          .filter(doc => doc.fullDone < doc.fullTarget && canWork(doc, di, days, post, options))
          .map(doc => ({doc, score: (doc.fullTarget-doc.fullDone)*5 + preferScore(doc, post) - (doc.remTarget>0?1:0)}))
          .sort((a,b)=>b.score-a.score);
        if(candidates.length===0) break;
        const pick = candidates[0].doc;
        day.assignments.push({post, doctorId: pick.idx, doctorName: pick.name, type:'full', hours:24, start:'08:00', end:'08:00'});
        pick.fullDone += 1;
        pick.lastDayAssigned = di;
        assigned++;
      }
    }
  }
  // лишние обязательства (если у кого-то ещё остались полные сутки) — пытаемся ставить на пост 3 сверх базовой потребности
  for(let di=0; di<days.length; di++){
    const day = days[di];
    let extraSlots = 0;
    // определим, сколько свободных «сверх» слотов можем добавить (ограничим 2 на день)
    extraSlots = 2;
    while(extraSlots > 0){
      const post=3;
      const candidates = doctors.filter(doc => doc.fullDone < doc.fullTarget && canWork(doc, di, days, post, options))
        .map(doc => ({doc, score: (doc.fullTarget-doc.fullDone)*5 + preferScore(doc, post)}))
        .sort((a,b)=>b.score-a.score);
      if(candidates.length===0) break;
      const pick = candidates[0].doc;
      day.assignments.push({post, doctorId: pick.idx, doctorName: pick.name, type:'full', hours:24, start:'08:00', end:'08:00'});
      pick.fullDone += 1;
      pick.lastDayAssigned = di;
      extraSlots--;
    }
  }
}

function assignRemainders(days, doctors, options){
  // Остатки часов — частичные смены на пост 3 с 8:00. Приоритет: выходные и пятница.
  const order = [
    ...days.map((d,i)=>({i, d, w: (d.isHoliday||d.isWeekend||d.isFriday)?2:1}))
  ].sort((a,b)=>b.w - a.w);
  for(const {i:di} of order){
    const day = days[di];
    const post = 3;
    const capacity = 3; // не более 3 частичных записей на день (регулируемо)
    const used = day.assignments.filter(a=>a.post===post && a.type==='partial').length;
    if(used>=capacity) continue;
    const docs = shuffle(doctors.filter(doc => doc.remTarget > doc.remDone + 0.1 && canWork(doc, di, days, post, options)))
      .sort((a,b)=> (b.remTarget-b.remDone) - (a.remTarget-a.remDone));
    for(const doc of docs){
      if(day.assignments.filter(a=>a.post===post && a.type==='partial').length >= capacity) break;
      let rem = Math.min( doc.remTarget - doc.remDone, 16 ); // ограничим максимум 16ч за раз
      if(rem < 1) continue;
      // если rem < 12 — стараться на выходные (мы и так в приоритете), если >12 — закончить до 00:00
      const start = '08:00';
      const endHours = 8 + rem;
      const end = (endHours >= 24) ? '00:00' : (String(Math.floor(endHours)).padStart(2,'0')+':00');
      day.assignments.push({post, doctorId: doc.idx, doctorName: doc.name, type:'partial', hours:rem, start, end});
      doc.remDone += rem;
      doc.lastDayAssigned = di;
    }
  }
}

function applyFirstDayCarryover(days, options){
  // 1 число: 00:00–08:00 — продолжение предыдущего месяца: просто отметим их как prefill
  const first = days[0];
  (options.carryover||[]).forEach(entry => {
    first.assignments.push({post: entry.post, doctorId: entry.doctorId, doctorName: entry.doctorName, type:'carry', hours:8, start:'00:00', end:'08:00'});
  });
}

function toReport(doctors){
  return doctors.map(d => ({
    name: d.name, stake: d.stake, hoursTarget: d.hoursTarget, fullTarget: d.fullTarget, remTarget: d.remTarget,
    fullDone: d.fullDone, remDone: d.remDone
  }));
}

export function generateSchedule({year, month, holidays, doctors, options}){
  const days = buildDays(year, month, holidays);
  const workdays = workingDays(year, month, holidays);
  const targets = computeTargets(doctors, workdays, options);
  const compat = toReport(targets);
  applyFirstDayCarryover(days, options);
  assignFullDays(days, targets, options);
  assignRemainders(days, targets, options);

  // простая проверка провалов спроса
  const holes = [];
  days.forEach((day, di) => {
    day.demand.forEach(dem => {
      const filled = day.assignments.filter(a => a.post===dem.post && a.type==='full').length;
      if(filled < dem.need) holes.push({day: day.id, post: dem.post, need: dem.need - filled});
    });
  });

  return {days, workdays, norm: hoursNorm(workdays), doctors: targets, report: compat, holes};
}
