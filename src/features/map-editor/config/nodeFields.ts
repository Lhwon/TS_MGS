/**
 * 파일명: nodeFields.ts
 * 설명: 노드 추가 및 편집 화면에서 공유하는 저장 비트와 주행 유형 정의
 * 작성자: 이희원
 * 작성일자: 2026-12-16
 */
// 기존 MGS의 저장 비트와 활성 주소 속성 순서
export const masks = [
  {
    key: 'property',
    label: 'Property',
    flags: [
      { mask: 1, label: 'Overlap' },
      { mask: 2, label: 'Separator' },
      { mask: 4, label: 'DA Enable' },
      { mask: 32, label: 'BLK Separ' },
    ],
  },
  {
    key: 'addressType',
    label: 'Address Type',
    flags: [
      { mask: 1, label: 'Barcode' },
      { mask: 2, label: 'Magnet' },
    ],
  },
] as const

// 원본 주행 타입 인덱스와 같은 순서의 표시값
export const drivingTypes = [
  '미지정',
  'Straight',
  'Left Curve',
  'Right Curve',
  'Left Diagonal',
  'Right Diagonal',
  'Left Orthogonal',
  'Right Orthogonal',
  'Left Crab',
  'Right Crab',
].map((title, value) => ({ title, value }))
export const directions = [
  { title: 'ONE-WAY', value: 0 },
  { title: 'BOTH-WAY', value: 1 },
]
