import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate, initials } from './api.js';
import Icon from './Icon.jsx';

const FILTERS = [
  ['active','Aktiva live'],['available','Lediga'],['on_job','På uppdrag'],
  ['stale','Gamla'],['off','Av'],['all','Alla arbetare'],
];
function tileXY(lat,lng,zoom){const n=2**zoom;const x=((lng+180)/360)*n;const r=lat*Math.PI/180;return{x,y:(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n};}
function OsmWorkers({workers,selected,onSelect}){
  const ref=useRef(null);const [size,setSize]=useState({w:800,h:520});const [zoom,setZoom]=useState(11);
  const pts=(Array.isArray(workers)?workers:[]).filter(w=>w&&Number.isFinite(Number(w.position?.lat))&&Number.isFinite(Number(w.position?.lng)));
  const focus=pts.find(w=>w.id===selected);
  const center=focus?.position||(pts.length?{lat:pts.reduce((a,w)=>a+w.position.lat,0)/pts.length,lng:pts.reduce((a,w)=>a+w.position.lng,0)/pts.length}:{lat:55.605,lng:13.0038});
  useEffect(()=>{if(focus)setZoom(14);},[selected]); // eslint-disable-line
  useEffect(()=>{const update=()=>ref.current&&setSize({w:ref.current.clientWidth||800,h:ref.current.clientHeight||520});update();window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update);},[]);
  const c=tileXY(center.lat,center.lng,zoom);
  const project=p=>{const t=tileXY(p.lat,p.lng,zoom);return{x:size.w/2+(t.x-c.x)*256,y:size.h/2+(t.y-c.y)*256};};
  const tiles=[];const max=2**zoom;
  for(let tx=Math.floor(c.x-size.w/512)-1;tx<=Math.ceil(c.x+size.w/512)+1;tx++)
   for(let ty=Math.floor(c.y-size.h/512)-1;ty<=Math.ceil(c.y+size.h/512)+1;ty++){
    if(ty<0||ty>=max)continue;const wrapped=((tx%max)+max)%max;
    tiles.push(<img key={`${tx}-${ty}`} alt="" draggable="false" src={`https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`} style={{left:size.w/2+(tx-c.x)*256,top:size.h/2+(ty-c.y)*256}}/>);
   }
  return <div ref={ref} className="admin-live-map" role="img" aria-label="Live-karta med aktiva arbetare">
    <div className="nav-tiles">{tiles}</div>
    {pts.map(w=>{const p=project(w.position);return <button key={w.id} type="button" onClick={()=>onSelect(w.id)}
      className={`live-worker-pin ${w.state} ${selected===w.id?'selected':''}`} style={{left:p.x,top:p.y}} title={`${w.name} · ${w.state_label}`}>
      <span className="live-worker-avatar">{w.photo_url?<img src={w.photo_url} alt=""/>:initials(w.name||'')}</span>
      <span className="live-worker-label">{String(w.name||'Arbetare').split(' ')[0]}</span></button>;})}
    <div className="live-map-controls"><button type="button" onClick={()=>setZoom(z=>Math.min(17,z+1))}>+</button><button type="button" onClick={()=>setZoom(z=>Math.max(5,z-1))}>−</button></div>
    <div className="map-note">OpenStreetMap – Google Maps kopplas med API-nyckel</div>
    <div className="nav-attribution">© OpenStreetMap contributors</div>
  </div>;
}
function GoogleWorkers({workers,selected,onSelect}){
  const ref=useRef(null);const key=import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  useEffect(()=>{let cancelled=false;const pts=(Array.isArray(workers)?workers:[]).filter(w=>w&&Number.isFinite(Number(w.position?.lat))&&Number.isFinite(Number(w.position?.lng)));const draw=()=>{
    if(cancelled||!window.google?.maps||!ref.current)return;
    const focus=pts.find(w=>w.id===selected);const center=focus?.position||pts[0]?.position||{lat:55.605,lng:13.0038};
    const map=new window.google.maps.Map(ref.current,{center,zoom:focus?14:11,mapTypeControl:false,streetViewControl:false});
    const bounds=new window.google.maps.LatLngBounds();
    pts.forEach(w=>{const marker=new window.google.maps.Marker({map,position:w.position,title:`${w.name} · ${w.state_label}`,label:initials(w.name||'')});marker.addListener('click',()=>onSelect(w.id));bounds.extend(w.position);});
    if(!focus&&pts.length>1)map.fitBounds(bounds,48);
  };
  if(window.google?.maps)draw();else if(key){const s=document.createElement('script');s.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(key);s.async=true;s.onload=draw;document.head.appendChild(s);}
  return()=>{cancelled=true;};},[key,JSON.stringify(workers),selected]); // eslint-disable-line
  return <div ref={ref} className="admin-live-map" aria-label="Google Maps live-karta med aktiva arbetare"/>;
}
export default function AdminLiveMap({showToast}){
  const [data,setData]=useState(null);const [filter,setFilter]=useState('active');const [selected,setSelected]=useState(null);
  const load=()=>api('/api/admin/workers/live').then(d=>setData(d&&typeof d==='object'&&!Array.isArray(d)?d:{workers:[],counts:{}})).catch(e=>showToast?.(e.message));
  useEffect(()=>{load();const t=setInterval(load,15000);return()=>clearInterval(t);},[]); // eslint-disable-line
  const workers=useMemo(()=>{const all=Array.isArray(data?.workers)?data.workers.filter(w=>w&&typeof w==='object'):[];return all.filter(w=>
    filter==='all'?true:filter==='active'?w.fresh:filter==='available'?w.state==='available':
    filter==='on_job'?['on_the_way','on_job','paused','sos'].includes(w.state):
    filter==='stale'?w.stale:!w.sharing);},[data,filter]);
  if(!data)return <p className="muted">Hämtar live-positioner…</p>;
  const google=Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);
  return <>
    <div className="planning-toolbar"><div><h3 style={{margin:0}}>Live-karta – alla aktiva arbetare</h3>
      <p className="muted" style={{margin:'4px 0 0'}}>Uppdateras automatiskt var 15:e sekund. Endast arbetare som godkänt live-delning visas med exakt position, och bara för admin.</p></div>
      <button className="btn ghost small" onClick={load}><Icon name="refresh" size={16}/> Uppdatera nu</button></div>
    <div className="stats">
      <div className="stat highlight"><div className="num">{Number(data.counts?.active)||0}</div><div className="muted">Aktiva live nu</div></div>
      <div className="stat"><div className="num">{Number(data.counts?.available)||0}</div><div className="muted">Lediga</div></div>
      <div className="stat"><div className="num">{Number(data.counts?.on_job)||0}</div><div className="muted">På väg / uppdrag / paus / SOS</div></div>
      <div className="stat"><div className="num">{Number(data.counts?.stale)||0}</div><div className="muted">Gammal position</div></div>
      <div className="stat"><div className="num">{Number(data.counts?.off)||0}</div><div className="muted">Live-plats av</div></div>
    </div>
    <div className="tabs live-map-filters">{FILTERS.map(([id,label])=><button key={id} className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}</button>)}</div>
    <div className="admin-live-layout">
      {google?<GoogleWorkers workers={workers} selected={selected} onSelect={setSelected}/>:<OsmWorkers workers={workers} selected={selected} onSelect={setSelected}/>}
      <div className="live-worker-list">
        {workers.length===0?<p className="muted">Inga arbetare i detta filter just nu.</p>:workers.map(w=>
          <button type="button" key={w.id} className={`card live-worker-card ${selected===w.id?'selected':''} ${w.state}`} onClick={()=>setSelected(w.id)}>
            <span className="live-worker-avatar large">{w.photo_url?<img src={w.photo_url} alt=""/>:initials(w.name||'')}</span>
            <span className="live-worker-info"><strong>{w.name||'Arbetare'}</strong> <span className={`badge live-state ${w.state}`}>{w.state_label}</span>
              <small>{w.city||'Stad okänd'} · senast {w.last_seen_at?fmtDate(w.last_seen_at):'aldrig'}</small>
              {w.current_booking?<small>Uppdrag #{w.current_booking.id} · {w.current_booking.service_name} · {w.current_booking.date} kl {w.current_booking.time} · {w.current_booking.customer_name} · {w.current_booking.address}, {w.current_booking.city}</small>:<small>Inget aktuellt uppdrag</small>}
              {!w.sharing&&<small>Delar inte live-plats – ingen exakt position visas.</small>}
              {w.stale&&<small>Positionen är gammal och kan ha ändrats.</small>}
            </span></button>)}
      </div>
    </div>
    <p className="muted small-text">Senast uppdaterad {fmtDate(data.updated_at)} · {google?'Google Maps':'OpenStreetMap/inbyggd karta tills Google Maps API-nyckel kopplas'}</p>
  </>;
}
