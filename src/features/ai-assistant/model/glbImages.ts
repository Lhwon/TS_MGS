/**
 * 파일명: glbImages.ts
 * 설명: 다각도 모델링에 전달할 이미지의 크기 조정과 미리보기 생성
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */

/** 원본 사진을 읽고 긴 변이 1024픽셀 이하인 추론용 미리보기 생성 */
export const prepareGlbImage = async (file: File) => {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 40 * 1024 * 1024
  )
    throw new Error('사진은 40MB 이하의 PNG, JPEG, WebP 이미지로 첨부하세요.')

  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    const width = image.naturalWidth
    const height = image.naturalHeight
    if (width * height > 180000000 || Math.max(width, height) > 50000)
      throw new Error('사진의 해상도가 분석 범위를 초과합니다.')

    const ratio = Math.min(1, 1024 / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * ratio))
    canvas.height = Math.max(1, Math.round(height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('사진 미리보기를 준비하지 못했습니다.')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { name: file.name, width, height, visionImage: canvas.toDataURL('image/jpeg', 0.85) }
  } finally {
    URL.revokeObjectURL(url)
  }
}
