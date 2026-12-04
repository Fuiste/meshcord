import { scenes } from './scenes.mjs';

const node = (id) => document.getElementById(id);
const sceneNav = node('scenes');
const viewPicker = node('view-picker');
const screen = node('screen');
const viewport = node('viewport');
const viewer = node('viewer');
const detail = node('detail');
const zoom = node('zoom');
let activeView;

const sceneLinks = scenes.map((scene) => {
  const link = document.createElement('a');
  link.href = '#' + scene.id;
  const symbol = document.createElement('span');
  symbol.setAttribute('aria-hidden', 'true');
  symbol.textContent = scene.symbol;
  link.append(symbol, scene.label);
  sceneNav.append(link);
  return link;
});

function centerDetail(element, [x, y]) {
  element.scrollLeft = x * (element.scrollWidth - element.clientWidth);
  element.scrollTop = y * (element.scrollHeight - element.clientHeight);
}

function selectFromUrl() {
  const [sceneId, viewId] = location.hash.slice(1).split('/');
  const scene = scenes.find((item) => item.id === sceneId) ?? scenes[0];
  activeView = scene.views.find((item) => item.id === viewId) ?? scene.views[0];
  sceneLinks.forEach((link, index) => {
    if (scenes[index] === scene) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  viewPicker.replaceChildren(...scene.views.map((view) => new Option(view.name, view.id)));
  viewPicker.value = activeView.id;
  node('view-label').hidden = scene.views.length < 2;
  viewPicker.onchange = () => {
    location.hash = scene.id + '/' + viewPicker.value;
  };
  const src = './screens/' + activeView.image + '.png';
  screen.src = src;
  screen.alt = activeView.alt;
  node('expand').href = src;
  node('caption').textContent = activeView.name;
  node('description').textContent = activeView.caption;
  centerDetail(viewport, activeView.focus);
}

window.addEventListener('hashchange', selectFromUrl);
screen.addEventListener('load', () => centerDetail(viewport, activeView.focus));
new ResizeObserver(() => centerDetail(viewport, activeView.focus)).observe(viewport);
selectFromUrl();

const lightbox = viewer.querySelector('.lightbox');
function actualPixels(enabled) {
  lightbox.classList.toggle('actual', enabled);
  zoom.setAttribute('aria-pressed', String(enabled));
  if (enabled) centerDetail(lightbox, activeView.focus);
}
node('expand').addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  detail.src = screen.src;
  detail.alt = activeView.alt;
  node('viewer-title').textContent = activeView.name;
  actualPixels(false);
  viewer.showModal();
});
zoom.addEventListener('click', () => actualPixels(!lightbox.classList.contains('actual')));
node('close').addEventListener('click', () => viewer.close());
viewer.addEventListener('click', (event) => {
  if (event.target === viewer) viewer.close();
});

// An engraved wave field frames the receiver. It has no dependency on live radio data.
const terrain = node('terrain');
new ResizeObserver(() => {
  const { width, height } = terrain.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio, 2);
  terrain.width = Math.round(width * scale);
  terrain.height = Math.round(height * scale);
  const ctx = terrain.getContext('2d');
  if (!ctx) return;
  ctx.scale(scale, scale);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = '#9abea4';
  for (let line = -100; line <= height + 170; line += 9) {
    ctx.beginPath();
    for (let x = -4; x <= width + 5; x += 5) {
      const y = line + 37 * Math.sin(x / 110 + line / 78) + 49 * Math.cos(x / 178 - line / 130);
      if (x === -4) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}).observe(terrain);
