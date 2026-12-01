/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef, useState } from 'react';
import type { Vector3 } from 'three';
import nightUrl from './assets/black-marble-2016.jpg';
import dayUrl from './assets/natural-earth-day.jpg';
import australiaUrl from './assets/australia-night.jpg';
import './national-earth-hero.css';

export type EarthJurisdiction = 'WA' | 'NT' | 'SA' | 'QLD' | 'NSW' | 'ACT' | 'VIC' | 'TAS';
export const EARTH_STATES = {
  WA: { name: 'Western Australia', lat: -25.5, lon: 121.5, distance: 2.7 },
  NT: { name: 'Northern Territory', lat: -19.5, lon: 133.5, distance: 2.35 },
  SA: { name: 'South Australia', lat: -30, lon: 135, distance: 2.4 },
  QLD: { name: 'Queensland', lat: -22.5, lon: 144.5, distance: 2.65 },
  NSW: { name: 'New South Wales', lat: -32.5, lon: 147, distance: 2.2 },
  ACT: { name: 'Australian Capital Territory', lat: -35.28, lon: 149.13, distance: 1.8 },
  VIC: { name: 'Victoria', lat: -37.1, lon: 144.6, distance: 1.95 },
  TAS: { name: 'Tasmania', lat: -42, lon: 146.5, distance: 1.8 },
} as const;
const ORDER = Object.keys(EARTH_STATES) as EarthJurisdiction[];
const regionImages = import.meta.glob<string>('./assets/region-*.jpg', { eager: true, query: '?url', import: 'default' });
export function earthCode(code: string | null): EarthJurisdiction | null {
  return code && Object.prototype.hasOwnProperty.call(EARTH_STATES, code) ? code as EarthJurisdiction : null;
}
type Props = { selected: string | null; onSelect: (code: EarthJurisdiction) => void; onReset?: () => void };
type View = { code: EarthJurisdiction | null; night: boolean };

export function NationalEarthHero({ selected, onSelect, onReset }: Props) {
  const code = earthCode(selected);
  const [night, setNight] = useState(code === null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const host = useRef<HTMLDivElement>(null);
  const nodes = useRef<Partial<Record<EarthJurisdiction, HTMLButtonElement | null>>>({});
  const lines = useRef<Partial<Record<EarthJurisdiction, SVGLineElement | null>>>({});
  const view = useRef<View>({ code, night });
  view.current = { code, night };
  const previousCode = useRef(code);
  useEffect(() => {
    if (previousCode.current !== code) setNight(code === null);
    previousCode.current = code;
  }, [code]);

  useEffect(() => {
    if (!host.current) return;
    const container: HTMLDivElement = host.current;
    let stopped = false;
    let dispose = () => {};
    const restoreFallbackNodes = () => { ORDER.forEach(c => { const node = nodes.current[c]; if (!node) return; node.style.left = `${(EARTH_STATES[c].lon - 110) / 48 * 100}%`; node.style.top = `${(-EARTH_STATES[c].lat - 8) / 39 * 100}%`; node.style.visibility = ''; node.tabIndex = 0; }); };
    const fail = () => { if (!stopped) { stopped = true; window.clearTimeout(timeout); dispose(); restoreFallbackNodes(); setStatus('fallback'); } };
    const timeout = window.setTimeout(() => fail(), 15000);
    async function init() {
      // Data-saver: keep the static image instead of downloading the 3D renderer and globe textures (~3 MB).
      const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      if (conn?.saveData || window.matchMedia?.('(prefers-reduced-data: reduce)').matches) { fail(); return; }
      try {
        const T = await import('three');
        if (stopped) return;
        const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.outputColorSpace = T.SRGBColorSpace;
        const canvas = renderer.domElement;
        canvas.setAttribute('aria-hidden', 'true');
        container.appendChild(canvas);
        dispose = () => { renderer.dispose(); canvas.remove(); };
        const scene = new T.Scene();
        const camera = new T.PerspectiveCamera(38, 1, 0.05, 40);
        const geometry = new T.SphereGeometry(1, 96, 64);
        const material = new T.MeshBasicMaterial({ color: 0xffffff });
        const sphere = new T.Mesh(geometry, material);
        scene.add(sphere);
        const atmosphereGeometry = new T.SphereGeometry(1.013, 64, 48);
        const atmosphereMaterial = new T.ShaderMaterial({
          transparent: true, depthWrite: false, side: T.BackSide,
          vertexShader: 'varying vec3 n; varying vec3 v; void main(){vec4 p=modelViewMatrix*vec4(position,1.0);n=normalize(normalMatrix*normal);v=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
          fragmentShader: 'varying vec3 n; varying vec3 v; void main(){float a=pow(1.0-abs(dot(normalize(n),normalize(v))),3.0);gl_FragColor=vec4(0.18,0.67,0.78,a*0.55);}',
        });
        scene.add(new T.Mesh(atmosphereGeometry, atmosphereMaterial));
        dispose = () => { geometry.dispose(); material.dispose(); atmosphereGeometry.dispose(); atmosphereMaterial.dispose(); renderer.dispose(); canvas.remove(); };
        const vector = (lat: number, lon: number): Vector3 => {
          const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
          return new T.Vector3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b));
        };
        const origin = vector(-27, 134).multiplyScalar(3.25);
        camera.position.copy(origin); camera.lookAt(0, 0, 0);
        let frame = 0, width = 1, height = 1, currentKey = '', start = 0;
        const from = origin.clone(), target = origin.clone();
        const textures: { day?: import('three').Texture; night?: import('three').Texture } = {};
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        const resize = () => {
          width = Math.max(container.clientWidth, 1); height = Math.max(container.clientHeight, 1);
          camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height);
          currentKey = ''; schedule();
        };
        const positions = Object.fromEntries(ORDER.map(c => [c, vector(EARTH_STATES[c].lat, EARTH_STATES[c].lon).multiplyScalar(1.003)])) as Record<EarthJurisdiction, Vector3>;
        const projectLabels = () => {
          ORDER.forEach(c => {
            const button = nodes.current[c], line = lines.current[c];
            if (!button || !line) return;
            const p = positions[c].clone().project(camera);
            const visible = (positions[c].dot(camera.position) > 1.01) && Math.abs(p.x) < 0.96 && Math.abs(p.y) < 0.96;
            button.style.visibility = visible ? 'visible' : 'hidden'; button.tabIndex = visible ? 0 : -1;
            line.style.visibility = visible ? 'visible' : 'hidden';
            const x = (p.x + 1) * width / 2, y = (1 - p.y) * height / 2;
            const dx = c === 'ACT' ? 45 : c === 'VIC' ? -34 : 0;
            const dy = c === 'ACT' ? 17 : c === 'VIC' ? 14 : c === 'TAS' ? 24 : 0;
            button.style.left = `${x + dx}px`; button.style.top = `${y + dy}px`;
            line.setAttribute('x1', `${x}`); line.setAttribute('y1', `${y}`);
            line.setAttribute('x2', `${x + dx}`); line.setAttribute('y2', `${y + dy}`);
          });
        };
        function render(now: number) {
          frame = 0;
          if (stopped || document.hidden) return;
          const v = view.current;
          const key = `${v.code ?? 'AU'}:${v.night}:${width}:${height}`;
          const changed = key !== currentKey;
          if (!changed && (motion.matches || now - start >= 900)) { idle = window.setTimeout(schedule, 120); return; }
          if (changed) {
            currentKey = key; from.copy(camera.position);
            const state = v.code ? EARTH_STATES[v.code] : null;
            target.copy(state ? vector(state.lat, state.lon).multiplyScalar(state.distance) : origin);
            // Keep Australia visible on narrow screens rather than cropping the globe to a giant disc.
            if (camera.aspect < 0.8 && !state) target.multiplyScalar(1.12);
            material.map = (v.night ? textures.night : textures.day) ?? null; material.needsUpdate = true;
            start = now;
          }
          const t = motion.matches ? 1 : Math.min(1, (now - start) / 900);
          const ease = t * t * (3 - 2 * t);
          camera.position.lerpVectors(from, target, ease); camera.lookAt(0, 0, 0);
          projectLabels(); renderer.render(scene, camera);
          // A low-rate idle check catches selections without keeping the GPU busy at 60fps.
          if (t < 1) schedule();
          else idle = window.setTimeout(schedule, 120);
        }
        let idle = 0;
        function schedule() { if (!stopped && !frame) { window.clearTimeout(idle); frame = requestAnimationFrame(render); } }
        const observer = new ResizeObserver(resize);
        const contextLost = (event: Event) => { event.preventDefault(); fail(); };
        canvas.addEventListener('webglcontextlost', contextLost);
        document.addEventListener('visibilitychange', schedule);
        dispose = () => {
          cancelAnimationFrame(frame); window.clearTimeout(idle); observer.disconnect();
          document.removeEventListener('visibilitychange', schedule); canvas.removeEventListener('webglcontextlost', contextLost);
          textures.day?.dispose(); textures.night?.dispose(); geometry.dispose(); material.dispose();
          atmosphereGeometry.dispose(); atmosphereMaterial.dispose(); renderer.dispose(); canvas.remove();
        };
        observer.observe(container);
        const loader = new T.TextureLoader();
        const load = async (url: string) => {
          const texture = await loader.loadAsync(url);
          if (stopped) { texture.dispose(); throw new Error('Unmounted'); }
          texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
          return texture;
        };
        // Load independently so an unmount also disposes whichever texture finished first.
        const day = load(dayUrl).then(t => { textures.day = t; });
        const nightTexture = load(nightUrl).then(t => { textures.night = t; });
        await Promise.all([day, nightTexture]);
        if (stopped) return;
        window.clearTimeout(timeout); currentKey = ''; resize(); setStatus('ready');
      } catch { fail(); }
    }
    void init();
    return () => { stopped = true; window.clearTimeout(timeout); dispose(); };
  }, []);

  const choose = (c: EarthJurisdiction) => { setNight(false); onSelect(c); };
  const reset = () => { setNight(true); onReset?.(); };
  const title = code ? EARTH_STATES[code].name : 'A continent.\nCloser to the ground.';
  const fallbackUrl = code ? regionImages[`./assets/region-${code}.jpg`] : australiaUrl;
  return (
    <div className={`national-earth-hero earth-explorer ${code ? 'is-regional' : 'is-national'} is-${status}`}>
      <header className="earth-explorer-heading">
        <span className="earth-eyebrow">{code ? `AUSTRALIA / ${code}` : 'THE AUSTRALIAN ATLAS'}</span>
        <h2>{title}</h2>
        <p>{code ? 'Explore the region. Read its sources and evidence below.' : 'Choose a state. Follow the public record.'}</p>
      </header>
      <div className="earth-stage">
        <img className="earth-context-image" src={fallbackUrl} alt="" aria-hidden="true" />
        <div className="earth-canvas-host" ref={host} />
        <div className="earth-stage-shade" />
        <svg className="earth-leaders" aria-hidden="true">{ORDER.map(c => <line key={c} ref={el => { lines.current[c] = el; }} />)}</svg>
        <div className="earth-map-nodes" role="group" aria-label="State navigation markers">
          {ORDER.map(c => <button key={c} type="button" ref={el => { nodes.current[c] = el; }} className={`earth-node earth-node-${c}`} style={{ left: `${(EARTH_STATES[c].lon - 110) / 48 * 100}%`, top: `${(-EARTH_STATES[c].lat - 8) / 39 * 100}%` }} aria-label={`Explore ${EARTH_STATES[c].name}`} aria-pressed={code === c} onClick={() => choose(c)}><span aria-hidden="true" />{c}</button>)}
        </div>
        <div className="earth-view-controls">
          {code && onReset && <button className="earth-back" type="button" onClick={reset}>← Back to Australia</button>}
          {status === 'ready' && <button type="button" className="earth-mode" onClick={() => setNight(n => !n)} aria-label={`Switch to ${night ? 'day' : 'night'} view`}>{night ? 'Day view' : 'Night view'}</button>}
        </div>
        <div className="earth-image-note">{status === 'ready' ? (night ? 'NASA BLACK MARBLE · 2016' : 'NATURAL EARTH · DAYLIGHT') : 'GEOGRAPHIC CONTEXT'}<span>Overview imagery · approximate markers</span></div>
      </div>
      <footer className="earth-explorer-footer">
        <span className="earth-eyebrow">{code ? 'CHANGE REGION' : 'SELECT YOUR REGION'}</span>
        <div className="earth-region-strip" role="group" aria-label="Explore a state or territory">
          {ORDER.map(c => <button key={c} type="button" onClick={() => choose(c)} aria-label={EARTH_STATES[c].name} aria-pressed={code === c}>{c}</button>)}
        </div>
        <p aria-live="polite">{code ? `${EARTH_STATES[code].name} selected. State details are below the visual.` : 'State details open below. Light patterns do not indicate Substriva coverage.'}</p>
      </footer>
    </div>
  );
}
