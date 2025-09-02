import {generateSchedule} from './scheduler.js';

const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const $ = sel => document.querySelector(sel);

async function registerSW(){
  if('serviceWorker' in navigator){
    try { await navigator.serviceWorker.register('sw.js'); } catch(e){ console.warn(e); }
  }
}
registerSW();

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e)=>{
  e.preventDefault();
  deferredPrompt = e;
  $('#btnInstall').hidden = false;
});
$('#btnInstall').addEventListener('click', async ()=>{
  if(deferredPrompt){ deferredPrompt.prompt(); deferredPrompt = null; $('#btnInstall').hidden = true; }
});

function initSelectors(){
  const m = $('#month'); const y = $('#year');
  const now = new Date();
  months.forEach((t,i)=>{
    const o = document.createElement('option'); o.value=i; o.textContent=t; m.appendChild(o);
  });
  m.value = now.getMonth();
  y.value = now.getFullYear();
}
initSelectors();

function docRowTemplate(i){
  return `<tr data-i="${i}">
    <td>${i+1}</td>
    <td><input placeholder="ФИО" data-k="name"/></td>
    <td>
      <select data-k="stake">
        <option value="1">1.0</option>
        <option value="1.5">1.5</option>
      </select>
    </td>
    <td><input placeholder="напр. 1,3" data-k="pref"/></td>
    <td><input placeholder="напр. 2" data-k="ban"/></td>
    <td><input placeholder="даты через запятую" data-k="vacation"/></td>
    <td><input placeholder="yyyy-mm-dd, ..." data-k="cantDays"/></td>
    <td><input placeholder="пост:ФИО (1;2;3;4)" data-k="carry"/></td>
    <td class="muted sumHours">—</td>
  </tr>`;
}

function readDoctors(){
  const rows = [...document.querySelectorAll('#doctorsTable tbody tr')];
  return rows.map(tr => {
    const get = k => tr.querySelector(`[data-k="${k}"]`)?.value?.trim() || '';
    const name = get('name') || `Врач ${Number(tr.dataset.i)+1}`;
    const stake = parseFloat(get('stake')||'1');
    const pref = get('pref').split(',').map(s=>parseInt(s)).filter(n=>!isNaN(n));
    const ban = get('ban').split(',').map(s=>parseInt(s)).filter(n=>!isNaN(n));
    const vacation = get('vacation').split(',').map(s=>s.trim()).filter(Boolean);
    const cantDays = get('cantDays').split(',').map(s=>s.trim()).filter(Boolean);
    const carry = get('carry');
    return {name, stake, pref, ban, vacation, cantDays, carry};
  });
}

function parseHolidays(){
  return $('#holidays').value.split(',').map(s=>s.trim()).filter(Boolean);
}

function parseIncompat(){
  const map = {};
  const lines = $('#incompat').value.split('\n').map(s=>s.trim()).filter(Boolean);
  for(const line of lines){
    const [a,b] = line.split(';').map(s=>s.trim());
    if(a&&b){
      map[a] = (map[a]||[]).concat(b);
      map[b] = (map[b]||[]).concat(a);
    }
  }
  return map;
}

function collectCarryover(doctors){
  // Формат в колонке: "пост:ФИО" можно перечислять через запятую
  const arr = [];
  const rows = [...document.querySelectorAll('#doctorsTable tbody tr')];
  rows.forEach((tr, i)=>{
    const carry = tr.querySelector('[data-k="carry"]').value.trim();
    if(!carry) return;
    const parts = carry.split(',').map(s=>s.trim()).filter(Boolean);
    for(const p of parts){
      const [postStr] = p.split(':').map(s=>s.trim());
      const post = parseInt(postStr);
      if([1,2,3,4].includes(post)){
        arr.push({post, doctorId: i, doctorName: rows[i].querySelector('[data-k="name"]').value || `Врач ${i+1}`});
      }
    }
  });
  return arr;
}

function renderCalendar(result){
  const cal = $('#calendar'); cal.innerHTML = '';
  result.days.forEach(day => {
    const el = document.createElement('div'); el.className='day';
    const hdr = document.createElement('div'); hdr.className='flex'; hdr.innerHTML = `
      <div class="date">${day.id}</div>
      ${ (day.isHoliday||day.isWeekend) ? '<span class="pill">выходной</span>' : '' }
      ${ day.isFriday ? '<span class="pill">пт</span>' : '' }
    `;
    el.appendChild(hdr);
    day.demand.forEach(dem => {
      const assigned = day.assignments.filter(a=>a.post===dem.post && a.type==='full').length;
      const miss = Math.max(0, dem.need - assigned);
      const missTag = miss>0 ? `<span class="pill danger">недост.: ${miss}</span>` : '';
      const p = document.createElement('div'); p.className='slot';
      p.innerHTML = `<b>Пост ${dem.post}:</b> ${assigned}/${dem.need} ${missTag}`;
      el.appendChild(p);
      day.assignments.filter(a=>a.post===dem.post).forEach(a => {
        const s = document.createElement('div'); s.className = 'slot ' + (a.type==='partial'?'partial':'');
        s.textContent = `${a.type==='carry'?'[перенос] ':''}${a.doctorName} — ${a.type==='full'?'24ч':'часть '+a.hours+'ч'} (${a.start}–${a.end})`;
        el.appendChild(s);
      });
    });
    // прочие записи (частичные по посту 3, если их больше нет в demand)
    day.assignments.filter(a=>a.post===3 && !day.demand.find(d=>d.post===3)).forEach(a=>{
      const s = document.createElement('div'); s.className='slot partial';
      s.textContent = `${a.doctorName} — часть ${a.hours}ч (Пост 3, ${a.start}–${a.end})`;
      el.appendChild(s);
    });
    cal.appendChild(el);
  });

  $('#kpiWorkdays').textContent = result.workdays;
  $('#kpiNorm').textContent = result.norm.toFixed(1) + ' ч';
  const avgFull = (result.doctors.reduce((s,d)=>s+d.fullTarget,0) / Math.max(1,result.doctors.length)).toFixed(1);
  $('#kpiShifts').textContent = avgFull;
  const avgRem = (result.doctors.reduce((s,d)=>s+d.remTarget,0) / Math.max(1,result.doctors.length)).toFixed(1);
  $('#kpiRema').textContent = avgRem + ' ч';

  const msg = $('#msg');
  if(result.holes.length){
    msg.innerHTML = 'Внимание: не закрыты позиции в некоторые дни ('+result.holes.length+'). Проверьте ограничения или добавьте 1.5 <br>Подробнее: '+result.holes.map(h=>h.date).join(', ');
  } else {
    msg.textContent = 'Расписание закрыто полностью.';
  }
}

function ensureDoctorRows(n){
  const tbody = $('#doctorsTable tbody');
  tbody.innerHTML = '';
  for(let i=0;i<n;i++){ tbody.insertAdjacentHTML('beforeend', docRowTemplate(i)); }
}

function exportJson(){
  const data = collectState();
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'roster-config.json'; a.click();
  URL.revokeObjectURL(url);
}

function importJson(file){
  const reader = new FileReader();
  reader.onload = () => {
    try{
      const data = JSON.parse(reader.result);
      $('#month').value = data.month;
      $('#year').value = data.year;
      $('#doctorCount').value = data.doctorCount;
      $('#vacancies').value = data.vacancies || 0;
      $('#holidays').value = (data.holidays||[]).join(', ');
      ensureDoctorRows(data.doctors.length);
      const rows = [...document.querySelectorAll('#doctorsTable tbody tr')];
      data.doctors.forEach((d,i)=>{
        rows[i].querySelector('[data-k="name"]').value = d.name||'';
        rows[i].querySelector('[data-k="stake"]').value = String(d.stake||1);
        rows[i].querySelector('[data-k="pref"]').value = (d.pref||[]).join(',');
        rows[i].querySelector('[data-k="ban"]').value = (d.ban||[]).join(',');
        rows[i].querySelector('[data-k="vacation"]').value = (d.vacation||[]).join(', ');
        rows[i].querySelector('[data-k="cantDays"]').value = (d.cantDays||[]).join(', ');
        rows[i].querySelector('[data-k="carry"]').value = (d.carry||'');
      });
      $('#incompat').value = data.incompat || '';
    }catch(e){ alert('Ошибка импорта: '+e.message); }
  };
  reader.readAsText(file);
}

function collectState(){
  return {
    month: parseInt($('#month').value),
    year: parseInt($('#year').value),
    doctorCount: parseInt($('#doctorCount').value),
    vacancies: parseInt($('#vacancies').value)||0,
    holidays: parseHolidays(),
    doctors: readDoctors(),
    incompat: $('#incompat').value
  };
}

$('#btnAddDoctor').addEventListener('click', ()=>{
  const tbody = $('#doctorsTable tbody');
  tbody.insertAdjacentHTML('beforeend', docRowTemplate(tbody.children.length));
});
$('#btnClearDoctors').addEventListener('click', ()=> ensureDoctorRows(parseInt($('#doctorCount').value)||25));

$('#btnExport').addEventListener('click', exportJson);
$('#btnImport').addEventListener('click', ()=> $('#importFile').click());
$('#importFile').addEventListener('change', e => {
  const f = e.target.files[0]; if(f) importJson(f);
});

$('#btnClear').addEventListener('click', ()=> $('#calendar').innerHTML='');

$('#btnGenerate').addEventListener('click', ()=>{
  const month = parseInt($('#month').value);
  const year = parseInt($('#year').value);
  const holidays = parseHolidays();
  const doctors = readDoctors();
  const options = {
    vacancies: parseInt($('#vacancies').value)||0,
    incompatMap: parseIncompat(),
    carryover: collectCarryover(doctors)
  };
  const result = generateSchedule({year, month, holidays, doctors, options});
  renderCalendar(result);
});

// начальные строки врачей
ensureDoctorRows(parseInt($('#doctorCount').value)||25);
