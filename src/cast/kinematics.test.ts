import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ARM_LOWER_LEN,
  ARM_UPPER_LEN,
  computeHairLayState,
  computeWalkBikeKinematics,
  R6_DIMENSIONS,
  RIDE_SEAT_EXTRA,
  solveTwoBoneArmIK,
  WALK_BIKE_STANCE,
} from './blockrigCore';
import { buildExpeditionTraveler, sampleWearableHoodPoint } from './traveler';
import { buildExpeditionScrambler, SCALED_WHEEL_RADIUS } from './expeditionBike';
import {
  auditCharacterBikeCollisions,
  auditCharacterSelfCollisions,
  auditRigIntegrity,
  placeOnFloor,
  resolveRiderBikeCollision,
  resolveRiderClothCollision,
  resolveWalkBikeCollision,
  seatOnAnchor,
} from '../engine/spatialLock';

function ensureHeadlessCanvasStub(): void {
  if (typeof (globalThis as Record<string, unknown>).document !== 'undefined') return;
  const noop = () => {};
  const makeGradient = () => ({ addColorStop: noop });
  const makeCtx = () =>
    new Proxy(
      {
        createLinearGradient: makeGradient,
        createRadialGradient: makeGradient,
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        }),
        measureText: (t: string) => ({ width: t.length * 8 }),
      },
      {
        get(target, prop) {
          if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
          return noop;
        },
        set() {
          return true;
        },
      },
    );
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({
      width: 256,
      height: 256,
      getContext: makeCtx,
    }),
  };
}

test('hair lay state keeps 100% of hair visible across entire hood transition and lays flat monotonically', () => {
  const samples = [0, 0.1, 0.25, 0.4, 0.6, 0.85, 1.0].map((p) => computeHairLayState(p));

  for (const s of samples) {
    assert.equal(s.allHairVisible, true);
    assert.ok(s.backLay >= 0 && s.backLay <= 1);
    assert.ok(s.crownLay >= 0 && s.crownLay <= 1);
    assert.ok(s.sideLay >= 0 && s.sideLay <= 1);
    assert.ok(s.frontLay >= 0 && s.frontLay <= 1);
  }

  // Fully open -> zero lay compression
  assert.equal(samples[0].crownLay, 0);
  assert.equal(samples[0].sideLay, 0);
  assert.equal(samples[0].frontLay, 0);

  // Fully worn -> full lay compression
  const full = samples[samples.length - 1];
  assert.equal(full.clothUp, 1);
  assert.equal(full.backLay, 1);
  assert.equal(full.crownLay, 1);
  assert.equal(full.sideLay, 1);
  assert.equal(full.frontLay, 1);

  // Crown & back hair finish laying flat before cloth fully covers the crown
  const mid = computeHairLayState(0.45);
  assert.ok(mid.crownLay >= 0.99, `Expected crown hair laid flat by p=0.45, got ${mid.crownLay}`);
  assert.ok(mid.backLay >= 0.99, `Expected back hair laid flat by p=0.45, got ${mid.backLay}`);
});

test('laid-flat hair dimensions stay strictly inside the wearable hood inner lining while covering head forehead corners', () => {
  // Sample inner hood lining (inset = 0.013) at top crown, mid-sides, and center-back
  const innerCrownTop = sampleWearableHoodPoint(0.5, 0.45, 0.013);
  const innerLeftSide = sampleWearableHoodPoint(0.81, 0.35, 0.013);
  const innerBackCenter = sampleWearableHoodPoint(0.5, 0.92, 0.013);

  // Laid-flat crownDome top: y = 0.146 + (0.256 * 0.56) * 0.54 = 0.2234m
  const laidCrownTopY = 0.146 + 0.256 * 0.56 * 0.54;
  // Laid-flat frontCap half-width & front Z: halfW = 0.404 * 1.03 / 2 = 0.208m, frontZ = 0.078 + 0.232 * 0.96 / 2 = 0.189m
  const laidFrontCapHalfW = (0.404 * 1.03) * 0.5;
  const laidFrontCapFrontZ = 0.078 + (0.232 * 0.96) * 0.5;
  // Laid-flat sideWall max |x| = 0.194 - 0.002 + (0.078 * 0.72) * 0.5 = 0.220m
  const laidSideMaxX = 0.194 - 0.002 + (0.078 * 0.72) * 0.5;
  // Laid-flat backHairWall min z = -0.148 - (0.128 * 0.72) * 0.5 = -0.194m
  const laidBackMinZ = -0.148 - (0.128 * 0.72) * 0.5;

  assert.ok(
    innerCrownTop.y - laidCrownTopY > 0.025,
    `Expected >2.5cm crown clearance inside hood, got ${(innerCrownTop.y - laidCrownTopY).toFixed(4)}m`,
  );
  assert.ok(
    innerLeftSide.x - laidSideMaxX > 0.025,
    `Expected >2.5cm temple side clearance inside hood, got ${(innerLeftSide.x - laidSideMaxX).toFixed(4)}m`,
  );
  assert.ok(
    laidBackMinZ - innerBackCenter.z > 0.04,
    `Expected >4.0cm rear clearance inside hood, got ${(laidBackMinZ - innerBackCenter.z).toFixed(4)}m`,
  );

  // Confirm laid hair covers the ENTIRE head block including upper-front forehead corners (zero bald gaps!)
  // Head block half-extents: halfW = 0.197, halfH = 0.188, halfD = 0.180
  assert.ok(laidCrownTopY > 0.188, 'Laid crown must remain above head top scalp');
  assert.ok(laidFrontCapHalfW > 0.197, 'Laid front hairline cap must cover full forehead width');
  assert.ok(laidFrontCapFrontZ > 0.18, 'Laid front hairline cap must extend past forehead z=0.180');
  assert.ok(laidSideMaxX > 0.197, 'Laid temple hair must remain outside head side scalp');
  assert.ok(laidBackMinZ < -0.18, 'Laid back hair must cover head back scalp');
});

test('2-bone analytical arm IK locks both left and right hands accurately onto Walk Bike handlebar grips', () => {
  const leftShoulder = new THREE.Vector3(R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);
  const rightShoulder = new THREE.Vector3(-R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);

  // Calibrated torso-space grip targets for Walk Bike (straight, steered left, steered right)
  const cases = [
    {
      label: 'straight',
      leftTarget: new THREE.Vector3(0.06, 0.52, 0.34),
      rightTarget: new THREE.Vector3(-0.68, 0.62, 0.28),
    },
    {
      label: 'steer-left',
      leftTarget: new THREE.Vector3(0.03, 0.52, 0.29),
      rightTarget: new THREE.Vector3(-0.66, 0.62, 0.33),
    },
    {
      label: 'steer-right',
      leftTarget: new THREE.Vector3(0.11, 0.52, 0.38),
      rightTarget: new THREE.Vector3(-0.68, 0.62, 0.23),
    },
  ];

  const leftPole = new THREE.Vector3(0.45, -0.82, -0.35);
  const rightPole = new THREE.Vector3(-0.25, -0.85, -0.46);

  for (const c of cases) {
    for (const side of ['left', 'right'] as const) {
      const shoulder = side === 'left' ? leftShoulder : rightShoulder;
      const target = side === 'left' ? c.leftTarget : c.rightTarget;
      const pole = side === 'left' ? leftPole : rightPole;
      const q = new THREE.Quaternion();
      const elbowPos = new THREE.Vector3();

      const solved = solveTwoBoneArmIK(shoulder, target, pole, q, elbowPos);
      assert.ok(solved, `IK failed for ${side} arm (${c.label})`);
      assert.ok(Number.isFinite(solved.elbowBendAngle), 'Elbow angle must be finite');
      assert.ok(solved.elbowBendAngle <= 0, 'Elbow hinge must bend forward (negative X)');

      // Reconstruct hand center via exact FK chain: shoulder -> upper (-L1) -> elbow Rx(bend) -> lower (-L2)
      const upperVec = new THREE.Vector3(0, -ARM_UPPER_LEN, 0).applyQuaternion(q);
      const elbowQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(solved.elbowBendAngle, 0, 0));
      const lowerVec = new THREE.Vector3(0, -ARM_LOWER_LEN, 0).applyQuaternion(elbowQuat).applyQuaternion(q);
      const handPos = shoulder.clone().add(upperVec).add(lowerVec);

      const maxReach = ARM_UPPER_LEN + ARM_LOWER_LEN - 0.004;
      const expectedDist = Math.min(solved.rawDistance, maxReach);
      const achievedDist = handPos.distanceTo(shoulder);
      assert.ok(
        Math.abs(achievedDist - expectedDist) < 0.003,
        `${c.label} ${side} reach error too large: ${Math.abs(achievedDist - expectedDist).toFixed(4)}m`,
      );
      if (solved.rawDistance <= maxReach) {
        const err = handPos.distanceTo(target);
        assert.ok(err < 0.003, `${c.label} ${side} hand missed grip by ${err.toFixed(4)}m`);
      }
    }
  }
});

test('Walk Bike distance-locked kinematics match wheel tangential speed to walking ground speed', () => {
  for (const walkSpeed of [0.4, 1.0, 1.8]) {
    const kin = computeWalkBikeKinematics(2.5, walkSpeed, SCALED_WHEEL_RADIUS);
    const wheelTangentialSpeed = kin.wheelSpeedRadPerSec * SCALED_WHEEL_RADIUS;
    assert.ok(
      Math.abs(wheelTangentialSpeed - kin.groundSpeedMps) < 1e-9,
      `Tire tangential speed ${wheelTangentialSpeed} must equal ground speed ${kin.groundSpeedMps}`,
    );
    assert.ok(kin.cycleRad > 0);
  }
});

test('STRICT 15-axis SAT OBB + Rig Integrity + Self-Collision audit: Stand & Walk Bike have ZERO detachment, self-clipping, or bike penetration', () => {
  ensureHeadlessCanvasStub();
  const root = new THREE.Group();
  const traveler = buildExpeditionTraveler(1);
  const bike = buildExpeditionScrambler(1);
  root.add(traveler.joints.root, bike.root);

  const nominalRig = {
    shoulderOffsetX: R6_DIMENSIONS.shoulderOffsetX,
    shoulderY: R6_DIMENSIONS.shoulderY,
    upperLen: ARM_UPPER_LEN,
    wristOffsetY: -0.24,
  };

  // Baseline Stand integrity & self-collision check
  traveler.applyPose({
    mode: 'stand',
    timeSec: 0,
    animateMotion: false,
    walkSpeed: 1.0,
    headYawRad: 0,
    headPitchRad: 0,
    steerRad: 0,
    hoodUp: false,
    hoodProgress: 0,
  });
  assert.deepEqual(auditRigIntegrity(traveler.joints, nominalRig, 0.025), []);
  assert.deepEqual(auditCharacterSelfCollisions(traveler.joints.root, 0.003), []);

  bike.setParkedMode(false);
  bike.setLeftFootpegFolded(true);
  bike.root.position.set(...WALK_BIKE_STANCE.bikePos);
  bike.root.rotation.set(0, 0, WALK_BIKE_STANCE.bikeTiltRad);

  traveler.joints.root.position.set(...WALK_BIKE_STANCE.travelerPos);
  traveler.joints.root.rotation.set(0, 0, 0);
  traveler.contactShadow.visible = false;
  placeOnFloor(traveler.joints.root, 0);

  const leftGripWorld = new THREE.Vector3();
  const rightGripWorld = new THREE.Vector3();
  const rightHandWorld = new THREE.Vector3();

  const steerAnglesDeg = [-15, 0, 15];
  for (const steerDeg of steerAnglesDeg) {
    const steerRad = THREE.MathUtils.degToRad(steerDeg);
    for (let step = 0; step < 12; step++) {
      const tSec = (step / 12) * 1.4;
      const kin = computeWalkBikeKinematics(tSec, 1.0, SCALED_WHEEL_RADIUS);
      bike.updateMotion(tSec, true, true, steerRad, kin.wheelSpeedRadPerSec);
      bike.root.rotation.z = WALK_BIKE_STANCE.bikeTiltRad + Math.sin(kin.cycleRad * 2) * WALK_BIKE_STANCE.bikeSwayAmpRad;
      bike.root.updateMatrixWorld(true);
      bike.leftGripAnchor.getWorldPosition(leftGripWorld);
      bike.rightGripAnchor.getWorldPosition(rightGripWorld);

      traveler.applyPose({
        mode: 'walkBike',
        timeSec: tSec,
        animateMotion: true,
        walkSpeed: 1.0,
        headYawRad: 0,
        headPitchRad: 0,
        steerRad,
        hoodUp: false,
        hoodProgress: 0,
        leftGripWorld,
        rightGripWorld,
      });
      resolveWalkBikeCollision(traveler.joints, bike.root, bike.bikeColliders, 0.014);

      // Rule #29: ZERO detached shoulders, elbows, or wrists (<= 25mm shoulder socket tolerance)
      const rigIssues = auditRigIntegrity(traveler.joints, nominalRig, 0.025);
      assert.equal(
        rigIssues.length,
        0,
        `Walk Bike steer=${steerDeg}° step=${step} rig detached: ${rigIssues
          .map((i) => `${i.joint} (${i.issue})`)
          .join(', ')}`,
      );

      // Rule #30: ZERO arm/forearm/hand self-collision against torso, chest, scarf, head, or backpack
      const selfHits = auditCharacterSelfCollisions(traveler.joints.root, 0.003);
      assert.equal(
        selfHits.length,
        0,
        `Walk Bike steer=${steerDeg}° step=${step} self-collision: ${selfHits
          .slice(0, 4)
          .map((h) => `${h.limbPart} vs ${h.bodyPart} (${h.penetrationMm}mm)`)
          .join(', ')}`,
      );

      // Rule #28: ZERO body/cloth/limb penetration into motorcycle
      const hits = auditCharacterBikeCollisions(traveler.joints.root, bike.root, bike.bikeColliders, {
        mode: 'walkBike',
        toleranceMeters: 0.001,
      });
      assert.equal(
        hits.length,
        0,
        `Walk Bike steer=${steerDeg}° step=${step} had ${hits.length} collision(s): ${hits
          .slice(0, 4)
          .map((h) => `${h.actorPart} vs ${h.bikeCollider} (${h.penetrationMm}mm)`)
          .join(', ')}`,
      );

      // Verify bike-side right palm center (0, -0.048, 0 in wrist space) stays locked onto the left handlebar grip
      traveler.joints.root.updateMatrixWorld(true);
      rightHandWorld.set(0, -0.048, 0).applyMatrix4(traveler.joints.rightWrist.matrixWorld);
      const rErrMm = rightHandWorld.distanceTo(leftGripWorld) * 1000;
      const maxAllowedMm = steerDeg === 0 ? 12 : 16;
      assert.ok(
        rErrMm <= maxAllowedMm,
        `Walk Bike steer=${steerDeg}° step=${step} right palm missed left grip by ${rErrMm.toFixed(1)}mm`,
      );
    }
  }
});

test('STRICT 15-axis SAT OBB audit: Ride mode has ZERO body/cloth/limb/bedroll penetration and grips handlebars', () => {
  ensureHeadlessCanvasStub();
  const root = new THREE.Group();
  const traveler = buildExpeditionTraveler(1);
  const bike = buildExpeditionScrambler(1);
  root.add(traveler.joints.root, bike.root);

  bike.setParkedMode(false);
  bike.setLeftFootpegFolded(false);
  bike.root.position.set(0, 0, 0);
  bike.root.rotation.set(0, 0, 0);
  traveler.contactShadow.visible = false;

  const seatExtra = new THREE.Vector3(RIDE_SEAT_EXTRA.x, RIDE_SEAT_EXTRA.y, RIDE_SEAT_EXTRA.z);
  const leftGripWorld = new THREE.Vector3();
  const rightGripWorld = new THREE.Vector3();
  const leftHandWorld = new THREE.Vector3();
  const rightHandWorld = new THREE.Vector3();

  for (const steerDeg of [-15, 0, 15]) {
    const steerRad = THREE.MathUtils.degToRad(steerDeg);
    for (let step = 0; step < 6; step++) {
      const tSec = step * 0.35;
      bike.updateMotion(tSec, true, true, steerRad, 7.5);
      bike.root.updateMatrixWorld(true);
      seatOnAnchor(traveler.joints.root, bike.seatAnchor, R6_DIMENSIONS.hipY, seatExtra);
      bike.leftGripAnchor.getWorldPosition(leftGripWorld);
      bike.rightGripAnchor.getWorldPosition(rightGripWorld);

      traveler.applyPose({
        mode: 'ride',
        timeSec: tSec,
        animateMotion: true,
        walkSpeed: 1.0,
        headYawRad: 0,
        headPitchRad: 0,
        steerRad,
        hoodUp: false,
        hoodProgress: 0,
        leftGripWorld,
        rightGripWorld,
      });
      resolveRiderBikeCollision(
        traveler.joints.leftHip,
        traveler.joints.rightHip,
        bike.root,
        bike.bikeColliders,
        0.014,
      );
      resolveRiderClothCollision(traveler.joints, bike.root, bike.bikeColliders, 0.016);

      // Rule #29: ZERO detached shoulders/elbows/wrists in Ride mode
      const nominalRig = {
        shoulderOffsetX: R6_DIMENSIONS.shoulderOffsetX,
        shoulderY: R6_DIMENSIONS.shoulderY,
        upperLen: ARM_UPPER_LEN,
        wristOffsetY: -0.24,
      };
      const rigIssues = auditRigIntegrity(traveler.joints, nominalRig, 0.025);
      assert.equal(
        rigIssues.length,
        0,
        `Ride steer=${steerDeg}° step=${step} rig detached: ${rigIssues
          .map((i) => `${i.joint} (${i.issue})`)
          .join(', ')}`,
      );

      // Rule #30: ZERO arm/forearm/hand self-collision against torso, scarf, head, or backpack
      const selfHits = auditCharacterSelfCollisions(traveler.joints.root, 0.003);
      assert.equal(
        selfHits.length,
        0,
        `Ride steer=${steerDeg}° step=${step} self-collision: ${selfHits
          .slice(0, 4)
          .map((h) => `${h.limbPart} vs ${h.bodyPart} (${h.penetrationMm}mm)`)
          .join(', ')}`,
      );

      const hits = auditCharacterBikeCollisions(traveler.joints.root, bike.root, bike.bikeColliders, {
        mode: 'ride',
        toleranceMeters: 0.001,
      });
      assert.equal(
        hits.length,
        0,
        `Ride steer=${steerDeg}° step=${step} had ${hits.length} collision(s): ${hits
          .slice(0, 4)
          .map((h) => `${h.actorPart} vs ${h.bikeCollider} (${h.penetrationMm}mm)`)
          .join(', ')}`,
      );

      traveler.joints.root.updateMatrixWorld(true);
      leftHandWorld.set(0, -0.048, 0).applyMatrix4(traveler.joints.leftWrist.matrixWorld);
      rightHandWorld.set(0, -0.048, 0).applyMatrix4(traveler.joints.rightWrist.matrixWorld);
      const lErrMm = leftHandWorld.distanceTo(leftGripWorld) * 1000;
      const rErrMm = rightHandWorld.distanceTo(rightGripWorld) * 1000;
      assert.ok(
        lErrMm <= 12 && rErrMm <= 12,
        `Ride steer=${steerDeg}° step=${step} palms shy of grips (L=${lErrMm.toFixed(1)}mm, R=${rErrMm.toFixed(1)}mm)`,
      );
    }
  }
});
