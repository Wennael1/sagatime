// Affiches et images d'épisodes de la démonstration : dessinées par le code (aucune œuvre
// existante, aucun droit à demander).
const rnd = (seed) => { let s = seed * 9301 + 49297; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; };
const range = (n) => Array.from({ length: n }, (_, i) => i);
const n1 = (v) => Math.round(v * 10) / 10;

// Chaque décor reçoit la taille, une palette [fond haut, fond bas, plan 1, plan 2, lumière] et un hasard fixe.
const SCENES = {
  phare(w, h, [, , a, b, l], r) {
    const x = w * (0.35 + r() * 0.3); const y = h * 0.34; const s = h / 300;
    return `<path d="M${x} ${y}L${-w * 0.4} ${y - h * 0.22}V${y + h * 0.12}Z" fill="${l}" opacity=".5"/><path d="M${x} ${y}L${w * 1.4} ${y - h * 0.1}V${y + h * 0.24}Z" fill="${l}" opacity=".28"/>
      <path d="M${x - 11 * s} ${y + 8 * s}h${22 * s}l${9 * s} ${h * 0.42}h${-40 * s}Z" fill="#f4efe6"/><path d="M${x - 14 * s} ${y + h * 0.14}h${28 * s}l${2.5 * s} ${h * 0.08}h${-33 * s}Z" fill="${b}"/>
      <rect x="${x - 9 * s}" y="${y - 10 * s}" width="${18 * s}" height="${18 * s}" fill="${l}"/><path d="M${x - 13 * s} ${y - 10 * s}L${x} ${y - 24 * s}L${x + 13 * s} ${y - 10 * s}Z" fill="${b}"/>
      <path d="M0 ${h * 0.8}Q${w * 0.3} ${h * 0.66} ${x} ${h * 0.73}T${w} ${h * 0.82}V${h}H0Z" fill="${a}"/>${range(3).map((i) => `<path d="M0 ${h * (0.86 + i * 0.05)}q${w / 8} -9 ${w / 4} 0t${w / 4} 0t${w / 4} 0t${w / 4} 0V${h}H0Z" fill="${b}" opacity="${0.35 + i * 0.25}"/>`).join('')}`;
  },
  montagnes(w, h, [, , a, b, l], r) {
    const ridge = (base, amp, col, op) => { const p = range(9).map((i) => `${n1((i * w) / 8)} ${n1(h * base - (i % 2 ? r() * amp + amp * 0.5 : r() * amp * 0.3) * h)}`); return `<path d="M0 ${h}L${p.join('L')}L${w} ${h}Z" fill="${col}" opacity="${op}"/>`; };
    return `<circle cx="${w * (0.3 + r() * 0.4)}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.13}" fill="${l}"/>${ridge(0.62, 0.24, a, 0.5)}${ridge(0.76, 0.2, a, 1)}${ridge(0.94, 0.17, b, 1)}`;
  },
  ville(w, h, [, , a, b, l], r) {
    let out = `<circle cx="${w * 0.74}" cy="${h * 0.2}" r="${Math.min(w, h) * 0.09}" fill="${l}" opacity=".9"/>`;
    for (const [col, low, high, n] of [[a, 0.3, 0.5, 7], [b, 0.2, 0.42, 6]]) {
      range(n).forEach((i) => {
        const bw = w / n; const bh = h * (low + r() * (high - low)); const x = i * bw; const y = h - bh;
        out += `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(bw + 0.6)}" height="${n1(bh)}" fill="${col}"/>`;
        const cw = bw / 5;
        for (let cy = y + cw; cy < h - cw; cy += cw * 1.7) for (const cx of [1, 2.2, 3.4]) if (r() > 0.55) out += `<rect x="${n1(x + cx * cw)}" y="${n1(cy)}" width="${n1(cw * 0.7)}" height="${n1(cw * 0.8)}" fill="${l}" opacity="${r() > 0.5 ? 0.9 : 0.4}"/>`;
      });
    }
    return out;
  },
  planete(w, h, [, , a, b, l], r) {
    const m = Math.min(w, h); const x = w * 0.5; const y = h * 0.43; const R = m * 0.27;
    return `${range(46).map(() => `<circle cx="${n1(r() * w)}" cy="${n1(r() * h)}" r="${n1(r() * 1.3 + 0.3)}" fill="#fff" opacity="${n1(r())}"/>`).join('')}
      <circle cx="${x}" cy="${y}" r="${R}" fill="${a}"/><path d="M${x - R} ${y}a${R} ${R} 0 0 0 ${R * 2} 0q${-R} ${R * 0.55} ${-R * 2} 0Z" fill="${b}"/>
      <ellipse cx="${x}" cy="${y}" rx="${R * 1.75}" ry="${R * 0.4}" transform="rotate(-18 ${x} ${y})" fill="none" stroke="${l}" stroke-width="${R * 0.1}" stroke-dasharray="${R * 3.9} ${R * 1.9} ${R * 9}" stroke-dashoffset="${-R * 0.15}"/>
      <circle cx="${w * 0.8}" cy="${h * 0.76}" r="${R * 0.2}" fill="${l}"/>`;
  },
  foret(w, h, [, , a, b, l], r) {
    return `<circle cx="${w * 0.5}" cy="${h * 0.36}" r="${Math.min(w, h) * 0.2}" fill="${l}"/>${[[a, 9, 0.022], [b, 6, 0.045]].map(([c, n, t]) => range(n).map((i) => {
      const x = (i + r() * 0.7) * (w / n); const tw = Math.max(w, h) * t * (0.7 + r() * 0.5);
      return `<path d="M${n1(x)} 0h${n1(tw)}l${n1(tw * 0.25)} ${h}h${n1(-tw * 1.5)}Z" fill="${c}"/><path d="M${n1(x + tw / 2)} ${n1(h * (0.2 + r() * 0.3))}l${n1((r() - 0.5) * tw * 7)} ${n1(-h * 0.09)}" stroke="${c}" stroke-width="${n1(tw * 0.28)}"/>`;
    }).join('')).join('')}<path d="M0 ${h * 0.9}Q${w / 2} ${h * 0.82} ${w} ${h * 0.91}V${h}H0Z" fill="${b}"/>`;
  },
  vagues(w, h, [, , a, b, l]) {
    const R = w / 5; let out = `<circle cx="${w * 0.5}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.17}" fill="${l}"/>`;
    for (let row = 0; row * R * 0.5 < h * 0.6 + R; row++) for (let i = -1; i < 6; i++) {
      const x = i * R + (row % 2 ? R / 2 : 0) + R / 2; const y = h * 0.56 + row * R * 0.5;
      out += [1, 0.72, 0.44].map((k, j) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(R * 0.56 * k)}" fill="${j % 2 ? l : row % 2 ? a : b}" ${j % 2 ? 'opacity=".85"' : ''}/>`).join('');
    }
    return out;
  },
  rails(w, h, [, , a, b, l]) {
    const y = h * 0.42; const c = w / 2;
    return `<path d="M0 ${y}H${w}V${h}H0Z" fill="${a}"/><circle cx="${c}" cy="${y}" r="${Math.min(w, h) * 0.16}" fill="${l}"/><path d="M0 ${y}H${w}V${h}H0Z" fill="${a}"/>
      ${range(9).map((i) => { const t = (i / 9) ** 2; const yy = y + (h - y) * (t + 0.02); const hw = w * (0.03 + t * 0.52); return `<rect x="${n1(c - hw)}" y="${n1(yy)}" width="${n1(hw * 2)}" height="${n1(2 + t * h * 0.045)}" fill="${b}"/>`; }).join('')}
      <path d="M${c - 2} ${y}L${w * 0.08} ${h}h${w * 0.05}L${c} ${y}ZM${c + 2} ${y}L${w * 0.92} ${h}h${-w * 0.05}L${c} ${y}Z" fill="${l}"/>
      ${range(5).map((i) => { const t = 1 - i / 5; const x = c + w * 0.5 * t ** 1.4 + 6; return `<path d="M${n1(x)} ${n1(y + 6 + h * 0.15 * t)}V${n1(y - h * 0.34 * t)}h${n1(-w * 0.1 * t)}" stroke="${b}" stroke-width="${n1(1 + 4 * t)}" fill="none"/>`; }).join('')}`;
  },
  porte(w, h, [, , a, b, l]) {
    const dw = Math.min(w, h) * 0.24; const x = w * 0.5 - dw / 2; const y = h * 0.28; const dh = h * 0.42;
    return `<path d="M0 ${y + dh}H${w}V${h}H0Z" fill="${b}"/><path d="M${x} ${y + dh}h${dw}l${dw * 1.1} ${h}h${-dw * 3.2}Z" fill="${l}" opacity=".75"/><rect x="${x}" y="${y}" width="${dw}" height="${dh}" fill="${l}"/>
      <path d="M${x} ${y}l${-dw * 0.62} ${-dh * 0.07}v${dh * 1.18}l${dw * 0.62} ${-dh * 0.11}Z" fill="${a}"/>
      <path d="M${x + dw * 0.5} ${y + dh * 0.4}a${dw * 0.11} ${dw * 0.11} 0 1 1 .1 0ZM${x + dw * 0.32} ${y + dh}v${-dh * 0.44}q${dw * 0.18} ${-dh * 0.14} ${dw * 0.36} 0v${dh * 0.44}Z" fill="${b}"/>`;
  },
  dunes(w, h, [, , a, b, l], r) {
    return `<circle cx="${w * 0.32}" cy="${h * 0.27}" r="${Math.min(w, h) * 0.11}" fill="${l}"/><circle cx="${w * 0.56}" cy="${h * 0.2}" r="${Math.min(w, h) * 0.05}" fill="${l}" opacity=".7"/>
      ${range(4).map((i) => { const y = h * (0.5 + i * 0.13); const k = w * (0.25 + r() * 0.5); return `<path d="M0 ${n1(y + h * 0.06)}Q${n1(k * 0.6)} ${n1(y + h * 0.05)} ${n1(k)} ${n1(y - h * 0.07)}Q${n1(k + w * 0.12)} ${n1(y + h * 0.04)} ${w} ${n1(y)}V${h}H0Z" fill="${i % 2 ? b : a}"/><path d="M${n1(k)} ${n1(y - h * 0.07)}Q${n1(k + w * 0.12)} ${n1(y + h * 0.04)} ${w} ${n1(y)}V${n1(y + h * 0.13)}Q${n1(k)} ${n1(y + h * 0.12)} ${n1(k)} ${n1(y - h * 0.07)}Z" fill="#000" opacity=".16"/>`; }).join('')}`;
  },
  oeil(w, h, [, , a, b, l]) {
    const x = w / 2; const y = h * 0.42; const R = Math.min(w, h) * 0.3;
    return `${range(28).map((i) => `<path d="M${x} ${y}L${n1(x + Math.cos((i / 28) * 6.2832) * w * 2)} ${n1(y + Math.sin((i / 28) * 6.2832) * w * 2)}L${n1(x + Math.cos(((i + 0.5) / 28) * 6.2832) * w * 2)} ${n1(y + Math.sin(((i + 0.5) / 28) * 6.2832) * w * 2)}Z" fill="${a}" opacity=".45"/>`).join('')}
      <path d="M${x - R * 1.45} ${y}Q${x} ${y - R * 1.5} ${x + R * 1.45} ${y}Q${x} ${y + R * 1.5} ${x - R * 1.45} ${y}Z" fill="#f4efe6"/><circle cx="${x}" cy="${y}" r="${R * 0.66}" fill="${b}"/><circle cx="${x}" cy="${y}" r="${R * 0.34}" fill="#0b0b12"/><circle cx="${x + R * 0.2}" cy="${y - R * 0.22}" r="${R * 0.13}" fill="${l}"/>`;
  },
};

const xml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Titre coupé en lignes d'environ 11 signes.
function lines(title, max = 11) {
  const out = [];
  for (const word of title.split(' ')) {
    if (out.length && `${out.at(-1)} ${word}`.length <= max) out[out.length - 1] += ` ${word}`; else out.push(word);
  }
  return out;
}

export function draw({ scene, colors, title, seed = 1 }, wide = false) {
  const [w, h] = wide ? [640, 360] : [300, 450];
  const [top, bottom] = colors;
  let text = '';
  if (!wide) {
    const ls = lines(title);
    const size = Math.min(52, 400 / Math.max(...ls.map((l) => l.length)) + 8);
    text = `<path d="M0 ${h * 0.6}H${w}V${h}H0Z" fill="url(#s)"/>${ls.map((l, i) => `<text x="20" y="${n1(h - 24 - (ls.length - 1 - i) * size * 0.94)}" font-family="'Arial Narrow','Roboto Condensed','Liberation Sans Narrow',Arial,sans-serif" font-weight="700" font-size="${n1(size)}" fill="#fff">${xml(l)}</text>`).join('')}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient><linearGradient id="s" x2="0" y2="1"><stop stop-opacity="0"/><stop offset="1" stop-opacity=".78"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/>${SCENES[scene](w, h, colors, rnd(seed))}${text}</svg>`;
}
