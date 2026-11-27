import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCardiacMechanics,
  deformHeartPoint,
  effusionVolumeToPressure,
  getDynamicInsight,
  hitTestAnatomy,
  sampleLiveTrace,
} from './hemodynamics';

test('pericardial pressure-volume J-curve stays low initially then spikes steeply', () => {
  const p0 = effusionVolumeToPressure(0);
  const p120 = effusionVolumeToPressure(120);
  const p280 = effusionVolumeToPressure(280);
  const p420 = effusionVolumeToPressure(420);

  assert.ok(p0 < 2, `0 mL pressure should be <2 mmHg, got ${p0}`);
  assert.ok(p120 < 4.5, `120 mL should stay on flat reserve limb, got ${p120}`);
  assert.ok(p280 > 7 && p420 > 20, `High volumes must hit steep limb: p280=${p280}, p420=${p420}`);
  // Slope in steep limb must be much greater than flat limb
  assert.ok(p420 - p280 > (p120 - p0) * 3);
});

test('tamponade collapses RV/RA in diastole and bows septum into LV on inspiration', () => {
  const normal = computeCardiacMechanics(0.56 * (60 / 70), {
    mode: 'normal',
    effusionMl: 0,
    stiffness: 0,
    breathMode: 'inspiration',
  });
  // At 400 mL, HR ~ 126 bpm => period ~ 0.476s => t = 0.28s is mid-diastole (beatPhase ~ 0.59)
  const tamp = computeCardiacMechanics(0.28, {
    mode: 'tamponnade',
    effusionMl: 400,
    stiffness: 0,
    breathMode: 'inspiration',
  });

  assert.ok(tamp.rvCollapse > 0.75, `Expected diastolic RV collapse, got ${tamp.rvCollapse}`);
  assert.ok(tamp.septalShift > normal.septalShift + 0.5, 'Expected inspiratory septal shift');
  assert.ok(tamp.pulsusParadoxusMmHg > 12, 'Expected pulsus paradoxus > 10 mmHg');

  const rvNorm = deformHeartPoint(232, 386, normal);
  const rvTamp = deformHeartPoint(232, 386, tamp);
  assert.ok(rvTamp.y < rvNorm.y - 10, 'RV free wall must invaginate upward/inward');

  const sepNorm = deformHeartPoint(342, 350, normal);
  const sepTamp = deformHeartPoint(342, 350, tamp);
  assert.ok(sepTamp.x > sepNorm.x + 10, 'Septum must bow rightward toward LV');
});

test('constriction elevates JVP paradoxically on inspiration (Kussmaul sign)', () => {
  const insp = computeCardiacMechanics(0.6, {
    mode: 'constriction',
    effusionMl: 0,
    stiffness: 0.95,
    breathMode: 'inspiration',
  });
  const exp = computeCardiacMechanics(0.6, {
    mode: 'constriction',
    effusionMl: 0,
    stiffness: 0.95,
    breathMode: 'expiration',
  });

  assert.equal(insp.kussmaulActive, true);
  assert.ok(insp.cvpMmHg > exp.cvpMmHg + 3, 'Kussmaul sign must raise CVP during inspiration');
});

test('anatomy hit-testing identifies LV and tamponade arterial trace detects pulsus paradoxus', () => {
  const st = computeCardiacMechanics(0.5, {
    mode: 'normal',
    effusionMl: 0,
    stiffness: 0,
    breathMode: 'expiration',
  });
  const lvHit = hitTestAnatomy(412, 348, st);
  assert.equal(lvHit?.id, 'vg');

  const tampParams = {
    mode: 'tamponnade' as const,
    effusionMl: 400,
    stiffness: 0,
    breathMode: 'inspiration' as const,
  };
  const tampSt = computeCardiacMechanics(0.28, tampParams);
  const trace = sampleLiveTrace('arterial', tampParams, tampSt);
  assert.equal(trace.series.length, 1);
  assert.ok(trace.title.includes('Pouls paradoxal'));

  const insight = getDynamicInsight(tampParams, tampSt);
  assert.ok(insight.headline.includes('Bascule septale'));
});
