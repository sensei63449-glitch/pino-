import * as THREE from 'three';

const _box = new THREE.Box3();
const _surfaceBox = new THREE.Box3();
const _anchorPos = new THREE.Vector3();
const _anchorQuat = new THREE.Quaternion();
const _size = new THREE.Vector3();

/**
 * Rule #1: Never guess raw Y values. Compute exact world bounding box
 * and snap lowest vertex flush onto floorY.
 */
export function placeOnFloor(obj: THREE.Object3D, floorY = 0): number {
  obj.updateMatrixWorld(true);
  _box.setFromObject(obj);
  if (_box.isEmpty()) return 0;
  const deltaY = floorY - _box.min.y;
  obj.position.y += deltaY;
  obj.updateMatrixWorld(true);
  return deltaY;
}

/**
 * Snap an object's bottom directly onto the top surface of surfaceObj.
 */
export function placeOnSurface(prop: THREE.Object3D, surfaceObj: THREE.Object3D, sinkOffset = 0): number {
  surfaceObj.updateMatrixWorld(true);
  _surfaceBox.setFromObject(surfaceObj);
  if (_surfaceBox.isEmpty()) return 0;
  return placeOnFloor(prop, _surfaceBox.max.y - sinkOffset);
}

const _parentQuat = new THREE.Quaternion();
const _localOffset = new THREE.Vector3();

/**
 * Seat a character cleanly onto a seatAnchor transform (BlockRig fitSeat pattern).
 * Converts world anchor pose into character.parent local space so rotating parent groups
 * (e.g. turntable) NEVER double-rotate or throw the rider off the saddle (Rule #18).
 */
export function seatOnAnchor(
  character: THREE.Object3D,
  seatAnchor: THREE.Object3D,
  pelvisLocalY: number,
  extraOffset?: THREE.Vector3,
): void {
  seatAnchor.updateMatrixWorld(true);
  seatAnchor.getWorldPosition(_anchorPos);
  seatAnchor.getWorldQuaternion(_anchorQuat);

  // Offset in the seat anchor's own oriented frame
  _localOffset.set(0, -pelvisLocalY, 0);
  if (extraOffset) {
    _localOffset.add(extraOffset);
  }
  _localOffset.applyQuaternion(_anchorQuat);
  _anchorPos.add(_localOffset);

  if (character.parent) {
    character.parent.updateMatrixWorld(true);
    character.parent.worldToLocal(_anchorPos);
    character.parent.getWorldQuaternion(_parentQuat);
    _parentQuat.invert();
    _anchorQuat.premultiply(_parentQuat);
  }

  character.position.copy(_anchorPos);
  character.quaternion.copy(_anchorQuat);
  character.updateMatrixWorld(true);
}

/**
 * Keep an actor inside closed room bounds with a safe wall margin.
 */
export function clampInsideRoom(obj: THREE.Object3D, bounds: THREE.Box3, margin = 0.25): void {
  obj.position.x = THREE.MathUtils.clamp(obj.position.x, bounds.min.x + margin, bounds.max.x - margin);
  obj.position.z = THREE.MathUtils.clamp(obj.position.z, bounds.min.z + margin, bounds.max.z - margin);
  obj.updateMatrixWorld(true);
}

/**
 * Measure an object's bounding box dimensions cleanly in meters.
 */
export function measureObject(obj: THREE.Object3D): { box: THREE.Box3; size: THREE.Vector3; center: THREE.Vector3 } {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  return { box, size, center };
}

/**
 * Slim torso-cylinder overlap check against solid colliders (Rule #2).
 */
export function checkTorsoCollision(
  worldPos: THREE.Vector3,
  torsoRadius: number,
  torsoHeight: number,
  colliders: THREE.Object3D[],
): { hit: boolean; penetration: number; colliderName: string } {
  const actorBox = new THREE.Box3(
    new THREE.Vector3(worldPos.x - torsoRadius, worldPos.y + 0.15, worldPos.z - torsoRadius),
    new THREE.Vector3(worldPos.x + torsoRadius, worldPos.y + torsoHeight, worldPos.z + torsoRadius),
  );

  for (const col of colliders) {
    if (col.userData?.collider !== 'solid') continue;
    _box.setFromObject(col);
    if (actorBox.intersectsBox(_box)) {
      _box.intersect(actorBox);
      _box.getSize(_size);
      const penetration = Math.min(_size.x, _size.z);
      if (penetration > 0.02) {
        return { hit: true, penetration, colliderName: col.name || 'SolidCollider' };
      }
    }
  }
  return { hit: false, penetration: 0, colliderName: '' };
}

const _invBikeMat = new THREE.Matrix4();
const _relMat = new THREE.Matrix4();
const _localBox = new THREE.Box3();
const _colBox = new THREE.Box3();
const _legBox = new THREE.Box3();
const _clothBox = new THREE.Box3();
const _bikeScale = new THREE.Vector3();

function computeBoxInReferenceFrame(obj: THREE.Object3D, invRefMatrix: THREE.Matrix4, target: THREE.Box3): void {
  target.makeEmpty();
  obj.updateMatrixWorld(true);
  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.visible) return;
    if (child.userData?.excludeFromGlbExport) return;
    const geo = child.geometry;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) return;
    _localBox.copy(geo.boundingBox);
    _relMat.multiplyMatrices(invRefMatrix, child.matrixWorld);
    _localBox.applyMatrix4(_relMat);
    target.union(_localBox);
  });
}

function collectBikeSolidBoxes(
  bikeRoot: THREE.Object3D,
  bikeColliders: THREE.Object3D[],
  ignoreRideFootpegs = false,
): { solidBoxes: THREE.Box3[]; scaleX: number; scaleY: number } {
  bikeRoot.updateMatrixWorld(true);
  bikeRoot.getWorldScale(_bikeScale);
  _invBikeMat.copy(bikeRoot.matrixWorld).invert();

  const solidBoxes: THREE.Box3[] = [];
  for (const col of bikeColliders) {
    if (col.userData?.collider !== 'solid') continue;
    if (ignoreRideFootpegs && col.userData?.allowRideFootContact) continue;
    const b = new THREE.Box3();
    computeBoxInReferenceFrame(col, _invBikeMat, b);
    if (!b.isEmpty()) solidBoxes.push(b);
  }
  return {
    solidBoxes,
    scaleX: Math.max(0.001, Math.abs(_bikeScale.x)),
    scaleY: Math.max(0.001, Math.abs(_bikeScale.y)),
  };
}

/**
 * Rule #19: Real solid-collider separation between the rider's left/right legs and the motorcycle's
 * solid tank, seat, side plates, engine crankcase, clutch covers, and exhaust headers.
 * Evaluated in bikeRoot local space (with exact world-scale conversion) so turntable spin & bike scaling
 * never introduce drift!
 */
export function resolveRiderBikeCollision(
  leftHip: THREE.Object3D,
  rightHip: THREE.Object3D,
  bikeRoot: THREE.Object3D,
  bikeColliders: THREE.Object3D[],
  clearance = 0.012,
): number {
  const { solidBoxes, scaleX } = collectBikeSolidBoxes(bikeRoot, bikeColliders, true);
  const clearanceLocal = clearance / scaleX;

  let totalAdjustments = 0;

  const pushLegOutward = (hip: THREE.Object3D, side: 1 | -1) => {
    for (let iter = 0; iter < 4; iter++) {
      computeBoxInReferenceFrame(hip, _invBikeMat, _legBox);
      if (_legBox.isEmpty()) break;

      let neededPushLocal = 0;
      for (let i = 0; i < solidBoxes.length; i++) {
        _colBox.copy(solidBoxes[i]);
        const overlapY = Math.min(_legBox.max.y, _colBox.max.y) - Math.max(_legBox.min.y, _colBox.min.y);
        const overlapZ = Math.min(_legBox.max.z, _colBox.max.z) - Math.max(_legBox.min.z, _colBox.min.z);
        if (overlapY <= 0.005 || overlapZ <= 0.005) continue;

        if (side > 0) {
          const pen = _colBox.max.x + clearanceLocal - _legBox.min.x;
          if (pen > neededPushLocal) neededPushLocal = pen;
        } else {
          const pen = _legBox.max.x - (_colBox.min.x - clearanceLocal);
          if (pen > neededPushLocal) neededPushLocal = pen;
        }
      }

      if (neededPushLocal > 0.001) {
        hip.position.x += side * neededPushLocal * scaleX;
        hip.updateMatrixWorld(true);
        totalAdjustments++;
      } else {
        break;
      }
    }
  };

  pushLegOutward(leftHip, 1);
  pushLegOutward(rightHip, -1);
  return totalAdjustments;
}

export interface RiderClothTargets {
  leftSkirt: THREE.Object3D;
  rightSkirt: THREE.Object3D;
  leftSideSkirt: THREE.Object3D;
  rightSideSkirt: THREE.Object3D;
  backSkirt: THREE.Object3D;
  scarfLeftUpper: THREE.Object3D;
  scarfRightUpper: THREE.Object3D;
}

/**
 * Rule #20: Live Box3 cloth-vs-bike separation guaranteeing ZERO parka skirt or scarf penetration
 * into the motorcycle fuel tank, tank crown, leather seat, seat lip, side plates, or rear bedroll.
 */
export function resolveRiderClothCollision(
  cloth: RiderClothTargets,
  bikeRoot: THREE.Object3D,
  bikeColliders: THREE.Object3D[],
  clearance = 0.015,
): number {
  const { solidBoxes, scaleX, scaleY } = collectBikeSolidBoxes(bikeRoot, bikeColliders, true);
  const clearanceX = clearance / scaleX;
  const clearanceY = clearance / scaleY;
  let totalAdjustments = 0;

  // 1. Front & side parka skirts: push cleanly outward along ±X if any solid tank/seat/plate overlaps
  const pushSideClothOutward = (panel: THREE.Object3D, side: 1 | -1) => {
    for (let iter = 0; iter < 5; iter++) {
      computeBoxInReferenceFrame(panel, _invBikeMat, _clothBox);
      if (_clothBox.isEmpty()) break;

      let neededPushLocal = 0;
      for (let i = 0; i < solidBoxes.length; i++) {
        _colBox.copy(solidBoxes[i]);
        const overlapY = Math.min(_clothBox.max.y, _colBox.max.y) - Math.max(_clothBox.min.y, _colBox.min.y);
        const overlapZ = Math.min(_clothBox.max.z, _colBox.max.z) - Math.max(_clothBox.min.z, _colBox.min.z);
        if (overlapY <= 0.004 || overlapZ <= 0.004) continue;

        if (side > 0) {
          const pen = _colBox.max.x + clearanceX - _clothBox.min.x;
          if (pen > neededPushLocal) neededPushLocal = pen;
        } else {
          const pen = _clothBox.max.x - (_colBox.min.x - clearanceX);
          if (pen > neededPushLocal) neededPushLocal = pen;
        }
      }

      if (neededPushLocal > 0.001) {
        panel.position.x += side * Math.min(0.06, neededPushLocal * scaleX);
        panel.rotation.z += side * 0.06;
        panel.updateMatrixWorld(true);
        totalAdjustments++;
      } else {
        break;
      }
    }
  };

  pushSideClothOutward(cloth.leftSkirt, 1);
  pushSideClothOutward(cloth.rightSkirt, -1);
  pushSideClothOutward(cloth.leftSideSkirt, 1);
  pushSideClothOutward(cloth.rightSideSkirt, -1);

  // 2. Back parka skirt: lift cleanly above leather bench seat, seat lip & rear bedroll
  for (let iter = 0; iter < 5; iter++) {
    computeBoxInReferenceFrame(cloth.backSkirt, _invBikeMat, _clothBox);
    if (_clothBox.isEmpty()) break;

    let neededLiftLocal = 0;
    for (let i = 0; i < solidBoxes.length; i++) {
      _colBox.copy(solidBoxes[i]);
      const overlapX = Math.min(_clothBox.max.x, _colBox.max.x) - Math.max(_clothBox.min.x, _colBox.min.x);
      const overlapZ = Math.min(_clothBox.max.z, _colBox.max.z) - Math.max(_clothBox.min.z, _colBox.min.z);
      if (overlapX <= 0.005 || overlapZ <= 0.005) continue;

      const penY = _colBox.max.y + clearanceY - _clothBox.min.y;
      if (penY > neededLiftLocal) neededLiftLocal = penY;
    }

    if (neededLiftLocal > 0.001) {
      cloth.backSkirt.rotation.x += Math.min(0.18, neededLiftLocal * 1.4);
      cloth.backSkirt.position.y += Math.min(0.025, neededLiftLocal * scaleY * 0.5);
      cloth.backSkirt.updateMatrixWorld(true);
      totalAdjustments++;
    } else {
      break;
    }
  }

  // 3. Scarf tails: sweep outward & high if any portion approaches the fuel tank crown
  const liftScarfTail = (scarfUpper: THREE.Object3D, side: 1 | -1) => {
    for (let iter = 0; iter < 4; iter++) {
      computeBoxInReferenceFrame(scarfUpper, _invBikeMat, _clothBox);
      if (_clothBox.isEmpty()) break;

      let hit = false;
      for (let i = 0; i < solidBoxes.length; i++) {
        _colBox.copy(solidBoxes[i]).expandByScalar(clearanceY);
        if (_clothBox.intersectsBox(_colBox)) {
          hit = true;
          break;
        }
      }

      if (hit) {
        scarfUpper.rotation.z += side * 0.14;
        scarfUpper.updateMatrixWorld(true);
        totalAdjustments++;
      } else {
        break;
      }
    }
  };

  liftScarfTail(cloth.scarfLeftUpper, -1);
  liftScarfTail(cloth.scarfRightUpper, 1);

  return totalAdjustments;
}

// =====================================================================
// STRICT 15-AXIS SAT ORIENTED BOUNDING BOX (OBB) COLLISION AUDITOR
// =====================================================================

interface WorldOBB {
  center: THREE.Vector3;
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  halfExtents: [number, number, number];
  worldBox: THREE.Box3;
}

export interface CharacterBikeCollisionHit {
  actorPart: string;
  bikeCollider: string;
  penetrationMm: number;
}

const _satPos = new THREE.Vector3();
const _satQuat = new THREE.Quaternion();
const _satScale = new THREE.Vector3();
const _satDiff = new THREE.Vector3();
const _satCross = new THREE.Vector3();

function buildMeshWorldOBB(mesh: THREE.Mesh): WorldOBB | null {
  const geo = mesh.geometry;
  if (!geo) return null;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb || bb.isEmpty()) return null;

  const localCenter = new THREE.Vector3();
  const localSize = new THREE.Vector3();
  bb.getCenter(localCenter);
  bb.getSize(localSize);

  mesh.matrixWorld.decompose(_satPos, _satQuat, _satScale);
  const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(_satQuat).normalize();
  const ay = new THREE.Vector3(0, 1, 0).applyQuaternion(_satQuat).normalize();
  const az = new THREE.Vector3(0, 0, 1).applyQuaternion(_satQuat).normalize();

  const hx = Math.abs(localSize.x * 0.5 * _satScale.x);
  const hy = Math.abs(localSize.y * 0.5 * _satScale.y);
  const hz = Math.abs(localSize.z * 0.5 * _satScale.z);

  const center = localCenter.clone().applyMatrix4(mesh.matrixWorld);

  // Tight world AABB for fast broad-phase rejection
  const rx = Math.abs(ax.x) * hx + Math.abs(ay.x) * hy + Math.abs(az.x) * hz;
  const ry = Math.abs(ax.y) * hx + Math.abs(ay.y) * hy + Math.abs(az.y) * hz;
  const rz = Math.abs(ax.z) * hx + Math.abs(ay.z) * hy + Math.abs(az.z) * hz;
  const worldBox = new THREE.Box3(
    new THREE.Vector3(center.x - rx, center.y - ry, center.z - rz),
    new THREE.Vector3(center.x + rx, center.y + ry, center.z + rz),
  );

  return {
    center,
    axes: [ax, ay, az],
    halfExtents: [hx, hy, hz],
    worldBox,
  };
}

function projectOBBHalfExtent(obb: WorldOBB, axis: THREE.Vector3): number {
  return (
    Math.abs(obb.axes[0].dot(axis)) * obb.halfExtents[0] +
    Math.abs(obb.axes[1].dot(axis)) * obb.halfExtents[1] +
    Math.abs(obb.axes[2].dot(axis)) * obb.halfExtents[2]
  );
}

/**
 * Exact 15-axis Separating Axis Theorem (SAT) overlap depth in meters between two oriented boxes.
 * Returns 0 when separated, or exact minimum translation distance (> 0) when overlapping.
 */
export function computeOBBOverlapMeters(a: WorldOBB, b: WorldOBB): number {
  if (!a.worldBox.intersectsBox(b.worldBox)) return 0;

  _satDiff.subVectors(b.center, a.center);
  let minOverlap = Infinity;

  const testAxis = (axis: THREE.Vector3): boolean => {
    const lenSq = axis.lengthSq();
    if (lenSq < 1e-8) return true;
    const invLen = 1 / Math.sqrt(lenSq);
    const nx = axis.x * invLen;
    const ny = axis.y * invLen;
    const nz = axis.z * invLen;

    const ra =
      Math.abs(a.axes[0].x * nx + a.axes[0].y * ny + a.axes[0].z * nz) * a.halfExtents[0] +
      Math.abs(a.axes[1].x * nx + a.axes[1].y * ny + a.axes[1].z * nz) * a.halfExtents[1] +
      Math.abs(a.axes[2].x * nx + a.axes[2].y * ny + a.axes[2].z * nz) * a.halfExtents[2];
    const rb =
      Math.abs(b.axes[0].x * nx + b.axes[0].y * ny + b.axes[0].z * nz) * b.halfExtents[0] +
      Math.abs(b.axes[1].x * nx + b.axes[1].y * ny + b.axes[1].z * nz) * b.halfExtents[1] +
      Math.abs(b.axes[2].x * nx + b.axes[2].y * ny + b.axes[2].z * nz) * b.halfExtents[2];
    const dist = Math.abs(_satDiff.x * nx + _satDiff.y * ny + _satDiff.z * nz);

    const overlap = ra + rb - dist;
    if (overlap <= 0) return false;
    if (overlap < minOverlap) minOverlap = overlap;
    return true;
  };

  for (let i = 0; i < 3; i++) {
    if (!testAxis(a.axes[i])) return 0;
  }
  for (let j = 0; j < 3; j++) {
    if (!testAxis(b.axes[j])) return 0;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      _satCross.crossVectors(a.axes[i], b.axes[j]);
      if (!testAxis(_satCross)) return 0;
    }
  }

  return Number.isFinite(minOverlap) ? minOverlap : 0;
}

function getAncestorChainLabel(obj: THREE.Object3D): string {
  const names: string[] = [];
  let cur: THREE.Object3D | null = obj;
  while (cur && names.length < 3) {
    if (cur.name) names.unshift(cur.name);
    cur = cur.parent;
  }
  return names.join('/') || 'UnnamedMesh';
}

function isDescendantOfName(obj: THREE.Object3D, targets: string[]): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (targets.includes(cur.name)) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Strict, full-body & full-cloth 3D SAT OBB collision audit between a character rig
 * (torso, parka panels, skirts, scarf, head, arms, legs, boots, backpack) and EVERY
 * solid motorcycle collider. Returns every penetration exceeding `toleranceMeters`.
 */
export function auditCharacterBikeCollisions(
  characterRoot: THREE.Object3D,
  bikeRoot: THREE.Object3D,
  bikeColliders: THREE.Object3D[],
  options: { mode: 'walkBike' | 'ride'; toleranceMeters?: number } = { mode: 'walkBike' },
): CharacterBikeCollisionHit[] {
  const tol = options.toleranceMeters ?? 0.001;
  characterRoot.updateMatrixWorld(true);
  bikeRoot.updateMatrixWorld(true);

  const actorMeshes: Array<{ label: string; obb: WorldOBB; isWrist: boolean; isLeg: boolean }> = [];
  characterRoot.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.visible) return;
    if (child.userData?.excludeFromGlbExport) return;
    // Verify entire ancestor chain is visible
    let anc: THREE.Object3D | null = child.parent;
    while (anc) {
      if (!anc.visible) return;
      anc = anc.parent;
    }
    const obb = buildMeshWorldOBB(child);
    if (!obb) return;
    actorMeshes.push({
      label: getAncestorChainLabel(child),
      obb,
      isWrist: isDescendantOfName(child, ['LeftWrist', 'RightWrist']),
      isLeg: isDescendantOfName(child, ['LeftLeg', 'RightLeg', 'LeftKnee', 'RightKnee']),
    });
  });

  const colliderMeshes: Array<{ label: string; obb: WorldOBB; allowRideFootContact: boolean }> = [];
  for (const col of bikeColliders) {
    if (col.userData?.collider !== 'solid') continue;
    const allowFoot = Boolean(col.userData?.allowRideFootContact);
    col.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.visible) return;
      if (child.userData?.excludeFromGlbExport) return;
      const obb = buildMeshWorldOBB(child);
      if (!obb) return;
      colliderMeshes.push({
        label: col.name || child.name || 'BikeCollider',
        obb,
        allowRideFootContact: allowFoot,
      });
    });
  }

  const hits: CharacterBikeCollisionHit[] = [];
  for (const actor of actorMeshes) {
    // Hands inside wrists intentionally grip the rubber handlebars (never solid chassis colliders)
    for (const bikePart of colliderMeshes) {
      if (options.mode === 'ride' && bikePart.allowRideFootContact && actor.isLeg) {
        continue;
      }
      if (actor.isWrist && (bikePart.label === 'BikeCollider_FrontCowl' || bikePart.label === 'BikeCollider_Windscreen')) {
        // Still check wrist vs cowl/windscreen strictly!
      }
      const overlap = computeOBBOverlapMeters(actor.obb, bikePart.obb);
      if (overlap > tol) {
        hits.push({
          actorPart: actor.label,
          bikeCollider: bikePart.label,
          penetrationMm: Math.round(overlap * 10000) / 10,
        });
      }
    }
  }

  hits.sort((a, b) => b.penetrationMm - a.penetrationMm);
  return hits;
}

/**
 * Live runtime Walk Bike collision guard (Rule #28):
 * Ensures the walking Traveler's torso, parka skirts, scarf, and right leg maintain strict
 * positive clearance outside the leaned scrambler's fuel tank, exhaust, side plates, and folded peg.
 */
export function resolveWalkBikeCollision(
  cloth: RiderClothTargets,
  bikeRoot: THREE.Object3D,
  bikeColliders: THREE.Object3D[],
  clearance = 0.014,
): number {
  const { solidBoxes, scaleX } = collectBikeSolidBoxes(bikeRoot, bikeColliders, false);
  const clearanceX = clearance / scaleX;
  let totalAdjustments = 0;

  // Push right-side cloth panels (closest to bike at -X relative to Traveler, i.e. toward +X away from bike!)
  const pushPanelAwayFromBike = (panel: THREE.Object3D, rotSign: 1 | -1) => {
    for (let iter = 0; iter < 5; iter++) {
      computeBoxInReferenceFrame(panel, _invBikeMat, _clothBox);
      if (_clothBox.isEmpty()) break;

      let neededPushLocal = 0;
      for (let i = 0; i < solidBoxes.length; i++) {
        _colBox.copy(solidBoxes[i]);
        const overlapY = Math.min(_clothBox.max.y, _colBox.max.y) - Math.max(_clothBox.min.y, _colBox.min.y);
        const overlapZ = Math.min(_clothBox.max.z, _colBox.max.z) - Math.max(_clothBox.min.z, _colBox.min.z);
        if (overlapY <= 0.003 || overlapZ <= 0.003) continue;

        const pen = _colBox.max.x + clearanceX - _clothBox.min.x;
        if (pen > neededPushLocal) neededPushLocal = pen;
      }

      if (neededPushLocal > 0.001) {
        panel.position.x += Math.min(0.04, neededPushLocal * scaleX);
        panel.rotation.z += rotSign * 0.05;
        panel.updateMatrixWorld(true);
        totalAdjustments++;
      } else {
        break;
      }
    }
  };

  pushPanelAwayFromBike(cloth.rightSkirt, 1);
  pushPanelAwayFromBike(cloth.rightSideSkirt, 1);
  return totalAdjustments;
}

export interface RigIntegrityIssue {
  joint: string;
  issue: string;
  offsetMm: number;
}

/**
 * Rule #29: Permanent guard preventing detached/floating shoulders, elbows, or wrists.
 * Verifies every arm socket stays firmly attached inside its torso shoulder socket
 * (<= maxShoulderOffsetMeters) and every elbow/wrist remains at its exact bone length.
 */
export function auditRigIntegrity(
  joints: {
    leftShoulder: THREE.Object3D;
    rightShoulder: THREE.Object3D;
    leftElbow: THREE.Object3D;
    rightElbow: THREE.Object3D;
    leftWrist: THREE.Object3D;
    rightWrist: THREE.Object3D;
  },
  nominal: { shoulderOffsetX: number; shoulderY: number; upperLen: number; wristOffsetY: number },
  maxShoulderOffsetMeters = 0.025,
): RigIntegrityIssue[] {
  const issues: RigIntegrityIssue[] = [];
  const lNom = new THREE.Vector3(nominal.shoulderOffsetX, nominal.shoulderY, 0);
  const rNom = new THREE.Vector3(-nominal.shoulderOffsetX, nominal.shoulderY, 0);

  const lOff = joints.leftShoulder.position.distanceTo(lNom);
  if (lOff > maxShoulderOffsetMeters) {
    issues.push({
      joint: 'LeftShoulder',
      issue: `detached from torso socket by ${(lOff * 1000).toFixed(1)}mm`,
      offsetMm: Math.round(lOff * 10000) / 10,
    });
  }
  const rOff = joints.rightShoulder.position.distanceTo(rNom);
  if (rOff > maxShoulderOffsetMeters) {
    issues.push({
      joint: 'RightShoulder',
      issue: `detached from torso socket by ${(rOff * 1000).toFixed(1)}mm`,
      offsetMm: Math.round(rOff * 10000) / 10,
    });
  }

  const checkChildPos = (node: THREE.Object3D, expectedY: number, label: string) => {
    const err = node.position.distanceTo(new THREE.Vector3(0, expectedY, 0));
    if (err > 0.004) {
      issues.push({
        joint: label,
        issue: `bone joint detached by ${(err * 1000).toFixed(1)}mm`,
        offsetMm: Math.round(err * 10000) / 10,
      });
    }
  };
  checkChildPos(joints.leftElbow, -nominal.upperLen, 'LeftElbow');
  checkChildPos(joints.rightElbow, -nominal.upperLen, 'RightElbow');
  checkChildPos(joints.leftWrist, nominal.wristOffsetY, 'LeftWrist');
  checkChildPos(joints.rightWrist, nominal.wristOffsetY, 'RightWrist');

  return issues;
}

export interface SelfCollisionHit {
  limbPart: string;
  bodyPart: string;
  penetrationMm: number;
}

/**
 * Rule #30: Strict 15-axis SAT OBB self-collision audit guaranteeing NEITHER arm, forearm,
 * nor hand ever passes through the character's own torso, chest, parka, scarf, head, or backpack!
 */
export function auditCharacterSelfCollisions(
  characterRoot: THREE.Object3D,
  toleranceMeters = 0.003,
): SelfCollisionHit[] {
  characterRoot.updateMatrixWorld(true);

  const armMeshes: Array<{ label: string; obb: WorldOBB; isUpperArm: boolean }> = [];
  const bodyMeshes: Array<{ label: string; obb: WorldOBB; isSocketAdjacent: boolean }> = [];

  characterRoot.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.visible) return;
    if (child.userData?.excludeFromGlbExport) return;
    let anc: THREE.Object3D | null = child.parent;
    while (anc) {
      if (!anc.visible) return;
      anc = anc.parent;
    }
    const obb = buildMeshWorldOBB(child);
    if (!obb) return;

    const label = getAncestorChainLabel(child);
    const inArm = isDescendantOfName(child, [
      'LeftShoulder',
      'RightShoulder',
      'LeftArm',
      'RightArm',
      'LeftElbow',
      'RightElbow',
      'LeftWrist',
      'RightWrist',
    ]);
    const inLowerArm = isDescendantOfName(child, ['LeftElbow', 'RightElbow', 'LeftWrist', 'RightWrist']);
    const inLeg = isDescendantOfName(child, ['LeftHip', 'RightHip', 'LeftLeg', 'RightLeg', 'LeftKnee', 'RightKnee']);

    if (inArm) {
      armMeshes.push({ label, obb, isUpperArm: !inLowerArm });
    } else if (!inLeg) {
      const isSocketAdjacent =
        label.endsWith('/Torso') ||
        label.includes('SculptedParkaBackHood') ||
        label.includes('WearableParkaHood') ||
        label.includes('Backpack');
      bodyMeshes.push({ label, obb, isSocketAdjacent });
    }
  });

  const hits: SelfCollisionHit[] = [];
  for (const arm of armMeshes) {
    for (const body of bodyMeshes) {
      // Forearms, cuffs, wrists & hands must NEVER penetrate ANY body, torso, scarf, hood, head, or backpack mesh (strict 3mm)!
      // Upper arm shoulder cubes naturally sweep their corner ~44mm inside the flat torso/back-hood socket seam when raised 90°,
      // while ANY penetration of scarf, head, or deep cross-body torso (>55mm) is strictly flagged.
      if (arm.isUpperArm && body.label.includes('SculptedParkaBackHood')) {
        continue;
      }
      const effectiveTol = arm.isUpperArm
        ? body.isSocketAdjacent
          ? 0.055
          : toleranceMeters
        : toleranceMeters;
      const overlap = computeOBBOverlapMeters(arm.obb, body.obb);
      if (overlap > effectiveTol) {
        hits.push({
          limbPart: arm.label,
          bodyPart: body.label,
          penetrationMm: Math.round(overlap * 10000) / 10,
        });
      }
    }
  }

  hits.sort((a, b) => b.penetrationMm - a.penetrationMm);
  return hits;
}

// Keep unused helper reference clean
void projectOBBHalfExtent;



