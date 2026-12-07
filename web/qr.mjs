// QR codes for pairing. qrcode-generator lays out the modules; this draws
// them as an SVG image that stays sharp at any size.
import qrcode from './vendor/qrcode.mjs';

// The dark and light modules of a QR code holding `text`, as rows of
// booleans (true is dark), without the quiet zone. Medium error correction
// tolerates the glare and blur of a code scanned off another screen.
export function qrModules(text) {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const size = code.getModuleCount();
  return Array.from({length: size}, (_, row) => Array.from({length: size}, (_, column) => code.isDark(row, column)));
}

// An SVG data URL of the QR code for `text`, with the standard four-module
// quiet zone around it.
export function qrImage(text) {
  const modules = qrModules(text), size = modules.length + 8;
  let path = '';
  modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`
    + `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}
