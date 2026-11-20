const sharp = require("sharp");
const path = require("node:path");
const output = path.resolve("android/app/src/main/res");
const solid = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#22251f"/><path d="M18 46 46 18M18 18h28v28" fill="none" stroke="#d5f45b" stroke-width="8"/></svg>');
const foreground = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><path d="M39 69 69 39M39 39h30v30" fill="none" stroke="#d5f45b" stroke-width="8"/></svg>');
const densities = [["mdpi",48,108],["hdpi",72,162],["xhdpi",96,216],["xxhdpi",144,324],["xxxhdpi",192,432]];
Promise.all(densities.flatMap(([density,size,fg]) => [
  sharp(solid).resize(size,size).png().toFile(path.join(output,`mipmap-${density}/ic_launcher.png`)),
  sharp(solid).resize(size,size).png().toFile(path.join(output,`mipmap-${density}/ic_launcher_round.png`)),
  sharp(foreground).resize(fg,fg).png().toFile(path.join(output,`mipmap-${density}/ic_launcher_foreground.png`)),
])).then(() => console.log("Placement launcher icons generated.")).catch(() => { console.error("Could not generate launcher icons."); process.exitCode=1; });
