import * as THREE from 'three';
import { MaterialSlotId, PoseMode } from '../types/studio';
import { FaceTextureController } from '../engine/materials';

/**
 * BlockRig-style Motor6D joint hierarchy for a classic 6-part R6 character.
 * Includes articulated thin-shell coat skirts (Rule #14), 2-segment muffler cloth chains,
 * and secondary hair pivots (Rule #15) — all strictly parented inside torso/head (Rule #4).
 */
export interface R6Joints {
  root: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftArm: THREE.Group;
  leftElbow: THREE.Group;
  leftWrist: THREE.Group;
  rightShoulder: THREE.Group;
  rightArm: THREE.Group;
  rightElbow: THREE.Group;
  rightWrist: THREE.Group;
  leftHip: THREE.Group;
  leftLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightLeg: THREE.Group;
  rightKnee: THREE.Group;
  pelvisBridge: THREE.Mesh;
  leftSkirt: THREE.Group;
  rightSkirt: THREE.Group;
  backSkirt: THREE.Group;
  leftSideSkirt: THREE.Group;
  rightSideSkirt: THREE.Group;
  scarfLeftUpper: THREE.Group;
  scarfLeftLower: THREE.Group;
  scarfRightUpper: THREE.Group;
  scarfRightLower: THREE.Group;
  hairAhoge: THREE.Group;
  hairBangs: THREE.Group;
  hairSideLeft: THREE.Group;
  hairSideRight: THREE.Group;
  backpack: THREE.Group;
  lanternPivot: THREE.Group;
}

export interface R6RigDimensions {
  totalHeight: number;
  hipY: number;
  torsoHeight: number;
  shoulderY: number;
  shoulderOffsetX: number;
  neckY: number;
  legLength: number;
  hipOffsetX: number;
}

export const R6_DIMENSIONS: R6RigDimensions = {
  totalHeight: 1.72,
  hipY: 0.66,
  torsoHeight: 0.58,
  shoulderY: 0.52,
  shoulderOffsetX: 0.355,
  neckY: 0.58,
  legLength: 0.66,
  hipOffsetX: 0.132,
};

export type HoodAnimDir = 'idle' | 'on' | 'off';

export interface HairLayState {
  clothUp: number;
  downHoodAmount: number;
  neckGussetAmount: number;
  backLay: number;
  crownLay: number;
  sideLay: number;
  frontLay: number;
  /** Always true: every hair mesh remains visible and physically lays flat under the hood (zero baldness!) */
  allHairVisible: true;
}

export interface WalkBikeKinematics {
  groundSpeedMps: number;
  strideLength: number;
  cycleRad: number;
  wheelSpeedRadPerSec: number;
}

export const WALK_BIKE_BASE_SPEED_MPS = 0.96;
export const WALK_BIKE_STRIDE_LENGTH = 0.62;

/**
 * Single source of truth for strict 0mm-collision, 0mm-detachment, 0mm-self-collision
 * Walk Bike & Ride placement (Rules #28, #29 & #30).
 * Shared identically by StudioEngine and automated 15-axis SAT OBB tests!
 */
export const WALK_BIKE_STANCE = {
  bikePos: [-0.45, 0.004, 0] as const,
  bikeTiltRad: -0.04,
  bikeSwayAmpRad: 0.005,
  travelerPos: [0.46, 0, -0.03] as const,
} as const;

export const RIDE_SEAT_EXTRA = {
  x: 0,
  y: 0.182,
  z: -0.122,
} as const;

export interface R6PoseInputs {
  mode: PoseMode;
  timeSec: number;
  animateMotion: boolean;
  walkSpeed: number;
  headYawRad: number;
  headPitchRad: number;
  steerRad: number;
  hoodUp?: boolean;
  /** 0 = hood fully down, 1 = hood fully up */
  hoodProgress?: number;
  /** 0..1 normalized playback clock during an active put-on or open-off animation */
  hoodAnimPhase?: number;
  hoodAnimDir?: HoodAnimDir;
  /** World-space handlebar grip anchors for dual-hand IK during walkBike mode */
  leftGripWorld?: THREE.Vector3;
  rightGripWorld?: THREE.Vector3;
}

export interface R6RigInstance {
  joints: R6Joints;
  face: FaceTextureController;
  contactShadow: THREE.Mesh;
  lanternLight?: THREE.PointLight;
  lanternEmissiveMat?: THREE.MeshStandardMaterial;
  jointHelpers: THREE.Group;
  materialSlots: Partial<Record<MaterialSlotId, Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>>>;
  applyPose: (inputs: R6PoseInputs) => void;
  setHoodUp: (up: boolean) => void;
  setHoodTransition: (progress: number, dir: HoodAnimDir) => void;
  setLanternGlow: (intensity: number) => void;
  setShowJoints: (visible: boolean) => void;
}

function smoothStep01(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Pure deterministic hood-and-hair lay curve (p in [0, 1]).
 * Every hair mesh stays 100% visible (zero baldness!) and progressively lays flat against
 * the scalp from nape -> crown -> sides -> bangs right ahead of the advancing hood cloth.
 */
export function computeHairLayState(progress: number): HairLayState {
  const p = THREE.MathUtils.clamp(progress, 0, 1);
  return {
    clothUp: smoothStep01(0.16, 0.78, p),
    downHoodAmount: 1 - smoothStep01(0.2, 0.62, p),
    neckGussetAmount: smoothStep01(0.2, 0.64, p),
    backLay: smoothStep01(0.08, 0.36, p),
    crownLay: smoothStep01(0.12, 0.44, p),
    sideLay: smoothStep01(0.14, 0.48, p),
    frontLay: smoothStep01(0.24, 0.68, p),
    allHairVisible: true,
  };
}

/**
 * Pure distance-locked Walk Bike kinematics: locks stride cadence, motorcycle tire angular
 * velocity, and ground scroll speed identically (Rule #5: zero foot skating & zero tire slip!).
 */
export function computeWalkBikeKinematics(
  timeSec: number,
  walkSpeed: number,
  scaledWheelRadius: number,
): WalkBikeKinematics {
  const groundSpeedMps = WALK_BIKE_BASE_SPEED_MPS * walkSpeed;
  const cycleRad = ((timeSec * groundSpeedMps) / (WALK_BIKE_STRIDE_LENGTH * 2)) * Math.PI * 2;
  const wheelSpeedRadPerSec = groundSpeedMps / Math.max(0.05, scaledWheelRadius);
  return {
    groundSpeedMps,
    strideLength: WALK_BIKE_STRIDE_LENGTH,
    cycleRad,
    wheelSpeedRadPerSec,
  };
}

// Reusable scratch objects for zero-allocation 2-bone analytical arm IK
const _ikShoulder = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikBend = new THREE.Vector3();
const _ikElbowPos = new THREE.Vector3();
const _ikUpperDown = new THREE.Vector3();
const _ikForeDir = new THREE.Vector3();
const _ikLocalX = new THREE.Vector3();
const _ikLocalY = new THREE.Vector3();
const _ikLocalZ = new THREE.Vector3();
const _ikBasis = new THREE.Matrix4();
const _ikQuat = new THREE.Quaternion();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _invTorsoMat = new THREE.Matrix4();
const _gripLeftTorso = new THREE.Vector3();
const _gripRightTorso = new THREE.Vector3();
const _leftPole = new THREE.Vector3();
const _rightPole = new THREE.Vector3();

export const ARM_UPPER_LEN = 0.22;
export const ARM_LOWER_LEN = 0.288;

function evalQuadraticBezier(
  out: THREE.Vector3,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  t: number,
): THREE.Vector3 {
  const u = 1 - t;
  out.set(
    u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z,
  );
  return out;
}

/**
 * Pure analytical 2-bone arm IK solver in `torso` local space (Shoulder -> Elbow -> Hand center).
 * Works identically for BOTH left and right arms with zero gimbal flips and outward elbow poles.
 */
export function solveTwoBoneArmIK(
  shoulderPos: THREE.Vector3,
  targetInTorso: THREE.Vector3,
  poleInTorso: THREE.Vector3,
  outShoulderQuat: THREE.Quaternion,
  outElbowPos?: THREE.Vector3,
): { elbowBendAngle: number; clampedDistance: number; rawDistance: number } | null {
  const L1 = ARM_UPPER_LEN;
  const L2 = ARM_LOWER_LEN;
  _ikShoulder.copy(shoulderPos);

  _ikDir.subVectors(targetInTorso, _ikShoulder);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return null;
  _ikDir.divideScalar(rawDist);

  const d = THREE.MathUtils.clamp(rawDist, 0.14, L1 + L2 - 0.004);
  const cosAlpha = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // Orthonormal bend direction pointing strictly toward the outward elbow pole vector
  _ikBend.copy(poleInTorso).addScaledVector(_ikDir, -poleInTorso.dot(_ikDir));
  if (_ikBend.lengthSq() < 1e-5) {
    _ikBend.set(shoulderPos.x >= 0 ? 1 : -1, 0, 0);
  } else {
    _ikBend.normalize();
  }

  _ikElbowPos
    .copy(_ikShoulder)
    .addScaledVector(_ikDir, L1 * cosAlpha)
    .addScaledVector(_ikBend, L1 * sinAlpha);
  if (outElbowPos) outElbowPos.copy(_ikElbowPos);

  _ikUpperDown.subVectors(_ikElbowPos, _ikShoulder).normalize();
  _ikForeDir.subVectors(targetInTorso, _ikElbowPos).normalize();

  // Upper arm local basis: -Y points along upper arm, +Z points toward bent forearm (+X is elbow hinge)
  _ikLocalY.copy(_ikUpperDown).negate();
  _ikLocalZ.copy(_ikForeDir).addScaledVector(_ikUpperDown, -_ikForeDir.dot(_ikUpperDown));
  if (_ikLocalZ.lengthSq() < 1e-5) {
    _ikLocalZ.copy(_ikBend).negate();
  } else {
    _ikLocalZ.normalize();
  }
  _ikLocalX.crossVectors(_ikLocalY, _ikLocalZ).normalize();
  _ikLocalZ.crossVectors(_ikLocalX, _ikLocalY).normalize();

  _ikBasis.makeBasis(_ikLocalX, _ikLocalY, _ikLocalZ);
  outShoulderQuat.setFromRotationMatrix(_ikBasis);

  const elbowBendAngle = -Math.acos(THREE.MathUtils.clamp(_ikUpperDown.dot(_ikForeDir), -1, 1));
  return { elbowBendAngle, clampedDistance: d, rawDistance: rawDist };
}

function blendArmIK(
  shoulder: THREE.Group,
  elbow: THREE.Group,
  wrist: THREE.Group,
  targetInTorso: THREE.Vector3,
  poleInTorso: THREE.Vector3,
  weight: number,
  wristPitch: number,
  wristRoll: number,
): void {
  const solved = solveTwoBoneArmIK(shoulder.position, targetInTorso, poleInTorso, _ikQuat);
  if (!solved) return;

  if (weight >= 0.999) {
    shoulder.quaternion.copy(_ikQuat);
    elbow.rotation.set(solved.elbowBendAngle, 0, 0);
    wrist.rotation.set(wristPitch, 0, wristRoll);
    return;
  }

  shoulder.quaternion.slerp(_ikQuat, weight);
  elbow.rotation.x = THREE.MathUtils.lerp(elbow.rotation.x, solved.elbowBendAngle, weight);
  elbow.rotation.y = THREE.MathUtils.lerp(elbow.rotation.y, 0, weight);
  elbow.rotation.z = THREE.MathUtils.lerp(elbow.rotation.z, 0, weight);
  wrist.rotation.x = THREE.MathUtils.lerp(wrist.rotation.x, wristPitch, weight);
  wrist.rotation.z = THREE.MathUtils.lerp(wrist.rotation.z, wristRoll, weight);
}

/**
 * Effortless ONE-HANDED bent-elbow hood animation using analytical 2-bone arm IK:
 * - Opening Hood ('off'): Left hand bends smoothly at the elbow, reaches up to pinch the front-top
 *   hood brim, sweeps back over the crown to flip the hood off, and drops cleanly back to rest.
 * - Putting Hood On ('on'): Left hand reaches behind the left shoulder to grab the folded back hood,
 *   pulls it smoothly up & forward over the crown, gives a subtle front-brim tug, and relaxes down.
 * - Right hand stays completely relaxed at his side (or firmly on the motorcycle handlebar in Ride / Walk Bike!).
 */
function applyHoodGestureOverlay(joints: R6Joints, inputs: R6PoseInputs): void {
  const dir = inputs.hoodAnimDir ?? 'idle';
  const p = inputs.hoodAnimPhase ?? 0;
  if (dir === 'idle' || p <= 0.001 || p >= 0.999) return;

  const isPuttingOn = dir === 'on';
  const isHoldingBike = inputs.mode === 'ride' || inputs.mode === 'walkBike';

  // Smooth reach-in & relax-out blend envelope
  const reachIn = smoothStep01(0.0, 0.24, p);
  const releaseOut = 1 - smoothStep01(isPuttingOn ? 0.76 : 0.72, 1.0, p);
  const weight = reachIn * releaseOut;
  if (weight <= 0.0005) return;

  let wristPitch = 0;
  let wristRoll = 0;
  let headPitchDelta = 0;
  let headYawDelta = 0;
  let headRollDelta = 0;
  let torsoYawDelta = 0;

  if (isPuttingOn) {
    // 1. Grab back hood behind left shoulder -> arc cleanly over crown -> pull front brim down over brow
    const pullSweep = smoothStep01(0.2, 0.68, p);
    const brimTug = smoothStep01(0.66, 0.78, p);
    _p0.set(0.24, 0.75, -0.18);
    _p1.set(0.23, 0.97, 0.02);
    _p2.set(0.15, 0.92, 0.21);
    evalQuadraticBezier(_ikTarget, _p0, _p1, _p2, pullSweep);

    // Tiny crisp brim adjustment downward at the end of the pull
    _ikTarget.y -= brimTug * 0.045;
    _ikTarget.z += brimTug * 0.015;

    // Elbow pole rotates naturally from back-outward -> forward-outward
    _ikPole.set(
      THREE.MathUtils.lerp(0.92, 0.76, pullSweep),
      THREE.MathUtils.lerp(-0.16, -0.34, pullSweep),
      THREE.MathUtils.lerp(0.34, 0.54, pullSweep),
    );
    wristPitch = THREE.MathUtils.lerp(-0.18, -0.42, pullSweep);
    wristRoll = THREE.MathUtils.lerp(-0.15, 0.22, pullSweep);

    const headArc = Math.sin(smoothStep01(0.12, 0.86, p) * Math.PI);
    headPitchDelta = headArc * 0.14;
    headYawDelta = headArc * 0.09;
    headRollDelta = -headArc * 0.04;
    torsoYawDelta = headArc * 0.05;
  } else {
    // 2. Lift bent elbow to pinch front-top hood brim -> sweep effortlessly up & back over crown -> release!
    const flipSweep = smoothStep01(0.22, 0.7, p);
    _p0.set(0.15, 0.93, 0.21);
    _p1.set(0.23, 0.98, 0.02);
    _p2.set(0.24, 0.77, -0.18);
    evalQuadraticBezier(_ikTarget, _p0, _p1, _p2, flipSweep);

    _ikPole.set(
      THREE.MathUtils.lerp(0.76, 0.92, flipSweep),
      THREE.MathUtils.lerp(-0.34, -0.18, flipSweep),
      THREE.MathUtils.lerp(0.54, 0.34, flipSweep),
    );
    wristPitch = THREE.MathUtils.lerp(-0.38, 0.22, flipSweep);
    wristRoll = THREE.MathUtils.lerp(0.22, -0.16, flipSweep);

    const headArc = Math.sin(smoothStep01(0.14, 0.84, p) * Math.PI);
    headPitchDelta = -headArc * 0.11;
    headYawDelta = -headArc * 0.13;
    headRollDelta = headArc * 0.055;
    torsoYawDelta = -headArc * 0.06;
  }

  blendArmIK(
    joints.leftShoulder,
    joints.leftElbow,
    joints.leftWrist,
    _ikTarget,
    _ikPole,
    weight,
    wristPitch,
    wristRoll,
  );

  joints.neck.rotation.x += headPitchDelta;
  joints.neck.rotation.y += headYawDelta;
  joints.neck.rotation.z += headRollDelta;
  if (!isHoldingBike) {
    joints.torso.rotation.y += torsoYawDelta;
  }
}

export function evaluateR6Pose(
  joints: R6Joints,
  face: FaceTextureController,
  inputs: R6PoseInputs,
): void {
  const t = inputs.animateMotion ? inputs.timeSec : 0;
  const hoodRatio = inputs.hoodProgress ?? (inputs.hoodUp ? 1 : 0);

  // Reset all primary & secondary joints for deterministic frame-pure evaluation
  joints.pelvis.position.set(0, R6_DIMENSIONS.hipY, 0);
  joints.pelvis.rotation.set(0, 0, 0);
  joints.torso.rotation.set(0, 0, 0);
  joints.neck.rotation.set(0, 0, 0);
  joints.leftShoulder.position.set(R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);
  joints.leftShoulder.rotation.set(0, 0, 0);
  joints.leftElbow.rotation.set(0, 0, 0);
  joints.leftWrist.rotation.set(0, 0, 0);
  joints.rightShoulder.position.set(-R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);
  joints.rightShoulder.rotation.set(0, 0, 0);
  joints.rightElbow.rotation.set(0, 0, 0);
  joints.rightWrist.rotation.set(0, 0, 0);
  joints.leftHip.position.set(R6_DIMENSIONS.hipOffsetX, 0, 0);
  joints.leftHip.rotation.set(0, 0, 0);
  joints.leftKnee.rotation.set(0, 0, 0);
  joints.rightHip.position.set(-R6_DIMENSIONS.hipOffsetX, 0, 0);
  joints.rightHip.rotation.set(0, 0, 0);
  joints.rightKnee.rotation.set(0, 0, 0);
  joints.pelvisBridge.visible = false;
  joints.pelvisBridge.position.set(0, -0.02, 0);
  joints.pelvisBridge.scale.set(1, 1, 1);

  joints.leftSkirt.position.set(0.156, 0.03, 0.142);
  joints.leftSkirt.rotation.set(-0.04, 0, 0.03);
  joints.rightSkirt.position.set(-0.156, 0.03, 0.142);
  joints.rightSkirt.rotation.set(-0.04, 0, -0.03);
  joints.backSkirt.position.set(0, 0.03, -0.146);
  joints.backSkirt.rotation.set(0.05, 0, 0);
  joints.leftSideSkirt.position.set(0.262, 0.03, 0.0);
  joints.leftSideSkirt.rotation.set(0, 0, 0.04);
  joints.rightSideSkirt.position.set(-0.262, 0.03, 0.0);
  joints.rightSideSkirt.rotation.set(0, 0, -0.04);

  joints.scarfLeftUpper.position.set(-0.095, 0.515, 0.184);
  joints.scarfLeftUpper.rotation.set(-0.05, 0, -0.04);
  joints.scarfLeftLower.rotation.set(0.02, 0, 0);
  joints.scarfRightUpper.position.set(0.088, 0.515, 0.184);
  joints.scarfRightUpper.rotation.set(-0.05, 0, 0.04);
  joints.scarfRightLower.rotation.set(0.02, 0, 0);

  joints.hairAhoge.rotation.set(0, 0, 0);
  joints.hairBangs.rotation.set(0, 0, 0);
  joints.hairSideLeft.rotation.set(0, 0, 0);
  joints.hairSideRight.rotation.set(0, 0, 0);

  joints.lanternPivot.rotation.set(0, 0, 0);

  // Subtle periodic blink every 4.4 seconds
  if (inputs.animateMotion) {
    const blinkCycle = t % 4.4;
    const blink =
      blinkCycle > 4.22 ? Math.sin(((blinkCycle - 4.22) / 0.18) * Math.PI) : 0;
    face.setBlink(blink);
  } else {
    face.setBlink(0);
  }

  const breath = inputs.animateMotion ? Math.sin(t * 2.1) : 0;

  if (inputs.mode === 'stand') {
    joints.pelvis.position.y = R6_DIMENSIONS.hipY;
    joints.torso.rotation.x = breath * 0.012;
    joints.leftShoulder.rotation.set(breath * 0.015, 0, 0.095 + breath * 0.008);
    joints.leftElbow.rotation.x = -0.055 - breath * 0.01;
    joints.rightShoulder.rotation.set(breath * 0.015, 0, -0.095 - breath * 0.008);
    joints.rightElbow.rotation.x = -0.055 - breath * 0.01;
    joints.neck.rotation.set(
      inputs.headPitchRad + breath * 0.01,
      inputs.headYawRad + (inputs.animateMotion ? Math.sin(t * 0.65) * 0.04 : 0),
      0,
    );

    // Soft expedition breeze drifting across muffler tails & hair tips
    const breeze = inputs.animateMotion ? Math.sin(t * 1.85) : 0;
    const breezeLag = inputs.animateMotion ? Math.sin(t * 1.85 - 0.72) : 0;
    const gust = inputs.animateMotion ? Math.sin(t * 3.1 + 0.5) * 0.45 : 0;

    joints.scarfLeftUpper.rotation.set(-0.05 - Math.abs(breeze) * 0.045, 0, -0.04 + breeze * 0.065 + gust * 0.03);
    joints.scarfLeftLower.rotation.set(-0.02 - breezeLag * 0.05, 0, breezeLag * 0.09 + gust * 0.04);
    joints.scarfRightUpper.rotation.set(-0.05 - Math.abs(breezeLag) * 0.05, 0, 0.04 + breeze * 0.075 - gust * 0.025);
    joints.scarfRightLower.rotation.set(-0.02 - breeze * 0.055, 0, breezeLag * 0.11 + gust * 0.045);

    const hairDamp = THREE.MathUtils.lerp(1.0, 0.22, hoodRatio);
    joints.hairAhoge.rotation.set(breeze * 0.05 * hairDamp, 0, (breezeLag * 0.09 + gust * 0.04) * hairDamp);
    joints.hairBangs.rotation.set(-Math.abs(breeze) * 0.022 * hairDamp, 0, breeze * 0.025 * hairDamp);
    joints.hairSideLeft.rotation.set(0, 0, breeze * 0.035 * hairDamp);
    joints.hairSideRight.rotation.set(0, 0, breezeLag * 0.035 * hairDamp);

    joints.lanternPivot.rotation.z = inputs.animateMotion ? Math.sin(t * 1.8) * 0.045 : 0;
    joints.lanternPivot.rotation.x = inputs.animateMotion ? Math.cos(t * 1.35) * 0.03 : 0;
    applyHoodGestureOverlay(joints, inputs);
    return;
  }

  if (inputs.mode === 'walk') {
    // Distance-locked walk stride (Rule #5)
    const strideLength = 0.72;
    const metersPerSec = 1.35 * inputs.walkSpeed;
    const cycleRad = ((t * metersPerSec) / (strideLength * 2)) * Math.PI * 2;
    const phase = inputs.animateMotion ? cycleRad : 0.72;

    const swing = Math.sin(phase);
    const bounceWave = Math.cos(phase * 2); // Peaks twice per stride (each footfall)
    const bounceLag = Math.cos(phase * 2 - 0.85);
    const bob = Math.abs(Math.cos(phase)) * 0.032;

    joints.pelvis.position.y = R6_DIMENSIONS.hipY + bob;
    const torsoPitch = 0.075 + Math.abs(swing) * 0.018;
    const torsoYaw = -swing * 0.08;
    joints.torso.rotation.x = torsoPitch;
    joints.torso.rotation.y = torsoYaw;

    // Remember Three.js right-handed X rotation on downward (-Y) leg:
    // negative X swings leg FORWARD (+Z), positive X swings leg BACKWARD (-Z)
    const leftLegAngle = swing * 0.54;
    const rightLegAngle = -swing * 0.54;
    joints.leftHip.rotation.x = leftLegAngle;
    joints.rightHip.rotation.x = rightLegAngle;

    // Rule #14: Torso-compensated thin-shell coat skirt clearance — ZERO knee/thigh clipping!
    // Front panels stay cleanly ahead of whichever thigh swings forward (legAngle < 0)
    const leftFrontWorld = leftLegAngle < 0 ? leftLegAngle * 1.12 - 0.05 : -0.05 + leftLegAngle * 0.08;
    const rightFrontWorld = rightLegAngle < 0 ? rightLegAngle * 1.12 - 0.05 : -0.05 + rightLegAngle * 0.08;
    joints.leftSkirt.rotation.set(-torsoPitch + leftFrontWorld, 0, 0.045 + Math.max(0, -leftLegAngle) * 0.08);
    joints.rightSkirt.rotation.set(-torsoPitch + rightFrontWorld, 0, -0.045 - Math.max(0, -rightLegAngle) * 0.08);

    // Back skirt yields smoothly behind whichever leg swings backward (legAngle > 0)
    const maxBackLeg = Math.max(leftLegAngle, rightLegAngle, 0);
    joints.backSkirt.rotation.set(-torsoPitch + Math.max(0.06, maxBackLeg * 1.12 + 0.07), 0, 0);

    // Outer side skirt shells gently flare with leg stride so hips stay enclosed cleanly
    joints.leftSideSkirt.rotation.set(-torsoPitch + leftLegAngle * 0.25, 0, 0.05 + Math.abs(leftLegAngle) * 0.07);
    joints.rightSideSkirt.rotation.set(-torsoPitch + rightLegAngle * 0.25, 0, -0.05 - Math.abs(rightLegAngle) * 0.07);

    // Opposing arm counter-swing with natural athletic elbow bend on forward swing
    joints.leftShoulder.rotation.set(-swing * 0.44, 0, 0.08);
    joints.leftElbow.rotation.x = -0.1 - Math.max(0, swing) * 0.28;
    joints.rightShoulder.rotation.set(swing * 0.44, 0, -0.08);
    joints.rightElbow.rotation.x = -0.1 - Math.max(0, -swing) * 0.28;

    joints.neck.rotation.set(
      inputs.headPitchRad - 0.04,
      inputs.headYawRad + swing * 0.05,
      0,
    );

    // Rule #15: Natural phase-lagged 2-segment muffler bounce & side-to-side stride flow!
    const scarfLift = -0.11 - Math.max(0, -bounceLag) * 0.14 - Math.abs(swing) * 0.04;
    const scarfSway = Math.sin(phase - 0.65) * 0.14;
    const scarfTipLag = Math.sin(phase - 1.35) * 0.2;
    const tipCurl = -0.04 - bounceLag * 0.16;

    // Negative X pushes scarf forward (+Z) cleanly away from chest, never clipping inside torso!
    joints.scarfLeftUpper.rotation.set(scarfLift, 0, -0.05 + scarfSway);
    joints.scarfLeftLower.rotation.set(tipCurl, 0, scarfTipLag);
    joints.scarfRightUpper.rotation.set(scarfLift - 0.025, 0, 0.05 + scarfSway * 1.12);
    joints.scarfRightLower.rotation.set(tipCurl - 0.03, 0, scarfTipLag * 1.18);

    // Rule #15: Reactive hair cowlick, bangs & side lock bounce coupled to footfalls (damped under hood)
    const hairDamp = THREE.MathUtils.lerp(1.0, 0.18, hoodRatio);
    joints.hairAhoge.rotation.set(bounceLag * 0.14 * hairDamp, 0, (-swing * 0.12 + Math.sin(phase - 0.9) * 0.08) * hairDamp);
    joints.hairBangs.rotation.set((-0.02 + bounceLag * 0.055) * hairDamp, 0, -swing * 0.035 * hairDamp);
    joints.hairSideLeft.rotation.set(bounceWave * 0.03 * hairDamp, 0, (0.025 + Math.abs(bounceLag) * 0.055 - swing * 0.03) * hairDamp);
    joints.hairSideRight.rotation.set(bounceWave * 0.03 * hairDamp, 0, (-0.025 - Math.abs(bounceLag) * 0.055 - swing * 0.03) * hairDamp);

    joints.lanternPivot.rotation.x = -swing * 0.22 - 0.08;
    joints.lanternPivot.rotation.z = Math.cos(phase) * 0.1;
    applyHoodGestureOverlay(joints, inputs);
    return;
  }

  if (inputs.mode === 'walkBike') {
    // Distance-locked walk-beside-bike stride with BOTH hands locked to BOTH handlebar grips via 2-bone IK!
    const groundSpeedMps = WALK_BIKE_BASE_SPEED_MPS * inputs.walkSpeed;
    const cycleRad = ((t * groundSpeedMps) / (WALK_BIKE_STRIDE_LENGTH * 2)) * Math.PI * 2;
    const phase = inputs.animateMotion ? cycleRad : 0.65;

    const swing = Math.sin(phase);
    const bounceWave = Math.cos(phase * 2);
    const bounceLag = Math.cos(phase * 2 - 0.85);
    const bob = Math.abs(Math.cos(phase)) * 0.022;

    joints.pelvis.position.y = R6_DIMENSIONS.hipY + bob;

    // Rule #28, #29 & #30: Clean upright walking posture alongside the scrambler's left flank:
    // - Shoulders stay at EXACT 0.0mm nominal torso sockets (zero floating/detached arms!)
    // - Bike-side right hand locks firmly onto the left handlebar grip via live 2-bone IK
    // - Outer left arm counter-swings naturally with the stride (0.0mm torso/scarf self-clipping!)
    const torsoPitch = 0.06 + Math.abs(swing) * 0.01;
    const torsoYaw = -0.03 - swing * 0.02 + inputs.steerRad * 0.08;
    const torsoRoll = 0;
    joints.torso.rotation.set(torsoPitch, torsoYaw, torsoRoll);

    // Compact, steady stride clearing bike exhaust, engine & folded left footpeg cleanly
    const leftLegAngle = swing * 0.4;
    const rightLegAngle = -swing * 0.4;
    joints.leftHip.rotation.x = leftLegAngle;
    joints.rightHip.rotation.x = rightLegAngle;

    // Subtle anatomical knee flexion during swing-through
    joints.leftKnee.rotation.x = 0.04 + Math.max(0, Math.cos(phase)) * 0.16;
    joints.rightKnee.rotation.x = 0.04 + Math.max(0, -Math.cos(phase)) * 0.16;

    // Rule #14: Torso-compensated thin-shell coat skirt clearance
    const leftFrontWorld = leftLegAngle < 0 ? leftLegAngle * 1.12 - 0.05 : -0.05 + leftLegAngle * 0.08;
    const rightFrontWorld = rightLegAngle < 0 ? rightLegAngle * 1.12 - 0.05 : -0.05 + rightLegAngle * 0.08;
    joints.leftSkirt.rotation.set(-torsoPitch + leftFrontWorld, 0, 0.045 + Math.max(0, -leftLegAngle) * 0.08);
    joints.rightSkirt.rotation.set(-torsoPitch + rightFrontWorld, 0, -0.045 - Math.max(0, -rightLegAngle) * 0.08);
    const maxBackLeg = Math.max(leftLegAngle, rightLegAngle, 0);
    joints.backSkirt.rotation.set(-torsoPitch + Math.max(0.06, maxBackLeg * 1.12 + 0.07), 0, 0);
    joints.leftSideSkirt.rotation.set(-torsoPitch + leftLegAngle * 0.24, 0, 0.05 + Math.abs(leftLegAngle) * 0.06);
    joints.rightSideSkirt.rotation.set(-torsoPitch + rightLegAngle * 0.24, 0, -0.05 - Math.abs(rightLegAngle) * 0.06);

    // Head looks smoothly forward down the trail (counter-yawing torso turn)
    joints.neck.rotation.set(
      inputs.headPitchRad - 0.04,
      inputs.headYawRad + 0.03 + swing * 0.02 + inputs.steerRad * 0.16,
      0,
    );

    // Phase-lagged 2-segment muffler bounce & secondary hair motion
    const scarfLift = -0.1 - Math.max(0, -bounceLag) * 0.1 - Math.abs(swing) * 0.03;
    const scarfSway = Math.sin(phase - 0.65) * 0.11;
    const scarfTipLag = Math.sin(phase - 1.35) * 0.15;
    const tipCurl = -0.03 - bounceLag * 0.12;
    joints.scarfLeftUpper.rotation.set(scarfLift, 0, -0.05 + scarfSway);
    joints.scarfLeftLower.rotation.set(tipCurl, 0, scarfTipLag);
    joints.scarfRightUpper.rotation.set(scarfLift - 0.02, 0, 0.05 + scarfSway * 1.08);
    joints.scarfRightLower.rotation.set(tipCurl - 0.02, 0, scarfTipLag * 1.12);

    const hairDamp = THREE.MathUtils.lerp(1.0, 0.18, hoodRatio);
    joints.hairAhoge.rotation.set(bounceLag * 0.1 * hairDamp, 0, (-swing * 0.09 + Math.sin(phase - 0.9) * 0.06) * hairDamp);
    joints.hairBangs.rotation.set((-0.02 + bounceLag * 0.04) * hairDamp, 0, -swing * 0.025 * hairDamp);
    joints.hairSideLeft.rotation.set(bounceWave * 0.025 * hairDamp, 0, (0.02 + Math.abs(bounceLag) * 0.04) * hairDamp);
    joints.hairSideRight.rotation.set(bounceWave * 0.025 * hairDamp, 0, (-0.02 - Math.abs(bounceLag) * 0.04) * hairDamp);

    // Outer left arm swings naturally in counter-phase with the stride (clears side skirt & parka cleanly)
    joints.leftShoulder.rotation.set(-swing * 0.34, 0, 0.12);
    joints.leftElbow.rotation.x = -0.14 - Math.max(0, swing) * 0.22;

    // Bike-side right arm stays firmly attached at exact nominal shoulder socket (0.0mm offset!)
    // and locks cleanly onto the left handlebar grip via live 2-bone analytical IK!
    if (inputs.leftGripWorld) {
      joints.root.updateMatrixWorld(true);
      _invTorsoMat.copy(joints.torso.matrixWorld).invert();
      _gripRightTorso.copy(inputs.leftGripWorld).applyMatrix4(_invTorsoMat);
    } else {
      _gripRightTorso.set(-0.46, 0.61, 0.29);
    }

    // Natural downward-outward elbow pole keeps forearm 100% clear of BOTH torso/scarf AND fuel tank!
    _rightPole.set(-0.34, -0.92, -0.16);

    blendArmIK(
      joints.rightShoulder,
      joints.rightElbow,
      joints.rightWrist,
      _gripRightTorso,
      _rightPole,
      1.0,
      -0.14,
      -0.06,
    );

    joints.lanternPivot.rotation.x = -swing * 0.14 - 0.05;
    joints.lanternPivot.rotation.z = Math.cos(phase) * 0.06;
    applyHoodGestureOverlay(joints, inputs);
    return;
  }

  // 'ride' pose — Matched to 1.15x scrambler: strict 0.0mm body/cloth clearance over saddle & fuel tank,
  // bent-knee straddle onto mid-pegs, and live 2-bone IK handlebar grips (Rules #19, #20 & #28)
  const smoothRideSway = inputs.animateMotion ? Math.sin(t * 2.4) * 0.004 : 0;
  const steer = inputs.steerRad;

  joints.pelvis.position.y = R6_DIMENSIONS.hipY + smoothRideSway;
  joints.pelvisBridge.visible = true;
  joints.pelvisBridge.position.set(0, 0.015, 0);
  joints.pelvisBridge.scale.set(1.26, 1, 1);
  const torsoPitch = 0.505 + breath * 0.01;
  joints.torso.rotation.x = torsoPitch;
  joints.torso.rotation.y = steer * 0.28;

  // Spread hips cleanly outside the 1.15x saddle (±0.155m) & fuel tank (±0.184m);
  // StudioEngine also runs resolveRiderBikeCollision() afterward to guarantee 0mm penetration!
  joints.leftHip.position.set(0.312, 0, 0);
  joints.rightHip.position.set(-0.312, 0, 0);

  // Thigh angles naturally along tank flank; knee bends cleanly so boot soles rest right onto mid-mount footpegs
  joints.leftHip.rotation.set(-0.44, 0, 0.1);
  joints.rightHip.rotation.set(-0.44, 0, -0.1);
  joints.leftKnee.rotation.set(0.48, 0, -0.06);
  joints.rightKnee.rotation.set(0.48, 0, 0.06);

  // Rule #20: Parka skirts splay cleanly OUTWARD over outer thighs & ABOVE the leather seat (zero tank/saddle clipping!)
  joints.leftSkirt.position.set(0.278, 0.045, 0.09);
  joints.leftSkirt.rotation.set(-torsoPitch - 0.78, 0.36, 0.54);
  joints.rightSkirt.position.set(-0.278, 0.045, 0.09);
  joints.rightSkirt.rotation.set(-torsoPitch - 0.78, -0.36, -0.54);
  joints.backSkirt.position.set(0, 0.05, -0.15);
  joints.backSkirt.rotation.set(-torsoPitch + 1.44, 0, 0);
  joints.leftSideSkirt.position.set(0.328, 0.045, -0.02);
  joints.leftSideSkirt.rotation.set(-torsoPitch - 0.25, 0, 0.48);
  joints.rightSideSkirt.position.set(-0.328, 0.045, -0.02);
  joints.rightSideSkirt.rotation.set(-torsoPitch - 0.25, 0, -0.48);

  // Live 2-bone IK handlebar grips in Ride mode — strict <= 20mm shoulder protraction (Rule #29!)
  if (inputs.leftGripWorld && inputs.rightGripWorld) {
    joints.leftShoulder.position.set(R6_DIMENSIONS.shoulderOffsetX + 0.014, R6_DIMENSIONS.shoulderY, 0.012 - steer * 0.02);
    joints.rightShoulder.position.set(-R6_DIMENSIONS.shoulderOffsetX - 0.014, R6_DIMENSIONS.shoulderY, 0.012 + steer * 0.02);
    joints.root.updateMatrixWorld(true);
    _invTorsoMat.copy(joints.torso.matrixWorld).invert();
    _gripLeftTorso.copy(inputs.leftGripWorld).applyMatrix4(_invTorsoMat);
    _gripRightTorso.copy(inputs.rightGripWorld).applyMatrix4(_invTorsoMat);
    _leftPole.set(0.64, -0.72, -0.24);
    _rightPole.set(-0.64, -0.72, -0.24);
    blendArmIK(joints.leftShoulder, joints.leftElbow, joints.leftWrist, _gripLeftTorso, _leftPole, 1.0, -0.14, 0.06);
    blendArmIK(joints.rightShoulder, joints.rightElbow, joints.rightWrist, _gripRightTorso, _rightPole, 1.0, -0.14, -0.06);
  } else {
    joints.leftShoulder.rotation.set(-1.42 + steer * 0.48, -0.04 + steer * 0.08, 0.045);
    joints.leftElbow.rotation.x = -0.22;
    joints.rightShoulder.rotation.set(-1.42 - steer * 0.48, 0.04 + steer * 0.08, -0.045);
    joints.rightElbow.rotation.x = -0.22;
  }

  // Head counter-pitched smoothly to look straight down the trail
  joints.neck.rotation.set(
    inputs.headPitchRad - 0.3,
    inputs.headYawRad + steer * 0.38,
    0,
  );

  // Smooth cinematic wind stream on muffler tails & hair (zero tank clipping, zero arm self-clipping!)
  const windWave = inputs.animateMotion ? Math.sin(t * 4.6) : 0;
  const windLag = inputs.animateMotion ? Math.sin(t * 4.6 - 0.85) : 0;
  const windSoft = inputs.animateMotion ? Math.sin(t * 7.4 + 0.5) * 0.35 : 0;

  // Drape scarf tails cleanly over the upper chest well clear of BOTH the fuel tank & riding elbows!
  joints.scarfLeftUpper.position.set(-0.075, 0.525, 0.175);
  joints.scarfLeftUpper.rotation.set(-0.45 - windWave * 0.03, 0, -0.02 - windWave * 0.02);
  joints.scarfLeftLower.rotation.set(0.85 - windLag * 0.04, 0, -0.02 - windLag * 0.02 + windSoft * 0.02);
  joints.scarfRightUpper.position.set(0.072, 0.525, 0.175);
  joints.scarfRightUpper.rotation.set(-0.45 + windWave * 0.03, 0, 0.02 + windWave * 0.02);
  joints.scarfRightLower.rotation.set(0.85 + windLag * 0.04, 0, 0.02 + windLag * 0.02 - windSoft * 0.02);

  // Smooth wind sweep across cowlick, bangs & side locks (sheltered cleanly when hood is up)
  const hairDamp = THREE.MathUtils.lerp(1.0, 0.16, hoodRatio);
  joints.hairAhoge.rotation.set((-0.22 + windWave * 0.07) * hairDamp, 0, (windLag * 0.06 + windSoft * 0.03) * hairDamp);
  joints.hairBangs.rotation.set((0.03 + windWave * 0.025) * hairDamp, 0, windSoft * 0.02 * hairDamp);
  joints.hairSideLeft.rotation.set((-0.09 + windWave * 0.03) * hairDamp, 0, (0.07 + Math.abs(windLag) * 0.035) * hairDamp);
  joints.hairSideRight.rotation.set((-0.09 - windWave * 0.03) * hairDamp, 0, (-0.07 - Math.abs(windLag) * 0.035) * hairDamp);

  // Smooth wind sway on backpack brass lantern
  joints.lanternPivot.rotation.x = -0.24 + (inputs.animateMotion ? Math.sin(t * 4.2) * 0.035 : 0);
  joints.lanternPivot.rotation.z = -steer * 0.12 + (inputs.animateMotion ? Math.cos(t * 3.4) * 0.025 : 0);
  applyHoodGestureOverlay(joints, inputs);
}

/**
 * Optional visual joint-pivot spheres for inspecting BlockRig Motor6D pivots.
 * Tagged excludeFromGlbExport = true (Rule #9).
 */
export function buildJointDebugHelpers(joints: R6Joints): THREE.Group {
  const group = new THREE.Group();
  group.name = 'BlockRigJointHelpers';
  group.userData.excludeFromGlbExport = true;
  group.visible = false;

  const sphereGeo = new THREE.SphereGeometry(0.032, 12, 12);
  const pivotMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    depthTest: false,
    transparent: true,
    opacity: 0.9,
  });

  const targetJoints: Array<{ node: THREE.Object3D; label: string }> = [
    { node: joints.pelvis, label: 'PelvisPivot' },
    { node: joints.neck, label: 'NeckPivot' },
    { node: joints.leftShoulder, label: 'LShoulderPivot' },
    { node: joints.leftElbow, label: 'LElbowPivot' },
    { node: joints.leftWrist, label: 'LWristPivot' },
    { node: joints.rightShoulder, label: 'RShoulderPivot' },
    { node: joints.rightElbow, label: 'RElbowPivot' },
    { node: joints.rightWrist, label: 'RWristPivot' },
    { node: joints.leftHip, label: 'LHipPivot' },
    { node: joints.rightHip, label: 'RHipPivot' },
    { node: joints.leftSkirt, label: 'LSkirtPivot' },
    { node: joints.rightSkirt, label: 'RSkirtPivot' },
    { node: joints.scarfLeftUpper, label: 'LScarfPivot' },
    { node: joints.scarfRightUpper, label: 'RScarfPivot' },
  ];

  for (const j of targetJoints) {
    const marker = new THREE.Mesh(sphereGeo, pivotMat);
    marker.name = j.label;
    marker.renderOrder = 20;
    marker.userData.excludeFromGlbExport = true;
    j.node.add(marker);
    group.userData[j.label] = marker;
  }

  return group;
}
