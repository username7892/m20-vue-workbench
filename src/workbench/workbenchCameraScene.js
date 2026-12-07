const FRAME_W = 960;
const FRAME_H = 540;

function path(ctx, vertices, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  vertices.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (fill) {
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function fabricator(ctx, xy, x, z, high, hue) {
  const depth = 2.15;
  const span = 1.07;
  path(ctx, [xy(x - span, 0, z), xy(x + span, 0, z), xy(x + span + .2, 0, z + depth + .25), xy(x - span - .2, 0, z + depth + .25)], 'rgba(16,26,26,.38)');
  path(ctx, [xy(x - span, high, z), xy(x + span, high, z), xy(x + span, high, z + depth), xy(x - span, high, z + depth)], `hsl(${hue} 22% 50%)`);
  const inner = Math.sign(x) > 0 ? x - span : x + span;
  path(ctx, [xy(inner, high, z), xy(inner, high, z + depth), xy(inner, 0, z + depth), xy(inner, 0, z)], `hsl(${hue} 23% 30%)`, 'rgba(161,183,190,.24)');
  path(ctx, [xy(x - span, 0, z), xy(x + span, 0, z), xy(x + span, high, z), xy(x - span, high, z)], `hsl(${hue} 24% 40%)`, '#263238');
  for (let height = .24; height < high - .2; height += .23) {
    path(ctx, [xy(x - span * .78, height, z - .008), xy(x + span * .78, height, z - .008)], null, '#1d292e');
  }
  const lamp = xy(x + span * .68, high - .16, z - .01);
  ctx.fillStyle = '#efb55f';
  ctx.beginPath();
  ctx.arc(lamp[0], lamp[1], Math.max(1, 9 / z), 0, Math.PI * 2);
  ctx.fill();
}

export function renderWorkshop(canvas, seconds, rear = false, showOverlay = true) {
  if (canvas.width !== FRAME_W || canvas.height !== FRAME_H) {
    canvas.width = FRAME_W;
    canvas.height = FRAME_H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const approach = Math.sin(seconds * .43) * .48;
  const sway = Math.sin(seconds * .61) * .075;
  const cameraHeight = 1.48 + Math.sin(seconds * 2.2) * .026;
  const halfWidth = 5.8;
  const ceiling = 5.9;
  const far = 42;
  const near = .55;
  const horizon = height * .45;
  const focus = 455;
  const xy = (x, y, z) => {
    const scale = focus / Math.max(.15, z - approach);
    return [width * (rear ? .47 : .51) + (x - sway) * scale, horizon + (cameraHeight - y) * scale];
  };

  const ambient = ctx.createLinearGradient(0, 0, 0, height);
  ambient.addColorStop(0, rear ? '#243039' : '#333b41');
  ambient.addColorStop(.44, '#849093');
  ambient.addColorStop(1, '#263039');
  ctx.fillStyle = ambient;
  ctx.fillRect(0, 0, width, height);

  const floor = ctx.createLinearGradient(0, horizon, 0, height);
  floor.addColorStop(0, '#83837e');
  floor.addColorStop(.65, rear ? '#5a656b' : '#676965');
  floor.addColorStop(1, '#393f42');
  path(ctx, [xy(-halfWidth, 0, near), xy(halfWidth, 0, near), xy(halfWidth, 0, far), xy(-halfWidth, 0, far)], floor);

  for (const direction of [-1, 1]) {
    const wall = direction * halfWidth;
    path(ctx, [xy(wall, 0, near), xy(wall, ceiling, near), xy(wall, ceiling, far), xy(wall, 0, far)], direction > 0 ? '#3e494e' : '#4e5555');
    path(ctx, [xy(wall, .35, near), xy(wall, .35, far)], null, '#aa8d4f', 3);
    for (const level of [2, 3.7, 5.4]) {
      path(ctx, [xy(wall, level, near), xy(wall, level, far)], null, 'rgba(208,215,211,.11)');
    }
  }
  path(ctx, [xy(-halfWidth, 0, far), xy(-halfWidth, ceiling, far), xy(halfWidth, ceiling, far), xy(halfWidth, 0, far)], '#7c8888');
  path(ctx, [xy(-1.7, 0, far - .1), xy(-1.7, 3.6, far - .1), xy(1.7, 3.6, far - .1), xy(1.7, 0, far - .1)], '#b0b4a6', '#4d6065', 2);
  path(ctx, [xy(-1.3, 0, far - .12), xy(-1.3, 3.15, far - .12), xy(1.3, 3.15, far - .12), xy(1.3, 0, far - .12)], '#8f9e9d');

  for (const lateral of [-3.6, 3.6]) {
    const edge = Math.sign(lateral) * .07;
    path(ctx, [xy(lateral - edge, 0, near), xy(lateral + edge, 0, near), xy(lateral + edge, 0, far), xy(lateral - edge, 0, far)], '#bf9a45');
  }

  for (let distance = 39; distance >= 3; distance -= 3.6) {
    for (const direction of [-1, 1]) {
      const wall = direction * halfWidth;
      const inner = wall - direction * .21;
      path(ctx, [xy(wall, 0, distance), xy(wall, ceiling, distance), xy(inner, ceiling, distance), xy(inner, 0, distance)], '#29383f');
      path(ctx, [xy(inner, 0, distance), xy(inner, ceiling, distance), xy(inner, ceiling, distance + .33), xy(inner, 0, distance + .33)], '#738182');
    }
    path(ctx, [xy(-halfWidth, ceiling - .26, distance), xy(halfWidth, ceiling - .26, distance)], null, '#303d44', Math.max(2, 88 / distance));
    path(ctx, [xy(-1.92, ceiling - .31, distance), xy(1.92, ceiling - .31, distance)], null, 'rgba(174,203,207,.26)', Math.max(2, 51 / distance));
    path(ctx, [xy(-1.65, ceiling - .36, distance), xy(1.65, ceiling - .36, distance)], null, '#dee9e5', Math.max(1, 27 / distance));
    path(ctx, [xy(-halfWidth, 0, distance), xy(halfWidth, 0, distance)], null, 'rgba(34,43,46,.28)');
    path(ctx, [xy(.05, 0, distance), xy(.05, 0, distance + .83)], null, 'rgba(188,197,187,.64)', Math.max(1, 18 / distance));
  }

  const shift = rear ? -1 : 1;
  for (const [side, depth, top, hue] of [[1, 33, 1.8, 180], [-1, 28, 2.1, 200], [1, 17.5, 2.3, 193], [-1, 12, 1.8, 185], [1, 7.9, 1.45, 198], [-1, 5.8, 1.4, 33]]) {
    fabricator(ctx, xy, side * shift * 4.65, depth, top, hue);
  }

  const glow = ctx.createRadialGradient(width * .51, height * .46, 80, width * .51, height * .46, width * .63);
  glow.addColorStop(0, 'rgba(8,18,24,0)');
  glow.addColorStop(.69, 'rgba(8,18,24,.08)');
  glow.addColorStop(1, 'rgba(7,12,19,.61)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  if (!showOverlay) return;
  ctx.fillStyle = 'rgba(6,13,19,.61)';
  ctx.fillRect(24, 21, 187, 35);
  ctx.fillStyle = '#ecf3f2';
  ctx.font = '600 13px ui-monospace, monospace';
  ctx.fillText(rear ? 'CAM 02  /  REAR' : 'CAM 01  /  FRONT', 37, 43);
  ctx.fillStyle = '#f1b762';
  ctx.fillRect(188, 35, 7, 7);
  ctx.textAlign = 'right';
  ctx.fillText('模拟画面  SIMULATION', width - 22, height - 22);
  ctx.textAlign = 'left';
}
