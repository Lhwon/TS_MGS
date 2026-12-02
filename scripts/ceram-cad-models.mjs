/** CPM 상세 도면을 참조하는 설비 모델과 천장 및 조명 부품 구성 */
import * as THREE from 'three'

/** 작업 구역과 단면 도면에 대응하는 현장용 모델 생성 */
export const appendCeramCadModels = async ({ box, cylinder, beam, save, cabinet }) => {
  /** 회전되는 축과 모터 하우징 및 체인 리턴부 배치 */
  const drive = (root, x, y, z) => {
    cylinder(root, 'steel', x, y, z, 58, 115, true).name = 'drive-shaft'
    cylinder(root, 'dark', x + 85, y, z, 178, 150, true).name = 'geared-motor'
    for (let rib = 0; rib < 5; rib++)
      cylinder(root, 'machineGray', x + 31 + rib * 25, y, z, 184, 8, true)
    box(root, 'machineGray', x + 150, y, z + 68, 65, 80, 40).name = 'motor-terminal'
  }

  /** 단면도에 기록된 두 데크의 높이와 프레임 깊이를 가진 승강 컨베이어 */
  const chain = new THREE.Group()
  for (const x of [-900, 900]) {
    for (const y of [-493, 493]) {
      box(chain, 'machineFrame', x, y, 1815, 100, 100, 3630).name = 'main-frame-post'
      box(chain, 'rackFoot', x, y, 10, 152, 124, 20)
      for (const dx of [-49, 49]) cylinder(chain, 'fastener', x + dx, y, 25, 16, 10)
      box(chain, 'steel', x - Math.sign(x) * 64, y, 1770, 25, 90, 3330).name = 'lift-guide'
    }
    box(chain, 'machineFrame', x, 0, 3574, 110, 1110, 95)
    box(chain, 'machineFrame', x, 0, 880, 85, 1110, 60)
    drive(chain, x - Math.sign(x) * 235, -437, 240)
  }
  for (const z of [355.2, 2155.2]) {
    for (const y of [-445, 445]) {
      box(chain, 'machineGray', 0, y, z - 53, 1900, 118, 100).name = 'return-track-housing'
      box(chain, 'steel', 0, y, z + 4, 1830, 34, 22).name = 'chain-wear-rail'
      box(chain, 'rubber', 0, y, z + 17, 1800, 24, 10).name = 'return-chain'
      for (const x of [-894, 894]) {
        cylinder(chain, 'steel', x, y, z - 25, 111, 60).rotation.x = Math.PI / 2
        box(chain, 'warning', x, y - 34, z - 24, 110, 20, 125).name = 'pinch-point-guard'
      }
    }
    for (const x of [-720, -240, 240, 720])
      box(chain, 'machineFrame', x, 0, z - 102, 75, 880, 65).name = 'bed-crossmember'
  }
  box(chain, 'machineGray', 0, -480, 3580, 1900, 100, 92)
  box(chain, 'machineGray', 0, 480, 3580, 1900, 100, 92)
  box(chain, 'paint', -705, -540, 1690, 305, 105, 285).name = 'service-panel'
  box(chain, 'screen', -705, -595, 1720, 164, 6, 115)
  for (const x of [-808, -776, -744])
    cylinder(chain, x === -808 ? 'buttonRed' : 'buttonGreen', x, -595, 1605, 18, 11).rotation.x =
      Math.PI / 2
  await save('chain-conveyor-102', 'MP5 체인 컨베이어 102 · 상세도 기준', 'conveyor', chain)

  /** 경사 지지대와 크레이트 받침 및 바닥 체결부 구성 */
  for (const angle of [15, 25]) {
    const frame = new THREE.Group()
    const rise = 737 * Math.sin((angle * Math.PI) / 180)
    const span = 737 * Math.cos((angle * Math.PI) / 180)
    const backTop = angle === 15 ? 948 : 781.3
    const lower = Math.min(650, backTop - rise - 40)
    const rear = -span / 2
    const front = span / 2
    for (const x of [-525, 525]) {
      box(frame, 'paint', x, 0, 11, 106, 857, 22).name = 'floor-mount'
      box(frame, 'machineGray', x, 0, 59, 76, 840, 75).name = 'lower-tube'
      box(frame, 'paint', x, front, (lower + rise) / 2, 58, 60, lower + rise)
      box(frame, 'paint', x, rear, lower / 2, 58, 62, lower)
      beam(frame, [x, rear - 8, lower], [x, front + 8, lower + rise], 54, 45, 'paint')
      beam(frame, [x, rear, lower], [x, rear - 100, backTop], 70, 17, 'paint')
      beam(
        frame,
        [x, rear - 3, lower + 27],
        [x, front + 8, lower + rise + 27],
        54,
        11,
        'plasticPad',
      )
      for (const y of [-390, -280, -140, 0, 140, 280, 390])
        for (const dx of [-33, 33]) cylinder(frame, 'fastener', x + dx, y, 25, 13, 9)
    }
    for (const y of [-330, 330])
      box(frame, 'paint', 0, y, 54, 1080, 77, 65).name = 'base-crossmember'
    for (const x of [-230, 230])
      box(frame, 'machineGray', x, 0, 43, 140, 647, 86).name = 'fork-pocket-profile'
    await save(
      'l-frame-' + angle,
      'Victoria L-Frame ' + angle + '° · 조립도 기준',
      'equipment',
      frame,
    )
  }

  const panel = cabinet(700, 420, 1500)
  box(panel, 'dark', 0, 0, 45, 650, 386, 90).name = 'panel-plinth'
  for (let slot = 0; slot < 6; slot++)
    box(panel, 'dark', -186, -211, 410 + slot * 19, 153, 8, 4).name = 'panel-air-slot'
  await save('chain-conveyor-lcp', 'MP5 체인 컨베이어 제어반 · 상세도 기준', 'equipment', panel)

  /** 검사 셀 평면에 표시된 삼미터 폭과 사점팔미터 깊이를 기준으로 안전 외함 구성 */
  const inspection = new THREE.Group()
  for (const y of [-2350, 0, 2350]) {
    for (const x of [-1450, 1450]) {
      box(inspection, 'machineFrame', x, y, 1375, 84, 84, 2720).name = 'inspection-frame'
      box(inspection, 'steel', x, y, 12, 155, 155, 24).name = 'inspection-anchor'
    }
    box(inspection, 'machineFrame', 0, y, 2700, 2940, 90, 100).name = 'inspection-top-beam'
  }
  for (const x of [-1450, 1450]) {
    for (const y of [-1180, 1180]) {
      box(inspection, 'paint', x, y, 580, 48, 2260, 820).name = 'inspection-side-skirt'
      box(inspection, 'shutterWindow', x, y, 1630, 32, 2220, 1250).name =
        'inspection-safety-window'
      box(inspection, 'machineFrame', x, y, 2260, 54, 2270, 52)
    }
  }
  box(inspection, 'ceilingPanel', 0, 0, 2700, 2790, 4730, 44).name = 'inspection-top-cover'
  box(inspection, 'dark', 0, 0, 1180, 1590, 185, 135).name = 'inspection-optical-head'
  box(inspection, 'screen', 1370, 1840, 1680, 120, 288, 215).name = 'operator-display'
  for (const [index, material] of ['buttonGreen', 'warning', 'buttonRed'].entries())
    cylinder(inspection, material, 1380, 1830, 2750 + index * 48, 65, 48).name =
      'inspection-signal'
  await save('vi-inspection-cell', 'VI 검사 셀 · 평면 기준', 'equipment', inspection)

  /** 검사 입출고 포트에서 공통으로 사용하는 롤러 이송대 구성 */
  const transfer = new THREE.Group()
  for (const x of [-565, 565]) {
    for (const y of [-335, 335]) {
      box(transfer, 'machineFrame', x, y, 370, 70, 65, 720)
      box(transfer, 'steel', x, y, 14, 116, 102, 28)
    }
    box(transfer, 'machineGray', x, 0, 695, 90, 820, 95)
  }
  for (let index = -4; index <= 4; index++)
    cylinder(transfer, 'steel', 0, index * 85, 735, 63, 1045, true).name = 'transfer-roller'
  box(transfer, 'dark', 622, 275, 570, 136, 146, 170).name = 'transfer-drive'
  await save('vi-transfer-table', 'VI 입출고 이송대', 'conveyor', transfer)

  /** 재포장 포트의 크레이트 받침과 작업면 및 가이드 구성 */
  const repack = new THREE.Group()
  for (const x of [-650, 650]) {
    for (const y of [-382, 382]) {
      box(repack, 'machineFrame', x, y, 365, 83, 85, 698)
      box(repack, 'steel', x, y, 17, 147, 126, 33)
    }
    box(repack, 'machineFrame', x, 0, 270, 65, 820, 55)
  }
  box(repack, 'steel', 0, 0, 735, 1590, 900, 55).name = 'repack-work-surface'
  for (const y of [-348, 348])
    box(repack, 'rubber', 0, y, 769, 1440, 48, 14).name = 'crate-landing-guide'
  box(repack, 'warning', 0, -415, 700, 1500, 28, 27).name = 'edge-identification'
  await save('vi-repack-station', 'VI Repack 크레이트 작업대 · 포트 기준', 'equipment', repack)

  /** 점검이 가능한 모듈 천장 패널과 금속 레일 구성 */
  const ceiling = new THREE.Group()
  for (const x of [-900, -300, 300, 900]) {
    for (const y of [-900, -300, 300, 900])
      box(ceiling, 'ceilingPanel', x, y, 13, 586, 586, 26).name = 'ceiling-panel'
    box(ceiling, 'ceilingRail', x + 300, 0, 23, 12, 2400, 15)
    box(ceiling, 'ceilingRail', 0, x + 300, 23, 2400, 12, 15)
  }
  box(ceiling, 'ceilingRail', -1200, 0, 23, 12, 2400, 15)
  box(ceiling, 'ceilingRail', 0, -1200, 23, 2400, 12, 15)
  await save('spray-ceiling-panel', 'Spray 구역 모듈 천장 · 기준 높이 적용', 'equipment', ceiling)

  /** 빛을 내는 확산판과 끝단 덮개 및 방열 하우징 구성 */
  const luminaire = new THREE.Group()
  box(luminaire, 'ceilingRail', 0, 0, 35, 85, 1200, 34).name = 'linear-led-housing'
  box(luminaire, 'lightDiffuser', 0, 0, 9, 72, 1154, 18).name = 'linear-led-emitter'
  for (const y of [-587, 587])
    box(luminaire, 'paint', 0, y, 24, 84, 26, 48).name = 'linear-led-end-cap'
  for (const x of [-36, -27, 27, 36]) box(luminaire, 'ceilingRail', x, 0, 50, 3, 1120, 5)
  await save('spray-linear-led', 'Spray 구역 선형 LED · 참고 배치용', 'equipment', luminaire, {
    catalogCategory: 'lighting',
    light: { kind: 'line', temperature: 5000, beamAngle: 95, penumbra: 0.72 },
  })
}

/** 공정 설비 외함에 프레임과 점검용 부품 및 이송부 보강 */
export const detailCeramProcess = ({ root, id, box, cylinder, w, d, h, doors }) => {
  const spray = id === 'discrete-spray'
  for (const x of [-w / 2 + 20, w / 2 - 20]) {
    for (const y of [-d / 2 + 160, 0, d / 2 - 160]) {
      box(root, 'machineGray', x, y, 36, 39, 75, 72).name = 'leveling-block'
      box(root, 'machineGray', x, y, h / 2 + 40, 26, 44, h - 240).name = 'enclosure-frame'
    }
    box(root, 'steel', x, 0, 330, 45, d - 72, 62).name = 'skirt-trim'
    box(root, 'lightDiffuser', x, 0, h - 246, 22, d - 75, 16).name = 'service-strip'
  }
  for (let i = 0; i < doors; i++) {
    const x = ((i - (doors - 1) / 2) * (w - 100)) / doors
    box(root, 'machineGray', x, -d / 2 + 22, 540, (w - 250) / doors, 35, 136)
    for (let slot = 0; slot < 6; slot++)
      box(root, 'dark', x, -d / 2 + 1, 489 + slot * 19, (w - 290) / doors, 8, 4).name = 'vent-slot'
    for (const z of [930, h - 370])
      box(root, 'steel', x - (w - 140) / (2 * doors) + 14, -d / 2 + 1, z, 23, 10, 50).name =
        'service-hinge'
  }
  for (const y of [-d / 2 + 22, d / 2 - 22]) {
    box(root, 'dark', 0, y, 967, w * 0.38, 24, 243).name = 'conveyor-aperture'
    box(root, 'steel', 0, y, 852, w * 0.41, 28, 32).name = 'pass-line-bracket'
  }
  if (spray) {
    for (const y of [-d * 0.29, d * 0.29]) {
      cylinder(root, 'steel', 0, y, h - 107, 295, 140).name = 'extract-plenum'
      cylinder(root, 'machineGray', 0, y, h - 145, 354, 22).name = 'duct-flange'
      cylinder(root, 'dark', 0, y, h - 33, 216, 14).name = 'duct-interior'
    }
  } else {
    for (const y of [-d * 0.28, -d * 0.08, d * 0.13, d * 0.31]) {
      box(root, 'machineGray', 0, y, h - 125, w * 0.72, 180, 150).name = 'lehr-roof-zone'
      cylinder(root, 'steel', w / 4, y, h - 56, 238, 83).name = 'lehr-exhaust-cap'
    }
  }
}
