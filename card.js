// Karta do notifikace (po rozbalení ji Android ukáže jako velký obrázek): barevné pozadí podle fáze jízdy a text.
// Kreslí se přímo v telefonu (OffscreenCanvas ve službě na pozadí), server posílá jen text a fázi.
// Načítá se ze sw.js přes importScripts; stejný soubor jde zkusit na stránce (drawCard).
//   card = { phase: 'riding' | 'prepare' | 'next' | 'exit', line, label, stop, sub }
const CARD_W = 1024;
const CARD_H = 512;
// barvy odpovídají pruhu sledované jízdy v aplikaci: modrá jede, žlutá připrav se / příští výstup, červená vystup teď
const CARD_COLORS = {
  riding: { bg: '#1B5FD1', fg: '#FFFFFF', chip: '#FFFFFF', chipFg: '#14181F' },
  prepare: { bg: '#F2C14B', fg: '#14181F', chip: '#14181F', chipFg: '#FFFFFF' },
  next: { bg: '#F2C14B', fg: '#14181F', chip: '#14181F', chipFg: '#FFFFFF' },
  cancel: { bg: '#C62828', fg: '#FFFFFF', chip: '#FFFFFF', chipFg: '#C62828' },
  exit: { bg: '#C62828', fg: '#FFFFFF', chip: '#FFFFFF', chipFg: '#C62828' },
};

function fitLines(ctx, text, maxWidth, sizes) {
  for (const size of sizes) {
    ctx.font = `800 ${size}px sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) return { size, lines: [text] };
  }
  // nejmenší písmo: zalomit na dva řádky podle slov, zbytek ořezat
  const size = sizes[sizes.length - 1];
  ctx.font = `800 ${size}px sans-serif`;
  const words = text.split(' ');
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if (!cur || ctx.measureText(`${cur} ${w}`).width <= maxWidth) lines[lines.length - 1] = cur ? `${cur} ${w}` : w;
    else if (lines.length < 2) lines.push(w);
    else lines[1] = `${lines[1]} ${w}`;
  }
  if (lines[1] && ctx.measureText(lines[1]).width > maxWidth) {
    let s = lines[1];
    while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
    lines[1] = `${s}…`;
  }
  return { size, lines };
}

function paintCard(ctx, card) {
  const c = CARD_COLORS[card.phase] ?? CARD_COLORS.riding;
  const pad = 56;
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.textBaseline = 'alphabetic';
  // odznak linky vlevo nahoře
  const line = String(card.line ?? '');
  ctx.font = '800 64px sans-serif';
  const chipW = Math.max(112, ctx.measureText(line).width + 56);
  ctx.fillStyle = c.chip;
  ctx.beginPath();
  ctx.roundRect(pad, pad, chipW, 96, 26);
  ctx.fill();
  ctx.fillStyle = c.chipFg;
  ctx.textAlign = 'center';
  ctx.fillText(line, pad + chipW / 2, pad + 70);
  // popisek fáze vedle odznaku
  ctx.fillStyle = c.fg;
  ctx.textAlign = 'left';
  ctx.font = '700 54px sans-serif';
  ctx.fillText(String(card.label ?? ''), pad + chipW + 32, pad + 68);
  // název zastávky: největší písmo, které se vejde, jinak dva řádky
  const { size, lines } = fitLines(ctx, String(card.stop ?? ''), CARD_W - 2 * pad, [150, 128, 108, 92, 80]);
  ctx.fillStyle = c.fg;
  ctx.font = `800 ${size}px sans-serif`;
  const top = lines.length === 1 ? 330 : 290;
  lines.forEach((l, i) => ctx.fillText(l, pad, top + i * (size + 8)));
  // doplňující řádek dole (příjezd, zpoždění, výstup)
  if (card.sub) {
    ctx.globalAlpha = 0.9;
    ctx.font = '600 46px sans-serif';
    ctx.fillText(String(card.sub), pad, CARD_H - 52, CARD_W - 2 * pad);
    ctx.globalAlpha = 1;
  }
}

// Vrátí data: URL (PNG) karty, nebo null, když se kreslit nedá (starší prohlížeč): notifikace pak jde bez obrázku.
async function drawCard(card) {
  try {
    const canvas = new OffscreenCanvas(CARD_W, CARD_H);
    const ctx = canvas.getContext('2d');
    paintCard(ctx, card);
    const buf = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:image/png;base64,${btoa(bin)}`;
  } catch {
    return null;
  }
}
