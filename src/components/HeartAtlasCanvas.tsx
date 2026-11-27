import React, { useEffect, useRef } from 'react';
import {
  AnatomyRegion,
  CardiacMechanics,
  clamp,
  deformHeartPoint,
  hitTestAnatomy,
  lerp,
  Vec2,
} from '../physiology/hemodynamics';

interface HeartAtlasCanvasProps {
  mechanics: CardiacMechanics;
  isDark: boolean;
  showLabels: boolean;
  hoveredRegion: AnatomyRegion | null;
  onHoverRegion: (region: AnatomyRegion | null) => void;
}

type Cmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

// Anatomical geometry on 720x560 coordinate grid (scaled & refined from anatomical proportions)
// Heart silhouette: ~336px wide × ~262px tall (aspect ratio ~1.28 ≈ 13×10 cm)
const EPICARDIUM: Cmd[] = [
  ['M', 222, 186],
  ['C', 176, 192, 150, 224, 150, 264],
  ['C', 150, 294, 166, 314, 182, 324],
  ['C', 192, 360, 222, 396, 268, 416],
  ['C', 316, 436, 378, 446, 426, 446],
  ['C', 456, 446, 476, 428, 486, 398],
  ['C', 504, 352, 498, 296, 470, 250],
  ['C', 460, 236, 466, 218, 462, 198],
  ['C', 454, 178, 424, 170, 388, 173],
  ['C', 350, 176, 304, 178, 266, 181],
  ['C', 248, 182, 234, 184, 222, 186],
  ['Z'],
];

// Right Atrium (OD) — thin wall (~6px), moderate realistic size smaller than RV
const RA_LUMEN: Cmd[] = [
  ['M', 222, 193],
  ['C', 184, 200, 162, 226, 162, 256],
  ['C', 162, 276, 176, 288, 196, 290],
  ['C', 230, 281, 268, 270, 302, 259],
  ['C', 310, 238, 308, 212, 294, 193],
  ['C', 274, 188, 246, 188, 222, 193],
  ['Z'],
];

// Left Atrium (OG) — thin wall (~6px), upper right posterior
const LA_LUMEN: Cmd[] = [
  ['M', 310, 193],
  ['C', 320, 214, 322, 238, 332, 257],
  ['C', 368, 254, 408, 249, 442, 240],
  ['C', 454, 226, 456, 206, 449, 193],
  ['C', 437, 180, 404, 178, 370, 180],
  ['C', 344, 182, 322, 185, 310, 193],
  ['Z'],
];

// Right Ventricle (VD) — thin free wall (~9px), triangular/crescentic, stops short of LV apex
const RV_LUMEN: Cmd[] = [
  ['M', 194, 300],
  ['C', 195, 344, 224, 384, 270, 404],
  ['C', 306, 419, 346, 421, 361, 409],
  ['C', 349, 382, 330, 344, 321, 303],
  ['C', 318, 286, 313, 274, 304, 268],
  ['C', 268, 280, 228, 291, 194, 300],
  ['Z'],
];

// Left Ventricle (VG) — thick muscular wall (~26px, ~3× RV wall!), forms the true apex
const LV_LUMEN: Cmd[] = [
  ['M', 337, 267],
  ['C', 342, 303, 354, 348, 375, 387],
  ['C', 390, 411, 408, 421, 423, 418],
  ['C', 442, 413, 454, 394, 462, 368],
  ['C', 472, 329, 464, 286, 442, 250],
  ['C', 408, 257, 370, 262, 337, 267],
  ['Z'],
];

// Smooth sculpted papillary muscles blending seamlessly out of the ventricular walls
const RV_PAP_ANT: Cmd[] = [
  ['M', 231, 386],
  ['C', 240, 374, 247, 366, 255, 368],
  ['C', 262, 370, 264, 384, 270, 401],
  ['Q', 249, 397, 231, 386],
  ['Z'],
];

const RV_PAP_SEP: Cmd[] = [
  ['M', 336, 372],
  ['C', 328, 364, 318, 358, 314, 363],
  ['C', 311, 368, 324, 383, 346, 394],
  ['Z'],
];

const LV_PAP_POST: Cmd[] = [
  ['M', 378, 392],
  ['C', 386, 376, 391, 366, 398, 368],
  ['C', 405, 370, 407, 389, 411, 414],
  ['Q', 393, 409, 378, 392],
  ['Z'],
];

const LV_PAP_ANT: Cmd[] = [
  ['M', 459, 372],
  ['C', 448, 360, 439, 350, 435, 354],
  ['C', 431, 359, 440, 375, 446, 396],
  ['Q', 454, 385, 459, 372],
  ['Z'],
];

// Soft organic trabeculae carneae ridges inside RV
const RV_TRABECULAE: Cmd[][] = [
  [['M', 216, 366], ['Q', 240, 373, 264, 396]],
  [['M', 256, 396], ['Q', 284, 398, 310, 411]],
  [['M', 294, 409], ['Q', 322, 404, 348, 408]],
  [['M', 202, 339], ['Q', 224, 349, 238, 372]],
];

// Subtle myocardial muscle fiber striations clipped to muscular cross-section
const MYO_FIBERS: Cmd[][] = [
  [['M', 454, 256], ['C', 480, 298, 483, 352, 464, 402], ['C', 454, 424, 438, 436, 412, 436]],
  [['M', 464, 262], ['C', 489, 304, 492, 354, 474, 404], ['C', 462, 432, 442, 441, 416, 441]],
  [['M', 324, 282], ['C', 334, 326, 348, 370, 373, 412]],
  [['M', 331, 280], ['C', 341, 324, 356, 368, 382, 414]],
  [['M', 184, 324], ['C', 198, 364, 234, 400, 294, 422], ['C', 334, 436, 376, 441, 412, 441]],
];

function traceDeformed(
  ctx: CanvasRenderingContext2D,
  cmds: Cmd[],
  st: CardiacMechanics,
  scale = 1
) {
  const pt = (x: number, y: number): Vec2 => {
    if (scale === 0) return { x, y };
    const d = deformHeartPoint(x, y, st);
    return { x: lerp(x, d.x, scale), y: lerp(y, d.y, scale) };
  };

  ctx.beginPath();
  for (const cmd of cmds) {
    if (cmd[0] === 'M') {
      const p = pt(cmd[1], cmd[2]);
      ctx.moveTo(p.x, p.y);
    } else if (cmd[0] === 'L') {
      const p = pt(cmd[1], cmd[2]);
      ctx.lineTo(p.x, p.y);
    } else if (cmd[0] === 'Q') {
      const c = pt(cmd[1], cmd[2]);
      const p = pt(cmd[3], cmd[4]);
      ctx.quadraticCurveTo(c.x, c.y, p.x, p.y);
    } else if (cmd[0] === 'C') {
      const c1 = pt(cmd[1], cmd[2]);
      const c2 = pt(cmd[3], cmd[4]);
      const p = pt(cmd[5], cmd[6]);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y);
    } else if (cmd[0] === 'Z') {
      ctx.closePath();
    }
  }
}

function buildPericardiumCmds(st: CardiacMechanics): Cmd[] {
  const padL = 8 + st.effNorm * 34 + st.shellNorm * 3.5;
  const padInf = 8 + st.effNorm * 30 + st.shellNorm * 3.5;
  const padR = 8 + st.effNorm * 28 + st.shellNorm * 3.5;
  const padAp = 8 + st.effNorm * 32 + st.shellNorm * 3.5;

  return [
    ['M', 218, 170],
    ['C', 166 - padL * 0.65, 182, 140 - padL, 224, 138 - padL, 270],
    ['C', 138 - padL, 326, 178 - padL * 0.55, 398 + padInf * 0.5, 260, 424 + padInf],
    ['C', 322, 444 + padInf, 388, 455 + padInf, 434 + padAp * 0.45, 455 + padAp * 0.85],
    ['C', 476 + padAp * 0.8, 452 + padAp * 0.4, 496 + padR, 408, 506 + padR, 352],
    ['C', 514 + padR, 300, 498 + padR * 0.65, 240, 474 + padR * 0.3, 196],
    ['C', 458, 170, 420, 160, 374, 160],
    ['C', 324, 158, 262, 160, 218, 170],
    ['Z'],
  ];
}

/**
 * Evaluates a cubic Bézier curve at parameter u in [0, 1] for smooth blood streamlines.
 */
function evalCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, u: number): { x: number; y: number; dx: number; dy: number } {
  const m = 1 - u;
  const x = m * m * m * p0.x + 3 * m * m * u * p1.x + 3 * m * u * u * p2.x + u * u * u * p3.x;
  const y = m * m * m * p0.y + 3 * m * m * u * p1.y + 3 * m * u * u * p2.y + u * u * u * p3.y;
  const dx =
    3 * m * m * (p1.x - p0.x) +
    6 * m * u * (p2.x - p1.x) +
    3 * u * u * (p3.x - p2.x);
  const dy =
    3 * m * m * (p1.y - p0.y) +
    6 * m * u * (p2.y - p1.y) +
    3 * u * u * (p3.y - p2.y);
  return { x, y, dx, dy };
}

function drawFlowDroplets(
  ctx: CanvasRenderingContext2D,
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  count: number,
  speed: number,
  t: number,
  color: string,
  alpha: number,
  radius: number,
  spread = 5
) {
  if (alpha < 0.04) return;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const rawU = (i / count + t * speed) % 1;
    const u = rawU < 0 ? rawU + 1 : rawU;
    // Fade smoothly at ends so droplets never pop
    const env = Math.sin(Math.PI * u);
    const pt = evalCubic(p0, p1, p2, p3, u);
    const len = Math.hypot(pt.dx, pt.dy) || 1;
    const nx = -pt.dy / len;
    const ny = pt.dx / len;
    const lateral = Math.sin(i * 2.399 + u * 3.1) * spread;
    const px = pt.x + nx * lateral;
    const py = pt.y + ny * lateral;
    const angle = Math.atan2(pt.dy, pt.dx);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.globalAlpha = alpha * env;
    ctx.fillStyle = color;
    ctx.beginPath();
    // Elongated hydrodynamic teardrop/filament following velocity vector
    ctx.ellipse(0, 0, radius * 2.3, radius * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawHeartAtlas(
  ctx: CanvasRenderingContext2D,
  st: CardiacMechanics,
  isDark: boolean,
  showLabels: boolean,
  hoveredRegion: AnatomyRegion | null
) {
  const W = 720;
  const H = 560;
  ctx.clearRect(0, 0, W, H);

  // Palette tuned for authentic anatomical depth (Netter/Prometheus warmth + modern editorial restraint)
  const pal = isDark
    ? {
        bg: '#0c1220',
        halo: 'rgba(62, 102, 178, 0.09)',
        myoTop: '#ab3d4d',
        myoMid: '#882a39',
        myoBot: '#5c1a26',
        myoEdge: '#d47482',
        myoFiber: 'rgba(255, 205, 212, 0.16)',
        endoRim: 'rgba(255, 225, 228, 0.34)',
        venousDark: '#16294a',
        venousMid: '#24457a',
        venousLight: '#4978bf',
        venousParticle: '#9bc4ff',
        arterialDark: '#541421',
        arterialMid: '#8a2335',
        arterialLight: '#cc495c',
        arterialParticle: '#ffb3bc',
        vesselVenA: '#5482c4',
        vesselVenB: '#254375',
        vesselArtA: '#d96472',
        vesselArtB: '#872936',
        vesselStroke: '#1a2438',
        valveFill: '#efe8e3',
        valveShade: '#c7bab2',
        valveStroke: '#40272d',
        chordae: 'rgba(240, 232, 226, 0.82)',
        periLine: 'rgba(130, 168, 230, 0.65)',
        effA: 'rgba(220, 186, 128, 0.36)',
        effB: 'rgba(190, 146, 86, 0.16)',
        effStroke: 'rgba(226, 194, 142, 0.72)',
        shellBase: '#78879e',
        shellEdge: '#cfd9e8',
        shellCalc: '#edf2f8',
        labelText: '#eef2f8',
        labelSub: '#8c9db8',
        labelPill: 'rgba(15, 23, 40, 0.82)',
        neckBg: 'rgba(17, 25, 42, 0.78)',
        neckBorder: 'rgba(54, 72, 104, 0.8)',
        neckSkin: '#1d2942',
        neckStroke: '#6d82a8',
      }
    : {
        bg: '#ffffff',
        halo: 'rgba(29, 53, 107, 0.035)',
        myoTop: '#b04050',
        myoMid: '#8e2c3b',
        myoBot: '#661d29',
        myoEdge: '#4f1520',
        myoFiber: 'rgba(255, 218, 222, 0.22)',
        endoRim: 'rgba(255, 235, 237, 0.5)',
        venousDark: '#1c3a6b',
        venousMid: '#2e5896',
        venousLight: '#5c89c9',
        venousParticle: '#d8e9ff',
        arterialDark: '#691b29',
        arterialMid: '#a32f42',
        arterialLight: '#d95768',
        arterialParticle: '#ffe0e4',
        vesselVenA: '#6b94cf',
        vesselVenB: '#325a94',
        vesselStroke: '#243a63',
        vesselArtA: '#e06c7a',
        vesselArtB: '#9e3342',
        valveFill: '#faf5f0',
        valveShade: '#dfd3ca',
        valveStroke: '#592932',
        chordae: 'rgba(252, 246, 240, 0.9)',
        periLine: 'rgba(95, 127, 192, 0.65)',
        effA: 'rgba(224, 184, 118, 0.44)',
        effB: 'rgba(202, 152, 82, 0.2)',
        effStroke: 'rgba(176, 126, 56, 0.72)',
        shellBase: '#8896ab',
        shellEdge: '#3e4d66',
        shellCalc: '#f3f5f8',
        labelText: '#131c2e',
        labelSub: '#6b7a96',
        labelPill: 'rgba(255, 255, 255, 0.88)',
        neckBg: 'rgba(248, 250, 253, 0.9)',
        neckBorder: '#dde3ee',
        neckSkin: '#eef2f7',
        neckStroke: '#8d9db8',
      };

  // Clean medical-atlas studio backdrop with soft ambient vignette
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);
  const bgHalo = ctx.createRadialGradient(335, 290, 40, 335, 290, 320);
  bgHalo.addColorStop(0, pal.halo);
  bgHalo.addColorStop(1, 'transparent');
  ctx.fillStyle = bgHalo;
  ctx.fillRect(0, 0, W, H);

  // Subtle anatomical orientation cue (quiet, unobtrusive)
  ctx.save();
  ctx.font = '600 9.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = pal.labelSub;
  ctx.globalAlpha = 0.75;
  ctx.fillText('DROITE', 24, 28);
  ctx.textAlign = 'right';
  ctx.fillText('GAUCHE', 536, 28);
  ctx.restore();

  // Subtle diaphragmatic curve beneath heart
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(46, 488);
  ctx.quadraticCurveTo(295, 456, 558, 492);
  ctx.strokeStyle = isDark ? 'rgba(120, 145, 190, 0.16)' : 'rgba(100, 120, 160, 0.2)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 5]);
  ctx.stroke();
  ctx.restore();

  const venousEngorge = clamp((st.cvpMmHg - 4) / 20, 0, 1);

  // =========================================================================
  // 1. POSTERIOR INFERIOR VENA CAVA (behind pericardial sac & lower RA)
  // =========================================================================
  ctx.save();
  const vciGrad = ctx.createLinearGradient(162, 0, 212, 0);
  vciGrad.addColorStop(0, pal.vesselVenB);
  vciGrad.addColorStop(0.42, pal.vesselVenA);
  vciGrad.addColorStop(1, pal.vesselVenB);
  ctx.fillStyle = vciGrad;
  ctx.strokeStyle = pal.vesselStroke;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(166 - venousEngorge * 3, 474);
  ctx.bezierCurveTo(168 - venousEngorge * 2.5, 434, 172, 398, 176, 352);
  ctx.lineTo(214, 356);
  ctx.bezierCurveTo(212 + venousEngorge * 2.5, 400, 211 + venousEngorge * 3, 436, 212 + venousEngorge * 3, 474);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Subtle venous upward particles in IVC
  drawFlowDroplets(
    ctx,
    { x: 189, y: 466 },
    { x: 190, y: 430 },
    { x: 192, y: 396 },
    { x: 195, y: 362 },
    4,
    lerp(0.55, 0.2, venousEngorge),
    st.t,
    pal.venousParticle,
    0.58,
    2.2,
    4
  );
  ctx.restore();

  // =========================================================================
  // 2. PERICARDIAL SAC, SEROUS EFFUSION FLUID & CALCIFIED CUIRASS
  // =========================================================================
  const periCmds = buildPericardiumCmds(st);
  const periMotion = clamp(1 - 0.72 * st.effNorm - 0.88 * st.shellNorm, 0.1, 0.72);

  ctx.save();
  traceDeformed(ctx, periCmds, st, periMotion);

  if (st.effNorm > 0.02) {
    // Realistic translucent serous-amber pericardial effusion with fluid depth gradient
    const effGrad = ctx.createRadialGradient(310, 320, 90, 310, 330, 250);
    effGrad.addColorStop(0, pal.effB);
    effGrad.addColorStop(0.7, pal.effA);
    effGrad.addColorStop(1, pal.effA);
    ctx.fillStyle = effGrad;
    ctx.globalAlpha = clamp(st.effNorm * 1.15, 0, 1);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.effStroke;
    ctx.lineWidth = 2.0 + st.effNorm * 1.1;
    ctx.stroke();
  } else {
    // Normal delicate translucent serous pericardium
    ctx.fillStyle = isDark ? 'rgba(95, 130, 200, 0.05)' : 'rgba(95, 127, 192, 0.05)';
    ctx.fill();
    ctx.strokeStyle = pal.periLine;
    ctx.lineWidth = 1.5;
    if (st.shellNorm < 0.12) ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Thickened, rigid fibrous-calcific pericardial cuirass (Constriction)
  if (st.shellNorm > 0.04) {
    ctx.save();
    ctx.globalAlpha = clamp(st.shellNorm * 1.1, 0, 1);
    traceDeformed(ctx, periCmds, st, periMotion);
    ctx.strokeStyle = pal.shellBase;
    ctx.lineWidth = 11.5 * st.shellNorm;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = pal.shellEdge;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Irregular chalky-ivory calcific plaques along lateral & diaphragmatic cuirass
    const plaques: Cmd[][] = [
      [['M', 142, 246], ['Q', 136, 286, 155, 320]],
      [['M', 216, 408], ['Q', 284, 444, 368, 455]],
      [['M', 432, 455], ['Q', 488, 434, 506, 368]],
      [['M', 508, 314], ['Q', 502, 270, 484, 228]],
    ];
    ctx.strokeStyle = pal.shellCalc;
    ctx.lineWidth = 4.6 * st.shellNorm;
    ctx.lineCap = 'round';
    ctx.setLineDash([14, 6, 7, 5]);
    for (const pl of plaques) {
      traceDeformed(ctx, pl, st, periMotion);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Subtle inward hydrostatic compression indicators when effusion pressure is high
  if (st.periPressure > 9 && st.mode === 'tamponnade') {
    const pressAlpha = clamp((st.periPressure - 9) / 14, 0, 0.75);
    const radialPairs: [Vec2, Vec2][] = [
      [{ x: 114, y: 254 }, deformHeartPoint(146, 256, st)],
      [{ x: 162, y: 400 }, deformHeartPoint(200, 372, st)],
      [{ x: 292, y: 468 }, deformHeartPoint(292, 424, st)],
      [{ x: 528, y: 372 }, deformHeartPoint(490, 362, st)],
    ];
    ctx.save();
    ctx.globalAlpha = pressAlpha;
    ctx.strokeStyle = pal.effStroke;
    ctx.fillStyle = pal.effStroke;
    ctx.lineWidth = 1.8;
    for (const [from, to] of radialPairs) {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x - Math.cos(ang) * 7, to.y - Math.sin(ang) * 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - Math.cos(ang - 0.45) * 7, to.y - Math.sin(ang - 0.45) * 7);
      ctx.lineTo(to.x - Math.cos(ang + 0.45) * 7, to.y - Math.sin(ang + 0.45) * 7);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();

  // =========================================================================
  // 3. GREAT VESSELS (Layered back-to-front with 3D cylindrical shading)
  // =========================================================================
  // 3A. Descending thoracic aorta shadow behind arch & LA
  ctx.save();
  ctx.fillStyle = pal.vesselArtB;
  ctx.globalAlpha = 0.48;
  ctx.beginPath();
  ctx.moveTo(362, 110);
  ctx.bezierCurveTo(376, 134, 378, 160, 375, 194);
  ctx.lineTo(346, 194);
  ctx.bezierCurveTo(349, 160, 344, 134, 335, 114);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 3B. Right pulmonary artery (passes BEHIND ascending aorta & SVC)
  ctx.save();
  const rpaGrad = ctx.createLinearGradient(0, 124, 0, 158);
  rpaGrad.addColorStop(0, pal.vesselVenB);
  rpaGrad.addColorStop(0.4, pal.vesselVenA);
  rpaGrad.addColorStop(1, pal.vesselVenB);
  ctx.fillStyle = rpaGrad;
  ctx.strokeStyle = pal.vesselStroke;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(328, 124);
  ctx.bezierCurveTo(274, 125, 192, 130, 128, 135);
  ctx.lineTo(122, 157);
  ctx.bezierCurveTo(190, 152, 274, 148, 328, 150);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Right pulmonary lobar bifurcation
  ctx.beginPath();
  ctx.moveTo(130, 136);
  ctx.bezierCurveTo(112, 130, 100, 123, 90, 118);
  ctx.lineTo(86, 130);
  ctx.bezierCurveTo(98, 136, 110, 142, 126, 146);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(126, 146);
  ctx.bezierCurveTo(110, 150, 98, 156, 88, 162);
  ctx.lineTo(94, 173);
  ctx.bezierCurveTo(106, 167, 118, 161, 130, 157);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 3C. Pulmonary Veins (2 right behind SVC/RA, 2 left entering lateral OG)
  ctx.save();
  const pvGrad = ctx.createLinearGradient(0, 180, 0, 232);
  pvGrad.addColorStop(0, pal.vesselArtB);
  pvGrad.addColorStop(0.42, pal.vesselArtA);
  pvGrad.addColorStop(1, pal.vesselArtB);
  ctx.fillStyle = pvGrad;
  ctx.strokeStyle = pal.myoEdge;
  ctx.lineWidth = 1.1;

  // Right pulmonary veins (passing behind SVC toward OG)
  const drawPv = (pts: [number, number, number, number, number, number, number, number]) => {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    ctx.quadraticCurveTo((pts[0] + pts[2]) / 2, (pts[1] + pts[3]) / 2 - 2, pts[2], pts[3]);
    ctx.lineTo(pts[4], pts[5]);
    ctx.quadraticCurveTo((pts[4] + pts[6]) / 2, (pts[5] + pts[7]) / 2 + 2, pts[6], pts[7]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  drawPv([118, 180, 184, 194, 182, 208, 114, 194]);
  drawPv([112, 204, 174, 218, 172, 231, 108, 217]);
  // Left pulmonary veins entering lateral OG
  drawPv([444, 192, 514, 176, 518, 190, 448, 206]);
  drawPv([448, 212, 516, 218, 514, 232, 448, 226]);
  ctx.restore();

  // 3D. Superior Vena Cava (VCS) & brachiocephalic confluence
  ctx.save();
  const svcGrad = ctx.createLinearGradient(178, 0, 232, 0);
  svcGrad.addColorStop(0, pal.vesselVenB);
  svcGrad.addColorStop(0.36, pal.vesselVenA);
  svcGrad.addColorStop(0.68, pal.vesselVenA);
  svcGrad.addColorStop(1, pal.vesselVenB);
  ctx.fillStyle = svcGrad;
  ctx.strokeStyle = pal.vesselStroke;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(166 - venousEngorge * 3, 42);
  ctx.bezierCurveTo(174, 64, 182, 86, 184 - venousEngorge * 3.5, 112);
  ctx.lineTo(183 - venousEngorge * 3.5, 204);
  ctx.lineTo(226, 194);
  ctx.lineTo(226 + venousEngorge * 3, 110);
  ctx.bezierCurveTo(234, 90, 250, 72, 270, 58);
  ctx.lineTo(256, 44);
  ctx.bezierCurveTo(234, 60, 220, 76, 208, 92);
  ctx.bezierCurveTo(199, 73, 193, 54, 186, 38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Flowing venous particles descending SVC into OD
  drawFlowDroplets(
    ctx,
    { x: 204, y: 64 },
    { x: 204, y: 112 },
    { x: 204, y: 158 },
    { x: 206, y: 196 },
    5,
    lerp(0.62, 0.22, venousEngorge),
    st.t,
    pal.venousParticle,
    0.72,
    2.4,
    5
  );
  ctx.restore();

  // 3E. Short Ascending Aorta & Aortic Arch + 3 Supra-Aortic Trunks
  ctx.save();
  const aortaGrad = ctx.createLinearGradient(268, 60, 392, 175);
  aortaGrad.addColorStop(0, pal.vesselArtB);
  aortaGrad.addColorStop(0.35, pal.vesselArtA);
  aortaGrad.addColorStop(0.65, pal.vesselArtA);
  aortaGrad.addColorStop(1, pal.vesselArtB);
  ctx.fillStyle = aortaGrad;
  ctx.strokeStyle = pal.myoEdge;
  ctx.lineWidth = 1.35;

  // 3 supra-aortic trunks (TABC, left common carotid, left subclavian)
  const trunks: [number, number, number, number, number, number, number, number][] = [
    [282, 88, 268, 32, 286, 30, 298, 80],
    [313, 74, 316, 28, 331, 28, 327, 73],
    [343, 80, 362, 30, 376, 35, 358, 88],
  ];
  for (const tr of trunks) {
    ctx.beginPath();
    ctx.moveTo(tr[0], tr[1]);
    ctx.lineTo(tr[2], tr[3]);
    ctx.lineTo(tr[4], tr[5]);
    ctx.lineTo(tr[6], tr[7]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Short ascending aorta curving cleanly into aortic arch
  ctx.beginPath();
  ctx.moveTo(276, 188);
  ctx.bezierCurveTo(271, 152, 271, 120, 283, 96);
  ctx.bezierCurveTo(298, 70, 336, 65, 362, 85);
  ctx.bezierCurveTo(384, 102, 388, 130, 383, 174);
  ctx.lineTo(352, 174);
  ctx.bezierCurveTo(355, 140, 352, 118, 338, 108);
  ctx.bezierCurveTo(324, 98, 309, 104, 304, 120);
  ctx.bezierCurveTo(300, 137, 304, 161, 311, 186);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Specular highlight ribbon along upper aortic arch curvature
  ctx.beginPath();
  ctx.moveTo(286, 132);
  ctx.bezierCurveTo(286, 98, 316, 78, 350, 90);
  ctx.strokeStyle = 'rgba(255, 240, 242, 0.34)';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Systolic arterial blood jet through ascending aorta & arch!
  if (st.ej > 0.05) {
    drawFlowDroplets(
      ctx,
      { x: 294, y: 182 },
      { x: 286, y: 126 },
      { x: 316, y: 80 },
      { x: 368, y: 128 },
      7,
      1.35 * st.lvStrokeFactor,
      st.t,
      pal.arterialParticle,
      clamp(st.ej * (0.45 + 0.55 * st.lvStrokeFactor), 0, 0.95),
      2.2 + 1.4 * st.lvStrokeFactor,
      4
    );
  }
  ctx.restore();

  // 3F. Pulmonary Trunk crossing ANTERIORLY in front of ascending aorta & bifurcating UNDER arch
  ctx.save();
  // Subtle ambient occlusion shadow cast by pulmonary trunk onto ascending aorta behind it
  ctx.shadowColor = 'rgba(10, 18, 36, 0.35)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;

  const tpGrad = ctx.createLinearGradient(298, 120, 480, 170);
  tpGrad.addColorStop(0, pal.vesselVenB);
  tpGrad.addColorStop(0.35, pal.vesselVenA);
  tpGrad.addColorStop(0.75, pal.vesselVenA);
  tpGrad.addColorStop(1, pal.vesselVenB);
  ctx.fillStyle = tpGrad;
  ctx.strokeStyle = pal.vesselStroke;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.moveTo(300, 192);
  ctx.bezierCurveTo(295, 159, 305, 132, 329, 120);
  ctx.bezierCurveTo(353, 108, 386, 111, 429, 123);
  ctx.bezierCurveTo(450, 129, 472, 130, 491, 125);
  ctx.lineTo(493, 142);
  ctx.bezierCurveTo(474, 147, 455, 147, 436, 144);
  ctx.bezierCurveTo(450, 152, 464, 159, 478, 166);
  ctx.lineTo(470, 178);
  ctx.bezierCurveTo(450, 168, 429, 156, 403, 148);
  ctx.bezierCurveTo(376, 140, 353, 140, 341, 152);
  ctx.bezierCurveTo(331, 161, 331, 176, 336, 190);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.stroke();

  // Specular cylindrical ridge on pulmonary trunk
  ctx.beginPath();
  ctx.moveTo(314, 174);
  ctx.bezierCurveTo(316, 144, 342, 124, 412, 130);
  ctx.strokeStyle = 'rgba(220, 236, 255, 0.28)';
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Systolic venous blood jet surging up the pulmonary trunk into pulmonary arteries!
  if (st.ej > 0.05) {
    drawFlowDroplets(
      ctx,
      { x: 318, y: 186 },
      { x: 320, y: 144 },
      { x: 356, y: 124 },
      { x: 468, y: 138 },
      7,
      1.25,
      st.t,
      pal.venousParticle,
      clamp(st.ej * (0.55 + 0.45 * (1 - st.rvCollapse * 0.4)), 0, 0.92),
      2.6,
      4
    );
  }
  ctx.restore();

  // =========================================================================
  // 4. MYOCARDIUM (Rich striated muscular cross-section, ~3× LV/RV wall ratio)
  // =========================================================================
  ctx.save();
  ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(20, 30, 56, 0.16)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;

  traceDeformed(ctx, EPICARDIUM, st, 1);
  const myoGrad = ctx.createLinearGradient(170, 180, 495, 445);
  myoGrad.addColorStop(0, pal.myoTop);
  myoGrad.addColorStop(0.5, pal.myoMid);
  myoGrad.addColorStop(1, pal.myoBot);
  ctx.fillStyle = myoGrad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = pal.myoEdge;
  ctx.lineWidth = 2.0;
  ctx.stroke();

  // Clip organic curved muscle-fiber striations inside the cut myocardium
  ctx.save();
  traceDeformed(ctx, EPICARDIUM, st, 1);
  ctx.clip();
  ctx.strokeStyle = pal.myoFiber;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (const fib of MYO_FIBERS) {
    traceDeformed(ctx, fib, st, 1);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // =========================================================================
  // 5. FOUR SCULPTED CARDIAC CHAMBERS (Deep 3D cavities + inner occlusion)
  // =========================================================================
  const drawChamber = (
    cmds: Cmd[],
    isArterial: boolean,
    center: Vec2
  ) => {
    const cDef = deformHeartPoint(center.x, center.y, st);
    ctx.save();
    traceDeformed(ctx, cmds, st, 1);
    const g = ctx.createRadialGradient(cDef.x - 10, cDef.y - 12, 8, cDef.x, cDef.y, 115);
    if (isArterial) {
      g.addColorStop(0, pal.arterialLight);
      g.addColorStop(0.55, pal.arterialMid);
      g.addColorStop(1, pal.arterialDark);
    } else {
      g.addColorStop(0, pal.venousLight);
      g.addColorStop(0.55, pal.venousMid);
      g.addColorStop(1, pal.venousDark);
    }
    ctx.fillStyle = g;
    ctx.fill();

    // Inner ambient occlusion rim shadow for real recessed cutaway depth
    ctx.save();
    ctx.clip();
    traceDeformed(ctx, cmds, st, 1);
    ctx.strokeStyle = 'rgba(10, 14, 28, 0.42)';
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.restore();

    // Crisp glistening endocardial border separating wall from cavity
    traceDeformed(ctx, cmds, st, 1);
    ctx.strokeStyle = pal.endoRim;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  };

  // Draw all 4 chambers
  drawChamber(RA_LUMEN, false, { x: 226, y: 238 });
  drawChamber(LA_LUMEN, true, { x: 384, y: 218 });
  drawChamber(RV_LUMEN, false, { x: 274, y: 348 });
  drawChamber(LV_LUMEN, true, { x: 406, y: 344 });

  // Subtle fossa ovalis landmark on interatrial septum
  ctx.save();
  const fo = deformHeartPoint(301, 226, st);
  ctx.beginPath();
  ctx.ellipse(fo.x, fo.y, 3.2, 10, 0.1, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 28, 56, 0.28)';
  ctx.fill();
  ctx.restore();

  // Organic rounded RV trabeculae carneae ridges (softly shaded, never tooth-like)
  ctx.save();
  traceDeformed(ctx, RV_LUMEN, st, 1);
  ctx.clip();
  for (const trab of RV_TRABECULAE) {
    // Dark underside shadow
    traceDeformed(ctx, trab, st, 1);
    ctx.strokeStyle = 'rgba(18, 12, 22, 0.42)';
    ctx.lineWidth = 6.2;
    ctx.lineCap = 'round';
    ctx.stroke();
    // Muscular ridge highlight
    traceDeformed(ctx, trab, st, 1);
    ctx.strokeStyle = pal.myoMid;
    ctx.lineWidth = 4.0;
    ctx.stroke();
  }
  ctx.restore();

  // Smooth sculpted papillary muscles (RV & LV)
  const drawPapillary = (cmds: Cmd[]) => {
    ctx.save();
    traceDeformed(ctx, cmds, st, 1);
    ctx.fillStyle = pal.myoMid;
    ctx.fill();
    ctx.strokeStyle = pal.myoEdge;
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
  };
  drawPapillary(RV_PAP_ANT);
  drawPapillary(RV_PAP_SEP);
  drawPapillary(LV_PAP_POST);
  drawPapillary(LV_PAP_ANT);

  // =========================================================================
  // 6. DIASTOLIC BLOOD FLOW STREAMLINES (Through open tricuspid & mitral valves)
  // =========================================================================
  if (st.avOpen > 0.08) {
    // Tricuspid inflow (OD -> VD)
    const r0 = deformHeartPoint(216, 232, st);
    const r1 = deformHeartPoint(238, 266, st);
    const r2 = deformHeartPoint(258, 306, st);
    const r3 = deformHeartPoint(278, 358, st);
    drawFlowDroplets(
      ctx,
      r0,
      r1,
      r2,
      r3,
      6,
      1.05 * (1 - 0.45 * st.rvCollapse),
      st.t,
      pal.venousParticle,
      clamp(st.avOpen * (0.85 - 0.35 * st.rvCollapse), 0, 0.88),
      2.6,
      7
    );

    // Mitral inflow (OG -> VG)
    const l0 = deformHeartPoint(382, 214, st);
    const l1 = deformHeartPoint(388, 254, st);
    const l2 = deformHeartPoint(398, 302, st);
    const l3 = deformHeartPoint(412, 360, st);
    drawFlowDroplets(
      ctx,
      l0,
      l1,
      l2,
      l3,
      6,
      1.12 * st.lvStrokeFactor,
      st.t,
      pal.arterialParticle,
      clamp(st.avOpen * (0.45 + 0.45 * st.lvStrokeFactor), 0, 0.9),
      2.7,
      7
    );
  }

  // Pulmonary venous return droplets into OG
  drawFlowDroplets(
    ctx,
    { x: 506, y: 188 },
    { x: 472, y: 196 },
    { x: 440, y: 204 },
    deformHeartPoint(406, 212, st),
    4,
    0.58,
    st.t,
    pal.arterialParticle,
    0.65,
    2.2,
    4
  );

  // =========================================================================
  // 7. SUPPLE CURVED AV VALVES & SILKY CHORDAE TENDINEAE
  // =========================================================================
  const open = st.avOpen;
  const sysBillow = st.sys;

  // Tricuspid hinges & leaflet tips
  const tLatH = deformHeartPoint(195, 295, st);
  const tSepH = deformHeartPoint(302, 264, st);
  const tCoapt = deformHeartPoint(252, 274 - sysBillow * 9, st);
  const tLatTip = {
    x: lerp(tCoapt.x - 1.5, deformHeartPoint(226, 338, st).x, open),
    y: lerp(tCoapt.y + 1, deformHeartPoint(226, 338, st).y, open),
  };
  const tSepTip = {
    x: lerp(tCoapt.x + 1.5, deformHeartPoint(293, 325, st).x, open),
    y: lerp(tCoapt.y - 1, deformHeartPoint(293, 325, st).y, open),
  };

  // Mitral hinges & leaflet tips (anterior leaflet anatomically longer than posterior!)
  const mSepH = deformHeartPoint(337, 262, st);
  const mLatH = deformHeartPoint(441, 245, st);
  const mCoapt = deformHeartPoint(401, 245 - sysBillow * 10, st);
  const mAntTip = {
    x: lerp(mCoapt.x - 1.5, deformHeartPoint(363, 320, st).x, open),
    y: lerp(mCoapt.y + 1, deformHeartPoint(363, 320, st).y, open),
  };
  const mPostTip = {
    x: lerp(mCoapt.x + 1.5, deformHeartPoint(430, 298, st).x, open),
    y: lerp(mCoapt.y - 0.5, deformHeartPoint(430, 298, st).y, open),
  };

  // Papillary apex anchors (deformed with exact same continuous field!)
  const rvPA = deformHeartPoint(255, 369, st);
  const rvPS = deformHeartPoint(314, 364, st);
  const lvPP = deformHeartPoint(398, 369, st);
  const lvPA = deformHeartPoint(435, 355, st);

  // Draw silky curved chordae tendineae
  ctx.save();
  ctx.strokeStyle = pal.chordae;
  ctx.lineWidth = 1.15;
  ctx.lineCap = 'round';
  const drawChord = (a: Vec2, b: Vec2, bend: number) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo((a.x + b.x) * 0.5 + bend, (a.y + b.y) * 0.5, b.x, b.y);
    ctx.stroke();
  };
  const midPt = (a: Vec2, b: Vec2, f = 0.65): Vec2 => ({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) });
  drawChord(tLatTip, rvPA, -3);
  drawChord(midPt(tLatH, tLatTip), rvPA, -5);
  drawChord(tSepTip, rvPS, 2);
  drawChord(midPt(tSepH, tSepTip), rvPS, 4);
  drawChord(tSepTip, rvPA, 1);
  drawChord(mAntTip, lvPP, -3);
  drawChord(midPt(mSepH, mAntTip), lvPP, -5);
  drawChord(mAntTip, lvPA, 2);
  drawChord(mPostTip, lvPA, 3);
  drawChord(midPt(mLatH, mPostTip), lvPA, 5);
  drawChord(mPostTip, lvPP, 2);
  ctx.restore();

  // Draw organic curved translucent valve leaflets
  const drawLeaflet = (h: Vec2, tip: Vec2, ctrlOffset: Vec2, thickness: number) => {
    const c = { x: (h.x + tip.x) * 0.5 + ctrlOffset.x, y: (h.y + tip.y) * 0.5 + ctrlOffset.y };
    const nx = -(tip.y - h.y);
    const ny = tip.x - h.x;
    const len = Math.hypot(nx, ny) || 1;
    const ux = (nx / len) * thickness;
    const uy = (ny / len) * thickness;

    ctx.save();
    const g = ctx.createLinearGradient(h.x, h.y, tip.x, tip.y);
    g.addColorStop(0, pal.valveShade);
    g.addColorStop(1, pal.valveFill);
    ctx.fillStyle = g;
    ctx.strokeStyle = pal.valveStroke;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(h.x + ux, h.y + uy);
    ctx.quadraticCurveTo(c.x + ux * 0.5, c.y + uy * 0.5, tip.x, tip.y);
    ctx.quadraticCurveTo(c.x - ux * 0.5, c.y - uy * 0.5, h.x - ux, h.y - uy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  drawLeaflet(tLatH, tLatTip, { x: lerp(-5, 9, open), y: lerp(-8 * (0.4 + sysBillow), 4, open) }, 3.4);
  drawLeaflet(tSepH, tSepTip, { x: lerp(4, -7, open), y: lerp(-8 * (0.4 + sysBillow), 3, open) }, 3.1);
  drawLeaflet(mSepH, mAntTip, { x: lerp(-3, 12, open), y: lerp(-9 * (0.4 + sysBillow), 5, open) }, 3.6);
  drawLeaflet(mLatH, mPostTip, { x: lerp(4, -7, open), y: lerp(-8 * (0.4 + sysBillow), 3, open) }, 3.1);

  // =========================================================================
  // 8. SUBTLE SEPTAL SHIFT VISUAL CUE (Only when inspiratory bounce is active)
  // =========================================================================
  if (st.septalShift > 0.32) {
    const a0 = deformHeartPoint(318, 336, st);
    const a1 = deformHeartPoint(354 + st.septalShift * 14, 330, st);
    const ang = Math.atan2(a1.y - a0.y, a1.x - a0.x);
    ctx.save();
    ctx.globalAlpha = clamp((st.septalShift - 0.32) * 1.5, 0, 0.92);
    ctx.strokeStyle = '#ffdede';
    ctx.fillStyle = '#ffdede';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a0.x, a0.y);
    ctx.lineTo(a1.x - Math.cos(ang) * 7, a1.y - Math.sin(ang) * 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(a1.x, a1.y);
    ctx.lineTo(a1.x - Math.cos(ang - 0.48) * 8, a1.y - Math.sin(ang - 0.48) * 8);
    ctx.lineTo(a1.x - Math.cos(ang + 0.48) * 8, a1.y - Math.sin(ang + 0.48) * 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // 9. MINIMALIST JUGULAR VEIN INDICATOR (Top-Right, 45° Neck Profile)
  // =========================================================================
  ctx.save();
  const mx = 556;
  const my = 18;
  const mw = 146;
  const mh = 152;
  ctx.fillStyle = pal.neckBg;
  ctx.strokeStyle = pal.neckBorder;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(mx, my, mw, mh, 14);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(mx, my, mw, mh, 14);
  ctx.clip();

  // Subtle neck & jaw side profile
  ctx.fillStyle = pal.neckSkin;
  ctx.strokeStyle = pal.neckStroke;
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(676, 46);
  ctx.bezierCurveTo(664, 54, 654, 64, 644, 74);
  ctx.bezierCurveTo(634, 82, 628, 90, 624, 102);
  ctx.bezierCurveTo(620, 118, 608, 134, 592, 146);
  ctx.lineTo(558, 158);
  ctx.lineTo(558, 174);
  ctx.lineTo(706, 174);
  ctx.lineTo(706, 46);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Jugular vein column (base at clavicle -> jaw angle)
  const jBase = { x: 598, y: 146 };
  const jTop = { x: 638, y: 74 };
  const jFill = {
    x: lerp(jBase.x, jTop.x, st.jvpHeight),
    y: lerp(jBase.y, jTop.y, st.jvpHeight),
  };

  // Faint empty upper lumen
  ctx.strokeStyle = pal.neckBorder;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(jBase.x, jBase.y);
  ctx.lineTo(jTop.x, jTop.y);
  ctx.stroke();

  // Engorged venous column
  const jW = lerp(3.8, 9.4, st.jvpHeight);
  ctx.strokeStyle = pal.vesselVenB;
  ctx.lineWidth = jW;
  ctx.beginPath();
  ctx.moveTo(jBase.x, jBase.y);
  ctx.lineTo(jFill.x, jFill.y);
  ctx.stroke();
  ctx.strokeStyle = pal.vesselVenA;
  ctx.lineWidth = jW * 0.45;
  ctx.beginPath();
  ctx.moveTo(jBase.x, jBase.y);
  ctx.lineTo(jFill.x, jFill.y);
  ctx.stroke();

  // Meniscus bead
  ctx.fillStyle = pal.venousParticle;
  ctx.strokeStyle = pal.vesselVenB;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(jFill.x, jFill.y, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Kussmaul inspiratory rise indicator
  if (st.kussmaulActive && st.insp > 0.2) {
    ctx.save();
    ctx.globalAlpha = clamp(st.insp * 1.15, 0, 1);
    ctx.strokeStyle = pal.arterialLight;
    ctx.fillStyle = pal.arterialLight;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(656, 118);
    ctx.lineTo(656, 88);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(656, 82);
    ctx.lineTo(652, 91);
    ctx.lineTo(660, 91);
    ctx.closePath();
    ctx.fill();
    ctx.font = '700 8.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Kussmaul', 642, 132);
    ctx.restore();
  }

  // Quiet header inside medallion
  ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = pal.labelText;
  ctx.fillText('Veine jugulaire', mx + 12, my + 20);
  ctx.font = '500 9.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = pal.labelSub;
  ctx.fillText(`PVC ${st.cvpMmHg} mmHg`, mx + 12, my + 34);
  ctx.restore();
  ctx.restore();

  // =========================================================================
  // 10. HOVER HIGHLIGHT RING (Interactive anatomical discovery)
  // =========================================================================
  if (hoveredRegion) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(hoveredRegion.center.x, hoveredRegion.center.y, hoveredRegion.radius * 0.72, 0, Math.PI * 2);
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.72)' : 'rgba(29, 53, 107, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }

  // =========================================================================
  // 11. OPTIONAL MINIMAL ANATOMICAL LABELS (Clean toggle — OFF or crisp!)
  // =========================================================================
  if (showLabels) {
    const drawPin = (text: string, p: Vec2) => {
      ctx.save();
      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      const w = ctx.measureText(text).width + 12;
      ctx.fillStyle = pal.labelPill;
      ctx.beginPath();
      ctx.roundRect(p.x - w / 2, p.y - 10, w, 20, 6);
      ctx.fill();
      ctx.fillStyle = pal.labelText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, p.x, p.y);
      ctx.restore();
    };

    drawPin('VCS', { x: 162, y: 108 });
    drawPin('Aorte', { x: 398, y: 80 });
    drawPin('TP', { x: 404, y: 158 });
    drawPin('OD', deformHeartPoint(226, 236, st));
    drawPin('OG', deformHeartPoint(384, 214, st));
    drawPin('VD', deformHeartPoint(274, 344, st));
    drawPin('VG', deformHeartPoint(408, 342, st));
    drawPin('SIV', deformHeartPoint(355, 386, st));
  }
}

export const HeartAtlasCanvas: React.FC<HeartAtlasCanvasProps> = ({
  mechanics,
  isDark,
  showLabels,
  hoveredRegion,
  onHoverRegion,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const logicalW = 720;
    const logicalH = 560;
    if (canvas.width !== logicalW * dpr || canvas.height !== logicalH * dpr) {
      canvas.width = logicalW * dpr;
      canvas.height = logicalH * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    drawHeartAtlas(ctx, mechanics, isDark, showLabels, hoveredRegion);
    ctx.restore();
  }, [mechanics, isDark, showLabels, hoveredRegion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 720;
    const y = ((e.clientY - rect.top) / rect.height) * 560;
    const hit = hitTestAnatomy(x, y, mechanics);
    if (hit?.id !== hoveredRegion?.id) {
      onHoverRegion(hit);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => onHoverRegion(null)}
      aria-label="Coupe frontale réaliste animée du cœur montrant la tamponnade et la constriction péricardique"
      role="img"
      data-testid="heart-atlas-canvas"
      data-mode={mechanics.mode}
      data-phase={mechanics.sys > 0.35 ? 'systole' : 'diastole'}
      data-resp={mechanics.isInspiration ? 'inspiration' : 'expiration'}
      className="block h-auto w-full cursor-crosshair select-none"
      style={{ aspectRatio: '720 / 560' }}
    />
  );
};
