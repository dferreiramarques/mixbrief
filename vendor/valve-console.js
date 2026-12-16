/* Valve Console — comportamento opcional (sem dependências).
   <script src="console.js" defer></script> e pronto: liga-se sozinho.
   API: window.VC.{setTheme, toggleTheme, setVU, setMeter, toast} */
(() => {
  const KEY = 'vc-theme';
  const root = document.documentElement;

  /* Tema: data-theme no <html>; sem valor guardado segue o sistema */
  try { const t = localStorage.getItem(KEY); if (t === 'light' || t === 'dark') root.dataset.theme = t; } catch {}
  const current = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const setTheme = t => { root.dataset.theme = t; try { localStorage.setItem(KEY, t); } catch {} root.dispatchEvent(new CustomEvent('vc-theme', { detail: t })); };
  const toggleTheme = () => setTheme(current() === 'dark' ? 'light' : 'dark');

  /* Fader: --fill acompanha o valor */
  const syncFader = el => {
    const min = +el.min || 0, max = el.max === '' ? 100 : +el.max;
    el.style.setProperty('--fill', ((+el.value - min) / (max - min)) * 100 + '%');
  };

  /* Dial: role=slider, arrastar na vertical ou setas */
  const initDial = el => {
    if (el._vc) return; el._vc = 1;
    const min = +(el.getAttribute('aria-valuemin') ?? 0), max = +(el.getAttribute('aria-valuemax') ?? 100);
    const step = +(el.dataset.step ?? 1);
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    const set = v => {
      v = Math.min(max, Math.max(min, Math.round(v / step) * step));
      el.setAttribute('aria-valuenow', v);
      el.style.setProperty('--value', (v - min) / (max - min));
      el.dispatchEvent(new CustomEvent('input', { bubbles: true, detail: v }));
    };
    set(+(el.getAttribute('aria-valuenow') ?? (min + max) / 2));
    const get = () => +el.getAttribute('aria-valuenow');
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      const y0 = e.clientY, v0 = get();
      const move = ev => set(v0 + (y0 - ev.clientY) / 150 * (max - min));
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
    el.addEventListener('keydown', e => {
      const big = (max - min) / 10;
      const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big }[e.key];
      if (d) { e.preventDefault(); set(get() + d); }
      else if (e.key === 'Home') { e.preventDefault(); set(min); }
      else if (e.key === 'End') { e.preventDefault(); set(max); }
    });
  };

  const setVU = (el, level) => el.style.setProperty('--level', Math.max(0, Math.min(1, level)));
  const setMeter = setVU;

  let toastEl, toastTimer;
  const toast = (msg, sev = 'info', ms = 2600) => {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.setAttribute('role', 'status'); document.body.append(toastEl); }
    toastEl.className = 'vc-toast' + (sev !== 'info' ? ' vc-toast--' + sev : '');
    toastEl.textContent = msg;
    requestAnimationFrame(() => toastEl.classList.add('vc-toast--on'));
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('vc-toast--on'), ms);
  };

  const init = (scope = document) => {
    scope.querySelectorAll('input.vc-fader').forEach(syncFader);
    scope.querySelectorAll('.vc-dial').forEach(initDial);
  };
  document.addEventListener('input', e => { if (e.target.matches?.('input.vc-fader')) syncFader(e.target); });
  document.addEventListener('click', e => {
    const t = e.target.closest?.('[data-vc-theme-toggle]'); if (t) toggleTheme();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init()); else init();

  window.VC = { init, setTheme, toggleTheme, currentTheme: current, setVU, setMeter, toast };
})();
