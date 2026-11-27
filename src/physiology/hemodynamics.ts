export type PathologyMode = 'normal' | 'tamponnade' | 'constriction';
export type BreathMode = 'auto' | 'inspiration' | 'expiration';
export type TraceMode = 'pressure' | 'arterial';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SimulationParams {
  mode: PathologyMode;
  /** Effusion volume in mL (0..450) — active in tamponnade */
  effusionMl: number;
  /** Pericardial stiffness/calcification (0..1) — active in constriction */
  stiffness: number;
  breathMode: BreathMode;
}

export interface CardiacMechanics {
  t: number;
  mode: PathologyMode;
  /** Intrapericardial pressure in mmHg (0..26) */
  periPressure: number;
  /** Effective effusion normalized 0..1 */
  effNorm: number;
  /** Effective calcified shell stiffness normalized 0..1 */
  shellNorm: number;
  /** Heart rate (bpm) — reflex tachycardia in tamponade */
  hr: number;
  /** Systolic & diastolic arterial blood pressure (mmHg) */
  sbp: number;
  dbp: number;
  /** Inspiratory SBP drop (mmHg); >10 = pulsus paradoxus */
  pulsusParadoxusMmHg: number;
  /** Right atrial / central venous pressure (mmHg) */
  cvpMmHg: number;
  /** Cardiac phase scalars */
  beatPhase: number;
  sys: number;
  atrialSys: number;
  avOpen: number;
  ej: number;
  /** Respiratory scalars */
  respPhase: number;
  insp: number;
  isInspiration: boolean;
  /** Structural deformation drivers */
  raCollapse: number;
  rvCollapse: number;
  septalShift: number;
  shellArrest: number;
  lvStrokeFactor: number;
  /** Jugular venous column 0..1 and Kussmaul rise flag */
  jvpHeight: number;
  kussmaulActive: boolean;
}

export interface AnatomyRegion {
  id: string;
  name: string;
  role: string;
  center: Vec2;
  radius: number;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Real physiological J-shaped pericardial pressure-volume curve.
 * Below ~160 mL, pericardial reserve absorbs fluid with minimal pressure rise.
 * Past ~220 mL, the inextensible fibrous pericardium hits its steep vertical limb,
 * rapidly exceeding right atrial/ventricular diastolic pressures (tamponade).
 */
export function effusionVolumeToPressure(ml: number): number {
  const v = clamp(ml, 0, 450);
  // Steep exponential reserve-exhaustion curve: ~1 mmHg at 0, ~4 at 150, ~12 at 260, ~24 at 420
  const reserve = 0.8 + 0.015 * v;
  const steep = 23.5 * Math.pow(Math.max(0, (v - 110) / 340), 2.65);
  return clamp(reserve + steep, 0.8, 26);
}

/**
 * Computes live cardiac, respiratory, and hemodynamic mechanics.
 */
export function computeCardiacMechanics(
  t: number,
  params: SimulationParams
): CardiacMechanics {
  const effNorm = params.mode === 'tamponnade' ? clamp(params.effusionMl / 450, 0, 1) : 0;
  const shellNorm = params.mode === 'constriction' ? clamp(params.stiffness, 0, 1) : 0;

  const periPressure =
    params.mode === 'tamponnade'
      ? effusionVolumeToPressure(params.effusionMl)
      : params.mode === 'constriction'
        ? 1.5 + shellNorm * 19.5
        : 1.0;

  // Compression severity (0..1) — driven by true pressure, not raw volume!
  const tampSeverity =
    params.mode === 'tamponnade' ? smoothstep(5.5, 22, periPressure) : 0;
  const consSeverity =
    params.mode === 'constriction' ? smoothstep(0.15, 0.95, shellNorm) : 0;
  const totalConstraint = Math.max(tampSeverity, consSeverity);

  // Reflex sympathetic tachycardia rises as stroke volume falls
  const hr = Math.round(70 + tampSeverity * 56 + consSeverity * 22);
  const period = 60 / hr;
  const beatPhase = (((t / period) % 1) + 1) % 1;

  // Ventricular systole [0.00..0.36]
  let sys = 0;
  if (beatPhase < 0.36) {
    const u = beatPhase / 0.36;
    sys = Math.sin(Math.PI * Math.pow(u, 0.82));
  } else if (beatPhase < 0.43) {
    sys = 0.06 * (1 - smoothstep(0.36, 0.43, beatPhase));
  }

  // Semilunar systolic ejection pulse [0.05..0.34]
  let ej = 0;
  if (beatPhase > 0.05 && beatPhase < 0.34) {
    const u = (beatPhase - 0.05) / 0.29;
    ej = Math.sin(Math.PI * Math.pow(u, 0.74));
  }

  // Atrial kick [0.83..0.98]
  let atrialSys = 0;
  if (beatPhase > 0.83 && beatPhase < 0.99) {
    atrialSys = Math.sin(Math.PI * ((beatPhase - 0.83) / 0.16));
  }

  // AV valve opening (M-shaped E + A diastolic wave)
  // In constriction, mid-late diastolic opening is abruptly truncated (dip-plateau)
  let avOpen = 0;
  if (beatPhase >= 0.37 && beatPhase <= 0.98) {
    const rise = smoothstep(0.37, 0.44, beatPhase);
    const fall = 1 - smoothstep(0.92, 0.99, beatPhase);
    const eWave = Math.exp(-Math.pow((beatPhase - 0.52) / 0.13, 2));
    const aWave = (0.64 - 0.32 * consSeverity) * Math.exp(-Math.pow((beatPhase - 0.89) / 0.08, 2));
    const diastasisFloor = lerp(0.42, 0.14, consSeverity);
    avOpen = clamp(rise * fall * (diastasisFloor + (1 - diastasisFloor) * Math.max(eWave, aWave)), 0, 1);
  }

  // Respiratory phase (4.6s cycle, or user-held inspiration/expiration)
  const respPeriod = 4.6;
  const respPhase = (((t / respPeriod) % 1) + 1) % 1;
  let insp = 0;
  if (params.breathMode === 'inspiration') {
    insp = 1;
  } else if (params.breathMode === 'expiration') {
    insp = 0;
  } else {
    insp = respPhase < 0.44 ? Math.sin((Math.PI * respPhase) / 0.44) : 0;
  }
  const isInspiration = insp > 0.25;

  // Diastolic RA/RV collapse in tamponade:
  // RA collapses first (lower pressure, peaks late diastole / early systole)
  // RV free wall collapses in early/mid diastole once periPressure > ~10 mmHg
  const raThresh = smoothstep(6, 17, periPressure) * (params.mode === 'tamponnade' ? 1 : 0);
  const rvThresh = smoothstep(10, 21, periPressure) * (params.mode === 'tamponnade' ? 1 : 0);

  const raWindow =
    beatPhase > 0.82
      ? smoothstep(0.82, 0.96, beatPhase)
      : beatPhase < 0.22
        ? 1 - smoothstep(0.06, 0.22, beatPhase)
        : 0.28;
  const rvWindow =
    beatPhase >= 0.38 && beatPhase <= 0.85
      ? Math.sin(Math.PI * ((beatPhase - 0.38) / 0.47))
      : 0.16;

  const raCollapse = clamp(raThresh * (0.3 + 0.7 * raWindow), 0, 1);
  const rvCollapse = clamp(rvThresh * (0.24 + 0.76 * rvWindow), 0, 1);

  // Abrupt mid-diastolic filling stop in constriction
  const shellArrest =
    consSeverity *
    (beatPhase > 0.53 && beatPhase < 0.96 ? smoothstep(0.53, 0.62, beatPhase) : 0.22);

  // Ventricular interdependence: inspiratory septal shift toward LV!
  const diaFactor = 0.42 + 0.58 * (1 - sys);
  const septalShift =
    insp * (0.05 + 0.94 * totalConstraint) * diaFactor -
    (1 - insp) * 0.07 * totalConstraint;

  // Hemodynamic numbers (pedagogically accurate)
  const pulsusParadoxusMmHg = Math.round(
    4 + tampSeverity * 22 + consSeverity * 10
  );
  const baseSbp = Math.round(122 - tampSeverity * 38 - consSeverity * 14);
  const sbp = Math.round(baseSbp - insp * pulsusParadoxusMmHg);
  const dbp = Math.round(76 - tampSeverity * 16 - consSeverity * 8 - insp * pulsusParadoxusMmHg * 0.3);

  const lvStrokeFactor = clamp(
    1 - tampSeverity * 0.42 - consSeverity * 0.22 - insp * (tampSeverity * 0.22 + consSeverity * 0.14),
    0.34,
    1
  );

  // Jugular venous pressure & Kussmaul sign
  const kussmaulActive = consSeverity > 0.45;
  const baseCvp = 4 + tampSeverity * 18 + consSeverity * 16;
  const cvpResp = kussmaulActive
    ? insp * 5.5 * consSeverity
    : -insp * 2.2 * (1 - 0.7 * tampSeverity);
  const cvpMmHg = Math.round(clamp(baseCvp + cvpResp, 2, 26));
  const jvpHeight = clamp((cvpMmHg - 2) / 24 + 0.03 * atrialSys, 0.1, 0.96);

  return {
    t,
    mode: params.mode,
    periPressure,
    effNorm,
    shellNorm,
    hr,
    sbp,
    dbp,
    pulsusParadoxusMmHg,
    cvpMmHg,
    beatPhase,
    sys,
    atrialSys,
    avOpen,
    ej,
    respPhase,
    insp,
    isInspiration,
    raCollapse,
    rvCollapse,
    septalShift,
    shellArrest,
    lvStrokeFactor,
    jvpHeight,
    kussmaulActive,
  };
}

/**
 * Smooth Gaussian kernel for C^infinity continuous tissue deformation.
 */
function gauss2D(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return Math.exp(-(dx * dx + dy * dy));
}

/**
 * Continuous 2D deformation field on the 720×560 anatomical coordinate space.
 * Patient's RIGHT is on the LEFT of the canvas; LV forms the apex down-right.
 * Heart silhouette: ~336px wide × ~262px tall (aspect ratio 1.28 ≈ 13×10 cm).
 */
export function deformHeartPoint(x: number, y: number, st: CardiacMechanics): Vec2 {
  let dx = 0;
  let dy = 0;

  const lvCenter = { x: 408, y: 348 };
  const rvCenter = { x: 274, y: 356 };
  const raCenter = { x: 218, y: 244 };
  const laCenter = { x: 378, y: 222 };

  const lvMask = gauss2D(x, y, lvCenter.x, lvCenter.y, 110, 112);
  const rvMask = gauss2D(x, y, rvCenter.x, rvCenter.y, 110, 96);
  const ventMask = clamp(lvMask + rvMask * 0.85, 0, 1);

  // 1. Ventricular contraction (systole) & damped relaxation (effusion/shell)
  const diaExpand = (1 - st.sys) * (1 - 0.45 * st.effNorm - 0.62 * st.shellArrest);
  const radial = st.sys * (0.12 * st.lvStrokeFactor + 0.03) - diaExpand * 0.026;

  dx += (lvCenter.x - x) * radial * lvMask * 0.85;
  dy += (lvCenter.y - y) * radial * lvMask * 0.85;
  dx += (rvCenter.x - x) * radial * rvMask * 0.72;
  dy += (rvCenter.y - y) * radial * rvMask * 0.72;

  // Longitudinal AV-ring descent toward apex during systole
  const avMask = gauss2D(x, y, 318, 266, 155, 58);
  dx += st.sys * 6.0 * avMask * st.lvStrokeFactor;
  dy += st.sys * 9.5 * avMask * st.lvStrokeFactor;

  // Gentle "swinging heart" oscillation in large effusion
  if (st.effNorm > 0.45) {
    const heartMask = gauss2D(x, y, 345, 360, 175, 130);
    const swing = Math.sin(st.beatPhase * Math.PI * 2) * (st.effNorm - 0.45) * 6.5;
    dx += swing * heartMask;
  }

  // 2. Atrial systole / passive venous filling
  const raMask = gauss2D(x, y, raCenter.x, raCenter.y, 76, 62);
  const laMask = gauss2D(x, y, laCenter.x, laCenter.y, 76, 54);
  const atrialStrain = st.atrialSys * 0.085 - st.sys * 0.038;
  dx += (raCenter.x - x) * atrialStrain * raMask;
  dy += (raCenter.y - y) * atrialStrain * raMask;
  dx += (laCenter.x - x) * atrialStrain * laMask;
  dy += (laCenter.y - y) * atrialStrain * laMask;

  // 3. Tamponade diastolic collapse of RA lateral wall (pushes inward)
  if (st.raCollapse > 0.01) {
    const raWall = gauss2D(x, y, 168, 246, 42, 54);
    dx += st.raCollapse * 25.0 * raWall;
    dy += st.raCollapse * 4.0 * raWall;
  }

  // 4. Tamponade diastolic collapse of RV anterior-inferior free wall (invaginates!)
  if (st.rvCollapse > 0.01) {
    const rvWall = gauss2D(x, y, 232, 386, 74, 50);
    dx += st.rvCollapse * 18.5 * rvWall;
    dy -= st.rvCollapse * 24.5 * rvWall;
  }

  // 5. Concentric external compression under high intrapericardial pressure
  if (st.effNorm > 0.05 || st.shellNorm > 0.05) {
    const squeeze = st.effNorm * 0.058 + st.shellNorm * 0.042;
    dx += (324 - x) * squeeze * ventMask;
    dy += (316 - y) * squeeze * ventMask;
  }

  // 6. Ventricular interdependence: Inspiratory Septal Shift (SIV bows rightward into LV!)
  if (Math.abs(st.septalShift) > 0.005) {
    const s1 = gauss2D(x, y, 330, 304, 34, 42);
    const s2 = gauss2D(x, y, 342, 350, 38, 50);
    const s3 = gauss2D(x, y, 364, 396, 30, 36);
    const sWeight = clamp(s1 * 0.72 + s2 * 1.0 + s3 * 0.55, 0, 1.15);
    dx += st.septalShift * 26.5 * sWeight;
    dy -= st.septalShift * 5.5 * sWeight;
  }

  // Anchor superior great vessels gently so roots stay continuous
  const rootAnchor = smoothstep(140, 200, y);
  return {
    x: x + dx * rootAnchor,
    y: y + dy * rootAnchor,
  };
}

/**
 * Interactive anatomical regions for subtle hover discovery (no clutter on screen).
 */
export function getAnatomyRegions(st: CardiacMechanics): AnatomyRegion[] {
  return [
    {
      id: 'vg',
      name: 'Ventricule gauche (VG)',
      role: 'Paroi musculaire épaisse (~3× le VD) qui forme la pointe et éjecte le sang dans l’aorte.',
      center: deformHeartPoint(412, 348, st),
      radius: 44,
    },
    {
      id: 'vd',
      name: 'Ventricule droit (VD)',
      role:
        st.rvCollapse > 0.35
          ? 'Paroi fine à basse pression : s’affaisse en diastole dès que la pression péricardique le dépasse.'
          : 'Paroi fine (~3× plus fine que le VG), propulse le sang veineux vers le tronc pulmonaire.',
      center: deformHeartPoint(272, 356, st),
      radius: 44,
    },
    {
      id: 'siv',
      name: 'Septum interventriculaire',
      role:
        st.septalShift > 0.35
          ? 'Bascule vers le VG à l’inspiration (interdépendance ventriculaire), réduisant le volume d’éjection.'
          : 'Cloison musculaire épaisse séparant VD et VG, normalement bombée vers la droite.',
      center: deformHeartPoint(344, 352, st),
      radius: 26,
    },
    {
      id: 'od',
      name: 'Oreillette droite (OD)',
      role:
        st.raCollapse > 0.35
          ? 'Première cavité comprimée en tamponnade (paroi très fine, pressions les plus basses).'
          : 'Reçoit le retour veineux des veines caves supérieure et inférieure.',
      center: deformHeartPoint(222, 242, st),
      radius: 38,
    },
    {
      id: 'og',
      name: 'Oreillette gauche (OG)',
      role: 'Reçoit le sang oxygéné des quatre veines pulmonaires et remplit le VG via la valve mitrale.',
      center: deformHeartPoint(382, 222, st),
      radius: 36,
    },
    {
      id: 'mitrale',
      name: 'Valve mitrale et cordages',
      role: 'Deux feuillets souples reliés aux piliers du VG : s’ouvrent en diastole, se ferment net en systole.',
      center: deformHeartPoint(392, 274, st),
      radius: 24,
    },
    {
      id: 'tricuspide',
      name: 'Valve tricuspide',
      role: 'Sépare l’OD du VD ; ses cordages s’amarrent sur les piliers du ventricule droit.',
      center: deformHeartPoint(252, 294, st),
      radius: 24,
    },
    {
      id: 'aorte',
      name: 'Aorte ascendante et crosse',
      role: 'Émerge en arrière du tronc pulmonaire et distribue le sang oxygéné vers la circulation systémique.',
      center: { x: 326, y: 102 },
      radius: 34,
    },
    {
      id: 'tp',
      name: 'Tronc pulmonaire',
      role: 'Croise l’aorte en avant puis bifurque sous la crosse vers les deux poumons.',
      center: { x: 368, y: 146 },
      radius: 30,
    },
    {
      id: 'vcs',
      name: 'Veine cave supérieure (VCS)',
      role:
        st.cvpMmHg > 12
          ? 'Distendue par l’obstacle au remplissage droit, reflétant la turgescence jugulaire.'
          : 'Ramène le sang veineux de la tête et des membres supérieurs dans l’oreillette droite.',
      center: { x: 204, y: 120 },
      radius: 28,
    },
    {
      id: 'pericarde',
      name:
        st.mode === 'constriction'
          ? 'Coque péricardique calcifiée'
          : st.effNorm > 0.2
            ? 'Épanchement péricardique sous tension'
            : 'Sac péricardique normal',
      role:
        st.mode === 'constriction'
          ? 'Enveloppe fibreuse et rigide qui bloque brutalement la fin du remplissage diastolique.'
          : st.effNorm > 0.2
            ? `Pression intrapéricardique ≈ ${Math.round(st.periPressure)} mmHg dans un sac peu extensible.`
            : 'Enveloppe fine et souple glissant librement autour du myocarde.',
      center: deformHeartPoint(144 - st.effNorm * 24, 330, st),
      radius: 46,
    },
  ];
}

export function hitTestAnatomy(x: number, y: number, st: CardiacMechanics): AnatomyRegion | null {
  const regions = getAnatomyRegions(st);
  let best: AnatomyRegion | null = null;
  let bestDist = Infinity;
  for (const r of regions) {
    const d = Math.hypot(x - r.center.x, y - r.center.y);
    if (d <= r.radius && d < bestDist) {
      best = r;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Live hemodynamic oscilloscope waveform sampler.
 */
export interface TraceSample {
  x: number;
  y: number;
}

export interface LiveTraceData {
  title: string;
  keyMetric: string;
  yMin: number;
  yMax: number;
  ticks: number[];
  inspBands: { x0: number; x1: number }[];
  series: { id: string; label: string; color: string; dashed?: boolean; points: TraceSample[] }[];
}

export function sampleLiveTrace(
  traceMode: TraceMode,
  params: SimulationParams,
  st: CardiacMechanics,
  samples = 150
): LiveTraceData {
  const windowSec = 5.6;
  const period = 60 / clamp(st.hr, 50, 150);
  const respPeriod = 4.6;

  const getInspAt = (ts: number): number => {
    if (params.breathMode === 'inspiration') return 1;
    if (params.breathMode === 'expiration') return 0;
    const rp = (((ts / respPeriod) % 1) + 1) % 1;
    return rp < 0.44 ? Math.sin((Math.PI * rp) / 0.44) : 0;
  };

  const inspBands: { x0: number; x1: number }[] = [];
  let inBand = false;
  let startX = 0;
  for (let i = 0; i <= samples; i++) {
    const frac = i / samples;
    const ts = st.t - windowSec * (1 - frac);
    const active = getInspAt(ts) > 0.25;
    if (active && !inBand) {
      inBand = true;
      startX = frac;
    } else if (!active && inBand) {
      inBand = false;
      inspBands.push({ x0: startX, x1: frac });
    }
  }
  if (inBand) inspBands.push({ x0: startX, x1: 1 });

  const buildSeries = (fn: (bp: number, insp: number) => number): TraceSample[] => {
    const pts: TraceSample[] = [];
    for (let i = 0; i <= samples; i++) {
      const x = i / samples;
      const ts = st.t - windowSec * (1 - x);
      const bp = (((ts / period) % 1) + 1) % 1;
      pts.push({ x, y: fn(bp, getInspAt(ts)) });
    }
    return pts;
  };

  // Arterial pulse waveform (shows Pulsus Paradoxus dramatically in Tamponade)
  if (traceMode === 'arterial') {
    const tampSev = params.mode === 'tamponnade' ? smoothstep(5.5, 22, st.periPressure) : 0;
    const consSev = params.mode === 'constriction' ? smoothstep(0.15, 0.95, st.shellNorm) : 0;
    const baseSys = 122 - tampSev * 38 - consSev * 14;
    const baseDia = 76 - tampSev * 16 - consSev * 8;
    const drop = 4 + tampSev * 22 + consSev * 10;

    const pa = buildSeries((bp, insp) => {
      const sbp = baseSys - insp * drop;
      const dbp = baseDia - insp * drop * 0.3;
      if (bp < 0.12) return dbp + (sbp - dbp) * Math.sin((Math.PI * 0.5 * bp) / 0.12);
      if (bp < 0.34) {
        const u = (bp - 0.12) / 0.22;
        const notch = Math.exp(-Math.pow((bp - 0.31) / 0.025, 2)) * 4;
        return sbp - (sbp - dbp) * 0.55 * u - notch;
      }
      const u = (bp - 0.34) / 0.66;
      const bounce = Math.exp(-Math.pow((bp - 0.38) / 0.04, 2)) * 4;
      return dbp + (sbp - dbp) * 0.45 * Math.pow(1 - u, 1.35) + bounce;
    });

    return {
      title: drop > 10 ? 'Pouls paradoxal (pression artérielle)' : 'Pression artérielle systémique',
      keyMetric: `ΔPAS insp. −${Math.round(drop)} mmHg`,
      yMin: 40,
      yMax: 138,
      ticks: [50, 90, 130],
      inspBands,
      series: [{ id: 'pa', label: 'Aorte', color: 'var(--arterial)', points: pa }],
    };
  }

  // Constriction: ventricular Dip-and-Plateau (signe de la racine carrée)
  if (params.mode === 'constriction') {
    const eqP = 4 + st.shellNorm * 18;
    const rv = buildSeries((bp, insp) => {
      const peak = 28 + st.shellNorm * 14 + insp * 6 * st.shellNorm;
      if (bp < 0.34) return eqP + (peak - eqP) * Math.sin(Math.PI * Math.pow(bp / 0.34, 0.85));
      if (bp < 0.44) {
        const u = (bp - 0.34) / 0.1;
        return lerp(eqP, 2, Math.sin(Math.PI * u) * st.shellNorm);
      }
      const u = (bp - 0.44) / 0.56;
      return lerp(2.5, eqP, smoothstep(0, 0.2, u));
    });

    const lv = buildSeries((bp, insp) => {
      const peak = 114 - insp * 12 * st.shellNorm;
      if (bp < 0.34) return eqP + (peak - eqP) * Math.sin(Math.PI * Math.pow(bp / 0.34, 0.85));
      if (bp < 0.44) {
        const u = (bp - 0.34) / 0.1;
        return lerp(eqP, 3.5, Math.sin(Math.PI * u) * st.shellNorm);
      }
      const u = (bp - 0.44) / 0.56;
      return lerp(3.5, eqP + 1, smoothstep(0, 0.2, u));
    });

    return {
      title: st.shellNorm > 0.35 ? 'Courbes VG / VD — Dip-plateau' : 'Pressions ventriculaires',
      keyMetric:
        st.shellNorm > 0.35
          ? `Égalisation ≈ ${Math.round(eqP)} mmHg`
          : 'Remplissage diastolique libre',
      yMin: 0,
      yMax: 124,
      ticks: [0, 20, 60, 110],
      inspBands,
      series: [
        { id: 'vg', label: 'VG', color: 'var(--arterial)', points: lv },
        { id: 'vd', label: 'VD', color: 'var(--venous)', points: rv },
      ],
    };
  }

  // Normal / Tamponnade: RV pressure vs Intrapericardial pressure equalization
  const pPeri = st.periPressure;
  const rv = buildSeries((bp, insp) => {
    const dia = Math.max(3, pPeri + 0.6);
    const peak = 26 + st.effNorm * 11 + insp * 3;
    if (bp < 0.34) return dia + (peak - dia) * Math.sin(Math.PI * (bp / 0.34));
    return dia + 0.9 * Math.sin(((bp - 0.34) / 0.66) * Math.PI);
  });
  const peri = buildSeries((_bp, insp) => clamp(pPeri - insp * 1.2, 0.5, 28));

  return {
    title:
      pPeri > 10
        ? 'Égalisation pression VD / péricarde'
        : 'Pression ventriculaire droite et péricardique',
    keyMetric: `P. péricarde ${Math.round(pPeri)} mmHg`,
    yMin: 0,
    yMax: 42,
    ticks: [0, 15, 30],
    inspBands,
    series: [
      { id: 'vd', label: 'VD', color: 'var(--venous)', points: rv },
      { id: 'peri', label: 'Péricarde', color: 'var(--arterial)', dashed: true, points: peri },
    ],
  };
}

/**
 * Generates a concise, clinically sharp 1–2 sentence insight matching the exact live state.
 */
export function getDynamicInsight(params: SimulationParams, st: CardiacMechanics): {
  headline: string;
  body: string;
} {
  if (params.mode === 'normal') {
    if (st.isInspiration) {
      return {
        headline: 'Inspiration physiologique',
        body: 'La dépression thoracique aspire le sang vers le cœur droit ; le péricarde souple accompagne le remplissage sans déplacer le septum.',
      };
    }
    return {
      headline: 'Remplissage diastolique libre',
      body: 'Les valves tricuspide et mitrale s’ouvrent largement en diastole. Le VG, trois fois plus épais que le VD, éjecte librement dans l’aorte.',
    };
  }

  if (params.mode === 'tamponnade') {
    if (params.effusionMl < 140) {
      return {
        headline: 'Épanchement compensé',
        body: 'La réserve de compliance du péricarde absorbe encore le liquide. La pression reste basse et les cavités droites ne sont pas comprimées.',
      };
    }
    if (params.effusionMl < 250) {
      return {
        headline: 'Seuil de compression droit',
        body: 'Le sac fibreux devient inextensible : la pression monte vite et commence à comprimer l’oreillette droite en fin de diastole.',
      };
    }
    if (st.isInspiration) {
      return {
        headline: 'Bascule septale et pouls paradoxal',
        body: 'Dans ce sac saturé, le retour veineux inspiratoire repousse le septum dans le VG : l’éjection aortique chute immédiatement (> 10 mmHg).',
      };
    }
    return {
      headline: 'Tamponnade — collapsus droit',
      body: 'La pression du liquide dépasse celle des cavités droites : l’OD et la paroi fine du VD s’affaissent en diastole, bloquant le retour veineux.',
    };
  }

  // Constriction
  if (params.stiffness < 0.3) {
    return {
      headline: 'Péricarde encore souple',
      body: 'Augmente la rigidité pour observer la transformation fibreuse et calcifiée du péricarde autour du myocarde.',
    };
  }
  if (st.isInspiration) {
    return {
      headline: 'Ressaut septal et signe de Kussmaul',
      body: 'La coque isole le cœur de la dépression thoracique : le septum bascule vers le VG et les veines jugulaires gonflent à l’inspiration.',
    };
  }
  return {
    headline: 'Adiastolie en dip-plateau',
    body: 'Le sang entre vite en tout début de diastole puis bute net contre la cuirasse calcifiée, égalisant les pressions diastoliques VG et VD.',
  };
}
