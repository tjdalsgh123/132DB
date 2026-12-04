// 일정관리 (업무공유 캘린더): 관리자·총국장·지국장이 같은 일정을 함께 씀 (메뉴: schedule 관리자 · gschedule 총국장 · bschedule 지국장)
// 각자 자기 캘린더에 등록 · 다른 사람 일정은 공유 범위 안에서 보기만 · 수정·삭제는 등록한 본인만
// 공유 범위: 관리자·총국장 일정 = 관리자만 / 총국장까지 / 지국장까지 중 선택 · 지국장 일정 = 항상 관리자·총국장에게 공유
// 월간 달력 · 캘린더 켜고 끄기 · 제목·내용 검색 · 반복(매주·매월·매년) · 종일
import { useCallback, useEffect, useRef, useState } from 'react';
import { rpc } from '../lib/store.js';
import { pad, errText, busy, MSG } from '../lib/ui.js';
import { Btn, Field, PageHead, Status, useStatus } from '../components/ui.jsx';

const COLORS = ['#1f8a70', '#4c87f6', '#e4762b', '#9b59b6', '#d14b6a', '#2f9fb8', '#8a7a1f', '#5b6ee1', '#c0392b', '#3b7d3b'];
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const parse = (s) => { const [a, b = '00:00'] = String(s).split('T'); const [y, m, d] = a.split('-').map(Number); const [h, mi] = b.split(':').map(Number); return new Date(y, m - 1, d, h || 0, mi || 0); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const MAXL = 4; // 칸마다 보이는 일정 줄 수
const whenText = (o) => (o.all_day ? (ymd(o.s) === ymd(o.e) ? ymd(o.s) + ' 종일' : ymd(o.s) + ' ~ ' + ymd(o.e) + ' 종일') : ymd(o.s) + ' ' + hm(o.s) + ' ~ ' + (ymd(o.e) === ymd(o.s) ? '' : ymd(o.e) + ' ') + hm(o.e));
const TIER = { 3: '관리자', 2: '총국장', 1: '지국장' };
const SHARES = [['admin', '관리자만'], ['general', '총국장까지'], ['branch', '지국장까지']];
const shareText = (sh) => (sh === 'up' ? '관리자·총국장에게 공유 (지국장 일정)' : sh === 'general' ? '총국장까지 (관리자·총국장)' : sh === 'branch' ? '지국장까지 (관리자·총국장·모든 지국장)' : '관리자만');
const shareShort = (sh) => (sh === 'up' ? '관리자·총국장' : sh === 'general' ? '총국장까지' : sh === 'branch' ? '지국장까지' : '관리자만');
const EYEBROW = { admin: '관리자', general: '총국장', branch: '지국장' };
const REPEATS = [['weekly', '매주'], ['monthly', '매월'], ['yearly', '매년']];
const repName = (r) => (REPEATS.find((x) => x[0] === r) || [, ''])[1];
const loadHidden = () => { try { return new Set(JSON.parse(localStorage.getItem('schedHidden') || '[]')); } catch (_) { return new Set(); } };
const saveHidden = (s) => { try { localStorage.setItem('schedHidden', JSON.stringify([...s])); } catch (_) {} };

// 반복 일정을 보이는 기간 안의 실제 날짜들로 펼침
const occurrences = (e, from, to) => {
  const s = parse(e.start), en = parse(e.end); const len = en - s; const out = [];
  const until = e.until ? addDays(parse(e.until), 1) : null;
  if (e.repeat === 'none' || !e.repeat) { if (s < to && en >= from) out.push({ ...e, s, e: en }); return out; }
  for (let i = 0; i < 1000; i++) {
    const x = new Date(s);
    if (e.repeat === 'weekly') x.setDate(s.getDate() + 7 * i);
    else if (e.repeat === 'monthly') { x.setMonth(s.getMonth() + i); if (x.getDate() !== s.getDate()) continue; }
    else if (e.repeat === 'yearly') { x.setFullYear(s.getFullYear() + i); if (x.getMonth() !== s.getMonth()) continue; }
    if (x >= to || (until && x >= until)) break;
    const y = new Date(x.getTime() + len);
    if (y >= from) out.push({ ...e, s: x, e: y, occ: i });
  }
  return out;
};

function Dlg({ children, onClose, className = '' }) {
  const ref = useRef(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); const c = (ev) => { ev.preventDefault(); onClose && onClose(); }; d.addEventListener('cancel', c); return () => d.removeEventListener('cancel', c); }, [onClose]);
  return <dialog className={'dlg ' + className} ref={ref}>{children}</dialog>;
}

export default function Schedule({ who = 'admin' }) {
  const [cur, setCur] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [data, setData] = useState({ me: '', tier: 0, owners: [], events: [] }); const [err, setErr] = useState(''); const [st, setSt] = useStatus(); const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState(loadHidden); const [q, setQ] = useState(''); const [qk, setQk] = useState('title');
  const [form, setForm] = useState(null); const [detail, setDetail] = useState(null); const [hover, setHover] = useState(null);
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1); const gStart = addDays(first, -first.getDay()); const gEnd = addDays(gStart, 42);
  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await rpc('app_events_list', { p_from: ymd(gStart), p_to: ymd(addDays(gEnd, -1)) }); setData({ me: r.me || '', tier: +r.tier || 3, owners: r.owners || [], events: r.events || [] }); setSt(''); setErr(''); }
    catch (e) { setErr(errText(e)); } finally { setLoading(false); }
  }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (err && !data.me) return <div className="page"><PageHead eyebrow={EYEBROW[who]} title="일정관리" /><section className="card"><p className="note">{err}</p></section></div>;
  const tier = data.tier || 0;
  const owners = data.owners.length ? data.owners : [{ email: data.me, name: '나', tier }];
  const tierOf = (em) => (owners.find((o) => o.email === em) || {}).tier || 0;
  const colorOf = (em) => { const i = owners.findIndex((o) => o.email === em); return COLORS[(i < 0 ? 0 : i) % COLORS.length]; };
  const nameOf = (em) => (owners.find((o) => o.email === em) || {}).name || em;
  const calName = (em) => '업무공유 캘린더(' + nameOf(em) + (TIER[tierOf(em)] ? ' · ' + TIER[tierOf(em)] : '') + ')';
  const toggle = (em) => { const n = new Set(hidden); n.has(em) ? n.delete(em) : n.add(em); setHidden(n); saveHidden(n); };
  const ql = q.trim().toLowerCase();
  const occ = data.events.filter((e) => !hidden.has(e.owner) && (!ql || String(qk === 'title' ? e.title : e.memo).toLowerCase().includes(ql)))
    .flatMap((e) => occurrences(e, gStart, gEnd)).sort((a, b) => (b.all_day - a.all_day) || (a.s - b.s));
  const today = ymd(new Date());
  const newAt = (d) => { const s = new Date(d); const now = new Date(); s.setHours(d && ymd(d) !== today ? 9 : now.getHours() + 1, 0, 0, 0); const e = new Date(s.getTime() + 3600000);
    setForm({ id: '', title: '', memo: '', share: tier >= 3 ? 'admin' : 'general', all_day: false, sd: ymd(s), st: hm(s), ed: ymd(e), et: hm(e), repeat: false, rep: 'weekly', until: '' }); };
  const editOf = (e) => { const s = parse(e.start), en = parse(e.end); setDetail(null);
    setForm({ id: String(e.id), title: e.title, memo: e.memo || '', share: e.share || 'admin', all_day: !!e.all_day, sd: ymd(s), st: hm(s), ed: ymd(en), et: hm(en), repeat: e.repeat && e.repeat !== 'none', rep: e.repeat && e.repeat !== 'none' ? e.repeat : 'weekly', until: e.until || '' }); };
  const del = async (e) => { try { await busy.run(() => rpc('app_event_delete', { p_id: e.id })); setDetail(null); setSt('「' + e.title + '」 일정을 삭제했습니다', 'ok'); load(); } catch (x) { setSt(errText(x), 'bad'); } };
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, i) => addDays(gStart, w * 7 + i)));
  // 주(7일)마다 일정 막대 배치: 여러 날 일정은 이어진 막대 · 줄(lane)은 앞에서부터 빈 자리에
  const dayIdx = (wk, t) => Math.floor((dayStart(t) - wk[0]) / 86400000);
  const layout = (wk) => {
    const ws = wk[0], we = addDays(ws, 7); const bars = []; const lanes = [];
    occ.filter((o) => o.s < we && (o.e > ws || (o.e.getTime() === o.s.getTime() && o.s >= ws)))
      .map((o) => { const last = new Date(Math.max(o.s.getTime(), o.e.getTime() - 1)); return { o, c0: Math.max(0, dayIdx(wk, o.s)), c1: Math.min(6, dayIdx(wk, last)), cl: o.s < ws, cr: last >= we }; })
      .sort((a, b) => (a.c0 - b.c0) || ((b.c1 - b.c0) - (a.c1 - a.c0)) || (b.o.all_day - a.o.all_day) || (a.o.s - b.o.s))
      .forEach((b) => { let l = 0; while ((lanes[l] || []).some((x) => !(b.c1 < x.c0 || b.c0 > x.c1))) l++; (lanes[l] = lanes[l] || []).push(b); bars.push({ ...b, lane: l }); });
    const on = wk.map((_, ci) => bars.filter((b) => b.c0 <= ci && ci <= b.c1).map((b) => b.o));
    const more = wk.map((_, ci) => bars.filter((b) => b.c0 <= ci && ci <= b.c1 && b.lane >= MAXL).length);
    return { bars, on, more };
  };
  const showHover = (ev, o) => { const r = ev.currentTarget.getBoundingClientRect(); const x = Math.min(r.left, window.innerWidth - 300); setHover({ o, x: Math.max(8, x), y: r.bottom + 6 }); };
  return (
    <div className="page sched">
      <PageHead eyebrow={EYEBROW[who]} title="일정관리" lede={tier >= 2 ? '관리자·총국장·지국장이 함께 쓰는 업무공유 캘린더입니다. 일정을 쓸 때 공유 범위(관리자만 / 총국장까지 / 지국장까지)를 고릅니다. 다른 사람 일정은 볼 수만 있고, 수정·삭제는 등록한 본인만 할 수 있습니다.' : '업무공유 캘린더입니다. 지국장이 쓴 일정은 관리자·총국장에게 공유됩니다. 관리자·총국장이 지국장까지 공유한 일정도 여기 보입니다. 수정·삭제는 등록한 본인만 할 수 있습니다.'} />
      <div className="sched-wrap">
        <aside className="sched-side card">
          <Btn kind="primary" className="sched-new" onClick={() => newAt(new Date())}>일정 쓰기</Btn>
          <div className="sched-cals-h"><span>전체 보기</span><Btn kind="sm" onClick={() => { const n = new Set(); setHidden(n); saveHidden(n); }}>모두 켜기</Btn></div>
          <ul className="sched-cals">{owners.map((o, i) => (
            <li key={o.email}>{(i === 0 || owners[i - 1].tier !== o.tier) && TIER[o.tier] && <div className="sched-cals-g">{TIER[o.tier]}</div>}<label className="check" style={{ '--cc': colorOf(o.email) }}><input type="checkbox" checked={!hidden.has(o.email)} onChange={() => toggle(o.email)} aria-label={calName(o.email) + ' 보기'} /> <span className="sched-dot" />{calName(o.email)}{o.email === data.me ? ' · 나' : ''}</label></li>))}</ul>
        </aside>
        <section className="sched-main card">
          <div className="sched-bar">
            <div className="acts"><Btn onClick={() => { const d = new Date(); setCur(new Date(d.getFullYear(), d.getMonth(), 1)); }}>오늘</Btn><span className="badge">월간</span></div>
            <div className="sched-month"><Btn kind="icon" aria-label="이전 달" onClick={() => setCur(new Date(cur.getFullYear(), cur.getMonth() - 1, 1))}>‹</Btn>
              <strong>{cur.getFullYear() + '-' + pad(cur.getMonth() + 1)}</strong>
              <Btn kind="icon" aria-label="다음 달" onClick={() => setCur(new Date(cur.getFullYear(), cur.getMonth() + 1, 1))}>›</Btn></div>
            <div className="acts"><select className="in" aria-label="검색 기준" value={qk} onChange={(e) => setQk(e.target.value)}><option value="title">제목</option><option value="memo">내용</option></select>
              <input className="in" type="search" placeholder="검색" aria-label="일정 검색" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
          <Status s={st} />{loading && <span className="note"> 불러오는 중…</span>}
          <div className="sched-head">{WD.map((w, i) => <div key={w} className={'sched-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{w}</div>)}</div>
          <div className="sched-weeks" role="grid" aria-label={cur.getFullYear() + '년 ' + (cur.getMonth() + 1) + '월 일정'}>
            {weeks.map((wk) => { const L = layout(wk);
              return (
                <div key={ymd(wk[0])} className="sched-week">
                  <div className="sched-week-bg">{wk.map((d, ci) => { const k = ymd(d); const out = d.getMonth() !== cur.getMonth(); const hid = L.more[ci];
                    return (
                      <div key={k} role="gridcell" className={'sched-cell' + (out ? ' out' : '') + (k === today ? ' today' : '') + (d.getDay() === 0 ? ' sun' : '')} onClick={(ev) => { if (!ev.target.closest('button')) newAt(d); }}>
                        <span className="sched-day">{d.getDate()}</span>
                        {hid > 0 && <button type="button" className="sched-more" onClick={() => setDetail({ list: L.on[ci], day: k })}>{'+' + hid + '개 더 보기'}</button>}
                      </div>); })}</div>
                  <div className="sched-week-ev">{L.bars.filter((b) => b.lane < MAXL).map((b) => { const o = b.o; const span = o.all_day || ymd(o.s) !== ymd(new Date(o.e.getTime() - 1));
                    return (
                      <button key={o.id + ':' + (o.occ || 0) + ':' + b.c0} type="button" className={'sched-evbar' + (span ? ' span' : '') + (b.cl ? ' cl' : '') + (b.cr ? ' cr' : '')} style={{ '--cc': colorOf(o.owner), gridColumn: (b.c0 + 1) + ' / ' + (b.c1 + 2), gridRow: b.lane + 1 }}
                        onClick={() => { setHover(null); setDetail(o); }} onMouseEnter={(ev) => showHover(ev, o)} onMouseLeave={() => setHover(null)} onFocus={(ev) => showHover(ev, o)} onBlur={() => setHover(null)} aria-label={o.title + ' · ' + nameOf(o.owner)}>
                        {!span && <span className="sched-t">{hm(o.s)}</span>}<span className="sched-n">{o.title}</span></button>); })}</div>
                </div>); })}
          </div>
          {hover && <div className="sched-tip" style={{ left: hover.x, top: hover.y }} role="tooltip"><span className="sched-bar-c" style={{ '--cc': colorOf(hover.o.owner) }} /><div><strong>{hover.o.title}</strong><div className="note">{whenText(hover.o)}</div><div className="note">{calName(hover.o.owner) + ' · 공유: ' + shareShort(hover.o.share)}</div></div></div>}
          <p className="note">빈 칸(날짜 숫자)을 누르면 그 날짜로 일정을 씁니다 · 일정을 누르면 자세히 보고, 본인 일정은 수정·삭제할 수 있습니다</p>
        </section>
      </div>
      {detail && (detail.list
        ? <Dlg onClose={() => setDetail(null)} className="sched-dlg"><div className="stack"><div className="card-h"><h2>{detail.day + ' 일정'}</h2><Btn kind="icon" aria-label="닫기" onClick={() => setDetail(null)}>×</Btn></div>
            {detail.list.map((o) => <button key={o.id + ':' + (o.occ || 0)} type="button" className="sched-ev big" style={{ '--cc': colorOf(o.owner) }} onClick={() => setDetail(o)}>{(o.all_day ? '종일 ' : hm(o.s) + ' ') + '[' + nameOf(o.owner) + '] ' + o.title}</button>)}</div></Dlg>
        : <Detail o={detail} mine={detail.owner === data.me} share={shareText(detail.share)} cal={calName(detail.owner)} color={colorOf(detail.owner)} owner={nameOf(detail.owner)} onClose={() => setDetail(null)} onEdit={() => editOf(detail)} onDel={() => del(detail)} />)}
      {form && <EventForm f={form} tier={tier} cal={calName(data.me)} onClose={() => setForm(null)} onSaved={(msg) => { setForm(null); setSt(msg, 'ok'); load(); }} />}
    </div>
  );
}

function Detail({ o, mine, share, cal, color, owner, onClose, onEdit, onDel }) {
  const [arm, setArm] = useState(false);
  const when = o.all_day ? (ymd(o.s) === ymd(addDays(o.e, 0)) ? ymd(o.s) + ' 종일' : ymd(o.s) + ' ~ ' + ymd(o.e) + ' 종일')
    : ymd(o.s) + ' (' + WD[o.s.getDay()] + ') ' + hm(o.s) + ' ~ ' + (ymd(o.e) === ymd(o.s) ? '' : ymd(o.e) + ' ') + hm(o.e);
  return (
    <Dlg onClose={onClose} className="sched-dlg sched-view"><div className="stack">
      <div className="sched-view-h"><span className="sched-bar-c" style={{ '--cc': color }} /><div className="sched-view-t"><span className="sched-l">제목</span><h2>{o.title}</h2></div><Btn kind="icon" aria-label="닫기" onClick={onClose}>×</Btn></div>
      <dl className="sched-kv">
        <dt>일시</dt><dd>{when}</dd>
        {o.repeat && o.repeat !== 'none' && <><dt>반복</dt><dd>{repName(o.repeat) + ' 반복' + (o.until ? ' (' + o.until + '까지)' : ' (종료일 없음)')}</dd></>}
        <dt>캘린더</dt><dd><span className="sched-dot" style={{ '--cc': color }} />{cal}</dd>
        <dt>공유</dt><dd>{share}</dd>
        <dt>작성</dt><dd>{(o.updated_by || owner) + ' · ' + (o.created || '') + ' 등록' + (o.updated && o.updated !== o.created ? ' · ' + o.updated + ' 수정' : '')}</dd>
      </dl>
      <div className="sched-memo-box"><span className="sched-l">내용</span><div className={'sched-memo' + (o.memo ? '' : ' empty')}>{o.memo || '내용 없음'}</div></div>
      <div className="acts sched-foot">{mine ? <><Btn kind="primary" onClick={onEdit}>수정</Btn><Btn onClick={() => (arm ? onDel() : setArm(true))}>{arm ? (o.repeat && o.repeat !== 'none' ? '한 번 더 눌러 반복 일정 전체 삭제' : '한 번 더 눌러 삭제') : '삭제'}</Btn></> : <span className="note">다른 사람의 일정은 볼 수만 있습니다</span>}<Btn onClick={onClose}>닫기</Btn></div>
    </div></Dlg>
  );
}

function EventForm({ f: f0, tier, cal, onClose, onSaved }) {
  const [f, setF] = useState(f0); const [st, setSt] = useStatus(); const [bad, setBad] = useState(new Set()); const tRef = useRef(null);
  useEffect(() => { tRef.current && tRef.current.focus(); }, []);
  const set = (p) => { setF((x) => ({ ...x, ...p })); setSt(''); setBad((b) => { const n = new Set(b); Object.keys(p).forEach((k) => n.delete(k)); return n; }); };
  const submit = async () => {
    const need = []; if (!f.title.trim()) need.push('title'); if (!f.sd) need.push('sd'); if (!f.ed) need.push('ed'); if (!f.all_day && (!f.st || !f.et)) need.push('st');
    if (need.length) { setBad(new Set(need)); setSt(MSG, 'bad'); return; }
    const start = f.sd + 'T' + (f.all_day ? '00:00' : f.st), end = f.ed + 'T' + (f.all_day ? '23:59' : f.et);
    if (parse(end) < parse(start)) { setBad(new Set(['ed'])); setSt('끝나는 시간이 시작 시간보다 빠릅니다', 'bad'); return; }
    try { await busy.run(() => rpc('app_event_save', { p: { id: f.id, title: f.title.trim(), place: '', memo: f.memo, share: f.share, all_day: f.all_day, start, end, repeat: f.repeat ? f.rep : 'none', until: f.repeat ? f.until : '' } }));
      onSaved('「' + f.title.trim() + '」 일정을 ' + (f.id ? '수정' : '등록') + '했습니다'); }
    catch (e) { setSt(errText(e), 'bad'); }
  };
  const cls = (k) => 'in' + (bad.has(k) ? ' invalid' : '');
  return (
    <Dlg onClose={onClose} className="sched-dlg sched-edit"><form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="card-h"><h2>{f.id ? '일정 수정' : '일정 쓰기'}</h2><Btn kind="icon" aria-label="닫기" onClick={onClose}>×</Btn></div>
      <div className="sched-form">
        <span className="sched-l">캘린더</span><select className="in" aria-label="캘린더" disabled value="me"><option value="me">{cal}</option></select>
        <span className="sched-l">공유</span>
        {tier >= 2 ? <div className="sched-share" role="radiogroup" aria-label="공유 범위">{SHARES.map(([k, t]) => <label key={k} className={'check' + (f.share === k ? ' on' : '')}><input type="radio" name="share" checked={f.share === k} onChange={() => set({ share: k })} /> {t}</label>)}
          <span className="note">{f.share === 'branch' ? '관리자·총국장·모든 지국장에게 보입니다' : f.share === 'general' ? '관리자·총국장에게 보입니다' : '관리자에게만 보입니다'}</span></div>
          : <span className="note">이 일정은 관리자·총국장에게 공유됩니다</span>}
        <span className="sched-l">일시</span>
        <div className="sched-dt">
          <div className="acts"><input className={cls('sd')} type="date" aria-label="시작 날짜" value={f.sd} onChange={(e) => { const v = e.target.value; set({ sd: v, ...(f.ed < v ? { ed: v } : {}) }); }} />{!f.all_day && <input className={cls('st')} type="time" step="600" aria-label="시작 시간" value={f.st} onChange={(e) => set({ st: e.target.value })} />}</div>
          <div className="acts"><input className={cls('ed')} type="date" aria-label="끝 날짜" value={f.ed} min={f.sd} onChange={(e) => set({ ed: e.target.value })} />{!f.all_day && <input className={cls('st')} type="time" step="600" aria-label="끝 시간" value={f.et} onChange={(e) => set({ et: e.target.value })} />}</div>
          <div className="acts"><label className="check"><input type="checkbox" checked={f.repeat} onChange={(e) => set({ repeat: e.target.checked })} /> 반복</label><label className="check"><input type="checkbox" checked={f.all_day} onChange={(e) => set({ all_day: e.target.checked })} /> 종일</label></div>
          {f.repeat && <div className="acts"><select className="in" aria-label="반복 주기" value={f.rep} onChange={(e) => set({ rep: e.target.value })}>{REPEATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            <span className="note">종료일</span><input className="in" type="date" aria-label="반복 종료일" value={f.until} min={f.sd} onChange={(e) => set({ until: e.target.value })} /><span className="note">(비우면 계속)</span></div>}
        </div>
        <span className="sched-l">제목 <b className="req">*</b></span><input ref={tRef} className={cls('title')} type="text" maxLength={100} aria-label="제목" value={f.title} onChange={(e) => set({ title: e.target.value })} />
        <span className="sched-l">내용</span><textarea className="in sched-memo-in" rows={8} maxLength={2000} placeholder="회의 안건, 준비물, 참석자 등" aria-label="내용" value={f.memo} onChange={(e) => set({ memo: e.target.value })} />
      </div>
      <div className="acts sched-foot"><Status s={st} /><Btn onClick={onClose}>취소</Btn><button type="submit" className="btn primary">{f.id ? '저장' : '등록'}</button></div>
    </form></Dlg>
  );
}
