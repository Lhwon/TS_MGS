/**
 * 파일명: coordinates.ts
 * 설명: 화면 좌표와 정규 장치 좌표 사이의 순수 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

interface Position {
  x: number
  y: number
}
type Bounds = Pick<DOMRectReadOnly, 'top' | 'left' | 'width' | 'height'>
/**
 * 브라우저 CSS 좌표에서 캔버스의 논리 픽셀 위치 반환
 * @param client 브라우저 뷰포트 위치
 * @param rect 현재 캔버스의 실제 화면 경계
 * @param width 렌더링 논리 폭
 * @param height 렌더링 논리 높이
 */
export const toCanvasPoint = (client: Position, rect: Bounds, width: number, height: number) => ({
  x: ((client.x - rect.left) * width) / (rect.width || 1),
  y: ((client.y - rect.top) * height) / (rect.height || 1),
})
/** 캔버스 좌상단 기준 위치를 중앙 원점의 정규 장치 좌표로 변환 */
export const toNdc = (x: number, y: number, width: number, height: number) => ({
  x: (x / width) * 2 - 1,
  y: 1 - (2 * y) / height,
})
/** 투영된 정규 장치 좌표를 레이블 표시용 논리 픽셀로 변환 */
export const toScreen = (point: Position, width: number, height: number) => ({
  x: ((point.x + 1) * width) / 2,
  y: ((1 - point.y) * height) / 2,
})
