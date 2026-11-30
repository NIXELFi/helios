// Invented people, parts, tasks, laps and prices. Same fixture the Apple studies draw.
const FX = (() => {
  const rnd = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const R = rnd(27), pick = (a, r = R) => a[Math.floor(r() * a.length)];
  const NOW = '2026-11-29T14:10', day = n => new Date(Date.UTC(2026, 10, 29 + n)).toISOString().slice(0, 10);
  const subteams = [['Aero Design','AED'],['Aero Manufacturing','AEM'],['Battery','BAT'],['Brakes','BRK'],['Chassis','CHA'],
    ['Data Acquisition','DAQ'],['Driver Interface','DRI'],['Drivetrain','DRV'],['Engine','ENG'],['High Voltage','HV'],
    ['Low Voltage','LV'],['Operations','OPS'],['Performance Analysis','PER'],['Suspension','SUS']].map(([name, code]) => ({ name, code }));
  // name, subteam, role, place now
  const people = [['Maya Okafor','SUS','Lead','Vault'],['Theo Lindqvist','SUS','Member','Projects'],['Hannah Voss','OPS','Chief Engineer','Agora'],
    ['Marcus Webb','OPS','CFO','Agora'],['Jonah Beck','DAQ','Engineer','Logs'],['Diego Salcedo','DRV','Engineer',null],
    ['Lena Fischer','BRK','Engineer','Vault'],['Priya Raman','ENG','Lead','CFD'],['Rae Sutton','AEM','Lead','Projects'],
    ['Sofia Reyes','BAT','Lead','Vault'],['Owen Tran','HV','Lead','Projects'],['Amara Nwosu','OPS','Finance','Agora'],
    ['Wren Adeyemi','SUS','Member','Vault'],['Hana Ishikawa','SUS','Engineer','Vault'],['Luca Ferrante','CHA','Lead','Vault'],
    ['Rosa Quintero','AED','Engineer','Amethyst'],['Eli Marsh','LV','Engineer','Vault'],['Noor Haddad','DRI','Lead','Projects'],
    ['Sam Whitlock','PER','Engineer','Logs'],['Ines Fontaine','AED','Lead','Vault'],['Jonas Abara','BRK','Lead','Projects'],
    ['Mira Kowalski','DRV','Lead','Projects'],['Felix Brandt','ENG','Member','Games'],['Tess Delacroix','DRI','Member','Sim']]
    .map(([name, team, role, at]) => ({ name, team, role, at, online: !!at }));
  const online = 37;
  // ---- Vault. status: current notlocal behind loose mine mineEdited fork draft other
  const top = { 'Aero':271,'Brakes':30,'Chassis':430,'Driver Interface':328,'Drivetrain':22,'Engine':70,'Helios':29,
    'Manufacturing':139,'Master Assembly':3,'Suspension':1130,'Tech Inspection Templates':2 };
  const subs = { 'Aero':['Front Wing','Rear Wing','Undertray','Sidepod/Molds'],'Brakes':['Rotors','Calipers'],
    'Chassis':['Tube Frame','Mounting Stuff','SES','Revisions','Fixtures'],'Driver Interface':['Pedal Box','Seat','Steering/Rack'],
    'Drivetrain':['Diff','Half Shafts'],'Engine':['Intake','Exhaust'],'Helios':['Log Data','2026 Competition Tracks'],
    'Manufacturing':['CAD-CAM/FUSION','DRAWINGS/PDF-EXPORT'],'Master Assembly':[''],'Tech Inspection Templates':[''],
    'Suspension':['CAD/Solidworks/Models/Uprights','CAD/Solidworks/Models/Uprights/Rears','CAD/Solidworks/Models/Rockers',
      'CAD/Solidworks/Models/Rockers/MFG','CAD/Solidworks/Models/Control Arms','CAD/Solidworks/Models/ARB','Simulation Data','Drawings'] };
  const UP = 'Suspension/CAD/Solidworks/Models/Uprights', holders = people.filter(p => p.name !== 'Maya Okafor').map(p => p.name);
  const notes = ['Moved pickup 2 mm, matches kin rev 5','Bearing bore to 47 H7','Deleted unused sketches','wall 2.5 to 3.0 after FEA, FOS 1.9',
    '(no comment)','added from local folder','bulk check-in','Fillets for tool access','Rebuilt mates after hub change'];
  const stems = ['Tab','Bracket','Spacer','Bearing Cup','Clevis','Insert','Plate','Shim','Boss','Gusset','Hub','Retainer','Stud','Cap','Fixture'];
  const mk = (folder, name, o = {}) => { const v = o.v || 1 + Math.floor(R() * 9), x = R(), ext = name.split('.').pop();
    const status = o.status || (x < .80 ? 'current' : x < .92 ? 'notlocal' : x < .95 ? 'other' : 'current');
    return { path: folder + '/' + name, folder, name, ext, vault: v, local: status === 'notlocal' ? null : v, status,
      holder: status === 'other' ? pick(holders) : null, heldDays: status === 'other' ? 1 + Math.floor(R() * 60) : 0,
      mb: +(0.1 + R() * R() * 48).toFixed(1), by: pick(holders), days: Math.floor(R() * 70), note: pick(notes), usedIn: [], sw: false, ...o }; };
  const hero = [
    mk(UP,'27-SU-0310 Upright LF.SLDPRT',{v:14,status:'current',days:3,by:'Hana Ishikawa',note:'wall 2.5 to 3.0 after FEA, FOS 1.9',mb:18.4,
      usedIn:['27-SU-A031 Front Left Corner.SLDASM','27-SU-A001 Front Suspension.SLDASM','SDM27 Master Assembly.SLDASM'],
      props:{Material:'7075-T6',Mass:'0.482 kg','Part Number':'27-SU-0310'}}),
    mk(UP,'27-SU-0310 Upright LF.SLDDRW',{v:6,status:'current'}), mk(UP,'27-SU-0311 Upright RF.SLDPRT',{v:13,status:'behind',local:11}),
    mk(UP,'27-SU-A031 Front Left Corner.SLDASM',{v:22,status:'mineEdited',sw:true}), mk(UP,'27-SU-A001 Front Suspension.SLDASM',{v:31,status:'current'}),
    mk(UP,'Rear_Rocker27_V9.SLDPRT',{v:9,status:'other',holder:'Diego Salcedo',heldDays:19,heldOn:'his desktop',usedIn:['27-SU-A002 Rear Suspension.SLDASM']}),
    mk(UP,'BC-Tab-L-FrontLower.SLDPRT',{v:5,status:'current',race:'Lena Fischer'}), mk(UP,'camber_shim_0p5mm.SLDPRT',{v:3,status:'loose'}),
    mk(UP,'hub_rear.SLDPRT',{v:7,local:6,status:'fork'}), mk(UP,'hub_front.SLDPRT',{v:8,status:'mine'}),
    mk(UP,'27e Rear DUMMY Spindle.SLDPRT',{v:0,status:'draft'}), mk(UP,'Upright_V4_ansys.wbpz',{v:0,status:'refused',mb:1126.4,local:0}),
    mk(UP,'toe_link_clevis.SLDPRT',{v:4,local:3,status:'behind'}), mk(UP,'bearing_preload_calc.xlsx',{v:7,local:6,status:'behind'}),
    mk(UP,'26-07-MS-ARB-Bearing Cup 1.SLDPRT',{v:2,local:1,status:'behind'}), mk(UP,'caliper_bracket_front.SLDPRT',{v:6,status:'mineEdited'}),
    mk(UP,'SDM27 EV Motor Controller Mount Extrude for Fixture Assembly 4.2.SLDPRT',{v:3,status:'notlocal'}),
    mk(UP,'Part1^Upright Mount.SLDPRT',{v:1,status:'notlocal'}), mk(UP,'Part1.SLDPRT',{v:1,status:'current'}) ];
  const files = hero.slice(), gen = (folder, n, code) => { for (let i = 0; i < n; i++) {
    const s = pick(stems), e = pick(['SLDPRT','SLDPRT','SLDPRT','SLDASM','SLDDRW','STEP']);
    files.push(mk(folder, pick([`27-${code}-${String(400 + i).padStart(4,'0')} ${s}.${e}`, `${s}_${i + 1}_V${1 + i % 6}.${e}`, `${s} ${i + 1}.${e}`]))); } };
  for (const [t, n] of Object.entries(top)) { let left = n; const list = subs[t];
    if (t === 'Suspension') { gen(UP, 212 - hero.length, 'SU'); left -= 212; list.shift(); }
    list.forEach((p, i) => { const k = i === list.length - 1 ? left : Math.floor(left / (list.length - i)); left -= k;
      gen(p ? t + '/' + p : t, k, t.slice(0, 2).toUpperCase()); }); }
  const history = [[14,'Hana Ishikawa',day(-3),'wall 2.5 to 3.0 after FEA, FOS 1.9',null],[13,'Maya Okafor',day(-6),'Bearing bore to 47 H7',null],
    [12,'Wren Adeyemi',day(-11),'(no comment)',null],[11,'Maya Okafor',day(-16),'Design review changes: caliper ears, 8.4 mm holes','B'],
    [10,'Hana Ishikawa',day(-19),'bulk check-in',null],[9,'Wren Adeyemi',day(-25),'Deleted unused sketches',null],
    [8,'Maya Okafor',day(-31),'First release for FEA','A'],[1,'Maya Okafor',day(-74),'added from local folder',null]]
    .map(([v, by, date, note, rev]) => ({ v, by, date, note, rev }));
  // ---- Projects
  const statuses = ['Not started','In progress','Needs review','Blocked','Done'], types = ['Part','Drawing','Simulation','Assembly','Analysis','Test','General','Laser cut','Machining','Welding'];
  const milestones = [['Chassis design freeze',-12],['Powertrain first fire',9],['Critical design review',16],['Rolling chassis',34],['First drive',72],['Michigan IC',164]].map(([name, d]) => ({ name, date: day(d) }));
  const things = { AED:'Front wing','AEM':'Undertray mold',BAT:'Segment frame',BRK:'Rotor hat',CHA:'Main hoop',DAQ:'Logger mount',DRI:'Pedal box',DRV:'Diff mount',
    ENG:'Intake plenum',HV:'Precharge',LV:'Harness',OPS:'Sponsor deck',PER:'Lap model',SUS:'Control arm' };
  const T = (id, title, team, owner, start, due, status, o = {}) => ({ id, title, team, owner, start, due, status, priority:'Medium', type:'Part', after:[], ...o });
  const tasks = [
    T('t1','Upright LF drawing release','CHA','Luca Ferrante',day(-12),day(-3),'Needs review',{type:'Drawing',priority:'High'}),
    T('t2','Upright machining, left front','SUS','Maya Okafor',day(-1),'2026-12-04','Blocked',{type:'Machining',priority:'High',after:['t1'],reason:'Waiting on drawing release from Chassis',file:hero[0].path}),
    T('t3','Upright machining, right front','SUS','Wren Adeyemi',day(2),'2026-12-08','Not started',{type:'Machining',after:['t2']}),
    T('t4','Front corner trial assembly','SUS','Hana Ishikawa','2026-12-07','2026-12-12','Not started',{type:'Assembly',after:['t2','t3']}),
    T('t5','Rolling chassis fit check','CHA','Luca Ferrante','2026-12-14','2027-01-02','Not started',{type:'Assembly',after:['t4']}),
    T('t6','Bearing preload check, front hubs','SUS','Maya Okafor',day(-9),day(-2),'In progress',{type:'Test'}),
    T('t7','Rear rocker rib FEA','SUS','Maya Okafor',day(-4),day(1),'In progress',{type:'Analysis',priority:'Critical'}),
    T('t8','Shock dyno run','SUS','Wren Adeyemi',null,null,'Not started',{type:'Test'}),
    T('t9','Caliper clearance confirmation for left front corner','BRK','Jonas Abara',day(-2),day(0),'In progress',{type:'Analysis'}) ];
  for (let i = tasks.length; i < 340; i++) { const s = subteams[i % 14], s0 = Math.floor(R() * 150) - 60, len = 1 + Math.floor(R() * R() * 24);
    const own = people.filter(p => p.team === s.code && p.name !== 'Theo Lindqvist'), done = s0 + len < -5 && R() < .86, dated = R() > .06;
    tasks.push(T('t' + (i + 1), things[s.code] + ', ' + pick(['final geometry','drawing','FEA','fit check','layup','machining','test plan','rev C','cost sheet','harness clearance','jig','review fixes']), s.code,
      R() < .12 || !own.length ? null : pick(own).name, dated ? day(s0) : null, dated ? day(s0 + len) : null, done ? 'Done' : pick(statuses.slice(0, s0 > 0 ? 1 : 4)),
      { type: pick(types), priority: pick(['Low','Medium','Medium','High']), after: R() < .22 && i > 40 ? ['t' + (i - 13)] : [] })); }
  // ---- Logs: closed track, speed from curvature, two drivers
  const N = 1130, ang = i => i / N * 2 * Math.PI, rad = a => 100 + 22 * Math.sin(2 * a + .6) + 20 * Math.sin(3 * a) + 15 * Math.sin(5 * a + 1.1) + 9 * Math.sin(7 * a + 2);
  let P = Array.from({ length: N }, (_, i) => { const a = ang(i), r = rad(a); return [r * Math.cos(a) * 1.25, r * Math.sin(a) * .8]; });
  { const seg = P.map((p, i) => Math.hypot(P[(i + 1) % N][0] - p[0], P[(i + 1) % N][1] - p[1])), L = seg.reduce((a, b) => a + b), Q = []; let j = 0, acc = 0;
    for (let k = 0; k < N; k++) { const d = k * L / N; while (acc + seg[j] < d) acc += seg[j++]; const f = (d - acc) / seg[j], a = P[j], b = P[(j + 1) % N];
      Q.push([(a[0] + (b[0] - a[0]) * f) * N / L, (a[1] + (b[1] - a[1]) * f) * N / L]); } P = Q; }
  const k = P.map((p, i) => { const a = P[(i + N - 5) % N], b = P[(i + 5) % N], c = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]);
    return Math.atan2(Math.sin(c), Math.cos(c)) / 5; });
  const turns = []; for (let i = 1; i < N - 1; i++) { const c = Math.abs(k[i]); if (c > .035 && c >= Math.abs(k[i - 1]) && c > Math.abs(k[i + 1]) && (!turns.length || i - turns[turns.length - 1].d > 35)) turns.push({ n: turns.length + 1, d: i }); }
  const T6 = turns[5].d - 3;
  const lap = (time, grip, seed) => { const r = rnd(seed); let v = k.map((c, i) => Math.min(29, Math.sqrt(grip * (1 + .05 * Math.sin(i / 61 + seed)) / Math.max(Math.abs(c), .008))));
    for (let q = 0; q < 2; q++) { for (let i = 0; i < N; i++) v[(i + 1) % N] = Math.min(v[(i + 1) % N], Math.sqrt(v[i] ** 2 + 2 * 5.2));
      for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % N] ** 2 + 2 * 9.5)); }
    const s = v.reduce((a, b) => a + 1 / b, 0) / time; v = v.map(x => x * s);
    let t = 0; const o = { d:[],t:[],speed:[],rpm:[],gear:[],aps:[],tps:[],brakeF:[],latG:[],longG:[],steer:[],oilP:[],water:[],damperFL:[],wheelRR:[] }; let tp = 0, dm = 0;
    for (let i = 0; i < N; i++) { const a = (v[(i + 1) % N] ** 2 - v[i] ** 2) / 2, g = v[i] < 9 ? 1 : v[i] < 12.5 ? 2 : v[i] < 16 ? 3 : v[i] < 20 ? 4 : 5, ped = Math.max(0, Math.min(100, a > .1 ? 35 + a * 18 : a > -.6 ? 14 : 0));
      tp += (Math.min(ped, Math.abs(v[i] ** 2 * k[i]) > 11 ? 62 : 100) - tp) * .35; dm += 4 * (18 * Math.sin(i / 7) * (1 - v[i] / 60) + (r() - .5) * 30 - a * 2 - dm / 4) * .5;
      o.d.push(i); o.t.push(+t.toFixed(3)); o.speed.push(+(v[i] * 3.6).toFixed(1)); o.gear.push(g); o.rpm.push(Math.round(v[i] / [9,12.5,16,20,29][g - 1] * 12400 + 600 + r() * 90));
      o.aps.push(+ped.toFixed(1)); o.tps.push(+tp.toFixed(1)); o.brakeF.push(Math.round(Math.max(0, -a - 1) * 540)); o.latG.push(+(v[i] ** 2 * k[i] / 9.81).toFixed(2)); o.longG.push(+(a / 9.81).toFixed(2));
      o.steer.push(+(Math.max(-.28, Math.min(.28, k[i])) * 390).toFixed(1)); o.oilP.push(Math.round(i > T6 && i < T6 + 8 && seed === 4 ? 172 + r() * 14 : 330 + v[i] * 4 + r() * 12)); o.water.push(+(94 + i / 260 + r() * .3).toFixed(1));
      o.damperFL.push(+dm.toFixed(1)); o.wheelRR.push(0); t += 1 / v[i]; }
    return o; };
  const traces = { R4L4: lap(62.418, 11.8, 4), R3L5: lap(62.961, 11.2, 5) };
  const split = [Math.round(N * .34), Math.round(N * .70)], secOf = (l, time) => { const a = l.t[split[0]], b = l.t[split[1]]; return [+a.toFixed(3), +(b - a).toFixed(3), +(time - +a.toFixed(3) - +(b - a).toFixed(3)).toFixed(3)]; };
  const laps = (a, best, ref) => a.map(([n, time, kind]) => { const base = secOf(ref, a[best][1]), w = [.3, .45, .25].map(x => x + (R() - .5) * .3), sw = w[0] + w[1] + w[2], x = time - a[best][1];
    const s1 = +(base[0] + x * w[0] / sw - (n === 3 ? .5 : 0)).toFixed(3), s2 = +(base[1] + x * w[1] / sw).toFixed(3);
    return { n, time, kind, best: n === best, sectors: kind ? null : n === best ? base : [s1, s2, +(time - s1 - s2).toFixed(3)] }; });
  const ideal = L => +[0, 1, 2].map(i => Math.min(...L.filter(l => l.sectors).map(l => l.sectors[i]))).reduce((a, b) => a + b).toFixed(3);
  const runs = [
    { id:'R4', name:'2026-11-21 Autocross R4', file:'SDM27_2026-11-21_AX_R4.csv', driver:'Sam Whitlock', car:'SDM27', venue:'North Lot', laps: laps([[0,81.6,'out'],[1,64.812],[2,63.905],[3,63.377],[4,62.418],[5,62.884],[6,71.240,'spin'],[7,62.733],[8,74.0,'in']], 4, traces.R4L4),
      findings:['Oil pressure below 200 kPa for 0.5 s in T6, lap 4','Wheel Speed RR flat at 0, sensor not reporting','GPS: no fix for first 22 s'] },
    { id:'R3', name:'2026-11-21 Autocross R3', file:'SDM27_2026-11-21_AX_R3.csv', driver:'Tess Delacroix', car:'SDM27', venue:'North Lot', laps: laps([[0,83.2,'out'],[1,65.404],[2,64.118],[3,63.750],[4,63.302],[5,62.961],[6,63.114],[7,63.480],[8,76.1,'in']], 5, traces.R3L5),
      findings:[] } ];
  const channels = [['Vehicle Speed','speed','km/h','Drivetrain'],['Engine RPM','rpm','rpm','Engine'],['Gear','gear','','Transmission'],['Accelerator Pedal (APS)','aps','%','Engine'],['Throttle Position (TPS)','tps','%','Engine'],
    ['Front Brake Pressure','brakeF','kPa','Brake'],['Lateral G','latG','g','IMU'],['Longitudinal G','longG','g','IMU'],['Steering Angle','steer','deg','Chassis'],['Oil Pressure','oilP','kPa','Engine'],['Water Temp','water','deg C','Engine'],
    ['Damper Velocity FL','damperFL','mm/s','Math'],['Wheel Speed RR','wheelRR','km/h','Drivetrain']].map(([name, key, unit, group]) => ({ name, key, unit, group }));
  runs.forEach(r => r.theoretical = ideal(r.laps));
  // ---- Agora. left = budget left now for that line
  const req = [['SDM-0190','Prepreg, 3K twill, 5 yd','Rock West Composites',1,310,'AEM','Rae Sutton','High',5,1,264.40],['SDM-0142','Rod end, 10-32 male RH','Aurora Bearing',12,9.84,'SUS','Theo Lindqvist','Medium',0,0,1184.20],
    ['SDM-0151','Brake rotor blank, 4130, 7 in','OnlineMetals',4,41.20,'BRK','Jonas Abara','High',3,1,902.00],['SDM-0163','Thermocouple, K type, 1/8 in','Omega',4,36,'ENG','Priya Raman','Medium',4,0,1800.00],
    ['SDM-0171','Connector, DTM, 12 way plug','Mouser',10,4.36,'DAQ','Jonah Beck','Low',1,0,412.75],['SDM-0174','CAN transceiver, 5 Mbps','Mouser',8,2.61,'LV','Eli Marsh','Medium',2,1,640.10],
    ['SDM-0180','Precharge relay, 900 V','Digikey',1,146,'HV','Owen Tran','High',6,1,2210.00],['SDM-0183','Tube, 4130, 1.0 x 0.095, 8 ft','AED Metals',9,47.90,'CHA','Luca Ferrante','High',2,0,1390.55],['SDM-0194','Chain, 520, 120 link','RK',1,94.95,'DRV','Mira Kowalski','Low',8,0,330.00]]
    .map(([code, item, vendor, qty, unit, team, by, priority, waiting, votes, left]) => ({ code, item, vendor, qty, unit, total: +(qty * unit).toFixed(2), team, by, priority, waiting, votes, need: 2, left, status: 'Waiting for approval' }));
  // Theo's earlier requests
  const mine = [['SDM-0128','Spherical bearing, 8 mm','Shipped','UPS 1Z 000 000 00 0000 000 0','arrives Dec 01'],['SDM-0119','M6 titanium studs','Arrived','','on the rack since Nov 27'],['SDM-0107','AN-6 push lock hose, 10 ft','Declined','','Use the stock from SDM26 first'],['SDM-0133','Wheel stud, M12x1.5 x 45','Ordered','ARP 100-7708','']]
    .map(([code, item, status, ref, note]) => ({ code, item, status, ref, note }));
  return { NOW, day, subteams, people, online, top, UP, files, history, milestones, statuses, types, tasks, track: P, runs, channels, traces, turns, sectorsAt: split, requests: req, myParts: mine };
})();
// Run once, right after FX. Mutates FX. Keeps every id, count, status, date, lap time, hero file and story.
(FX => {
  const h = s => { let x = 2166136261; for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; };
  const teamOf = { Aero:['AED','AEM'], Brakes:['BRK'], Chassis:['CHA'], 'Driver Interface':['DRI'], Drivetrain:['DRV'], Engine:['ENG'],
    Helios:['DAQ','PER'], Manufacturing:['CHA','SUS','BRK'], 'Master Assembly':['CHA'], Suspension:['SUS'], 'Tech Inspection Templates':['CHA'] };
  const crew = t => FX.people.filter(p => teamOf[t].includes(p.team) && !['Maya Okafor','Theo Lindqvist'].includes(p.name)).map(p => p.name);
  const words = { Suspension:['bellcrank','toe base','caliper ear','pickup','preload spacer','rod end jig','bearing sleeve','ARB blade','damper clevis','steer arm'],
    Aero:['endplate','flap 2','mount foot','mold half','strake','gurney','stay bracket'], Chassis:['node tab','gusset','jig foot','harness tab','seat mount','SES coupon'],
    'Driver Interface':['pedal face','rack clamp','heel stop','column bush'], Engine:['runner','plenum half','restrictor flange','muffler hanger'], Drivetrain:['carrier','tripod housing','sprocket hat'],
    Brakes:['rotor hat','bobbin','pad spacer'], Manufacturing:['soft jaw','op1 fixture','op2 fixture','drill guide'], Helios:['log export','track outline'], 'Master Assembly':['layout'], 'Tech Inspection Templates':['template'] };
  const tail = ['',' test fit',' old',' rev B',' 6061',' LH',' RH','_v2',' FINAL',' final 2',' backup',' DNU'], notes = ['','','','bulk check-in','added from local folder','fixed','hole was 8.5, now 8.4','check with lead before cutting',
    'mirror was wrong','fea says no, added the rib back','rebuild errors gone','moved to 3/16 stock','for laser quote','changed nothing, just rebuilt'];
  const hero = new Set(FX.files.slice(0, 19).map(f => f.path)), used = new Set(FX.files.map(f => f.path));
  FX.files.forEach((f, i) => { const t = f.path.split('/')[0], c = crew(t), x = h(f.path);
    if (f.holder && f.name !== 'Rear_Rocker27_V9.SLDPRT' && !c.includes(f.holder)) f.holder = c[x % c.length];
    if (f.holder) f.days = Math.max(f.days, f.heldDays + 1);
    if (hero.has(f.path)) return;
    f.by = c[(x >>> 5) % c.length]; f.note = notes[(x >>> 9) % notes.length];
    if (/^27-/.test(f.name) || f.name === 'Bracket 158.SLDPRT' || x % 3 === 0) return;
    const w = words[t]; for (let k = 0; k < 400; k++) { const y = h(f.path + k), n = w[y % w.length] + tail[(y >>> 4) % tail.length] + (k > 60 ? ' ' + (k % 40 + 2) : '') + '.' + f.ext, p = f.folder + '/' + n;
      if (!used.has(p)) { used.delete(f.path); used.add(p); f.path = p; f.name = n; break; } } });
  const set = (n, o) => Object.assign(FX.files.find(f => f.name === n), o), by = (n, d, w, s) => set(n, { heldDays: d, heldSince: w, savedAt: s });
  by('27-SU-A031 Front Left Corner.SLDASM', 2, '2026-11-27T17:05', '2026-11-29T13:52'); by('caliper_bracket_front.SLDPRT', 2, '2026-11-27T17:20', '2026-11-27T18:11'); by('hub_front.SLDPRT', 1, '2026-11-28T15:40', null);
  set('27-SU-A031 Front Left Corner.SLDASM', { days: 5, by: 'Wren Adeyemi', note: 'Rebuilt mates after hub change' }); set('hub_rear.SLDPRT', { days: 6, by: 'Hana Ishikawa' });
  set('camber_shim_0p5mm.SLDPRT', { savedAt: '2026-11-27T16:48' }); set('27e Rear DUMMY Spindle.SLDPRT', { days: null, by: null, note: '' }); set('Upright_V4_ansys.wbpz', { days: null, by: null, note: '' });
  // ---- Telemetry: same course, same corners, same lap times; power and drag instead of a clipped ceiling, feet instead of switches.
  const N = FX.track.length, P = FX.track, T6 = FX.turns[5].d, at = i => P[(i + N) % N];
  const k = P.map((p, i) => { const a = at(i - 6), b = at(i + 6), c = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]); return Math.atan2(Math.sin(c), Math.cos(c)) / 6; });
  const pull = v => Math.min(5.4, 78 / v) - .0034 * v * v, smooth = (a, w) => a.map((_, i) => { let s = 0, n = 0; for (let j = -w; j <= w; j++) { const g = w + 1 - Math.abs(j); s += a[(i + j + N) % N] * g; n += g; } return s / n; });
  const build = (time, seed, brk, gain) => { const speeds = mu => { let v = k.map((c, i) => Math.min(40, Math.sqrt(mu * gain(i) / Math.max(Math.abs(c), .004))));
      for (let q = 0; q < 3; q++) { for (let i = 0; i < N; i++) v[(i + 1) % N] = Math.min(v[(i + 1) % N], Math.sqrt(Math.max(4, v[i] ** 2 + 2 * pull(v[i])))); for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % N] ** 2 + 2 * brk)); }
      return smooth(v, 4); };
    let lo = 2, hi = 40; for (let q = 0; q < 50; q++) { const m = (lo + hi) / 2; speeds(m).reduce((s, x) => s + 1 / x, 0) > time ? lo = m : hi = m; }
    let v = speeds(hi); const f = v.reduce((s, x) => s + 1 / x, 0) / time; v = v.map(x => x * f);
    let z = seed * 7919; const r = () => { z = z + 0x6D2B79F5 | 0; let t = Math.imul(z ^ z >>> 15, 1 | z); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; }, n = w => (r() + r() + r() - 1.5) * w;
    const a = smooth(v.map((x, i) => (v[(i + 1) % N] ** 2 - x * x) / 2), 2), drag = v.map(x => .0034 * x * x + .25);
    const aps = smooth(a.map((x, i) => Math.max(0, Math.min(100, (x + drag[i]) / (pull(v[i]) + drag[i]) * 100))), 3).map(x => x < 3 ? 0 : x > 96 ? 100 : x + n(1.6)), bp = smooth(a.map((x, i) => Math.max(0, -x - drag[i] - .5) * 520), 2);
    let g = 3, t = 0, tp = 4, dm = 0, hold = 0, d = 0, blip = 0; const top = [0, 9.5, 13, 16.5, 20.5, 25.5, 31], o = { d:[],t:[],speed:[],rpm:[],gear:[],aps:[],tps:[],brakeF:[],latG:[],longG:[],steer:[],oilP:[],water:[],damperFL:[],wheelRR:[] };
    for (let i = 0; i < N; i++) { hold--; if (hold < 0 && g < 6 && v[i] > top[g] * .97) g++, hold = 14; else if (hold < 0 && g > 1 && v[i] < top[g - 1] * .74) g--, hold = 10, blip = 5;
      const A = Math.max(0, Math.min(100, aps[i])), rpm = v[i] / top[g] * 12300 + n(160), want = blip-- > 0 ? 34 : 4 + A * .96 * (Math.abs(v[i] * v[i] * k[i]) > 11 && A > 60 ? .86 : 1); tp += (want - tp) * .3;
      dm += 4 * (15 * Math.sin(i / 7.3 + seed) * Math.sin(i / 31) + n(46) - a[i] * 2 - dm / 4) * .45; d = i - T6;
      const dip = seed === 4 ? 330 * Math.exp(-((d / 5.2) ** 2)) * (d < 0 ? 1 : .985) : 0, oil = Math.max(0, 205 + rpm * .0215 - 22 * Math.abs(v[i] * v[i] * k[i] / 9.81) + n(16));
      o.d.push(i); o.t.push(+t.toFixed(3)); o.speed.push(+(v[i] * 3.6 + n(.5)).toFixed(1)); o.gear.push(g); o.rpm.push(Math.round(rpm)); o.aps.push(+A.toFixed(1)); o.tps.push(+Math.max(3, tp + n(.5)).toFixed(1)); o.brakeF.push(Math.round(bp[i] < 25 ? Math.max(0, n(8)) : bp[i] + n(60)));
      o.latG.push(+(v[i] * v[i] * k[i] / 9.81 + n(.07)).toFixed(2)); o.longG.push(+(a[i] / 9.81 + n(.06)).toFixed(2)); o.steer.push(+(k[i] * 1.55 * 180 / Math.PI * 4.2 * (1 + v[i] / 90) + n(2.4)).toFixed(1));
      o.oilP.push(Math.round(dip > 12 ? Math.max(176 + n(8), oil - dip * .72) : oil)); o.water.push(+(94 + i / 260 + n(.4)).toFixed(1)); o.damperFL.push(+dm.toFixed(1)); o.wheelRR.push(0); t += 1 / v[i]; }
    return o; };
  const old = { R4: FX.traces.R4L4, R3: FX.traces.R3L5 };
  FX.traces.R4L4 = build(62.418, 4, 8.6, i => 1 + .05 * Math.sin(i / 90) + .03 * Math.sin(i / 37 + 1)); FX.traces.R3L5 = build(62.961, 5, 7.7, i => 1 + .06 * Math.sin(i / 70 + 1.9) + .03 * Math.sin(i / 29));
  const [s1, s2] = FX.sectorsAt; FX.runs.forEach((run, q) => { const a = old[run.id], b = FX.traces[q ? 'R3L5' : 'R4L4'], x = b.t[s1] - a.t[s1], y = b.t[s2] - a.t[s2];
    run.laps.forEach(l => { if (l.sectors) { const [p, m] = l.sectors, u = +(p + x).toFixed(3), w = +(m + y - x).toFixed(3); l.sectors = [u, w, +(l.time - u - w).toFixed(3)]; } });
    run.theoretical = +[0, 1, 2].map(i => Math.min(...run.laps.filter(l => l.sectors).map(l => l.sectors[i]))).reduce((m, n) => m + n).toFixed(3); });
})(FX);
export default FX;
