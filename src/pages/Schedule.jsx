// 관리자 · 일정관리 (업무공유 캘린더): 관리자마다 자기 캘린더에 일정을 등록 · 다른 관리자 캘린더는 보기만 · 수정·삭제는 등록한 본인만
// 월간 달력 · 캘린더 켜고 끄기 · 제목·장소 검색 · 반복(매주·매월·매년) · 종일
import { useCallback, useEffect, useRef, useState } from 'react';
import { rpc, isAdmin } from '../lib/store.js';
import { pad, errText, busy, MSG } from '../lib/ui.js';
import { Btn, Field, PageHead, Status, useStatus } from '../components/ui.jsx';

const COLORS = ['#1f8a70', '#4c87f6', '#e4762b', '#9b59b6', '#d14b6a', '#2f9fb8', '#8a7a1f', '#5b6ee1', '#c0392b', '#3b7d3b'];
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const parse = (s) => { const [a, b = '00:00'] = String(s).split('T'); const [y, m, d] = a.split('-').map(Number); const [h, mi] = b.split(':').map(Number); return new Date(y, m - 1, d, h || 0, mi || 0); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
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

export default function Schedule() {
  const [cur, setCur] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [data, setData] = useState({ me: '', owners: [], events: [] }); const [st, setSt] = useStatus(); const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState(loadHidden); const [q, setQ] = useState(''); const [qk, setQk] = useState('title');
  const [form, setForm] = useState(null); const [detail, setDetail] = useState(null);
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1); const gStart = addDays(first, -first.getDay()); const gEnd = addDays(gStart, 42);
  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await rpc('app_events_list', { p_from: ymd(gStart), p_to: ymd(addDays(gEnd, -1)) }); setData({ me: r.me || '', owners: r.owners || [], events: r.events || [] }); setSt(''); }
    catch (e) { setSt(errText(e), 'bad'); } finally { setLoading(false); }
  }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (!isAdmin()) return <div className="page"><PageHead eyebrow="관리자" title="일정관리" /><section className="card"><p className="note">관리자만 사용할 수 있습니다.</p></section></div>;
  const owners = data.owners.length ? data.owners : [{ email: data.me, name: '나' }];
  const colorOf = (em) => { const i = owners.findIndex((o) => o.email === em); return COLORS[(i < 0 ? 0 : i) % COLORS.length]; };
  const nameOf = (em) => (owners.find((o) => o.email === em) || {}).name || em;
  const calName = (em) => '업무공유 캘린더(' + nameOf(em) + ')';
  const toggle = (em) => { const n = new Set(hidden); n.has(em) ? n.delete(em) : n.add(em); setHidden(n); saveHidden(n); };
  const ql = q.trim().toLowerCase();
  const occ = data.events.filter((e) => !hidden.has(e.owner) && (!ql || String(qk === 'title' ? e.title : e.place).toLowerCase().includes(ql)))
    .flatMap((e) => occurrences(e, gStart, gEnd)).sort((a, b) => (b.all_day - a.all_day) || (a.s - b.s));
  const today = ymd(new Date());
  const newAt = (d) => { const s = new Date(d); const now = new Date(); s.setHours(d && ymd(d) !== today ? 9 : now.getHours() + 1, 0, 0, 0); const e = new Date(s.getTime() + 3600000);
    setForm({ id: '', title: '', place: '', memo: '', all_day: false, sd: ymd(s), st: hm(s), ed: ymd(e), et: hm(e), repeat: false, rep: 'weekly', until: '', more: false }); };
  const editOf = (e) => { const s = parse(e.start), en = parse(e.end); setDetail(null);
    setForm({ id: String(e.id), title: e.title, place: e.place || '', memo: e.memo || '', all_day: !!e.all_day, sd: ymd(s), st: hm(s), ed: ymd(en), et: hm(en), repeat: e.repeat && e.repeat !== 'none', rep: e.repeat && e.repeat !== 'none' ? e.repeat : 'weekly', until: e.until || '', more: !!e.memo }); };
  const del = async (e) => { try { await busy.run(() => rpc('app_event_delete', { p_id: e.id })); setDetail(null); setSt('「' + e.title + '」 일정을 삭제했습니다', 'ok'); load(); } catch (x) { setSt(errText(x), 'bad'); } };
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, i) => addDays(gStart, w * 7 + i)));
  const evsOn = (d) => { const a = dayStart(d), b = addDays(a, 1); return occ.filter((o) => o.s < b && (o.e > a || (o.e.getTime() === o.s.getTime() && o.s >= a))); };
  return (
    <div className="page sched">
      <PageHead eyebrow="관리자" title="일정관리" lede="관리자마다 자기 업무공유 캘린더에 일정을 등록합니다. 다른 관리자 일정은 볼 수만 있고, 수정·삭제는 등록한 본인만 할 수 있습니다." />
      <div className="sched-wrap">
        <aside className="sched-side card">
          <Btn kind="primary" className="sched-new" onClick={() => newAt(new Date())}>일정 쓰기</Btn>
          <div className="sched-cals-h"><span>전체 보기</span><Btn kind="sm" onClick={() => { const n = new Set(); setHidden(n); saveHidden(n); }}>모두 켜기</Btn></div>
          <ul className="sched-cals">{owners.map((o) => (
            <li key={o.email}><label className="check" style={{ '--cc': colorOf(o.email) }}><input type="checkbox" checked={!hidden.has(o.email)} onChange={() => toggle(o.email)} aria-label={calName(o.email) + ' 보기'} /> <span className="sched-dot" />{calName(o.email)}{o.email === data.me ? ' · 나' : ''}</label></li>))}</ul>
        </aside>
        <section className="sched-main card">
          <div className="sched-bar">
            <div className="acts"><Btn onClick={() => { const d = new Date(); setCur(new Date(d.getFullYear(), d.getMonth(), 1)); }}>오늘</Btn><span className="badge">월간</span></div>
            <div className="sched-month"><Btn kind="icon" aria-label="이전 달" onClick={() => setCur(new Date(cur.getFullYear(), cur.getMonth() - 1, 1))}>‹</Btn>
              <strong>{cur.getFullYear() + '-' + pad(cur.getMonth() + 1)}</strong>
              <Btn kind="icon" aria-label="다음 달" onClick={() => setCur(new Date(cur.getFullYear(), cur.getMonth() + 1, 1))}>›</Btn></div>
            <div className="acts"><select className="in" aria-label="검색 기준" value={qk} onChange={(e) => setQk(e.target.value)}><option value="title">제목</option><option value="place">장소</option></select>
              <input className="in" type="search" placeholder="검색" aria-label="일정 검색" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
          <Status s={st} />{loading && <span className="note"> 불러오는 중…</span>}
          <div className="sched-grid" role="grid" aria-label={cur.getFullYear() + '년 ' + (cur.getMonth() + 1) + '월 일정'}>
            {WD.map((w, i) => <div key={w} className={'sched-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{w}</div>)}
            {weeks.flat().map((d) => { const k = ymd(d); const out = d.getMonth() !== cur.getMonth(); const l = evsOn(d);
              return (
                <div key={k} role="gridcell" className={'sched-cell' + (out ? ' out' : '') + (k === today ? ' today' : '') + (d.getDay() === 0 ? ' sun' : '')} onClick={(ev) => { if (ev.target === ev.currentTarget || ev.target.classList.contains('sched-day')) newAt(d); }}>
                  <span className="sched-day">{d.getDate()}</span>
                  {l.slice(0, 4).map((o) => (
                    <button key={o.id + ':' + (o.occ || 0)} type="button" className={'sched-ev' + (o.all_day ? ' allday' : '')} style={{ '--cc': colorOf(o.owner) }} onClick={() => setDetail(o)} title={o.title}>
                      {!o.all_day && <span className="sched-t">{ymd(o.s) === k ? hm(o.s) : '계속'}</span>}<span className="sched-n">{'[' + nameOf(o.owner) + '] ' + o.title}</span></button>))}
                  {l.length > 4 && <button type="button" className="sched-more" onClick={() => setDetail({ list: l, day: k })}>{'+' + (l.length - 4) + '개 더 보기'}</button>}
                </div>); })}
          </div>
          <p className="note">빈 칸(날짜 숫자)을 누르면 그 날짜로 일정을 씁니다 · 일정을 누르면 자세히 보고, 본인 일정은 수정·삭제할 수 있습니다</p>
        </section>
      </div>
      {detail && (detail.list
        ? <Dlg onClose={() => setDetail(null)} className="sched-dlg"><div className="stack"><div className="card-h"><h2>{detail.day + ' 일정'}</h2><Btn kind="icon" aria-label="닫기" onClick={() => setDetail(null)}>×</Btn></div>
            {detail.list.map((o) => <button key={o.id + ':' + (o.occ || 0)} type="button" className="sched-ev big" style={{ '--cc': colorOf(o.owner) }} onClick={() => setDetail(o)}>{(o.all_day ? '종일 ' : hm(o.s) + ' ') + '[' + nameOf(o.owner) + '] ' + o.title}</button>)}</div></Dlg>
        : <Detail o={detail} mine={detail.owner === data.me} cal={calName(detail.owner)} color={colorOf(detail.owner)} owner={nameOf(detail.owner)} onClose={() => setDetail(null)} onEdit={() => editOf(detail)} onDel={() => del(detail)} />)}
      {form && <EventForm f={form} cal={calName(data.me)} onClose={() => setForm(null)} onSaved={(msg) => { setForm(null); setSt(msg, 'ok'); load(); }} />}
    </div>
  );
}

function Detail({ o, mine, cal, color, owner, onClose, onEdit, onDel }) {
  const [arm, setArm] = useState(false);
  const when = o.all_day ? (ymd(o.s) === ymd(addDays(o.e, 0)) ? ymd(o.s) + ' 종일' : ymd(o.s) + ' ~ ' + ymd(o.e) + ' 종일')
    : ymd(o.s) + ' (' + WD[o.s.getDay()] + ') ' + hm(o.s) + ' ~ ' + (ymd(o.e) === ymd(o.s) ? '' : ymd(o.e) + ' ') + hm(o.e);
  return (
    <Dlg onClose={onClose} className="sched-dlg"><div className="stack">
      <div className="card-h"><h2>{'[' + owner + '] ' + o.title}</h2><Btn kind="icon" aria-label="닫기" onClick={onClose}>×</Btn></div>
      <p className="sched-when">{when}{o.repeat && o.repeat !== 'none' ? ' · ' + repName(o.repeat) + ' 반복' + (o.until ? ' (' + o.until + '까지)' : '') : ''}</p>
      {o.place && <p className="acts"><span className="sched-l">장소</span>{o.place}</p>}
      <p className="acts"><span className="sched-dot" style={{ '--cc': color }} />{cal}</p>
      {o.memo && <p className="sched-memo">{o.memo}</p>}
      <p className="note">{(o.updated_by || owner) + ' · ' + (o.created || '') + ' 등록' + (o.updated && o.updated !== o.created ? ' · ' + o.updated + ' 수정' : '')}</p>
      <div className="acts">{mine ? <><Btn kind="primary" onClick={onEdit}>수정</Btn><Btn onClick={() => (arm ? onDel() : setArm(true))}>{arm ? (o.repeat && o.repeat !== 'none' ? '한 번 더 눌러 반복 일정 전체 삭제' : '한 번 더 눌러 삭제') : '삭제'}</Btn></> : <span className="note">다른 관리자의 일정은 볼 수만 있습니다</span>}<Btn onClick={onClose}>닫기</Btn></div>
    </div></Dlg>
  );
}

function EventForm({ f: f0, cal, onClose, onSaved }) {
  const [f, setF] = useState(f0); const [st, setSt] = useStatus(); const [bad, setBad] = useState(new Set()); const tRef = useRef(null);
  useEffect(() => { tRef.current && tRef.current.focus(); }, []);
  const set = (p) => { setF((x) => ({ ...x, ...p })); setSt(''); setBad((b) => { const n = new Set(b); Object.keys(p).forEach((k) => n.delete(k)); return n; }); };
  const submit = async () => {
    const need = []; if (!f.title.trim()) need.push('title'); if (!f.sd) need.push('sd'); if (!f.ed) need.push('ed'); if (!f.all_day && (!f.st || !f.et)) need.push('st');
    if (need.length) { setBad(new Set(need)); setSt(MSG, 'bad'); return; }
    const start = f.sd + 'T' + (f.all_day ? '00:00' : f.st), end = f.ed + 'T' + (f.all_day ? '23:59' : f.et);
    if (parse(end) < parse(start)) { setBad(new Set(['ed'])); setSt('끝나는 시간이 시작 시간보다 빠릅니다', 'bad'); return; }
    try { await busy.run(() => rpc('app_event_save', { p: { id: f.id, title: f.title.trim(), place: f.place.trim(), memo: f.memo, all_day: f.all_day, start, end, repeat: f.repeat ? f.rep : 'none', until: f.repeat ? f.until : '' } }));
      onSaved('「' + f.title.trim() + '」 일정을 ' + (f.id ? '수정' : '등록') + '했습니다'); }
    catch (e) { setSt(errText(e), 'bad'); }
  };
  const cls = (k) => 'in' + (bad.has(k) ? ' invalid' : '');
  return (
    <Dlg onClose={onClose} className="sched-dlg"><form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="card-h"><h2>{f.id ? '일정 수정' : '일정 쓰기'}</h2><Btn kind="icon" aria-label="닫기" onClick={onClose}>×</Btn></div>
      <div className="sched-form">
        <span className="sched-l">캘린더</span><select className="in" aria-label="캘린더" disabled value="me"><option value="me">{cal}</option></select>
        <span className="sched-l">일시</span>
        <div className="sched-dt">
          <div className="acts"><input className={cls('sd')} type="date" aria-label="시작 날짜" value={f.sd} onChange={(e) => { const v = e.target.value; set({ sd: v, ...(f.ed < v ? { ed: v } : {}) }); }} />{!f.all_day && <input className={cls('st')} type="time" step="600" aria-label="시작 시간" value={f.st} onChange={(e) => set({ st: e.target.value })} />}</div>
          <div className="acts"><input className={cls('ed')} type="date" aria-label="끝 날짜" value={f.ed} min={f.sd} onChange={(e) => set({ ed: e.target.value })} />{!f.all_day && <input className={cls('st')} type="time" step="600" aria-label="끝 시간" value={f.et} onChange={(e) => set({ et: e.target.value })} />}</div>
          <div className="acts"><label className="check"><input type="checkbox" checked={f.repeat} onChange={(e) => set({ repeat: e.target.checked })} /> 반복</label><label className="check"><input type="checkbox" checked={f.all_day} onChange={(e) => set({ all_day: e.target.checked })} /> 종일</label></div>
          {f.repeat && <div className="acts"><select className="in" aria-label="반복 주기" value={f.rep} onChange={(e) => set({ rep: e.target.value })}>{REPEATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            <span className="note">종료일</span><input className="in" type="date" aria-label="반복 종료일" value={f.until} min={f.sd} onChange={(e) => set({ until: e.target.value })} /><span className="note">(비우면 계속)</span></div>}
        </div>
        <span className="sched-l">제목 <b className="req">*</b></span><input ref={tRef} className={cls('title')} type="text" maxLength={100} aria-label="제목" value={f.title} onChange={(e) => set({ title: e.target.value })} />
        <span className="sched-l">장소</span><input className="in" type="text" maxLength={100} aria-label="장소" value={f.place} onChange={(e) => set({ place: e.target.value })} />
        {f.more && <><span className="sched-l">내용</span><textarea className="in" rows={4} maxLength={2000} aria-label="내용" value={f.memo} onChange={(e) => set({ memo: e.target.value })} /></>}
      </div>
      <div className="acts sched-foot"><Status s={st} /><Btn onClick={onClose}>취소</Btn>{!f.more && <Btn onClick={() => set({ more: true })}>더보기</Btn>}<button type="submit" className="btn primary">{f.id ? '저장' : '등록'}</button></div>
    </form></Dlg>
  );
}
